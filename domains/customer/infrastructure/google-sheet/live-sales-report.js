import { readApprovedSales } from '../postgres/live-sales-report.js';
import { parsePaymentBreakdown, resolveTourType } from '../../domain/sales-rules.js';

export const liveTitle = 'TỔNG HỢP DS (BOT)';

export function dailyRows(records, period) {
    const [year, month] = period.split('-').map(Number);
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const result = Array.from({ length: days }, () => Array(13).fill(0));
    const seen = new Set();
    for (const r of records) {
        if (seen.has(r.id)) continue;
        seen.add(r.id);
        const paid = Number(r.paid_amount);
        const pb = parsePaymentBreakdown(r.payment_breakdown, paid);
        const tour = resolveTourType(r.tour_type, r.customer_type);
        const values = [
            Number(r.bill_amount), paid, tour === 'KM' ? paid : 0, tour === 'KC' ? paid : 0,
            Number(r.debt_amount), pb.cash, pb.transfer_personal, pb.transfer_company, pb.card,
            pb.installment - pb.installment_fee, Number(tour === 'KM'), Number(tour === 'KC'), Number(tour === 'FAIL')
        ];
        values.forEach((v, i) => {
            if (!Number.isFinite(v)) throw Error('Số tiền không hợp lệ');
            result[r.day - 1][i] += v;
        });
    }
    return result;
}

export async function refreshLiveSales(pool, getDocById) {
    const period = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7);
    const { id, records } = await readApprovedSales(pool, period);
    if (!id) throw Error('Chưa liên kết bảng doanh thu Meditech');
    const doc = await getDocById(id);
    await doc.loadInfo();
    const sheet = doc.sheetsByTitle[liveTitle];
    if (!sheet || sheet.sheetId !== 102428063) throw Error('Không đúng tab tổng hợp Meditech');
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
    if (!totals.every((v,i) => matches(values?.[39]?.[i+1], v)) ||
        ![1,0,2,3,4].every((j,i) => matches(values?.[0]?.[i], totals[j])) ||
        !matches(values?.[3]?.[3], records.length) ||
        !matches(values?.[7]?.[5], totals.slice(5,10).reduce((a,b) => a+b,0))) {
        throw Error('Tổng tháng trên Sheet không khớp phiếu đã duyệt');
    }
    console.log('[Sales summary] ' + JSON.stringify({
        period, verifiedAt: new Date().toISOString(), changed, approved: records.length,
        bill: totals[0], paid: totals[1], debt: totals[4],
        paymentDifference: totals[1] - values[7][5],
        balanceDifference: totals[0] - totals[1] - totals[4]
    }));
}
