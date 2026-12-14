/**
 * Đồng bộ hồ sơ khách hàng ĐÃ DUYỆT vào tab `DT chi tiết ngày` trên Google Sheet Doanh số.
 *
 * Bảo vệ công thức:
 *   - Chỉ ghi vào các cột nhập liệu; các cột công thức (R, W, Y, AI, AJ, AL, AN, AP)
 *     chỉ được điền công thức chuẩn nếu ô đó đang trống (không bao giờ ghi đè công thức sẵn có).
 *   - Tự động khớp tên nhân sự được chia doanh số vào các cột từ AR trở đi; nếu chưa có cột
 *     cho nhân sự đó thì tự thêm cột mới kèm công thức SUM ở dòng 4.
 *   - Mọi thao tác ghi được xếp hàng tuần tự (Promise chain) theo spreadsheetId để tránh ghi đè dòng.
 */

import {
    formatSheetDateVN,
    normalizeStaffName,
    parsePaymentBreakdown,
    parseRevenueSplits,
    computeNetRevenueAfterVat,
    extractCoreStaffName,
    resolveTourType
} from '../../domain/sales-rules.js';
import {
    BOT_DETAIL_SHEET_TITLE,
    DETAIL_SHEET_TITLE,
    STAFF_START_COL,
    colIndexToLetter,
    initializeSalesSpreadsheetTemplate
} from './sales-sheet-template.js';

const FIRST_DATA_ROW_INDEX = 4; // Dòng 5 (0-indexed)

import { withSalesSyncLock } from '../postgres/sales-sync-lock.js';
import { refreshLiveSales } from './live-sales-report.js';

export function createCustomerSalesSheet({ getDocById, pool }) {
    const queues = new Map();
    const refreshTimers = new Map();
    function refreshAfterWrite(id) {
        if (!pool) return;
        clearTimeout(refreshTimers.get(id));
        refreshTimers.set(id, setTimeout(() => {
            refreshTimers.delete(id);
            refreshLiveSales(pool, getDocById, id).catch(e => console.error('[Sales summary] Refresh failed', e.code || e.name));
        }, 1500));
    }

    function enqueue(spreadsheetId, task) {
        const prev = queues.get(spreadsheetId) || Promise.resolve();
        const next = prev.catch(() => {}).then(task);
        queues.set(spreadsheetId, next);
        return next;
    }

    async function initTemplate(spreadsheetId, options = {}) {
        const doc = await getDocById(spreadsheetId);
        if (!doc) throw new Error('Không tìm thấy Google Sheet Doanh số.');
        return enqueue(spreadsheetId, () => initializeSalesSpreadsheetTemplate(doc, options));
    }

    async function syncApprovedRecord(spreadsheetId, record) {
        if (!spreadsheetId) {
            return { synced: false, reason: 'NO_SALES_SHEET' };
        }
        const doc = await getDocById(spreadsheetId);
        if (!doc) {
            return { synced: false, reason: 'DOC_UNAVAILABLE' };
        }

        const write = async record => {
            await doc.loadInfo();
            const sheet = doc.sheetsByTitle[BOT_DETAIL_SHEET_TITLE] || doc.sheetsByTitle[DETAIL_SHEET_TITLE];
            if (!sheet) throw Error('Thiếu tab chi tiết doanh thu, không tạo thêm tab.');

            const splits = parseRevenueSplits(
                record.revenue_splits ?? record.revenueSplits,
                record.consultant,
                computeNetRevenueAfterVat(record.paid_amount ?? record.paidAmount, record.payment_breakdown ?? record.paymentBreakdown)
            );
            const pb = parsePaymentBreakdown(
                record.payment_breakdown ?? record.paymentBreakdown,
                record.paid_amount ?? record.paidAmount
            );

            // 1. Đọc header cột nhân sự (AR trở đi) và tìm dòng trống đầu tiên
            const scanCols = sheet.columnCount;
            const maxScanRows = Math.min(sheet.rowCount, 500);
            await sheet.loadCells({ startRowIndex: 0, endRowIndex: 4, startColumnIndex: 0, endColumnIndex: scanCols });

            const staffColMap = new Map();
            let firstEmptyStaffCol = STAFF_START_COL;
            for (let c = STAFF_START_COL; c < scanCols; c++) {
                const label = [2, 1, 0]
                    .map(r => String(sheet.getCell(r, c).formattedValue || sheet.getCell(r, c).value || '').trim())
                    .find(v => v && v !== '0' && v !== 'Tứ Vấn' && v !== 'Tư vấn');
                if (label) {
                    staffColMap.set(normalizeStaffName(label), c);
                    firstEmptyStaffCol = c + 1;
                }
            }

            // Không ghép hai người chỉ vì trùng một phần họ tên.
            const findStaffCol = (key) => {
                if (staffColMap.has(key)) return staffColMap.get(key);
                const matches = new Set();
                for (const [colKey, colIdx] of staffColMap.entries()) {
                    if (extractCoreStaffName(colKey) === extractCoreStaffName(key)) {
                        matches.add(colIdx);
                    }
                }
                return matches.size === 1 ? [...matches][0] : undefined;
            };

            // Nếu có nhân sự chia DS chưa có cột, tự mở thêm cột mới ở cuối bảng nhân sự
            const newStaffCols = [];
            for (const item of splits) {
                const key = normalizeStaffName(item.name);
                const matchedCol = findStaffCol(key);
                if (matchedCol !== undefined) {
                    staffColMap.set(key, matchedCol);
                } else {
                    if (firstEmptyStaffCol >= sheet.columnCount) {
                        await sheet.resize({ rowCount: sheet.rowCount, columnCount: firstEmptyStaffCol + 10 });
                    }
                    staffColMap.set(key, firstEmptyStaffCol);
                    newStaffCols.push({ col: firstEmptyStaffCol, name: item.name });
                    firstEmptyStaffCol += 1;
                }
            }

            if (newStaffCols.length > 0) {
                const endNewCol = newStaffCols[newStaffCols.length - 1].col + 1;
                await sheet.loadCells({ startRowIndex: 2, endRowIndex: 4, startColumnIndex: STAFF_START_COL, endColumnIndex: endNewCol });
                for (const { col, name } of newStaffCols) {
                    const hCell = sheet.getCell(2, col);
                    hCell.value = name;
                    hCell.textFormat = { bold: true };
                    const letter = colIndexToLetter(col);
                    sheet.getCell(3, col).formula = `=SUM(${letter}5:${letter}${sheet.rowCount})`;
                }
                await sheet.saveUpdatedCells();
            }

            // 2. Nếu hồ sơ đã có dòng cũ (trường hợp duyệt SỬA báo cáo) thì ghi đè đúng dòng đó; ngược lại tìm dòng trống đầu tiên
            let targetRow = -1;
            const existingRowNum = Number(record.sales_sheet_row_number || 0);
            const marker = record.id ? 'sales-record:' + record.id : '';
            await sheet.loadCells({ startRowIndex: FIRST_DATA_ROW_INDEX, endRowIndex: sheet.rowCount, startColumnIndex: 0, endColumnIndex: 4 });
            for (let r = FIRST_DATA_ROW_INDEX; marker && r < sheet.rowCount; r++) {
                if (sheet.getCell(r, 0).note?.split('\n').includes(marker)) {
                    if (targetRow !== -1) throw Error('Trùng mã phiếu trên Sheet');
                    targetRow = r;
                }
            }
            if (targetRow < 0 && existingRowNum >= FIRST_DATA_ROW_INDEX + 1 && existingRowNum <= sheet.rowCount) {
                targetRow = existingRowNum - 1;
                if (sheet.getCell(targetRow, 0).note?.includes('sales-record:') ||
                    (String(sheet.getCell(targetRow, 2).value || '').trim() !== String(record.customer_name || '').trim() &&
                    String(sheet.getCell(targetRow, 3).value || '').trim() !== String(record.phone || '').trim())) {
                    throw Error('Dòng doanh thu không khớp phiếu, dừng ghi đè');
                }
            } else if (targetRow < 0) {
                for (let r = FIRST_DATA_ROW_INDEX; r < maxScanRows; r++) {
                    const aVal = String(sheet.getCell(r, 0).value ?? '').trim();
                    const cVal = String(sheet.getCell(r, 2).value ?? '').trim();
                    if (!aVal && !cVal && !sheet.getCell(r, 0).note?.includes('sales-record:')) {
                        targetRow = r;
                        break;
                    }
                }
                if (targetRow === -1) {
                    targetRow = sheet.rowCount;
                    await sheet.resize({ rowCount: sheet.rowCount + 200, columnCount: sheet.columnCount });
                }
            }

            // 3. Nạp đúng 1 dòng cần ghi; nếu là cập nhật dòng cũ thì xóa trắng các ô nhập liệu cũ (giữ nguyên ô công thức)
            const neededCols = Math.max(43, firstEmptyStaffCol);
            await sheet.loadCells({ startRowIndex: targetRow, endRowIndex: targetRow + 1, startColumnIndex: 0, endColumnIndex: neededCols });
            if (existingRowNum >= FIRST_DATA_ROW_INDEX + 1 || (marker && sheet.getCell(targetRow, 0).note?.split('\n').includes(marker))) {
                for (const col of [5, 14, 23, 25, 26, 27, 30, 32, 33]) sheet.getCell(targetRow, col).value = null;
                for (let c = STAFF_START_COL; c < neededCols; c++) sheet.getCell(targetRow, c).value = null;
            }

            const rn = targetRow + 1;
            const dateCell = sheet.getCell(targetRow, 0);
            if (marker && !dateCell.note?.includes(marker)) dateCell.note = [dateCell.note, marker].filter(Boolean).join('\n');
            const setVal = (col, val) => {
                if (val === '' || val === null || val === undefined) return;
                sheet.getCell(targetRow, col).value = val;
            };
            const setFormulaIfEmpty = (col, formula) => {
                const cell = sheet.getCell(targetRow, col);
                if (!cell.formula) cell.formula = formula;
            };

            setVal(0, formatSheetDateVN(record.record_date ?? record.recordDate)); // A: Ngày tháng
            setVal(1, record.invoice_code || '');                                  // B: SỐ HĐ
            setVal(2, record.customer_name || '');                                 // C: KH
            setVal(3, record.phone || '');                                         // D: SĐT
            setVal(4, record.address || '');                                       // E: Địa chỉ
            if (pb.taxi_fee > 0) setVal(5, pb.taxi_fee);                           // F: Tiền xe
            setVal(6, record.nurse_ktv || record.operator || '');                  // G: Điều Dưỡng/KTV
            setVal(7, record.doctor_name || '');                                   // H: Bác sỹ
            setVal(8, resolveTourType(record.tour_type, record.customer_type));    // I: TOUR
            setVal(9, record.service || '');                                       // J: DV
            setVal(10, record.tele_name || '');                                    // K: TELE
            setVal(11, record.course_detail || '');                                // L: LIỆU TRÌNH
            setVal(12, record.warranty || '');                                     // M: BẢO HÀNH
            setVal(13, record.gift || '');                                         // N: TẶNG
            if (pb.deposit > 0) setVal(14, pb.deposit);                            // O: Khách đặt cọc
            setVal(15, 1);                                                         // P: SL
            setVal(16, Number(record.bill_amount) || 0);                           // Q: ĐƠN GIÁ

            setFormulaIfEmpty(17, `=P${rn}*Q${rn}`);                               // R: THÀNH TIỀN
            setFormulaIfEmpty(22, `=V${rn}*U${rn}`);                               // W: THÀNH TIỀN SP
            if (pb.discount > 0) setVal(23, pb.discount);                          // X: Trừ cọc/CK
            setFormulaIfEmpty(24, `=R${rn}+W${rn}`);                               // Y: DOANH THU

            if (pb.cash > 0) setVal(25, pb.cash);                                  // Z: TM
            if (pb.transfer_personal > 0) setVal(26, pb.transfer_personal);        // AA: CK TK CN
            if (pb.transfer_company > 0) setVal(27, pb.transfer_company);          // AB: CK TK CTY
            if (pb.card > 0) setVal(30, pb.card);                                  // AE: QUẸT THẺ
            if (pb.installment > 0) setVal(32, pb.installment);                    // AG: TRẢ GÓP
            if (pb.installment_fee > 0) setVal(33, pb.installment_fee);            // AH: PHÍ TRẢ GÓP

            setFormulaIfEmpty(34, `=AG${rn}-AH${rn}`);                             // AI: Thực nhận TG
            setFormulaIfEmpty(35, `=Y${rn}-Z${rn}-AA${rn}-AI${rn}-AE${rn}-AB${rn}-AC${rn}-AD${rn}`); // AJ: KHÁCH NỢ
            setFormulaIfEmpty(37, `=Z${rn}+AA${rn}+AB${rn}+AC${rn}+AD${rn}+AE${rn}+AI${rn}`);        // AL: THỰC THU SAU CP
            setFormulaIfEmpty(39, `=AL${rn}-AM${rn}`);                             // AN: TỔNG THỰC THU
            const defaultNote = record.approved_by_name
                ? `Đã duyệt bởi ${record.approved_by_name}`
                : (record.approval_status === 'APPROVED' ? 'Đã duyệt' : 'Realtime (Chờ duyệt)');
            setVal(40, record.sales_note || defaultNote); // AO: Ghi chú
            setFormulaIfEmpty(41, `=Y${rn}-AJ${rn}-AN${rn}`);                      // AP: Chênh lệch

            const amounts = new Map();
            for (const item of splits) {
                const col = staffColMap.get(normalizeStaffName(item.name));
                if (col === undefined) throw Error('Thiếu cột phân bổ');
                amounts.set(col, (amounts.get(col) || 0) + item.amount);
            }
            for (const [col, amount] of amounts) setVal(col, amount);

            await sheet.saveUpdatedCells();
            return { synced: true, rowNumber: rn, sheetTitle: sheet.title, splits };
        };
        const result = await enqueue(spreadsheetId, () => pool ? withSalesSyncLock(pool, spreadsheetId, record, write) : write(record));
        if (result.synced) refreshAfterWrite(spreadsheetId);
        return result;
    }

    async function clearSyncedRow(spreadsheetId, rowNumber, expected = null) {
        const rn = Number(rowNumber || 0);
        if (!spreadsheetId || rn < FIRST_DATA_ROW_INDEX + 1) return { cleared: false };
        const doc = await getDocById(spreadsheetId);
        if (!doc) return { cleared: false };

        return enqueue(spreadsheetId, async () => {
            await doc.loadInfo();
            const sheet = doc.sheetsByTitle[BOT_DETAIL_SHEET_TITLE] || doc.sheetsByTitle[DETAIL_SHEET_TITLE];
            if (!sheet || rn > sheet.rowCount) return { cleared: false };
            const targetRow = rn - 1;
            const endCol = sheet.columnCount;
            await sheet.loadCells({ startRowIndex: targetRow, endRowIndex: targetRow + 1, startColumnIndex: 0, endColumnIndex: endCol });
            if (expected) {
                const owner = sheet.getCell(targetRow, 0).note?.split('\n').find(s => s.startsWith('sales-record:'));
                if (owner && owner !== 'sales-record:' + expected.id) return { cleared: false, mismatch: true };
                const name = String(sheet.getCell(targetRow, 2).value || '').trim();
                const digits = value => String(value || '').replace(/\D/g, '').replace(/^0+/, '');
                const phone = digits(sheet.getCell(targetRow, 3).value);
                if (!name || name !== String(expected.customer_name || '').trim() ||
                    !phone || phone !== digits(expected.phone)) return { cleared: false, mismatch: true };
            }
            for (let c = 0; c < endCol; c++) {
                const cell = sheet.getCell(targetRow, c);
                if (c === 0 && cell.note) cell.note = cell.note.split('\n').filter(s => !s.startsWith('sales-record:')).join('\n');
                if (!cell.formula) cell.value = null;
            }
            await sheet.saveUpdatedCells();
            refreshAfterWrite(spreadsheetId);
            return { cleared: true, rowNumber: rn };
        });
    }

    return { syncApprovedRecord, clearSyncedRow, initTemplate };
}
