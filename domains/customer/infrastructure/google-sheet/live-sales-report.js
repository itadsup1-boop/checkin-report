import { listActiveSalesSheetIds, readApprovedSales, withReportLock } from '../postgres/live-sales-report.js';
import { normalizeStaffName, staffPlan, parsePaymentBreakdown, resolveTourType } from '../../domain/sales-rules.js';
export { staffPlan };
import { BOT_DETAIL_SHEET_TITLE, STAFF_START_COL, colIndexToLetter as letter } from './sales-sheet-template.js';
import { BOT_STAFF_SHEET_TITLE } from './sales-sheet-purpose-tabs.js';

export const liveTitle = 'TỔNG HỢP DS (BOT)';

export function dailyRows(records, period) {
    const [year, month] = period.split('-').map(Number);
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const result = Array.from({ length: days }, () => Array(13).fill(0));
    const seen = new Set();
    // Đếm đầu khách duy nhất theo SĐT (5 số cuối) hoặc tên khách mỗi ngày — không đếm theo số phiếu nhân viên báo cáo
    const dailyCustomers = Array.from({ length: days }, () => new Map());
    for (const r of records) {
        if (seen.has(r.id)) continue;
        seen.add(r.id);
        const rawPaid = Number(r.paid_amount);
        const pb = parsePaymentBreakdown(r.payment_breakdown, rawPaid);
        const paid = Math.max(0, rawPaid - (pb.vat_amount || 0));
        const tour = r.is_returning_by_phone
            ? 'KC'
            : resolveTourType(r.tour_type, r.customer_type);
        const moneyValues = [
            Number(r.bill_amount), paid, tour === 'KM' ? paid : 0, tour === 'KC' ? paid : 0,
            Number(r.debt_amount), pb.cash, pb.transfer_personal, pb.transfer_company, pb.card,
            pb.installment - pb.installment_fee
        ];
        moneyValues.forEach((v, i) => {
            if (!Number.isFinite(v)) throw Error('Số tiền không hợp lệ');
            result[r.day - 1][i] += v;
        });

        const digits = String(r.phone || '').replace(/\D/g, '');
        const custKey = digits.length >= 5
            ? `p:${digits.slice(-5)}`
            : (String(r.customer_name || '').toLowerCase().replace(/\s+/g, ' ').trim() || `id:${r.id}`);
        const dayMap = dailyCustomers[r.day - 1];
        const prevTour = dayMap.get(custKey);
        if (!prevTour || (prevTour !== 'KC' && tour === 'KC')) {
            dayMap.set(custKey, tour);
        }
    }
    dailyCustomers.forEach((dayMap, dayIdx) => {
        for (const tour of dayMap.values()) {
            if (tour === 'KM') result[dayIdx][10] += 1;
            else if (tour === 'KC') result[dayIdx][11] += 1;
            else if (tour === 'FAIL') result[dayIdx][12] += 1;
        }
    });
    return result;
}

export async function refreshLiveSales(pool, getDocById, requestedId) {
    const period = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7);
    const sheetIds = requestedId ? [requestedId] : await listActiveSalesSheetIds(pool);
    if (!sheetIds.length) return [];
    const results = [];
    for (const id of sheetIds) {
        try {
            const res = await withReportLock(pool, id, period, records => updateReports(getDocById, id, records, period));
            results.push({ id, ok: true, res });
        } catch (err) {
            console.error(`[Sales summary] Lỗi cập nhật sheet ${id}:`, err?.message || err);
            if (requestedId) throw err;
            results.push({ id, ok: false, error: err?.message || String(err) });
        }
    }
    return results;
}

async function updateReports(getDocById, id, records, period) {
    const doc = await getDocById(id);
    await doc.loadInfo();
    const sheet = doc.sheetsByTitle[liveTitle];
    if (!sheet) throw Error('Không tìm thấy tab tổng hợp: ' + liveTitle);
    const rows = dailyRows(records, period);
    const last = rows.length + 44;
    await sheet.loadCells('A1:O' + last);
    const cell = (r,c) => sheet.getCell(r-1,c);
    const month = period.slice(5) + '/' + period.slice(0,4);
    if (!String(cell(1,0).value).includes(month) || cell(44,0).value !== 'TỔNG THÁNG' ||
        cell(43,2).value !== 'DS Tổng (Thực thu)' ||
        rows.some((_,i) => cell(i+45,0).value !== String(i+1).padStart(2,'0') + '/' + month)) {
        throw Error('Kỳ hoặc bố cục báo cáo thay đổi, không ghi đè');
    }
    // Mỗi ngày lấy số đã duyệt trực tiếp từ phần mềm. Không dựa vào vị trí dòng trên tab chi tiết.
    let changed = false;
    rows.forEach((values,i) => values.forEach((value,j) => {
        const target = cell(i+45,j+1);
        if (target.formula || target.value !== value) {
            target.value = value;
            changed = true;
        }
    }));
    const formula = (r,c,f) => {
        const target = cell(r,c);
        if (target.formula !== f) {
            target.formula = f;
            changed = true;
        }
    };
    [...'BCDEFGHIJKLMN'].forEach((col,i) => formula(44,i+1,'=SUM('+col+'45:'+col+last+')'));
    [...'CBDEF'].forEach((col,i) => formula(5,i,'='+col+'44'));
    [...'LMN'].forEach((col,i) => formula(8,i,'='+col+'44'));
    [...'GHIJK'].forEach((col,i) => formula(12,i,'='+col+'44'));
    formula(12,5,'=SUM(A12:E12)');
    const note = 'Tổng theo hình thức thanh toán. Chênh với thực thu đã duyệt (A5) khi chi tiết thanh toán không khớp.';
    if (!cell(12,5).note) {
        cell(12,5).note = note;
        changed = true;
    }
    if (changed) await sheet.saveUpdatedCells();
    // Đọc lại kết quả công thức từ Google, không dựa vào giá trị lưu tạm trong tiến trình.
    const values = await sheet.getCellsInRange('A5:N44', { valueRenderOption: 'UNFORMATTED_VALUE' });
    const totals = rows.reduce((a, row) => a.map((v, i) => v + row[i]), Array(13).fill(0));
    const matches = (a, b) => typeof a === 'number' && Math.abs(a - b) < 0.01;
    const uniqueHeadCount = totals[10] + totals[11] + totals[12];
    if (!totals.every((v,i) => matches(values?.[39]?.[i+1], v)) ||
        ![1,0,2,3,4].every((j,i) => matches(values?.[0]?.[i], totals[j])) ||
        !matches(values?.[3]?.[3], uniqueHeadCount) ||
        !matches(values?.[7]?.[5], totals.slice(5,10).reduce((a,b) => a+b,0))) {
        throw Error('Tổng tháng trên Sheet không khớp phiếu đã duyệt');
    }
    const staff = await refreshStaff(doc, records, rows.length, month);
    console.log('[Sales summary] ' + JSON.stringify({
        staff,
        period, verifiedAt: new Date().toISOString(), changed, approved: records.length,
        bill: totals[0], paid: totals[1], debt: totals[4],
        paymentDifference: totals[1] - values[7][5],
        balanceDifference: totals[0] - totals[1] - totals[4]
    }));
}


async function refreshStaff(doc, records, days, month) {
    const detail = doc.sheetsByTitle[BOT_DETAIL_SHEET_TITLE];
    const staff = doc.sheetsByTitle[BOT_STAFF_SHEET_TITLE];
    if (!detail || !staff) throw Error('Thiếu tab chi tiết hoặc tab nhân viên');
    const start = STAFF_START_COL;
    const end = days + 5;
    const last = Math.max(5, ...records.map(r => Number(r.sales_sheet_row_number)));
    if (!Number.isInteger(last) || last > detail.rowCount) throw Error('Sai phạm vi chi tiết');
    await detail.loadCells('A1:' + letter(detail.columnCount - 1) + last);
    await staff.loadCells('A1:' + letter(staff.columnCount - 1) + end);
    const cell = (row, col) => staff.getCell(row - 1, col);
    const date = day => String(day).padStart(2, '0') + '/' + month;
    if (cell(4, 0).value !== 'TỔNG THÁNG' || cell(3, 1).value !== 'TỔNG NGÀY' ||
        !String(cell(1, 0).value).includes(month) ||
        Array.from({ length: days }, (_, i) => cell(i + 6, 0).formattedValue !== date(i + 1)).some(Boolean)) {
        throw Error('Kỳ hoặc bố cục nhân viên thay đổi');
    }
    const headers = [];
    for (let c = start; c < detail.columnCount; c++) {
        const value = detail.getCell(2, c).formattedValue?.trim();
        if (value) headers[c - start] = value;
    }
    const plan = staffPlan(Array.from(headers), records, days);
    const { names, byRow, byDay, allocated, difference, exceptions } = plan;
    if (!names.length) throw Error('Thiếu tên nhân sự');
    const same = (a, b) => !!a && String(a).trim() === String(b || '').trim();
    for (const r of records) {
        const row = Number(r.sales_sheet_row_number) - 1;
        const a = detail.getCell(row, 0);
        const markers = (a.note || '').split('\n').filter(x => x.startsWith('sales-record:'));
        if (a.formattedValue !== date(r.day) || (markers.length
            ? markers.length !== 1 || markers[0] !== 'sales-record:' + r.id
            : !same(r.customer_name, detail.getCell(row, 2).formattedValue) || !same(r.phone, detail.getCell(row, 3).formattedValue))) {
            throw Error('Không khớp định danh dòng chi tiết ' + (row + 1));
        }
    }
    for (let c = 2; c < staff.columnCount; c++) {
        const h = cell(3, c);
        if (h.formattedValue && normalizeStaffName(h.formattedValue) !== normalizeStaffName(headers[c - 2])) throw Error('Cột nhân viên đã đổi');
        if (!h.formula && !h.formattedValue) {
            for (let row = 4; row <= end; row++) {
                const existing = cell(row, c);
                const col = letter(c);
                if (row === 5 && existing.formula === '=IF(' + col + '3="";"";IFERROR(' + col + '4/$B$4;0))') continue;
                if (row >= 6 && existing.formula?.startsWith('=IF(' + col + '$3="";"";SUMIFS(') &&
                    existing.formula.includes(BOT_DETAIL_SHEET_TITLE)) continue;
                if (existing.formula || existing.value != null) throw Error('Cột trống có dữ liệu khác');
            }
        }
    }
    for (const [tab, width, height] of [[detail, start + names.length, last], [staff, names.length + 2, end]]) {
        if (width > tab.columnCount) {
            await tab.resize({ rowCount: tab.rowCount, columnCount: width });
            await tab.loadCells('A1:' + letter(width - 1) + height);
        }
    }
    let dirty = false;
    function formula(target, value) {
        if (target.formula === value) return;
        target.formula = value;
        dirty = true;
    }
    function amount(target, value) {
        if (target.formula) throw Error('Dòng chia doanh thu có công thức riêng');
        if (target.value === value || (!value && target.value == null)) return;
        target.value = value || null;
        dirty = true;
    }
    const totals = names.map(() => 0);
    const daily = byDay.map(day => names.map((_, i) => day.reduce((v, rn) => v + (byRow.get(rn).get(i) || 0), 0)));
    names.forEach((name, i) => {
        const c = start + i;
        if (i >= headers.length) {
            detail.getCell(2, c).value = name;
            dirty = true;
        }
        for (const [rn, split] of byRow) amount(detail.getCell(rn - 1, c), split.get(i) || 0);
        formula(detail.getCell(3, c), "='" + BOT_STAFF_SHEET_TITLE + "'!" + letter(i + 2) + '4');
    });
    const detailChanged = dirty;
    if (dirty) await detail.saveUpdatedCells();
    dirty = false;
    const ref = "'" + BOT_DETAIL_SHEET_TITLE + "'!";
    const right = letter(names.length + 1);
    formula(cell(4, 1), '=SUM(B6:B' + end + ')');
    names.forEach((_, i) => {
        const c = i + 2, col = letter(c), source = ref + letter(start + i);
        formula(cell(3, c), '=' + source + '3');
        formula(cell(4, c), '=SUM(' + col + '6:' + col + end + ')');
        formula(cell(5, c), '=IFERROR(' + col + '4/$B$4;0)');
        byDay.forEach((day, j) => {
            totals[i] += daily[j][i];
            formula(cell(j + 6, c), day.length ? '=SUM(' + day.map(rn => source + rn).join(';') + ')' : '=0');
        });
    });
    byDay.forEach((_, j) => formula(cell(j + 6, 1), '=SUM(C' + (j + 6) + ':' + right + (j + 6) + ')'));
    if (dirty) await staff.saveUpdatedCells();
    const data = await staff.getCellsInRange('A3:' + right + end, { valueRenderOption: 'UNFORMATTED_VALUE' });
    const check = (line, expected) => expected.every((v, i) => line?.[i + 2] === v) &&
        line?.[1] === expected.reduce((a, b) => a + b, 0);
    if (data?.[1]?.[1] !== allocated || !check(data[1], totals) ||
        names.some((v, i) => data[0][i + 2] !== v) || daily.some((values, j) => !check(data[j + 3], values))) {
        throw Error('Kết quả theo ngày hoặc nhân sự không khớp phân bổ');
    }
    const serviceReport = await refreshServiceMatrix(staff, plan);
    return { changed: detailChanged || dirty || serviceReport.changed, columns: names.length, allocated, difference, exceptions, serviceReport };
}

async function refreshServiceMatrix(sheet, { names, services, allocated }) {
    const title = 'DỊCH VỤ THEO NHÂN VIÊN';
    const right = letter(names.length + 1);
    const rows = [...services.values()].sort((a, b) => a.label.localeCompare(b.label, 'vi'));
    const end = 40 + rows.length;
    if (end > sheet.rowCount) await sheet.resize({ rowCount: end, columnCount: sheet.columnCount });
    await sheet.loadCells('A39:' + right + sheet.rowCount);
    const cell = (r, c) => sheet.getCell(r - 1, c);
    const prior = cell(39, 0).value === title && cell(39, 0).note?.match(/^staff-services:(\d+)$/);
    const oldEnd = prior ? Number(prior[1]) : 38;
    for (let r = oldEnd + 1; r <= end; r++) {
        for (let c = 0; c < names.length + 2; c++) {
            if (cell(r, c).value != null || cell(r, c).formula) throw Error('Có dữ liệu khác dưới bảng nhân viên');
        }
    }
    let changed = false;
    function put(r, c, v, isFormula = false) {
        const target = cell(r, c);
        if (isFormula ? target.formula === v : !target.formula && (target.value ?? null) === v) return;
        if (isFormula) target.formula = v;
        else target.value = v;
        if (r <= 40) {
            target.textFormat = { bold: true };
            target.backgroundColor = { red: 0.80, green: 0.94, blue: 0.97 };
        }
        if (r > 39 && c > 0) target.numberFormat = { type: 'NUMBER', pattern: '#,##0' };
        changed = true;
    }
    put(39, 0, title);
    if (oldEnd !== end) {
        cell(39, 0).note = 'staff-services:' + end;
        changed = true;
    }
    put(39, 1, 'TỔNG');
    put(40, 0, 'TỔNG PHÂN BỔ');
    names.forEach((_, i) => put(39, i + 2, '=' + letter(i + 2) + '3', true));
    for (let c = 1; c < names.length + 2; c++) {
        put(40, c, rows.length ? '=SUM(' + letter(c) + '41:' + letter(c) + end + ')' : '=0', true);
    }
    rows.forEach(({ label, sums }, j) => {
        const r = j + 41;
        put(r, 0, label);
        put(r, 1, '=SUM(C' + r + ':' + right + r + ')', true);
        names.forEach((_, i) => put(r, i + 2, sums.get(i) || null));
    });
    for (let r = end + 1; r <= oldEnd; r++) {
        for (let c = 0; c < names.length + 2; c++) put(r, c, null);
    }
    if (changed) await sheet.saveUpdatedCells();
    const data = await sheet.getCellsInRange('A39:' + right + end, { valueRenderOption: 'UNFORMATTED_VALUE' });
    if (data[1]?.[1] !== allocated || names.some((n, i) => data[0]?.[i + 2] !== n ||
        data[1]?.[i + 2] !== rows.reduce((t, row) => t + (row.sums.get(i) || 0), 0)) ||
        rows.some(({ label, sums }, j) => data[j + 2]?.[0] !== label ||
            data[j + 2]?.[1] !== [...sums.values()].reduce((a,b) => a+b, 0) ||
            names.some((_, i) => Number(data[j + 2]?.[i + 2] ?? 0) !== (sums.get(i) || 0)))) {
        throw Error('Bảng dịch vụ không khớp phân bổ');
    }
    const unresolved = services.get('chưa tách dịch vụ');
    return { changed, count: rows.length, unresolved: unresolved ? [...unresolved.sums.values()].reduce((a,b) => a+b, 0) : 0 };
}
