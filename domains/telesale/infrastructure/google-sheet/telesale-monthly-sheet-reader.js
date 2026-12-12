/**
 * Đọc số liệu báo cáo tháng thời gian thực từ Google Sheet nguồn (ví dụ: tab "BC Tele T12/26")
 * và hợp nhất với số liệu Doanh số / Lịch hẹn / Bong từ PostgreSQL.
 */

function normKey(str) {
    return String(str || '')
        .normalize('NFC')
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase();
}

function parseSheetNum(val) {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    const cleaned = String(val ?? '').replace(/[^\d.-]/g, '');
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
}

export function buildMonthlyTabCandidates(year, month, tabPattern = 'BC Tele T{M}/{YY}') {
    const yy = String(year).slice(-2);
    const mNoPad = String(Number(month));
    const mPad = String(Number(month)).padStart(2, '0');
    const candidates = [
        tabPattern.replace('{M}', mPad).replace('{YY}', yy).replace('{YYYY}', String(year)),
        tabPattern.replace('{M}', mNoPad).replace('{YY}', yy).replace('{YYYY}', String(year)),
        `BC Tele T${mPad}/${yy}`,
        `BC Tele T${mNoPad}/${yy}`
    ];
    return Array.from(new Set(candidates));
}

export function mergeMonthlyRowsWithSheet({ dbRows = [], sheetRows = [], nameAliases = {} }) {
    if (!Array.isArray(sheetRows) || sheetRows.length === 0) {
        return dbRows;
    }

    const aliasMap = new Map();
    for (const [k, v] of Object.entries(nameAliases || {})) {
        aliasMap.set(normKey(k), String(v || '').trim());
    }

    const resolveCanonical = (rawName) => {
        const nk = normKey(rawName);
        return aliasMap.get(nk) || String(rawName || '').trim();
    };

    const dbByCanonical = new Map();
    const usedDbIndexes = new Set();
    dbRows.forEach((row, idx) => {
        const canonical = resolveCanonical(row.full_name);
        dbByCanonical.set(normKey(canonical), { row, idx });
    });

    const merged = [];
    for (const sRow of sheetRows) {
        const canonicalName = resolveCanonical(sRow.raw_name);
        const match = dbByCanonical.get(normKey(canonicalName));
        const soNhan = Number(sRow.so_nhan || 0);
        const toiMoi = Number(sRow.toi_moi || 0);
        const toiCu = Number(sRow.toi_cu || 0);
        const tongToi = Number(sRow.tong_toi || 0) || (toiMoi + toiCu);

        if (match) {
            usedDbIndexes.add(match.idx);
            const dbRow = match.row;
            merged.push({
                ...dbRow,
                full_name: dbRow.full_name || canonicalName,
                so_nhan: soNhan,
                toi_moi: toiMoi,
                toi_cu: toiCu,
                tong_toi: tongToi,
                ty_le_toi: soNhan > 0 ? Number(((tongToi / soNhan) * 100).toFixed(1)) : 0,
                sheet_synced: true
            });
        } else if (soNhan > 0 || tongToi > 0) {
            merged.push({
                employee_id: null,
                telegram_ids: [],
                full_name: canonicalName,
                report_days: 0,
                so_nhan: soNhan,
                toi_moi: toiMoi,
                toi_cu: toiCu,
                tong_toi: tongToi,
                lich_hen: 0,
                lich_ngay_mai: 0,
                tong_bong: 0,
                ds_moi: 0,
                ds_cu: 0,
                tong_ds: 0,
                ty_le_toi: soNhan > 0 ? Number(((tongToi / soNhan) * 100).toFixed(1)) : 0,
                sheet_synced: true
            });
        }
    }

    // Giữ lại các nhân sự hợp lệ chỉ có trong DB (bỏ qua dòng test rác như ".", "test")
    dbRows.forEach((row, idx) => {
        if (!usedDbIndexes.has(idx)) {
            const clean = normKey(row.full_name).replace(/[^a-z0-9\u00c0-\u1ef9]/g, '');
            if (clean.length >= 2 && clean !== 'test') {
                merged.push(row);
            }
        }
    });

    merged.sort((a, b) =>
        (Number(b.tong_ds || 0) - Number(a.tong_ds || 0))
        || (Number(b.tong_toi || 0) - Number(a.tong_toi || 0))
        || (Number(b.so_nhan || 0) - Number(a.so_nhan || 0))
        || String(a.full_name || '').localeCompare(String(b.full_name || ''), 'vi')
    );

    return merged;
}

export function createTelesaleMonthlySheetReader({ getDocById, cacheTtlMs = 20_000 } = {}) {
    const cache = new Map();

    async function readMonthlySummary({
        spreadsheetId,
        year,
        month,
        tabPattern = 'BC Tele T{M}/{YY}',
        forceRefresh = false
    }) {
        if (!getDocById || !spreadsheetId) return null;

        const cacheKey = `${spreadsheetId}:${year}-${month}:${tabPattern}`;
        const cached = cache.get(cacheKey);
        if (!forceRefresh && cached && (Date.now() - cached.fetchedAt) < cacheTtlMs) {
            return cached;
        }

        const doc = await getDocById(spreadsheetId);
        if (!doc) return null;
        await doc.loadInfo();

        const candidates = buildMonthlyTabCandidates(year, month, tabPattern);
        let sheet = null;
        for (const title of candidates) {
            if (doc.sheetsByTitle[title]) {
                sheet = doc.sheetsByTitle[title];
                break;
            }
        }
        if (!sheet) {
            const normCandidates = new Set(candidates.map(normKey));
            sheet = doc.sheetsByIndex.find(s => normCandidates.has(normKey(s.title))) || null;
        }
        if (!sheet) {
            console.warn(`[Telesale Monthly Sheet] Không tìm thấy tab tháng (${candidates.join(' / ')}) trong file ${spreadsheetId}`);
            return null;
        }

        const maxRows = Math.min(90, sheet.rowCount);
        const maxCols = Math.min(18, sheet.columnCount);
        await sheet.loadCells({
            startRowIndex: 0,
            endRowIndex: maxRows,
            startColumnIndex: 0,
            endColumnIndex: maxCols
        });

        // Tìm bảng "5. TỔNG HỢP HIỆU SUẤT THEO TELESALE" (có đủ Telesale | Tổng số nhận | Tổng đã đến | Khách cũ tới | Tổng tới thực tế)
        let headerRowIdx = -1;
        let colName = -1;
        let colNhan = -1;
        let colToiMoi = -1;
        let colToiCu = -1;
        let colTongToi = -1;

        for (let r = 0; r < maxRows; r++) {
            for (let c = 0; c < maxCols - 4; c++) {
                const h0 = normKey(sheet.getCell(r, c).formattedValue ?? sheet.getCell(r, c).value);
                if (h0 !== 'telesale') continue;
                const h1 = normKey(sheet.getCell(r, c + 1).formattedValue ?? sheet.getCell(r, c + 1).value);
                const h2 = normKey(sheet.getCell(r, c + 2).formattedValue ?? sheet.getCell(r, c + 2).value);
                const h4 = normKey(sheet.getCell(r, c + 4).formattedValue ?? sheet.getCell(r, c + 4).value);
                const h5 = normKey(sheet.getCell(r, c + 5).formattedValue ?? sheet.getCell(r, c + 5).value);

                if (h1.includes('nhận') && h2.includes('đến') && h4.includes('cũ') && h5.includes('tổng')) {
                    headerRowIdx = r;
                    colName = c;
                    colNhan = c + 1;
                    colToiMoi = c + 2;
                    colToiCu = c + 4;
                    colTongToi = c + 5;
                    break;
                }
            }
            if (headerRowIdx >= 0) break;
        }

        if (headerRowIdx < 0) {
            console.warn(`[Telesale Monthly Sheet] Không tìm thấy bảng 5 (Hiệu suất theo Telesale) trong tab "${sheet.title}"`);
            return null;
        }

        const rows = [];
        for (let r = headerRowIdx + 1; r < maxRows; r++) {
            const rawName = String(sheet.getCell(r, colName).formattedValue ?? sheet.getCell(r, colName).value ?? '').trim();
            if (!rawName) break;
            if (normKey(rawName).startsWith('tổng cộng') || normKey(rawName).startsWith('tong cong')) break;

            const soNhan = parseSheetNum(sheet.getCell(r, colNhan).value ?? sheet.getCell(r, colNhan).formattedValue);
            const toiMoi = parseSheetNum(sheet.getCell(r, colToiMoi).value ?? sheet.getCell(r, colToiMoi).formattedValue);
            const toiCu = parseSheetNum(sheet.getCell(r, colToiCu).value ?? sheet.getCell(r, colToiCu).formattedValue);
            const tongToi = parseSheetNum(sheet.getCell(r, colTongToi).value ?? sheet.getCell(r, colTongToi).formattedValue) || (toiMoi + toiCu);

            rows.push({
                raw_name: rawName,
                so_nhan: soNhan,
                toi_moi: toiMoi,
                toi_cu: toiCu,
                tong_toi: tongToi
            });
        }

        const result = {
            tabTitle: sheet.title,
            spreadsheetId,
            fetchedAt: Date.now(),
            rows
        };
        cache.set(cacheKey, result);
        return result;
    }

    return {
        readMonthlySummary,
        mergeMonthlyRowsWithSheet
    };
}
