/**
 * Tạo các tab báo cáo chuyên biệt theo mục đích (tổng hợp theo ngày):
 *   - `DS THEO NHÂN VIÊN (BOT)`: Ma trận Ngày (01..31) × từng Nhân viên + TỔNG THÁNG + TỶ TRỌNG
 *   - `DS THEO DỊCH VỤ (BOT)`  : Tổng hợp theo Dịch vụ cả tháng (xếp giảm dần) + Tổng hợp theo Ngày × Dịch vụ
 */

export const BOT_STAFF_SHEET_TITLE = 'DS THEO NHÂN VIÊN (BOT)';
export const BOT_SERVICE_SHEET_TITLE = 'DS THEO DỊCH VỤ (BOT)';

const BG_HEADER = { red: 0.85, green: 0.92, blue: 0.98 };
const BG_ACCENT = { red: 0.9, green: 0.96, blue: 0.88 };
const BG_KPI = { red: 0.96, green: 0.97, blue: 0.99 };
const VND_FMT = { type: 'NUMBER', pattern: '#,##0' };
const PCT_FMT = { type: 'PERCENT', pattern: '0.0%' };

function colLetter(index) {
    let n = index;
    let s = '';
    while (n >= 0) {
        s = String.fromCharCode(65 + (n % 26)) + s;
        n = Math.floor(n / 26) - 1;
    }
    return s;
}

function styleCell(cell, { value, formula, bold = false, fontSize, bg, fmt } = {}) {
    if (value !== undefined) cell.value = value;
    if (formula !== undefined) cell.formula = formula;
    if (bold || fontSize) cell.textFormat = { ...(bold ? { bold: true } : {}), ...(fontSize ? { fontSize } : {}) };
    if (bg) cell.backgroundColor = bg;
    if (fmt) cell.numberFormat = fmt;
}

/** Tab 2: Ma trận Doanh số theo từng Nhân viên × từng Ngày (01..31). */
export async function buildStaffByDayTab(doc, {
    branchName, month, year, detailTitle, sep, staffStartCol = 43, staffCount = 14
}) {
    const totalCols = 2 + staffCount; // A: Ngày, B: TỔNG NGÀY, C..: từng NV
    let sheet = doc.sheetsByTitle[BOT_STAFF_SHEET_TITLE];
    if (!sheet) {
        sheet = await doc.addSheet({ title: BOT_STAFF_SHEET_TITLE, gridProperties: { rowCount: 45, columnCount: totalCols + 2 } });
    } else if (sheet.rowCount < 42 || sheet.columnCount < totalCols) {
        await sheet.resize({ rowCount: Math.max(sheet.rowCount, 45), columnCount: Math.max(sheet.columnCount, totalCols + 2) });
    }

    await sheet.clear();
    const daysInMonth = new Date(year, month, 0).getDate();
    const firstDayIdx = 5; // Hàng 6 (1-indexed)
    const lastDayIdx = firstDayIdx + daysInMonth - 1;
    const firstDayNum = firstDayIdx + 1;
    const lastDayNum = lastDayIdx + 1;
    const lastStaffLetter = colLetter(totalCols - 1);
    const ref = `'${detailTitle}'`;

    await sheet.loadCells({ startRowIndex: 0, endRowIndex: lastDayIdx + 2, startColumnIndex: 0, endColumnIndex: totalCols });

    styleCell(sheet.getCell(0, 0), {
        value: `DOANH SỐ THEO NHÂN VIÊN THEO NGÀY — ${branchName.toUpperCase()} (${String(month).padStart(2, '0')}/${year})`,
        bold: true, fontSize: 13
    });

    styleCell(sheet.getCell(2, 0), { value: 'Ngày', bold: true, bg: BG_ACCENT });
    styleCell(sheet.getCell(2, 1), { value: 'TỔNG NGÀY', bold: true, bg: BG_HEADER });
    styleCell(sheet.getCell(3, 0), { value: 'TỔNG THÁNG', bold: true, bg: BG_KPI });
    styleCell(sheet.getCell(3, 1), { formula: `=SUM(B${firstDayNum}:B${lastDayNum})`, bold: true, bg: BG_KPI, fmt: VND_FMT });
    styleCell(sheet.getCell(4, 0), { value: 'TỶ TRỌNG (%)', bold: true, bg: BG_KPI });
    styleCell(sheet.getCell(4, 1), { formula: `=IFERROR(B4/B4${sep}0)`, bold: true, bg: BG_KPI, fmt: PCT_FMT });

    for (let i = 0; i < staffCount; i++) {
        const c = 2 + i;
        const detCol = colLetter(staffStartCol + i);
        const curCol = colLetter(c);
        styleCell(sheet.getCell(2, c), { formula: `=${ref}!${detCol}3`, bold: true, bg: BG_ACCENT });
        styleCell(sheet.getCell(3, c), { formula: `=SUM(${curCol}${firstDayNum}:${curCol}${lastDayNum})`, bold: true, bg: BG_KPI, fmt: VND_FMT });
        styleCell(sheet.getCell(4, c), { formula: `=IF(${curCol}3=""${sep}""${sep}IFERROR(${curCol}4/$B$4${sep}0))`, bold: true, bg: BG_KPI, fmt: PCT_FMT });
    }

    for (let d = 1; d <= daysInMonth; d++) {
        const r = firstDayIdx + d - 1;
        const rn = r + 1;
        sheet.getCell(r, 0).value = `${String(d).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
        styleCell(sheet.getCell(r, 1), { formula: `=SUM(C${rn}:${lastStaffLetter}${rn})`, bold: true, fmt: VND_FMT });
        for (let i = 0; i < staffCount; i++) {
            const c = 2 + i;
            const detCol = colLetter(staffStartCol + i);
            styleCell(sheet.getCell(r, c), {
                formula: `=IF(${colLetter(c)}$3=""${sep}""${sep}SUMIFS(${ref}!$${detCol}$5:$${detCol}$500${sep}${ref}!$A$5:$A$500${sep}$A${rn}))`,
                fmt: VND_FMT
            });
        }
    }

    await sheet.saveUpdatedCells();
}

/** Tab 3: Doanh số theo Dịch vụ (Tổng hợp cả tháng xếp giảm dần + Chi tiết theo Ngày × Dịch vụ). */
export async function buildServiceByDayTab(doc, { branchName, month, year, detailTitle, sep }) {
    let sheet = doc.sheetsByTitle[BOT_SERVICE_SHEET_TITLE];
    if (!sheet) {
        sheet = await doc.addSheet({ title: BOT_SERVICE_SHEET_TITLE, gridProperties: { rowCount: 120, columnCount: 11 } });
    } else if (sheet.rowCount < 100 || sheet.columnCount < 11) {
        await sheet.resize({ rowCount: Math.max(sheet.rowCount, 120), columnCount: Math.max(sheet.columnCount, 11) });
    }

    await sheet.clear();
    const ref = `'${detailTitle}'`;
    await sheet.loadCells({ startRowIndex: 0, endRowIndex: 65, startColumnIndex: 0, endColumnIndex: 10 });

    styleCell(sheet.getCell(0, 0), {
        value: `DOANH SỐ THEO DỊCH VỤ (THÁNG & THEO NGÀY) — ${branchName.toUpperCase()} (${String(month).padStart(2, '0')}/${year})`,
        bold: true, fontSize: 13
    });

    // Bảng A (Cột A–D): Tổng hợp theo Dịch vụ cả tháng
    styleCell(sheet.getCell(2, 0), { value: '1. TỔNG HỢP THEO DỊCH VỤ CẢ THÁNG (XẾP GIẢM DẦN)', bold: true, fontSize: 11 });
    ['Dịch vụ', 'Số lượt', 'Doanh số (Thực thu)', 'Tỷ trọng'].forEach((lbl, idx) => {
        styleCell(sheet.getCell(3, idx), { value: lbl, bold: true, bg: BG_HEADER });
    });
    styleCell(sheet.getCell(4, 0), { value: 'TỔNG THÁNG', bold: true, bg: BG_KPI });
    styleCell(sheet.getCell(4, 1), { formula: '=SUM(B6:B65)', bold: true, bg: BG_KPI });
    styleCell(sheet.getCell(4, 2), { formula: '=SUM(C6:C65)', bold: true, bg: BG_KPI, fmt: VND_FMT });
    styleCell(sheet.getCell(4, 3), { formula: `=IFERROR(C5/C5${sep}0)`, bold: true, bg: BG_KPI, fmt: PCT_FMT });
    sheet.getCell(5, 0).formula = `=IFERROR(QUERY(${ref}!J5:AN500${sep}"SELECT Col1, COUNT(Col1), SUM(Col31) WHERE Col1 IS NOT NULL GROUP BY Col1 ORDER BY SUM(Col31) DESC LABEL Col1 '', COUNT(Col1) '', SUM(Col31) ''"${sep}0)${sep}"")`;
    for (let r = 5; r < 65; r++) {
        sheet.getCell(r, 2).numberFormat = VND_FMT;
        styleCell(sheet.getCell(r, 3), { formula: `=IF(A${r + 1}=""${sep}""${sep}IFERROR(C${r + 1}/$C$5${sep}0))`, fmt: PCT_FMT });
    }

    // Bảng B (Cột F–I): Tổng hợp Dịch vụ theo từng Ngày
    styleCell(sheet.getCell(2, 5), { value: '2. DOANH SỐ DỊCH VỤ CHI TIẾT THEO NGÀY', bold: true, fontSize: 11 });
    ['Ngày', 'Dịch vụ', 'Số lượt', 'Doanh số (Thực thu)'].forEach((lbl, idx) => {
        styleCell(sheet.getCell(3, 5 + idx), { value: lbl, bold: true, bg: BG_ACCENT });
    });
    styleCell(sheet.getCell(4, 5), { value: 'TỔNG CỘNG', bold: true, bg: BG_KPI });
    styleCell(sheet.getCell(4, 7), { formula: '=SUM(H6:H65)', bold: true, bg: BG_KPI });
    styleCell(sheet.getCell(4, 8), { formula: '=SUM(I6:I65)', bold: true, bg: BG_KPI, fmt: VND_FMT });
    sheet.getCell(5, 5).formula = `=IFERROR(QUERY(${ref}!A5:AN500${sep}"SELECT Col1, Col10, COUNT(Col10), SUM(Col40) WHERE Col10 IS NOT NULL GROUP BY Col1, Col10 ORDER BY Col1 ASC, SUM(Col40) DESC LABEL Col1 '', Col10 '', COUNT(Col10) '', SUM(Col40) ''"${sep}0)${sep}"")`;
    for (let r = 5; r < 65; r++) {
        sheet.getCell(r, 8).numberFormat = VND_FMT;
    }

    await sheet.saveUpdatedCells();
}
