/**
 * Khởi tạo mẫu Google Sheet Doanh số chuẩn (tương thích 100% cấu trúc Meditech):
 *   1. `TỔNG HỢP DS (BOT)` (hoặc `DOANH THU`): Dashboard tổng hợp tự động theo tháng gồm 5 khối:
 *        - Khối 1: Tổng quan chỉ số tháng (14 chỉ số KPI tự động cộng)
 *        - Khối 2: Thống kê hình thức thanh toán cả tháng (TM, CK CN, CK CTY, Quẹt thẻ, Trả góp)
 *        - Khối 3: Doanh số theo nhân viên (tự xếp giảm dần + dòng tổng trên đầu)
 *        - Khối 4: Doanh số theo dịch vụ (tự gom nhóm & xếp giảm dần + dòng tổng trên đầu)
 *        - Khối 5: Doanh số chi tiết theo từng ngày trong tháng (01..31) + dòng TỔNG THÁNG
 *   2. `DT TỰ ĐỘNG (BOT)` (hoặc `DT chi tiết ngày`): Bảng doanh số chi tiết từng hóa đơn/KH.
 */

import {
    BOT_SERVICE_SHEET_TITLE,
    BOT_STAFF_SHEET_TITLE,
    buildServiceByDayTab,
    buildStaffByDayTab
} from './sales-sheet-purpose-tabs.js';

export const DETAIL_SHEET_TITLE = 'DT chi tiết ngày';
export const BOT_DETAIL_SHEET_TITLE = 'DT TỰ ĐỘNG (BOT)';
export const BOT_SUMMARY_SHEET_TITLE = 'TỔNG HỢP DS (BOT)';
export { BOT_STAFF_SHEET_TITLE, BOT_SERVICE_SHEET_TITLE };
export const REVENUE_SHEET_TITLE = 'DOANH THU';
export const DAILY_REPORT_SHEET_TITLE = 'BÁO CÁO NGÀY';
export const STAFF_START_COL = 43; // Cột AR (0-indexed)

const DETAIL_HEADERS_ROW3 = [
    'Ngày tháng', 'SỐ HĐ', 'KH', 'SĐT', 'Địa chỉ', 'Tiền xe',
    'Điều Dưỡng/KTV', 'Bác sỹ', 'TOUR', 'DV', 'TELE', 'LIỆU TRÌNH',
    'BẢO HÀNH', 'TẶNG', 'Khách đặt cọc', 'SL', 'ĐƠN GIÁ', 'THÀNH TIỀN',
    'ĐƠN VỊ', 'TÊN SP', 'SL SP', 'ĐƠN GIÁ SP', 'THÀNH TIỀN SP',
    'Trừ cọc / CK đối tác', 'DOANH THU (BAO GỒM NỢ)',
    'TM', 'CK TK CN', 'CK TK CTY', 'CK KHÁC 1', 'CK KHÁC 2',
    'QUẸT THẺ', 'Thực nhận thẻ', 'TRẢ GÓP', 'PHÍ TRẢ GÓP', 'Thực nhận TG',
    'KHÁCH NỢ', '', 'THỰC THU SAU CP', 'CK/Phí trả góp VP', 'TỔNG THỰC THU',
    'Ghi chú', 'Chênh lệch', 'Công ty'
];
const SUM_COLS_ROW4 = [24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 37, 38, 39, 41, 42];
const BG_HEADER = { red: 0.85, green: 0.92, blue: 0.98 };
const BG_ACCENT = { red: 0.9, green: 0.96, blue: 0.88 };
const BG_WARN = { red: 0.99, green: 0.95, blue: 0.86 };
const BG_KPI = { red: 0.96, green: 0.97, blue: 0.99 };
const VND_FMT = { type: 'NUMBER', pattern: '#,##0' };
const PCT_FMT = { type: 'PERCENT', pattern: '0.0%' };

export function colIndexToLetter(index) {
    let n = index;
    let s = '';
    while (n >= 0) {
        s = String.fromCharCode(65 + (n % 26)) + s;
        n = Math.floor(n / 26) - 1;
    }
    return s;
}

const getFormulaSep = doc => (String(doc?.locale || '').toLowerCase().startsWith('en') ? ',' : ';');

function styleCell(cell, { value, formula, bold = false, fontSize, bg, fmt } = {}) {
    if (value !== undefined) cell.value = value;
    if (formula !== undefined) cell.formula = formula;
    if (bold || fontSize) cell.textFormat = { ...(bold ? { bold: true } : {}), ...(fontSize ? { fontSize } : {}) };
    if (bg) cell.backgroundColor = bg;
    if (fmt) cell.numberFormat = fmt;
}

export async function initializeSalesSpreadsheetTemplate(doc, {
    branchName = 'CƠ SỞ',
    month = new Date().getMonth() + 1,
    year = new Date().getFullYear(),
    staffNames = [],
    detailTitle = DETAIL_SHEET_TITLE,
    revenueTitle = REVENUE_SHEET_TITLE
} = {}) {
    await doc.loadInfo();

    const detailCols = Math.max(60, STAFF_START_COL + staffNames.length + 10);
    let detailSheet = doc.sheetsByTitle[detailTitle];
    if (!detailSheet) {
        const defaultSheet = doc.sheetsByIndex.length === 1 && doc.sheetsByIndex[0];
        if (defaultSheet && /^(Sheet1|Trang tính ?1)$/i.test(defaultSheet.title)) {
            await defaultSheet.updateProperties({ title: detailTitle, gridProperties: { rowCount: 500, columnCount: detailCols } });
            detailSheet = defaultSheet;
        } else {
            detailSheet = await doc.addSheet({ title: detailTitle, gridProperties: { rowCount: 500, columnCount: detailCols } });
        }
    }

    await detailSheet.loadCells({ startRowIndex: 0, endRowIndex: 5, startColumnIndex: 0, endColumnIndex: detailCols });
    styleCell(detailSheet.getCell(0, 0), { value: `DOANH SỐ CHI TIẾT — ${branchName.toUpperCase()} (${String(month).padStart(2, '0')}/${year})`, bold: true, fontSize: 13 });
    DETAIL_HEADERS_ROW3.forEach((label, idx) => styleCell(detailSheet.getCell(2, idx), { value: label, bold: true, bg: BG_HEADER }));

    staffNames.forEach((name, i) => {
        const col = STAFF_START_COL + i;
        styleCell(detailSheet.getCell(2, col), { value: name, bold: true, bg: BG_ACCENT });
        const letter = colIndexToLetter(col);
        styleCell(detailSheet.getCell(3, col), { formula: `=SUM(${letter}5:${letter}500)`, bold: true, fmt: VND_FMT });
    });

    styleCell(detailSheet.getCell(3, 0), { value: 'TỔNG CỘNG', bold: true });
    for (const col of SUM_COLS_ROW4) {
        const letter = colIndexToLetter(col);
        styleCell(detailSheet.getCell(3, col), { formula: `=SUM(${letter}5:${letter}500)`, bold: true, fmt: VND_FMT });
    }
    await detailSheet.saveUpdatedCells();

    const sep = getFormulaSep(doc);
    await buildLogicalSummaryTab(doc, { branchName, month, year, detailTitle, revenueTitle });
    await buildStaffByDayTab(doc, { branchName, month, year, detailTitle, sep, staffStartCol: STAFF_START_COL });
    await buildServiceByDayTab(doc, { branchName, month, year, detailTitle, sep });
    return {
        detailSheetTitle: detailTitle,
        revenueSheetTitle: revenueTitle,
        staffSheetTitle: BOT_STAFF_SHEET_TITLE,
        serviceSheetTitle: BOT_SERVICE_SHEET_TITLE
    };
}

async function buildLogicalSummaryTab(doc, { branchName, month, year, detailTitle, revenueTitle }) {
    const sep = getFormulaSep(doc);
    let sheet = doc.sheetsByTitle[revenueTitle];
    if (!sheet) {
        sheet = await doc.addSheet({ title: revenueTitle, gridProperties: { rowCount: 90, columnCount: 16 } });
    } else if (sheet.rowCount < 85 || sheet.columnCount < 16) {
        await sheet.resize({ rowCount: Math.max(sheet.rowCount, 90), columnCount: Math.max(sheet.columnCount, 16) });
    }

    await sheet.clear();
    const daysInMonth = new Date(year, month, 0).getDate();
    const dailyStartRow = 41; // Dòng 42 (0-indexed: 41), dành trọn dòng 18..39 (22 dòng) cho Nhân viên & Dịch vụ
    const firstDayIdx = dailyStartRow + 3;
    const lastDayIdx = firstDayIdx + daysInMonth - 1;
    const firstDayNum = firstDayIdx + 1;
    const lastDayNum = lastDayIdx + 1;

    await sheet.loadCells({ startRowIndex: 0, endRowIndex: lastDayIdx + 2, startColumnIndex: 0, endColumnIndex: 15 });

    const ref = `'${detailTitle}'`;
    styleCell(sheet.getCell(0, 0), { value: `BÁO CÁO TỔNG HỢP DOANH SỐ THÁNG ${String(month).padStart(2, '0')}/${year} — ${branchName.toUpperCase()}`, bold: true, fontSize: 14 });

    // === KHỐI 1: TỔNG QUAN CHỈ SỐ THÁNG (14 CHỈ SỐ) ===
    styleCell(sheet.getCell(2, 0), { value: '1. TỔNG QUAN CHỈ SỐ DOANH SỐ THÁNG', bold: true, fontSize: 11 });
    const kpiRow1 = [
        { label: 'DOANH SỐ TỔNG (THỰC THU)', formula: `=SUM(${ref}!$AN$5:$AN$500)`, fmt: VND_FMT },
        { label: 'TỔNG BILL (GỒM NỢ)', formula: `=SUM(${ref}!$Y$5:$Y$500)`, fmt: VND_FMT },
        { label: 'DOANH SỐ MỚI (KM)', formula: `=SUMIFS(${ref}!$AN$5:$AN$500${sep}${ref}!$I$5:$I$500${sep}"KM")`, fmt: VND_FMT },
        { label: 'DOANH SỐ CŨ (KC)', formula: `=SUMIFS(${ref}!$AN$5:$AN$500${sep}${ref}!$I$5:$I$500${sep}"KC")`, fmt: VND_FMT },
        { label: 'TỔNG CÔNG NỢ', formula: `=SUM(${ref}!$AJ$5:$AJ$500)`, fmt: VND_FMT },
        { label: 'TỶ LỆ THU TIỀN', formula: `=IFERROR(A5/B5${sep}0)`, fmt: PCT_FMT },
        { label: 'TB DOANH SỐ / KH CHỐT', formula: `=IFERROR(A5/(A8+B8)${sep}0)`, fmt: VND_FMT }
    ];
    kpiRow1.forEach((k, c) => {
        styleCell(sheet.getCell(3, c), { value: k.label, bold: true, bg: BG_HEADER });
        styleCell(sheet.getCell(4, c), { formula: k.formula, bold: true, fontSize: 12, bg: BG_KPI, fmt: k.fmt });
    });

    const kpiRow2 = [
        { label: 'LƯỢT KHÁCH MỚI (KM)', formula: `=COUNTIF(${ref}!$I$5:$I$500${sep}"KM")` },
        { label: 'LƯỢT KHÁCH CŨ (KC)', formula: `=COUNTIF(${ref}!$I$5:$I$500${sep}"KC")` },
        { label: 'LƯỢT KHÁCH FAIL', formula: `=COUNTIF(${ref}!$I$5:$I$500${sep}"FAIL")` },
        { label: 'TỔNG LƯỢT KHÁCH TỚI', formula: '=A8+B8+C8' },
        { label: 'TỶ LỆ CHỐT KH MỚI', formula: `=IFERROR(A8/(A8+C8)${sep}0)`, fmt: PCT_FMT },
        { label: 'SỐ NGÀY CÓ DOANH THU', formula: `=COUNTIF(C${firstDayNum}:C${lastDayNum}${sep}">0")` },
        { label: 'DOANH SỐ TB / NGÀY', formula: `=IFERROR(A5/F8${sep}0)`, fmt: VND_FMT }
    ];
    kpiRow2.forEach((k, c) => {
        styleCell(sheet.getCell(6, c), { value: k.label, bold: true, bg: BG_ACCENT });
        styleCell(sheet.getCell(7, c), { formula: k.formula, bold: true, fontSize: 11, bg: BG_KPI, fmt: k.fmt });
    });

    // === KHỐI 2: THỐNG KÊ HÌNH THỨC THANH TOÁN CẢ THÁNG ===
    styleCell(sheet.getCell(9, 0), { value: '2. THỐNG KÊ HÌNH THỨC THANH TOÁN CẢ THÁNG', bold: true, fontSize: 11 });
    [
        { label: 'Tiền mặt (TM)', formula: `=SUM(${ref}!$Z$5:$Z$500)` },
        { label: 'CK TK Cá nhân', formula: `=SUM(${ref}!$AA$5:$AA$500)` },
        { label: 'CK TK Công ty', formula: `=SUM(${ref}!$AB$5:$AB$500)` },
        { label: 'Quẹt thẻ', formula: `=SUM(${ref}!$AE$5:$AE$500)` },
        { label: 'Trả góp (Thực nhận)', formula: `=SUM(${ref}!$AI$5:$AI$500)` },
        { label: 'TỔNG THỰC THU', formula: '=SUM(A12:E12)' }
    ].forEach((p, c) => {
        styleCell(sheet.getCell(10, c), { value: p.label, bold: true, bg: BG_WARN });
        styleCell(sheet.getCell(11, c), { formula: p.formula, bold: true, fmt: VND_FMT });
        styleCell(sheet.getCell(12, c), { formula: `=IFERROR(${colIndexToLetter(c)}12/$A$5${sep}0)`, fmt: PCT_FMT });
    });

    // === KHỐI 3: DOANH SỐ THEO NHÂN VIÊN (Cột A–C, tổng ở hàng 17, dữ liệu hàng 18..39) ===
    styleCell(sheet.getCell(14, 0), { value: '3. DOANH SỐ THEO NHÂN VIÊN (TỰ XẾP GIẢM DẦN)', bold: true, fontSize: 11 });
    ['Nhân viên', 'Doanh số', 'Tỷ trọng'].forEach((lbl, idx) => styleCell(sheet.getCell(15, idx), { value: lbl, bold: true, bg: BG_ACCENT }));
    styleCell(sheet.getCell(16, 0), { value: 'TỔNG CỘNG NHÂN VIÊN', bold: true, bg: BG_KPI });
    styleCell(sheet.getCell(16, 1), { formula: '=SUM(B18:B39)', bold: true, bg: BG_KPI, fmt: VND_FMT });
    styleCell(sheet.getCell(16, 2), { formula: `=IFERROR(B17/$A$5${sep}0)`, bold: true, bg: BG_KPI, fmt: PCT_FMT });
    sheet.getCell(17, 0).formula = `=IFERROR(QUERY(TRANSPOSE(${ref}!AR3:BG4)${sep}"SELECT Col1, Col2 WHERE Col1 IS NOT NULL ORDER BY Col2 DESC LIMIT 22"${sep}0)${sep}"")`;
    for (let r = 17; r < 39; r++) {
        sheet.getCell(r, 1).numberFormat = VND_FMT;
        styleCell(sheet.getCell(r, 2), { formula: `=IF(A${r + 1}=""${sep}""${sep}IFERROR(B${r + 1}/$A$5${sep}0))`, fmt: PCT_FMT });
    }

    // === KHỐI 4: DOANH SỐ THEO DỊCH VỤ (Cột E–H, tổng ở hàng 17, dữ liệu hàng 18..39) ===
    styleCell(sheet.getCell(14, 4), { value: '4. DOANH SỐ THEO DỊCH VỤ (TOP 22 — TỰ XẾP GIẢM DẦN)', bold: true, fontSize: 11 });
    ['Dịch vụ', 'Số lượt', 'Doanh số', 'Tỷ trọng'].forEach((lbl, idx) => styleCell(sheet.getCell(15, 4 + idx), { value: lbl, bold: true, bg: BG_HEADER }));
    styleCell(sheet.getCell(16, 4), { value: 'TỔNG CỘNG DỊCH VỤ', bold: true, bg: BG_KPI });
    styleCell(sheet.getCell(16, 5), { formula: '=SUM(F18:F39)', bold: true, bg: BG_KPI });
    styleCell(sheet.getCell(16, 6), { formula: '=SUM(G18:G39)', bold: true, bg: BG_KPI, fmt: VND_FMT });
    styleCell(sheet.getCell(16, 7), { formula: `=IFERROR(G17/$A$5${sep}0)`, bold: true, bg: BG_KPI, fmt: PCT_FMT });
    sheet.getCell(17, 4).formula = `=IFERROR(QUERY(${ref}!J5:AN500${sep}"SELECT Col1, COUNT(Col1), SUM(Col31) WHERE Col1 IS NOT NULL GROUP BY Col1 ORDER BY SUM(Col31) DESC LIMIT 22 LABEL Col1 '', COUNT(Col1) '', SUM(Col31) ''"${sep}0)${sep}"")`;
    for (let r = 17; r < 39; r++) {
        sheet.getCell(r, 6).numberFormat = VND_FMT;
        styleCell(sheet.getCell(r, 7), { formula: `=IF(E${r + 1}=""${sep}""${sep}IFERROR(G${r + 1}/$A$5${sep}0))`, fmt: PCT_FMT });
    }

    // === KHỐI 5: DOANH SỐ CHI TIẾT THEO NGÀY (01..31) + TỔNG THÁNG ===
    styleCell(sheet.getCell(dailyStartRow, 0), { value: '5. DOANH SỐ CHI TIẾT THEO NGÀY TRONG THÁNG', bold: true, fontSize: 11 });
    const dailyHeaders = [
        'Ngày', 'Tổng Bill', 'DS Tổng (Thực thu)', 'DS Mới (KM)', 'DS Cũ (KC)', 'Khách nợ',
        'Tiền mặt', 'CK TK CN', 'CK TK CTY', 'Quẹt thẻ', 'Trả góp',
        'Lượt KM', 'Lượt KC', 'Lượt FAIL', 'Tỷ lệ chốt'
    ];
    dailyHeaders.forEach((lbl, c) => styleCell(sheet.getCell(dailyStartRow + 1, c), { value: lbl, bold: true, bg: BG_HEADER }));

    styleCell(sheet.getCell(dailyStartRow + 2, 0), { value: 'TỔNG THÁNG', bold: true, bg: BG_KPI });
    for (let c = 1; c < dailyHeaders.length - 1; c++) {
        const l = colIndexToLetter(c);
        styleCell(sheet.getCell(dailyStartRow + 2, c), { formula: `=SUM(${l}${firstDayNum}:${l}${lastDayNum})`, bold: true, bg: BG_KPI, fmt: c <= 10 ? VND_FMT : undefined });
    }
    styleCell(sheet.getCell(dailyStartRow + 2, 14), { formula: `=IFERROR(L${dailyStartRow + 3}/(L${dailyStartRow + 3}+N${dailyStartRow + 3})${sep}0)`, bold: true, bg: BG_KPI, fmt: PCT_FMT });

    for (let d = 1; d <= daysInMonth; d++) {
        const r = firstDayIdx + d - 1;
        const rn = r + 1;
        sheet.getCell(r, 0).value = `${String(d).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
        const formulas = [
            `=SUMIFS(${ref}!$Y$5:$Y$500${sep}${ref}!$A$5:$A$500${sep}A${rn})`,
            `=SUMIFS(${ref}!$AN$5:$AN$500${sep}${ref}!$A$5:$A$500${sep}A${rn})`,
            `=SUMIFS(${ref}!$AN$5:$AN$500${sep}${ref}!$A$5:$A$500${sep}A${rn}${sep}${ref}!$I$5:$I$500${sep}"KM")`,
            `=SUMIFS(${ref}!$AN$5:$AN$500${sep}${ref}!$A$5:$A$500${sep}A${rn}${sep}${ref}!$I$5:$I$500${sep}"KC")`,
            `=SUMIFS(${ref}!$AJ$5:$AJ$500${sep}${ref}!$A$5:$A$500${sep}A${rn})`,
            `=SUMIFS(${ref}!$Z$5:$Z$500${sep}${ref}!$A$5:$A$500${sep}A${rn})`,
            `=SUMIFS(${ref}!$AA$5:$AA$500${sep}${ref}!$A$5:$A$500${sep}A${rn})`,
            `=SUMIFS(${ref}!$AB$5:$AB$500${sep}${ref}!$A$5:$A$500${sep}A${rn})`,
            `=SUMIFS(${ref}!$AE$5:$AE$500${sep}${ref}!$A$5:$A$500${sep}A${rn})`,
            `=SUMIFS(${ref}!$AI$5:$AI$500${sep}${ref}!$A$5:$A$500${sep}A${rn})`,
            `=COUNTIFS(${ref}!$A$5:$A$500${sep}A${rn}${sep}${ref}!$I$5:$I$500${sep}"KM")`,
            `=COUNTIFS(${ref}!$A$5:$A$500${sep}A${rn}${sep}${ref}!$I$5:$I$500${sep}"KC")`,
            `=COUNTIFS(${ref}!$A$5:$A$500${sep}A${rn}${sep}${ref}!$I$5:$I$500${sep}"FAIL")`,
            `=IFERROR(L${rn}/(L${rn}+N${rn})${sep}0)`
        ];
        formulas.forEach((f, idx) => styleCell(sheet.getCell(r, idx + 1), { formula: f, fmt: idx < 10 ? VND_FMT : (idx === 13 ? PCT_FMT : undefined) }));
    }

    await sheet.saveUpdatedCells();
}
