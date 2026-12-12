import { readLiveSales } from '../postgres/live-sales-report.js';

export const liveTitle = 'DOANH THU ĐÃ DUYỆT (BOT)';
const marker = 'KPI • Tổng hợp phiếu đã duyệt';
const keys = ['total','bill','paid','debt','mismatch','missing'];
export function dailyRows(records) {
    const [month, year] = records[0].period.split('/').map(Number);
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return Array.from({ length: 31 }, (_, index) => {
        const day = index + 1;
        const row = records.find(item => item.day === day);
        return day > days ? Array(7).fill(null) : [
            String(day).padStart(2, '0') + '/' + records[0].period,
            ...keys.map(key => Number(row?.[key] || 0))
        ];
    });
}

export async function refreshLiveSales(pool, getDocById) {
    const records = await readLiveSales(pool);
    for (const id of new Set(records.map(item => item.sales_sheet_id))) {
        const rows = records.filter(item => item.sales_sheet_id === id);
        const doc = await getDocById(id);
        await doc.loadInfo();
        let sheet = doc.sheetsByTitle[liveTitle];
        if (!sheet) {
            sheet = await doc.addSheet({ title: liveTitle, gridProperties: { rowCount: 40, columnCount: 7, frozenRowCount: 4 } });
        }
        await sheet.loadCells('A1:G37');
        const owner = sheet.getCell(0, 0).value;
        if (owner !== marker) {
            for (let r = 0; r < 37; r++) for (let c = 0; c < 7; c++) {
                const cell = sheet.getCell(r, c);
                if (cell.value != null || cell.formula) throw Error('Tab báo cáo đã có dữ liệu khác');
            }
        }
        const time = new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
        const grid = [
            [marker],
            ['Đối chiếu lúc', time],
            ['Ngày', 'Số phiếu', 'Hóa đơn (đ)', 'Thực thu (đ)', 'Nợ (đ)', 'Lệch tiền', 'Chưa gắn dòng'],
            [rows[0].period, ...'BCDEFG'.split('').map(c => '=SUM(' + c + '5:' + c + '35)')],
            ...dailyRows(rows),
            ['Lệch tiền gồm phiếu có hóa đơn khác thực thu cộng nợ hoặc chi tiết thanh toán khác thực thu.'],
            ['Mỗi mã phiếu được tính một lần. Các phiếu khác mã nhưng trùng nội dung cần kiểm tra riêng.']
        ];
        grid.forEach((row, r) => row.forEach((value, c) => {
            const cell = sheet.getCell(r, c);
            if (r === 3 && c) cell.formula = value;
            else cell.value = value;
            if (r <= 3 || (r < 35 && c)) {
                const header = r === 0 || r === 2;
                Object.assign(cell, {
                    textFormat: { bold: r !== 1 && r < 4, foregroundColor: header ? { red: 1, green: 1, blue: 1 } : { blue: 0.25 } },
                    backgroundColor: header ? { red: 0.04, green: 0.25, blue: 0.36 }
                        : c === 5 && Number(value) > 0 ? { red: 1, green: 0.8, blue: 0.65 }
                        : r === 3 ? { red: 0.72, green: 0.93, blue: 0.89 } : { red: 0.96, green: 0.98, blue: 1 },
                    ...(r >= 3 && c ? { numberFormat: { type: 'NUMBER', pattern: '#,##0' } } : {})
                });
            }
        }));
        await sheet.saveUpdatedCells();
        if (!owner) await sheet.updateDimensionProperties('COLUMNS', { pixelSize: 185 }, { startIndex: 0, endIndex: 7 });
    }
}
