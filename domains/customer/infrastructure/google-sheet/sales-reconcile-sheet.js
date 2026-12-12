/**
 * Đọc dữ liệu 2 tab (`DT TỰ ĐỘNG (BOT)` và `DT chi tiết ngày`), đối soát chênh lệch
 * và ghi tab `ĐỐI SOÁT CHÊNH LỆCH (BOT)` dùng CÔNG THỨC ĐỘNG trên Google Sheet:
 *   1. Bảng TỔNG HỢP & ĐỐI SOÁT THEO NGÀY (100% công thức SUM/SUMIFS/COUNTIFS/IF,
 *      ưu tiên ngày gần nhất ở phía trên: Hôm nay → mùng 1, sau đó các ngày còn lại).
 *   2. Bảng CHI TIẾT TỪNG KHÁCH HÀNG (xếp từ ngày gần nhất ở phía trên, công thức =F-G).
 */

import {
    RECONCILE_STATUS,
    reconcileSalesRows
} from '../../domain/sales-reconcile.js';
import {
    BOT_DETAIL_SHEET_TITLE,
    DETAIL_SHEET_TITLE
} from './sales-sheet-template.js';

export const BOT_RECONCILE_SHEET_TITLE = 'ĐỐI SOÁT CHÊNH LỆCH (BOT)';

const BG_HEADER = { red: 0.85, green: 0.92, blue: 0.98 };
const BG_TOTAL = { red: 0.93, green: 0.95, blue: 1 };
const BG_OK = { red: 0.91, green: 0.97, blue: 0.91 };
const BG_WARN = { red: 1, green: 0.96, blue: 0.84 };
const BG_ERR = { red: 0.99, green: 0.9, blue: 0.9 };
const VND_FMT = { type: 'NUMBER', pattern: '#,##0' };
const DATE_FMT = { type: 'DATE', pattern: 'dd/MM/yyyy' };

const getFormulaSep = doc => (String(doc?.locale || '').toLowerCase().startsWith('en') ? ',' : ';');

function parseMoneyCell(cell) {
    if (!cell) return 0;
    if (typeof cell.value === 'number' && Number.isFinite(cell.value)) return Math.round(cell.value);
    const cleaned = String(cell.formattedValue ?? cell.value ?? '').replace(/[^\d-]/g, '');
    const n = Number(cleaned);
    return Number.isFinite(n) ? Math.round(n) : 0;
}

function cellText(cell) {
    return String(cell?.formattedValue ?? cell?.value ?? '').trim();
}

async function readSalesDetailTab(sheet) {
    const maxRows = Math.min(sheet.rowCount, 400);
    const maxCols = Math.min(sheet.columnCount, 42);
    await sheet.loadCells({ startRowIndex: 2, endRowIndex: maxRows, startColumnIndex: 0, endColumnIndex: maxCols });

    let phoneCol = 3;
    for (let c = 0; c < Math.min(10, maxCols); c++) {
        const hdr = cellText(sheet.getCell(2, c)).toLowerCase();
        if (hdr.includes('sđt') || hdr.includes('sdt') || hdr.includes('điện thoại')) {
            phoneCol = c;
            break;
        }
    }

    const rows = [];
    for (let r = 4; r < maxRows; r++) {
        const dateStr = cellText(sheet.getCell(r, 0));
        const name = cellText(sheet.getCell(r, 2));
        if (!dateStr && !name) continue;
        if (dateStr.toLowerCase() === 'x' || name.toLowerCase() === 'x') continue;
        if (!/\d/.test(dateStr)) continue;

        const bill = parseMoneyCell(sheet.getCell(r, 24)) || parseMoneyCell(sheet.getCell(r, 17)) || parseMoneyCell(sheet.getCell(r, 16));
        const paidDirect = parseMoneyCell(sheet.getCell(r, 39)) || parseMoneyCell(sheet.getCell(r, 37));
        const paidFallback = parseMoneyCell(sheet.getCell(r, 25)) + parseMoneyCell(sheet.getCell(r, 26))
            + parseMoneyCell(sheet.getCell(r, 27)) + parseMoneyCell(sheet.getCell(r, 30)) + parseMoneyCell(sheet.getCell(r, 34));
        const paid = paidDirect > 0 ? paidDirect : paidFallback;
        const debt = parseMoneyCell(sheet.getCell(r, 35));

        rows.push({
            rowNumber: r + 1,
            date: dateStr,
            customerName: name,
            phone: cellText(sheet.getCell(r, phoneCol)),
            service: cellText(sheet.getCell(r, 9)),
            bill,
            paid,
            debt
        });
    }
    return rows;
}

function statusLabel(status) {
    if (status === RECONCILE_STATUS.MATCHED) return '✅ Khớp';
    if (status === RECONCILE_STATUS.DIFF_AMOUNT) return '⚠️ Lệch tiền';
    if (status === RECONCILE_STATUS.DIFF_DATE) return '🕒 Lệch ngày';
    if (status === RECONCILE_STATUS.ONLY_BOT) return '❌ KT chưa nhập';
    return '❌ NV chưa nộp';
}

function statusBg(status) {
    if (status === RECONCILE_STATUS.MATCHED) return BG_OK;
    if (status === RECONCILE_STATUS.DIFF_AMOUNT || status === RECONCILE_STATUS.DIFF_DATE) return BG_WARN;
    return BG_ERR;
}

function styleCell(cell, { value, formula, bold = false, fontSize, bg, fmt } = {}) {
    if (value !== undefined) cell.value = value;
    if (formula !== undefined) cell.formula = formula;
    if (bold || fontSize) cell.textFormat = { ...(bold ? { bold: true } : {}), ...(fontSize ? { fontSize } : {}) };
    if (bg) cell.backgroundColor = bg;
    if (fmt) cell.numberFormat = fmt;
}

/** Sắp xếp các ngày trong tháng: từ ngày hôm nay giảm dần về mùng 1 ở trên cùng, sau đó các ngày còn lại. */
function buildOrderedMonthDays(year, month, todayDay) {
    const daysInMonth = new Date(year, month, 0).getDate();
    const cap = Math.min(Math.max(1, todayDay), daysInMonth);
    const ordered = [];
    for (let d = cap; d >= 1; d--) ordered.push(d);
    for (let d = cap + 1; d <= daysInMonth; d++) ordered.push(d);
    return ordered;
}

export function createSalesReconcileSheet({ getDocById }) {
    async function runReconciliation(spreadsheetId, {
        sourceTab = DETAIL_SHEET_TITLE,
        botTab = BOT_DETAIL_SHEET_TITLE,
        minDiffVnd = 0
    } = {}) {
        if (!spreadsheetId) throw new Error('Nhóm chưa gắn Google Sheet Doanh số.');
        const doc = await getDocById(spreadsheetId);
        if (!doc) throw new Error('Không mở được Google Sheet Doanh số.');
        await doc.loadInfo();

        const botSheet = doc.sheetsByTitle[botTab];
        const acctSheet = doc.sheetsByTitle[sourceTab];
        if (!botSheet) throw new Error(`Không tìm thấy tab "${botTab}" trên Google Sheet.`);
        if (!acctSheet) throw new Error(`Không tìm thấy tab "${sourceTab}" trên Google Sheet.`);

        const botRows = await readSalesDetailTab(botSheet);
        const acctRows = await readSalesDetailTab(acctSheet);
        const report = reconcileSalesRows(botRows, acctRows, { minDiffVnd: Number(minDiffVnd) || 0 });

        const sep = getFormulaSep(doc);
        const vnNow = new Date(Date.now() + 7 * 3600 * 1000);
        const year = vnNow.getUTCFullYear();
        const month = vnNow.getUTCMonth() + 1;
        const todayDay = vnNow.getUTCDate();
        const tsStr = `${String(vnNow.getUTCHours()).padStart(2, '0')}:${String(vnNow.getUTCMinutes()).padStart(2, '0')} `
            + `${String(todayDay).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;

        const orderedDays = buildOrderedMonthDays(year, month, todayDay);
        const dayStartRow = 5; // Hàng 6 (1-indexed) là dòng đầu tiên của ngày gần nhất
        const dayEndRow = dayStartRow + orderedDays.length - 1;
        const detailTitleRow = dayEndRow + 3;
        const detailHeaderRow = detailTitleRow + 1;
        const detailStartRow = detailHeaderRow + 1;
        const neededRows = Math.max(60, detailStartRow + report.items.length + 5);

        let outSheet = doc.sheetsByTitle[BOT_RECONCILE_SHEET_TITLE];
        if (!outSheet) {
            outSheet = await doc.addSheet({ title: BOT_RECONCILE_SHEET_TITLE, gridProperties: { rowCount: neededRows, columnCount: 12 } });
        } else if (outSheet.rowCount < neededRows || outSheet.columnCount < 11) {
            await outSheet.resize({ rowCount: Math.max(outSheet.rowCount, neededRows), columnCount: Math.max(outSheet.columnCount, 12) });
        }

        await outSheet.clear();
        const loadEnd = Math.min(outSheet.rowCount, detailStartRow + report.items.length + 2);
        await outSheet.loadCells({ startRowIndex: 0, endRowIndex: loadEnd, startColumnIndex: 0, endColumnIndex: 11 });

        const bRef = `'${botTab}'`;
        const aRef = `'${sourceTab}'`;
        const dFirstNum = dayStartRow + 1;
        const dLastNum = dayEndRow + 1;

        styleCell(outSheet.getCell(0, 0), {
            value: `ĐỐI SOÁT CHÊNH LỆCH THEO NGÀY (CÔNG THỨC ĐỘNG: ${botTab} ↔ ${sourceTab}) — Cập nhật ${tsStr}`,
            bold: true, fontSize: 12
        });

        // Header Bảng 1 (Hàng 3, index 2): Tổng hợp & Đối soát theo ngày
        styleCell(outSheet.getCell(2, 0), { value: '1. ĐỐI SOÁT TỔNG & THEO NGÀY (ƯU TIÊN NGÀY GẦN NHẤT Ở TRÊN CÙNG)', bold: true, fontSize: 11 });
        const dayHeaders = [
            'Ngày', 'Số đơn Xét duyệt (Tele)', 'Tổng Xét duyệt (Tele)',
            'Số đơn Doanh số (KT)', 'Tổng Doanh số (KT)',
            'Chênh lệch (Tele - KT)', 'Lệch số đơn', 'Trạng thái đối soát'
        ];
        dayHeaders.forEach((h, c) => styleCell(outSheet.getCell(3, c), { value: h, bold: true, bg: BG_HEADER }));

        // Dòng TỔNG CẢ THÁNG (Hàng 5, index 4) — 100% công thức SUM
        styleCell(outSheet.getCell(4, 0), { value: `TỔNG THÁNG ${String(month).padStart(2, '0')}/${year}`, bold: true, bg: BG_TOTAL });
        styleCell(outSheet.getCell(4, 1), { formula: `=SUM(B${dFirstNum}:B${dLastNum})`, bold: true, bg: BG_TOTAL });
        styleCell(outSheet.getCell(4, 2), { formula: `=SUM(C${dFirstNum}:C${dLastNum})`, bold: true, bg: BG_TOTAL, fmt: VND_FMT });
        styleCell(outSheet.getCell(4, 3), { formula: `=SUM(D${dFirstNum}:D${dLastNum})`, bold: true, bg: BG_TOTAL });
        styleCell(outSheet.getCell(4, 4), { formula: `=SUM(E${dFirstNum}:E${dLastNum})`, bold: true, bg: BG_TOTAL, fmt: VND_FMT });
        styleCell(outSheet.getCell(4, 5), { formula: '=C5-E5', bold: true, bg: BG_TOTAL, fmt: VND_FMT });
        styleCell(outSheet.getCell(4, 6), { formula: '=B5-D5', bold: true, bg: BG_TOTAL });
        styleCell(outSheet.getCell(4, 7), {
            formula: `=IF(AND(F5=0${sep}G5=0)${sep}"✅ KHỚP 100%"${sep}"⚠️ LỆCH "&TEXT(ABS(F5)${sep}"#,##0")&"đ")`,
            bold: true, bg: BG_TOTAL
        });

        // Từng ngày theo thứ tự Hôm nay → mùng 1 → các ngày còn lại (100% công thức động)
        orderedDays.forEach((day, idx) => {
            const r = dayStartRow + idx;
            const rn = r + 1;
            const dateFormula = `=DATE(${year}${sep}${month}${sep}${day})`;
            const textDateExpr = `TEXT($A${rn}${sep}"dd/mm/yyyy")`;

            styleCell(outSheet.getCell(r, 0), { formula: dateFormula, bold: day === todayDay, fmt: DATE_FMT });
            styleCell(outSheet.getCell(r, 1), {
                formula: `=COUNTIFS(${bRef}!$A$5:$A$500${sep}$A${rn})`
            });
            styleCell(outSheet.getCell(r, 2), {
                formula: `=SUMIFS(${bRef}!$AN$5:$AN$500${sep}${bRef}!$A$5:$A$500${sep}$A${rn})`,
                fmt: VND_FMT
            });
            styleCell(outSheet.getCell(r, 3), {
                formula: `=COUNTIFS(${aRef}!$A$5:$A$500${sep}$A${rn})`
            });
            styleCell(outSheet.getCell(r, 4), {
                formula: `=SUMIFS(${aRef}!$AL$5:$AL$500${sep}${aRef}!$A$5:$A$500${sep}$A${rn})`,
                fmt: VND_FMT
            });
            styleCell(outSheet.getCell(r, 5), { formula: `=C${rn}-E${rn}`, bold: true, fmt: VND_FMT });
            styleCell(outSheet.getCell(r, 6), { formula: `=B${rn}-D${rn}` });
            styleCell(outSheet.getCell(r, 7), {
                formula: `=IF(AND(B${rn}=0${sep}D${rn}=0)${sep}"— Chưa phát sinh"${sep}IF(AND(F${rn}=0${sep}G${rn}=0)${sep}"✅ Khớp"${sep}IF(F${rn}=0${sep}"⚠️ Lệch số đơn"${sep}IF(F${rn}>0${sep}"⚠️ Tele cao hơn KT"${sep}"⚠️ KT cao hơn Tele"))))`
            });
        });

        // Bảng 2: Chi tiết đối soát từng khách hàng (ưu tiên ngày gần nhất ở trên)
        styleCell(outSheet.getCell(detailTitleRow, 0), { value: '2. CHI TIẾT ĐỐI SOÁT TỪNG KHÁCH HÀNG (NGÀY GẦN NHẤT Ở TRÊN CÙNG)', bold: true, fontSize: 11 });
        const detailHeaders = [
            'Trạng thái', 'Ngày', 'Khách hàng', 'SĐT', 'Dịch vụ',
            'Thực thu (Tele)', 'Thực thu (KT)', 'Chênh lệch (=F-G)', 'Dòng Bot', 'Dòng KT', 'Ghi chú đối soát'
        ];
        detailHeaders.forEach((h, c) => styleCell(outSheet.getCell(detailHeaderRow, c), { value: h, bold: true, bg: BG_HEADER }));

        report.items.forEach((item, idx) => {
            const r = detailStartRow + idx;
            const rn = r + 1;
            const bg = statusBg(item.status);
            styleCell(outSheet.getCell(r, 0), { value: statusLabel(item.status), bold: true, bg });
            styleCell(outSheet.getCell(r, 1), { value: item.date, bg });
            styleCell(outSheet.getCell(r, 2), { value: item.customerName, bg });
            styleCell(outSheet.getCell(r, 3), { value: item.phone, bg });
            styleCell(outSheet.getCell(r, 4), { value: item.service, bg });
            styleCell(outSheet.getCell(r, 5), { value: item.botPaid, bg, fmt: VND_FMT });
            styleCell(outSheet.getCell(r, 6), { value: item.acctPaid, bg, fmt: VND_FMT });
            styleCell(outSheet.getCell(r, 7), { formula: `=F${rn}-G${rn}`, bold: item.diffPaid !== 0, bg, fmt: VND_FMT });
            styleCell(outSheet.getCell(r, 8), { value: item.botRow || '', bg });
            styleCell(outSheet.getCell(r, 9), { value: item.acctRow || '', bg });
            styleCell(outSheet.getCell(r, 10), { value: item.note, bg });
        });

        await outSheet.saveUpdatedCells();
        return { report, sheetTitle: BOT_RECONCILE_SHEET_TITLE, sourceTab, botTab, updatedAt: tsStr };
    }

    return { runReconciliation };
}
