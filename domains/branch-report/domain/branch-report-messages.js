/**
 * Định dạng tin nhắn Telegram (HTML) cho Báo Cáo Doanh Số.
 */

export function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

export function formatCompactMoney(val) {
    const n = Math.round(Number(val) || 0);
    if (n === 0) return '0';
    const abs = Math.abs(n);
    const sign = n < 0 ? '-' : '';
    if (abs >= 1_000_000) {
        const m = Math.round((abs / 1_000_000) * 100) / 100;
        return `${sign}${String(m).replace('.', ',')}tr`;
    }
    if (abs >= 1_000) {
        const k = Math.round((abs / 1_000) * 10) / 10;
        return `${sign}${String(k).replace('.', ',')}k`;
    }
    return `${sign}${abs}đ`;
}

export function formatFieldValue(value, type) {
    if (type === 'currency') {
        return formatCompactMoney(value);
    }
    if (type === 'integer') {
        return (Number(value) || 0).toLocaleString('vi-VN');
    }
    return escapeHtml(value ?? '');
}

export function formatDateVN(dateStr) {
    if (!dateStr) return '';
    const parts = String(dateStr).slice(0, 10).split('-');
    if (parts.length !== 3) return String(dateStr);
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

const STANDARD_SALES_KEYS = new Set([
    'don_moi',
    'don_cu',
    'ds_moi',
    'ds_cu',
    'ds_khach_1_lan',
    'ds_khach_lieu_trinh'
]);

function formatCompactMetricsBlock(values = {}, fields = []) {
    const lines = [];
    const activeFields = (fields || []).filter(f => f.visible !== false);
    const activeKeys = new Set(activeFields.map(f => f.key));

    const hasDon = activeKeys.has('don_moi') || activeKeys.has('don_cu')
        || values.don_moi !== undefined || values.don_cu !== undefined;
    const hasDs = activeKeys.has('ds_moi') || activeKeys.has('ds_cu')
        || values.ds_moi !== undefined || values.ds_cu !== undefined;
    const hasSplitDs = activeKeys.has('ds_khach_1_lan') || activeKeys.has('ds_khach_lieu_trinh')
        || values.ds_khach_1_lan !== undefined || values.ds_khach_lieu_trinh !== undefined;

    if (hasDon) {
        const moi = Number(values.don_moi) || 0;
        const cu = Number(values.don_cu) || 0;
        const tong = Math.round((moi + cu) * 100) / 100;
        lines.push(`• Khách: <b>${formatFieldValue(tong, 'integer')}</b> (M: ${formatFieldValue(moi, 'integer')} | C: ${formatFieldValue(cu, 'integer')})`);
    }
    if (hasDs) {
        const dsMoi = Number(values.ds_moi) || 0;
        const dsCu = Number(values.ds_cu) || 0;
        const tongDs = dsMoi + dsCu;
        const donMoi = Number(values.don_moi) || 0;
        const donCu = Number(values.don_cu) || 0;
        const pctMoi = tongDs > 0 ? Math.round((dsMoi / tongDs) * 100) : 0;
        const pctCu = tongDs > 0 ? (100 - pctMoi) : 0;
        const tbbMoi = donMoi > 0 ? Math.round(dsMoi / donMoi) : 0;
        const tbbCu = donCu > 0 ? Math.round(dsCu / donCu) : 0;
        if (hasSplitDs) {
            const ds1Lan = Number(values.ds_khach_1_lan) || 0;
            const dsLt = Number(values.ds_khach_lieu_trinh) || 0;
            lines.push(`• Tổng DS: <b>${formatFieldValue(tongDs, 'currency')}</b> | 1L: <b>${formatFieldValue(ds1Lan, 'currency')}</b> | LT: <b>${formatFieldValue(dsLt, 'currency')}</b>`);
        } else {
            lines.push(`• Tổng DS: <b>${formatFieldValue(tongDs, 'currency')}</b>`);
        }
        lines.push(`• DSM: <b>${formatFieldValue(dsMoi, 'currency')}</b> (${pctMoi}%) | TBBM: <b>${formatFieldValue(tbbMoi, 'currency')}</b>`);
        lines.push(`• DSC: <b>${formatFieldValue(dsCu, 'currency')}</b> (${pctCu}%) | TBBC: <b>${formatFieldValue(tbbCu, 'currency')}</b>`);
    } else if (hasSplitDs) {
        const ds1Lan = Number(values.ds_khach_1_lan) || 0;
        const dsLt = Number(values.ds_khach_lieu_trinh) || 0;
        lines.push(`• 1L: <b>${formatFieldValue(ds1Lan, 'currency')}</b> | LT: <b>${formatFieldValue(dsLt, 'currency')}</b>`);
    }

    // Các trường mở rộng tùy chỉnh khác (nếu nhóm có thêm ngoài 6 trường chuẩn)
    for (const field of activeFields) {
        if (STANDARD_SALES_KEYS.has(field.key)) continue;
        const val = values[field.key];
        if (val === undefined || val === null || val === '') continue;
        lines.push(`• ${escapeHtml(field.label)}: <b>${formatFieldValue(val, field.type)}</b>`);
    }

    return lines;
}

function formatCompactMonthlyBlock(monthlyAutoSummary) {
    if (!monthlyAutoSummary) return [];
    const t = monthlyAutoSummary.totals || {};
    const rows = Array.isArray(monthlyAutoSummary.rows) ? monthlyAutoSummary.rows : [];
    if (rows.length === 0 && Object.keys(t).length === 0) return [];

    const rowMap = new Map(rows.map(r => [r.key, r]));
    const moi = Number(t.don_moi ?? rowMap.get('don_moi')?.value ?? 0);
    const cu = Number(t.don_cu ?? rowMap.get('don_cu')?.value ?? 0);
    const tongToi = Number(monthlyAutoSummary.tongToi ?? rowMap.get('tong_toi')?.value ?? Math.round((moi + cu) * 100) / 100);

    const dsMoi = Number(t.ds_moi ?? rowMap.get('ds_moi')?.value ?? 0);
    const dsCu = Number(t.ds_cu ?? rowMap.get('ds_cu')?.value ?? 0);
    const tongDs = Number(monthlyAutoSummary.tongDs ?? (dsMoi + dsCu));

    const ds1Lan = Number(t.ds_khach_1_lan ?? rowMap.get('ds_khach_1_lan')?.value ?? 0);
    const dsLt = Number(t.ds_khach_lieu_trinh ?? rowMap.get('ds_khach_lieu_trinh')?.value ?? 0);

    const pctMoi = tongDs > 0 ? Math.round((dsMoi / tongDs) * 100) : 0;
    const pctCu = tongDs > 0 ? (100 - pctMoi) : 0;
    const tbbMoi = moi > 0 ? Math.round(dsMoi / moi) : 0;
    const tbbCu = cu > 0 ? Math.round(dsCu / cu) : 0;

    const lines = [
        `<b>LK THÁNG ${escapeHtml(monthlyAutoSummary.monthLabel || '')} (TOÀN CS)</b>`,
        `• Tổng tới: <b>${formatFieldValue(tongToi, 'integer')}</b> (M: ${formatFieldValue(moi, 'integer')} | C: ${formatFieldValue(cu, 'integer')})`,
        `• Tổng DS: <b>${formatFieldValue(tongDs, 'currency')}</b> | 1L: <b>${formatFieldValue(ds1Lan, 'currency')}</b> | LT: <b>${formatFieldValue(dsLt, 'currency')}</b>`,
        `• DSM: <b>${formatFieldValue(dsMoi, 'currency')}</b> (${pctMoi}%) | TBBM: <b>${formatFieldValue(tbbMoi, 'currency')}</b>`,
        `• DSC: <b>${formatFieldValue(dsCu, 'currency')}</b> (${pctCu}%) | TBBC: <b>${formatFieldValue(tbbCu, 'currency')}</b>`
    ];

    // Trường tùy chỉnh thêm (nếu có)
    const handled = new Set(['tong_toi', 'don_moi', 'don_cu', 'ds_moi', 'ds_cu', 'ds_khach_1_lan', 'ds_khach_lieu_trinh']);
    for (const row of rows) {
        if (handled.has(row.key)) continue;
        lines.push(`• ${escapeHtml(row.label)}: <b>${formatFieldValue(row.value, row.type)}</b>`);
    }

    if (monthlyAutoSummary.kpi?.isWarning) {
        const kpi = monthlyAutoSummary.kpi;
        lines.push(
            `<b>KPI:</b> ${kpi.progressPct}% (thiếu <b>${formatFieldValue(kpi.shortfall, 'currency')}</b> / mốc ${formatFieldValue(kpi.expectedKpiToDate, 'currency')})`
        );
    }

    return lines;
}

function isGenericStaffPosition(pos) {
    const clean = String(pos || '').trim().toLowerCase();
    return !clean || clean === 'nhân viên' || clean === 'nhan vien' || clean === 'nv';
}

export function buildIndividualReportMessage({
    reportDate,
    staffName,
    position = '',
    formValues = {},
    staffFields = [],
    monthlyAutoSummary = null,
    isUpdate = false
}) {
    const header = isUpdate
        ? `<b>CẬP NHẬT BCDS — ${formatDateVN(reportDate)}</b>`
        : `<b>BCDS — ${formatDateVN(reportDate)}</b>`;

    const posSuffix = !isGenericStaffPosition(position) ? ` (${escapeHtml(position)})` : '';
    const lines = [
        header,
        `<b>${escapeHtml(staffName)}</b>${posSuffix}`,
        '',
        '<b>HN</b>',
        ...formatCompactMetricsBlock(formValues, staffFields)
    ];

    const monthlyLines = formatCompactMonthlyBlock(monthlyAutoSummary);
    if (monthlyLines.length > 0) {
        lines.push('');
        lines.push(...monthlyLines);
    }

    return lines.join('\n');
}

export function buildReminderMessage({
    groupName,
    reportDate,
    deadlineTime = '19:00',
    missingEmployees = []
}) {
    const lines = [
        `<b>NHẮC NỘP BCDS (${formatDateVN(reportDate)})</b>`,
        `<b>${escapeHtml(groupName || 'CS')}</b> · Hạn chốt: <b>${escapeHtml(deadlineTime)}</b>`,
        ''
    ];

    if (missingEmployees.length > 0) {
        lines.push(`<b>Chưa nộp (${missingEmployees.length}):</b>`);
        for (const emp of missingEmployees) {
            const name = escapeHtml(emp.full_name || 'Thành viên');
            const mention = emp.telegram_id
                ? `<a href="tg://user?id=${escapeHtml(emp.telegram_id)}">${name}</a>`
                : name;
            lines.push(`• ${mention}`);
        }
    }

    lines.push('\n<i>Bấm nút bên dưới để điền BCDS.</i>');
    return lines.join('\n');
}

function formatCompactStaffRow(labelPrefix, values = {}, kpi = null) {
    const dm = Number(values.don_moi) || 0;
    const dc = Number(values.don_cu) || 0;
    const tongK = Math.round((dm + dc) * 100) / 100;
    const dsm = Number(values.ds_moi) || 0;
    const dsc = Number(values.ds_cu) || 0;
    const tongDs = dsm + dsc;
    const ds1L = Number(values.ds_khach_1_lan) || 0;
    const dsLt = Number(values.ds_khach_lieu_trinh) || 0;

    const parts = [`DS <b>${formatFieldValue(tongDs, 'currency')}</b>`];
    parts.push(`K:${formatFieldValue(tongK, 'integer')} (M${formatFieldValue(dm, 'integer')}/C${formatFieldValue(dc, 'integer')})`);
    if (dsm > 0) {
        const pctM = tongDs > 0 ? Math.round((dsm / tongDs) * 100) : 0;
        const tbbM = dm > 0 ? Math.round(dsm / dm) : 0;
        parts.push(`DSM ${formatFieldValue(dsm, 'currency')} (${pctM}%·TB ${formatFieldValue(tbbM, 'currency')})`);
    }
    if (dsc > 0) {
        const pctC = tongDs > 0 ? (100 - Math.round((dsm / tongDs) * 100)) : 0;
        const tbbC = dc > 0 ? Math.round(dsc / dc) : 0;
        parts.push(`DSC ${formatFieldValue(dsc, 'currency')} (${pctC}%·TB ${formatFieldValue(tbbC, 'currency')})`);
    }
    if (ds1L > 0 || dsLt > 0) {
        parts.push(`1L ${formatFieldValue(ds1L, 'currency')}/LT ${formatFieldValue(dsLt, 'currency')}`);
    }
    if (kpi && kpi.monthlyKpiTarget > 0) {
        parts.push(
            kpi.isWarning
                ? `KPI ${kpi.progressPct}% (-${formatFieldValue(kpi.shortfall, 'currency')})`
                : `KPI ${kpi.progressPct}%`
        );
    }
    return `  ${labelPrefix}: ${parts.join(' | ')}`;
}

export function buildDailySummaryMessage({
    groupName,
    reportDate,
    reports = [],
    aggregate,
    monthlyAutoSummary = null,
    warningEmployees = [],
    employeeKpiStatuses = [],
    staffFields = [],
    missingEmployees = [],
    exemptedEmployees = []
}) {
    const lines = [
        `<b>BCDS TỔNG — ${formatDateVN(reportDate)}</b>`,
        `<b>${escapeHtml(groupName || 'CS')}</b> · Đã nộp: <b>${reports.length}</b> NV`,
        ''
    ];

    // 1. Tổng hợp toàn cơ sở hôm nay
    lines.push('<b>1. TOÀN CS — HÔM NAY</b>');
    lines.push(...formatCompactMetricsBlock(aggregate?.staffTotals || {}, staffFields));
    if (aggregate?.phoneCounts) lines.push('<i>Tổng đón tính theo SĐT riêng biệt trong kỳ. Bảng nhân sự ghi phần công từng người.</i>');

    // 2. Báo cáo cộng dồn tháng toàn cơ sở
    const monthlyLines = formatCompactMonthlyBlock(monthlyAutoSummary);
    if (monthlyLines.length > 0) {
        lines.push('');
        lines.push(`<b>2. ${monthlyLines[0].replace(/^<b>/, '')}`);
        lines.push(...monthlyLines.slice(1));
    }

    // 3. Chi tiết từng nhân viên (HN + LK tháng)
    const kpiByTg = new Map((employeeKpiStatuses || []).map(e => [String(e.telegram_id), e]));
    const todayByTg = new Map();
    const staffEntries = [];
    const seenTg = new Set();

    for (const r of reports) {
        const tg = String(r.telegram_id || '').trim();
        if (tg) todayByTg.set(tg, r);
        const kpiInfo = tg ? kpiByTg.get(tg) : null;
        if (tg) seenTg.add(tg);
        staffEntries.push({
            name: r.staff_name || kpiInfo?.full_name || 'NV',
            position: r.position || kpiInfo?.position || '',
            todayValues: r.form_values || null,
            monthValues: kpiInfo?.monthlyTotals || null,
            kpi: kpiInfo?.kpi || null
        });
    }

    for (const st of (employeeKpiStatuses || [])) {
        const tg = String(st.telegram_id || '').trim();
        if (!tg || seenTg.has(tg)) continue;
        if ((Number(st.tongDs) || 0) === 0 && (Number(st.tongToi) || 0) === 0) continue;
        seenTg.add(tg);
        staffEntries.push({
            name: st.full_name || 'NV',
            position: st.position || '',
            todayValues: todayByTg.get(tg)?.form_values || null,
            monthValues: st.monthlyTotals || null,
            kpi: st.kpi || null
        });
    }

    if (staffEntries.length > 0) {
        lines.push('');
        lines.push('<b>3. TỪNG NV (HN | LK THÁNG)</b>');
        for (const emp of staffEntries) {
            const posTxt = !isGenericStaffPosition(emp.position) ? ` (${escapeHtml(emp.position)})` : '';
            lines.push(`• <b>${escapeHtml(emp.name)}</b>${posTxt}`);
            if (emp.todayValues) {
                lines.push(formatCompactStaffRow('HN', emp.todayValues, null));
            }
            if (emp.monthValues) {
                lines.push(formatCompactStaffRow('LK', emp.monthValues, emp.kpi));
            }
        }
    }

    // 4. Warning KPI (nếu có)
    if (warningEmployees.length > 0) {
        lines.push('');
        lines.push(`<b>WARNING KPI (${warningEmployees.length}):</b> ${warningEmployees.map(e => `${escapeHtml(e.full_name)} ${e.kpi.progressPct}% (-${formatFieldValue(e.kpi.shortfall, 'currency')})`).join('; ')}`);
    }

    // 5. Bổ sung quản trị (nếu có)
    const supplementItems = aggregate?.supplementItems || [];
    if (supplementItems.length > 0 || aggregate?.adminNote) {
        lines.push('');
        lines.push('<b>BỔ SUNG QT:</b>');
        for (const item of supplementItems) {
            lines.push(`• ${escapeHtml(item.label)}: <b>${formatFieldValue(item.value, item.type)}</b>`);
        }
        if (aggregate?.adminNote) {
            lines.push(`• Ghi chú: <i>${escapeHtml(aggregate.adminNote)}</i>`);
        }
    }

    // 6. Nghỉ / Miễn & Chưa nộp
    if (exemptedEmployees.length > 0) {
        lines.push('');
        lines.push(`<b>Nghỉ/Miễn (${exemptedEmployees.length}):</b> ${exemptedEmployees.map(e => `${escapeHtml(e.full_name)} (${escapeHtml(e.exempt_source || 'OFF')})`).join(', ')}`);
    }
    if (missingEmployees.length > 0) {
        lines.push('');
        lines.push(`<b>Chưa nộp (${missingEmployees.length}):</b> ${missingEmployees.map(e => escapeHtml(e.full_name)).join(', ')}`);
    }

    return lines.join('\n');
}

/**
 * Tin nhắn "Kiểm tra doanh số cá nhân" trong tháng hiện tại.
 */
export function buildPersonalSalesMessage({
    groupName,
    staffName,
    reportDate,
    monthInfo,
    monthReports = [],
    monthlyAutoSummary
}) {
    const lines = [
        `<b>BÁO CÁO DOANH SỐ CÁ NHÂN — THÁNG ${escapeHtml(monthInfo?.monthLabel || '')}</b>`,
        `<b>${escapeHtml(groupName || 'Cơ sở')}</b> · <b>${escapeHtml(staffName || '')}</b>`,
        `Đến ${formatDateVN(reportDate)} · Đã nộp: <b>${monthReports.length}/${monthInfo?.dayOfMonth || 0} ngày</b>`,
        ''
    ];

    const monthlyLines = formatCompactMonthlyBlock(monthlyAutoSummary);
    if (monthlyLines.length > 0) {
        lines.push(...monthlyLines);
    }

    const kpi = monthlyAutoSummary?.kpi || null;
    if (kpi && kpi.monthlyKpiTarget > 0) {
        lines.push('');
        lines.push('<b>KPI THÁNG</b>');
        lines.push(`• Chỉ tiêu: <b>${formatFieldValue(kpi.monthlyKpiTarget, 'currency')}</b> (${formatFieldValue(kpi.dailyKpi, 'currency')}/ngày)`);
        lines.push(`• Tiến độ ngày ${kpi.dayOfMonth}: <b>${kpi.progressPct}%</b> (mốc ${formatFieldValue(kpi.expectedKpiToDate, 'currency')})`);
        if (kpi.isWarning) {
            lines.push(`<b>WARNING KPI:</b> Chưa đạt tiến độ — còn thiếu <b>${formatFieldValue(kpi.shortfall, 'currency')}</b>`);
        } else {
            lines.push('<b>Đạt tiến độ KPI</b>');
        }
    }

    lines.push('');
    if (monthReports.length === 0) {
        lines.push('<i>Chưa có báo cáo nào trong tháng này.</i>');
    } else {
        const sorted = [...monthReports].sort((a, b) => String(b.report_date).localeCompare(String(a.report_date)));
        const recent = sorted.slice(0, 10);
        lines.push(`<b>LỊCH SỬ THÁNG${sorted.length > 10 ? ' (10 ngày gần nhất)' : ''}:</b>`);
        for (const r of recent) {
            const vals = r.form_values || {};
            const computed = r.computed_values || {};
            const donSum = computed.tong_don ?? ((Number(vals.don_moi) || 0) + (Number(vals.don_cu) || 0));
            const dsSum = computed.tong_ds ?? ((Number(vals.ds_moi) || 0) + (Number(vals.ds_cu) || 0));
            const ddmm = formatDateVN(r.report_date).slice(0, 5);
            const srcTag = r.source === 'IMPORT' ? ' <i>(Excel)</i>' : '';
            lines.push(`• ${ddmm}: Đón <b>${formatFieldValue(donSum, 'integer')}</b> | DS <b>${formatFieldValue(dsSum, 'currency')}</b>${srcTag}`);
        }
    }

    return lines.join('\n');
}
