/**
 * Đồng bộ Báo Cáo Cơ Sở sang Google Sheets (qua SHEET GATE sẵn có trong sheetManager).
 *
 * Cấu trúc 3 tab tự động tạo và cập nhật không trùng lặp (upsert):
 * 1. `BÁO CÁO NGÀY`    : Chi tiết từng nhân viên nộp theo ngày (khóa: Ngày + Cơ sở + Telegram ID).
 * 2. `TỔNG HỢP NGÀY`   : Tổng hợp cả cơ sở theo ngày + dữ liệu bổ sung Admin (khóa: Ngày + Cơ sở).
 * 3. `BC TỔNG TỰ ĐỘNG` : Lũy kế tháng toàn cơ sở & từng nhân viên + KPI/Warning KPI (khóa: Tháng + Cơ sở + Telegram ID).
 */

const DAILY_DETAIL_TAB = 'BÁO CÁO NGÀY';
const DAILY_SUMMARY_TAB = 'TỔNG HỢP NGÀY';
const MONTHLY_AUTO_TAB = 'BC TỔNG TỰ ĐỘNG';

export function extractSpreadsheetId(raw) {
    if (!raw) return '';
    const text = String(raw).trim();
    const match = text.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    return match ? match[1] : text;
}

function formatDateVN(dateStr) {
    if (!dateStr) return '';
    const parts = String(dateStr).slice(0, 10).split('-');
    return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : String(dateStr);
}

function formatTimestampVN(date = new Date()) {
    const vn = new Date(date.getTime() + 7 * 3600 * 1000);
    const dd = String(vn.getUTCDate()).padStart(2, '0');
    const mm = String(vn.getUTCMonth() + 1).padStart(2, '0');
    const yyyy = vn.getUTCFullYear();
    const hh = String(vn.getUTCHours()).padStart(2, '0');
    const mi = String(vn.getUTCMinutes()).padStart(2, '0');
    return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
}

function formatMonthVN(monthKey) {
    if (!monthKey) return '';
    const parts = String(monthKey).split('-');
    return parts.length === 2 ? `${parts[1]}/${parts[0]}` : String(monthKey);
}

function buildDailyDetailHeaders(config) {
    const staffFields = (config?.staff_fields || []).filter(f => f.visible !== false);
    return [
        'Ngày',
        'Cơ sở',
        'Nhân viên',
        'Vị trí',
        'Telegram ID',
        ...staffFields.map(f => f.label),
        'Tổng đón',
        'Tổng DS',
        'Cảnh báo chéo',
        'KPI tháng',
        'DS lũy kế tháng',
        'KPI tiến độ',
        'Trạng thái KPI',
        'Cập nhật lúc'
    ];
}

function buildDailySummaryHeaders(config) {
    const staffFields = (config?.staff_fields || []).filter(f => f.visible !== false);
    const supplementFields = (config?.supplement_fields || []).filter(f => f.visible !== false);
    return [
        'Ngày',
        'Cơ sở',
        'Đã nộp / Tổng NS',
        ...staffFields.map(f => f.label),
        'Tổng đón',
        'Tổng DS',
        ...supplementFields.map(f => f.label),
        'Ghi chú Admin',
        'Số NS Warning KPI',
        'Cập nhật lúc'
    ];
}

function buildMonthlyAutoHeaders(monthlySummary) {
    const rows = monthlySummary?.rows || [];
    const metricLabels = rows.length > 0
        ? rows.map(r => r.label)
        : ['Tổng tới', 'Tổng cũ', 'Tổng mới', 'DS cũ', 'DS mới', 'DS khách 1 lần', 'DS khách liệu trình'];
    return [
        'Tháng',
        'Cơ sở',
        'Phạm vi',
        'Telegram ID',
        'Đến ngày',
        ...metricLabels,
        'Tổng DS lũy kế',
        'KPI tháng',
        'KPI / ngày',
        'KPI tiến độ đến ngày',
        'Trạng thái KPI',
        'Cập nhật lúc'
    ];
}

async function styleHeaderRow(sheet, colCount) {
    try {
        await sheet.updateGridProperties({ frozenRowCount: 1 });
        await sheet.loadCells({
            startRowIndex: 0,
            endRowIndex: 1,
            startColumnIndex: 0,
            endColumnIndex: Math.max(1, colCount)
        });
        for (let c = 0; c < colCount; c++) {
            const cell = sheet.getCell(0, c);
            cell.backgroundColor = { red: 0.11, green: 0.27, blue: 0.56 };
            cell.textFormat = { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } };
            cell.horizontalAlignment = 'CENTER';
        }
        await sheet.saveUpdatedCells();
    } catch (err) {
        console.warn(`[BranchReport Sheet] Không format được header tab "${sheet.title}":`, err.message || err);
    }
}

async function ensureSheetWithHeaders(doc, tabName, requiredHeaders, { reuseDefaultFirstTab = false } = {}) {
    let sheet = doc.sheetsByTitle[tabName];
    let created = false;

    if (!sheet) {
        if (reuseDefaultFirstTab && doc.sheetCount === 1) {
            const firstSheet = doc.sheetsByIndex[0];
            if (firstSheet && (firstSheet.title === 'Trang tính1' || firstSheet.title === 'Sheet1')) {
                try {
                    await firstSheet.updateProperties({ title: tabName });
                    await firstSheet.setHeaderRow(requiredHeaders);
                    await styleHeaderRow(firstSheet, requiredHeaders.length);
                    return firstSheet;
                } catch (_) {
                    // Fallback sang addSheet bên dưới
                }
            }
        }
        sheet = await doc.addSheet({ title: tabName, headerValues: requiredHeaders });
        created = true;
    } else {
        let existingHeaders = [];
        try {
            await sheet.loadHeaderRow();
            existingHeaders = Array.isArray(sheet.headerValues) ? sheet.headerValues.filter(Boolean) : [];
        } catch (_) {
            existingHeaders = [];
        }

        if (existingHeaders.length === 0) {
            await sheet.setHeaderRow(requiredHeaders);
            created = true;
        } else {
            const missing = requiredHeaders.filter(h => !existingHeaders.includes(h));
            if (missing.length > 0) {
                const merged = [...existingHeaders, ...missing];
                if (sheet.columnCount < merged.length) {
                    await sheet.resize({ rowCount: sheet.rowCount, columnCount: merged.length });
                }
                await sheet.setHeaderRow(merged);
            }
        }
    }

    if (created) {
        await styleHeaderRow(sheet, requiredHeaders.length);
    }
    return sheet;
}

async function upsertRow(sheet, matchFields, rowData) {
    const rows = await sheet.getRows();
    const existing = rows.find(row =>
        Object.entries(matchFields).every(([k, v]) =>
            String(row.get(k) ?? '').trim() === String(v ?? '').trim()
        )
    );
    if (existing) {
        existing.assign(rowData);
        await existing.save();
        return 'updated';
    }
    await sheet.addRow(rowData);
    return 'inserted';
}

function buildKpiStatusText(kpi) {
    if (!kpi || !kpi.hasTarget) return 'Chưa đặt KPI';
    if (kpi.isWarning) {
        return `Warning KPI (thiếu ${Math.round(kpi.deficit).toLocaleString('vi-VN')}đ)`;
    }
    return 'Đạt tiến độ KPI';
}

export function createBranchReportSheetSync({ getDocById }) {
    /**
     * Đồng bộ toàn bộ dữ liệu 1 ngày (chi tiết nhân viên + tổng hợp ngày + BC tổng tự động tháng)
     * lên Google Sheet của cơ sở.
     */
    async function syncOverviewToSheet({ spreadsheetId, overview }) {
        const cleanId = extractSpreadsheetId(spreadsheetId);
        if (!cleanId) {
            return { ok: false, skipped: true, reason: 'no_spreadsheet_id' };
        }
        if (typeof getDocById !== 'function') {
            return { ok: false, skipped: true, reason: 'sheet_client_unavailable' };
        }

        const doc = await getDocById(cleanId);
        await doc.loadInfo();

        const groupName = overview?.group?.group_name || overview?.group?.telegram_group_id || 'Cơ sở';
        const reportDate = overview?.reportDate || '';
        const dateVN = formatDateVN(reportDate);
        const monthVN = formatMonthVN(overview?.monthInfo?.monthKey || reportDate.slice(0, 7));
        const updatedAt = formatTimestampVN();
        const config = overview?.config || {};
        const staffFields = (config.staff_fields || []).filter(f => f.visible !== false);
        const supplementFields = (config.supplement_fields || []).filter(f => f.visible !== false);

        const kpiByTg = new Map();
        for (const item of (overview?.employeeKpiStatuses || [])) {
            kpiByTg.set(String(item.telegram_id), item);
        }

        // 1. Tab BÁO CÁO NGÀY
        const detailHeaders = buildDailyDetailHeaders(config);
        const detailSheet = await ensureSheetWithHeaders(doc, DAILY_DETAIL_TAB, detailHeaders, {
            reuseDefaultFirstTab: true
        });

        let syncedReports = 0;
        for (const report of (overview?.reports || [])) {
            const values = report.form_values || {};
            const computed = report.computed_values || {};
            const warnings = Array.isArray(report.warnings) ? report.warnings : [];
            const kpiInfo = kpiByTg.get(String(report.telegram_id))?.kpi || null;

            const rowObj = {
                'Ngày': dateVN,
                'Cơ sở': groupName,
                'Nhân viên': report.staff_name || '',
                'Vị trí': report.position || '',
                'Telegram ID': String(report.telegram_id || ''),
                'Tổng đón': Number(computed.tong_don || 0),
                'Tổng DS': Number(computed.tong_ds || 0),
                'Cảnh báo chéo': warnings.length > 0 ? warnings.join('; ') : 'Hợp lệ',
                'KPI tháng': kpiInfo?.hasTarget ? Number(kpiInfo.monthlyKpiTarget || 0) : 0,
                'DS lũy kế tháng': kpiInfo ? Number(kpiInfo.actualMonthlyDs || 0) : Number(computed.tong_ds || 0),
                'KPI tiến độ': kpiInfo?.hasTarget ? Math.round(kpiInfo.expectedKpiToDate || 0) : 0,
                'Trạng thái KPI': buildKpiStatusText(kpiInfo),
                'Cập nhật lúc': updatedAt
            };

            for (const f of staffFields) {
                const rawVal = values[f.key];
                rowObj[f.label] = (f.type === 'integer' || f.type === 'currency')
                    ? Number(rawVal || 0)
                    : String(rawVal ?? '');
            }

            await upsertRow(
                detailSheet,
                { 'Ngày': dateVN, 'Cơ sở': groupName, 'Telegram ID': String(report.telegram_id || '') },
                rowObj
            );
            syncedReports += 1;
        }

        // 2. Tab TỔNG HỢP NGÀY
        const summaryHeaders = buildDailySummaryHeaders(config);
        const summarySheet = await ensureSheetWithHeaders(doc, DAILY_SUMMARY_TAB, summaryHeaders);
        const agg = overview?.aggregate || {};
        const suppVals = overview?.supplement?.supplement_values || {};
        const totalRequired = Number(overview?.roster?.workingMembers?.length || 0);
        const submittedCount = Number(overview?.reports?.length || 0);
        const warningCount = (overview?.employeeKpiStatuses || []).filter(item => item.kpi?.isWarning).length;

        const summaryRow = {
            'Ngày': dateVN,
            'Cơ sở': groupName,
            'Đã nộp / Tổng NS': `${submittedCount}/${totalRequired}`,
            'Tổng đón': Number(agg.totalDon || 0),
            'Tổng DS': Number(agg.totalDs || 0),
            'Ghi chú Admin': String(overview?.supplement?.admin_note || ''),
            'Số NS Warning KPI': warningCount,
            'Cập nhật lúc': updatedAt
        };
        for (const f of staffFields) {
            summaryRow[f.label] = (f.type === 'integer' || f.type === 'currency')
                ? Number(agg.staffTotals?.[f.key] || 0)
                : '';
        }
        for (const f of supplementFields) {
            const val = suppVals[f.key];
            summaryRow[f.label] = (f.type === 'integer' || f.type === 'currency')
                ? Number(val || 0)
                : String(val ?? '');
        }

        if (submittedCount > 0 || Object.keys(suppVals).length > 0 || overview?.supplement?.admin_note) {
            await upsertRow(
                summarySheet,
                { 'Ngày': dateVN, 'Cơ sở': groupName },
                summaryRow
            );
        }

        // 3. Tab BC TỔNG TỰ ĐỘNG (Lũy kế tháng toàn cơ sở + từng nhân viên)
        const branchMonthly = overview?.monthlyAutoSummary || null;
        const monthlyHeaders = buildMonthlyAutoHeaders(branchMonthly);
        const monthlySheet = await ensureSheetWithHeaders(doc, MONTHLY_AUTO_TAB, monthlyHeaders);

        if (branchMonthly) {
            const branchRow = {
                'Tháng': monthVN,
                'Cơ sở': groupName,
                'Phạm vi': 'Toàn cơ sở',
                'Telegram ID': 'ALL',
                'Đến ngày': dateVN,
                'Tổng DS lũy kế': Number(branchMonthly.tongDs || 0),
                'KPI tháng': branchMonthly.kpi?.hasTarget ? Number(branchMonthly.kpi.monthlyKpiTarget || 0) : 0,
                'KPI / ngày': branchMonthly.kpi?.hasTarget ? Math.round(branchMonthly.kpi.dailyKpi || 0) : 0,
                'KPI tiến độ đến ngày': branchMonthly.kpi?.hasTarget ? Math.round(branchMonthly.kpi.expectedKpiToDate || 0) : 0,
                'Trạng thái KPI': buildKpiStatusText(branchMonthly.kpi),
                'Cập nhật lúc': updatedAt
            };
            for (const rowItem of (branchMonthly.rows || [])) {
                branchRow[rowItem.label] = Number(rowItem.value || 0);
            }
            await upsertRow(
                monthlySheet,
                { 'Tháng': monthVN, 'Cơ sở': groupName, 'Telegram ID': 'ALL' },
                branchRow
            );
        }

        for (const empItem of (overview?.employeeKpiStatuses || [])) {
            const hasActivity = Number(empItem.tongDs || 0) > 0 || Number(empItem.kpi?.monthlyKpiTarget || 0) > 0;
            if (!hasActivity) continue;
            const empMonthly = empItem.monthlyAutoSummary;
            const empRow = {
                'Tháng': monthVN,
                'Cơ sở': groupName,
                'Phạm vi': empItem.full_name || empItem.telegram_id,
                'Telegram ID': String(empItem.telegram_id),
                'Đến ngày': dateVN,
                'Tổng DS lũy kế': Number(empMonthly?.tongDs || empItem.tongDs || 0),
                'KPI tháng': empItem.kpi?.hasTarget ? Number(empItem.kpi.monthlyKpiTarget || 0) : 0,
                'KPI / ngày': empItem.kpi?.hasTarget ? Math.round(empItem.kpi.dailyKpi || 0) : 0,
                'KPI tiến độ đến ngày': empItem.kpi?.hasTarget ? Math.round(empItem.kpi.expectedKpiToDate || 0) : 0,
                'Trạng thái KPI': buildKpiStatusText(empItem.kpi),
                'Cập nhật lúc': updatedAt
            };
            for (const rowItem of (empMonthly?.rows || [])) {
                empRow[rowItem.label] = Number(rowItem.value || 0);
            }
            await upsertRow(
                monthlySheet,
                { 'Tháng': monthVN, 'Cơ sở': groupName, 'Telegram ID': String(empItem.telegram_id) },
                empRow
            );
        }

        return {
            ok: true,
            spreadsheetId: cleanId,
            sheetTitle: doc.title,
            sheetUrl: `https://docs.google.com/spreadsheets/d/${cleanId}/edit`,
            syncedReports,
            tabs: [DAILY_DETAIL_TAB, DAILY_SUMMARY_TAB, MONTHLY_AUTO_TAB]
        };
    }

    return {
        syncOverviewToSheet
    };
}
