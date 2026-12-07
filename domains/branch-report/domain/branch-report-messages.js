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

export function formatFieldValue(value, type) {
    if (type === 'currency') {
        const num = Number(value) || 0;
        return `${num.toLocaleString('vi-VN')}đ`;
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
        lines.push(`• Khách đón: <b>${formatFieldValue(tong, 'integer')}</b> (Mới: ${formatFieldValue(moi, 'integer')} | Cũ: ${formatFieldValue(cu, 'integer')})`);
    }
    if (hasDs) {
        const dsMoi = Number(values.ds_moi) || 0;
        const dsCu = Number(values.ds_cu) || 0;
        const tongDs = dsMoi + dsCu;
        lines.push(`• Doanh số: <b>${formatFieldValue(tongDs, 'currency')}</b> (Mới: ${formatFieldValue(dsMoi, 'currency')} | Cũ: ${formatFieldValue(dsCu, 'currency')})`);
    }
    if (hasSplitDs) {
        const ds1Lan = Number(values.ds_khach_1_lan) || 0;
        const dsLt = Number(values.ds_khach_lieu_trinh) || 0;
        lines.push(`• 1 lần: <b>${formatFieldValue(ds1Lan, 'currency')}</b> | Liệu trình: <b>${formatFieldValue(dsLt, 'currency')}</b>`);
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

    const lines = [
        `📊 <b>LŨY KẾ THÁNG ${escapeHtml(monthlyAutoSummary.monthLabel || '')}</b>`,
        `• Tổng tới: <b>${formatFieldValue(tongToi, 'integer')}</b> (Mới: ${formatFieldValue(moi, 'integer')} | Cũ: ${formatFieldValue(cu, 'integer')})`,
        `• Tổng DS: <b>${formatFieldValue(tongDs, 'currency')}</b> (Mới: ${formatFieldValue(dsMoi, 'currency')} | Cũ: ${formatFieldValue(dsCu, 'currency')})`,
        `• 1 lần: <b>${formatFieldValue(ds1Lan, 'currency')}</b> | Liệu trình: <b>${formatFieldValue(dsLt, 'currency')}</b>`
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
            `⚠️ <b>KPI:</b> ${kpi.progressPct}% (thiếu <b>${formatFieldValue(kpi.shortfall, 'currency')}</b> / mốc ${formatFieldValue(kpi.expectedKpiToDate, 'currency')})`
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
        ? `✏️ <b>CẬP NHẬT BÁO CÁO DOANH SỐ — ${formatDateVN(reportDate)}</b>`
        : `📋 <b>BÁO CÁO DOANH SỐ — ${formatDateVN(reportDate)}</b>`;

    const posSuffix = !isGenericStaffPosition(position) ? ` (${escapeHtml(position)})` : '';
    const lines = [
        header,
        `👤 <b>${escapeHtml(staffName)}</b>${posSuffix}`,
        '',
        '<b>📌 HÔM NAY</b>',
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
        `⏰ <b>NHẮC NỘP BÁO CÁO DOANH SỐ (${formatDateVN(reportDate)})</b>`,
        `🏢 <b>${escapeHtml(groupName || 'Cơ sở')}</b> · Hạn chốt: <b>${escapeHtml(deadlineTime)}</b>`,
        ''
    ];

    if (missingEmployees.length > 0) {
        lines.push(`📌 <b>Chưa nộp (${missingEmployees.length}):</b>`);
        for (const emp of missingEmployees) {
            const name = escapeHtml(emp.full_name || 'Thành viên');
            const mention = emp.telegram_id
                ? `<a href="tg://user?id=${escapeHtml(emp.telegram_id)}">${name}</a>`
                : name;
            lines.push(`• ${mention}`);
        }
    }

    lines.push('\n<i>👇 Bấm nút bên dưới để điền báo cáo.</i>');
    return lines.join('\n');
}

export function buildDailySummaryMessage({
    groupName,
    reportDate,
    reports = [],
    aggregate,
    monthlyAutoSummary = null,
    warningEmployees = [],
    staffFields = [],
    missingEmployees = [],
    exemptedEmployees = []
}) {
    const lines = [
        `📊 <b>BÁO CÁO DOANH SỐ CUỐI NGÀY — ${formatDateVN(reportDate)}</b>`,
        `🏢 <b>${escapeHtml(groupName || 'Cơ sở')}</b> · Đã nộp: <b>${reports.length}</b>`,
        ''
    ];

    // 1. Tổng hợp hôm nay gọn gàng
    lines.push('<b>📌 HÔM NAY</b>');
    lines.push(...formatCompactMetricsBlock(aggregate?.staffTotals || {}, staffFields));

    // 2. Lũy kế tháng trực quan, gọn mắt
    const monthlyLines = formatCompactMonthlyBlock(monthlyAutoSummary);
    if (monthlyLines.length > 0) {
        lines.push('');
        lines.push(...monthlyLines);
    }

    // 3. Warning KPI (nếu có)
    if (warningEmployees.length > 0) {
        lines.push('');
        lines.push(`<b>⚠️ WARNING KPI (${warningEmployees.length}):</b>`);
        for (const emp of warningEmployees) {
            lines.push(
                `• ${escapeHtml(emp.full_name)}: <b>${emp.kpi.progressPct}%</b> (thiếu ${formatFieldValue(emp.kpi.shortfall, 'currency')})`
            );
        }
    }

    // 4. Bổ sung quản trị (nếu có)
    const supplementItems = aggregate?.supplementItems || [];
    if (supplementItems.length > 0 || aggregate?.adminNote) {
        lines.push('');
        lines.push('<b>🧩 BỔ SUNG QUẢN TRỊ:</b>');
        for (const item of supplementItems) {
            lines.push(`• ${escapeHtml(item.label)}: <b>${formatFieldValue(item.value, item.type)}</b>`);
        }
        if (aggregate?.adminNote) {
            lines.push(`• Ghi chú: <i>${escapeHtml(aggregate.adminNote)}</i>`);
        }
    }

    // 5. Chi tiết từng người (bỏ chữ Nhân viên thừa)
    if (reports.length > 0) {
        lines.push('');
        lines.push('<b>📋 CHI TIẾT ĐÃ NỘP:</b>');
        reports.forEach((r, idx) => {
            const vals = r.form_values || {};
            const dsSum = (Number(vals.ds_moi) || 0) + (Number(vals.ds_cu) || 0);
            const donSum = Math.round(((Number(vals.don_moi) || 0) + (Number(vals.don_cu) || 0)) * 100) / 100;
            const brief = [];
            if (Object.prototype.hasOwnProperty.call(vals, 'don_moi') || Object.prototype.hasOwnProperty.call(vals, 'don_cu')) {
                brief.push(`Đón: ${donSum} (M:${Number(vals.don_moi) || 0}/C:${Number(vals.don_cu) || 0})`);
            }
            if (Object.prototype.hasOwnProperty.call(vals, 'ds_moi') || Object.prototype.hasOwnProperty.call(vals, 'ds_cu')) {
                brief.push(`DS: ${formatFieldValue(dsSum, 'currency')}`);
            }
            lines.push(`${idx + 1}. <b>${escapeHtml(r.staff_name)}</b>${brief.length ? ` — ${brief.join(' | ')}` : ''}`);
        });
    }

    // 6. Nghỉ / Miễn báo cáo
    if (exemptedEmployees.length > 0) {
        lines.push('');
        lines.push(`<b>🌴 Nghỉ / Miễn (${exemptedEmployees.length}):</b> ${exemptedEmployees.map(e => `${escapeHtml(e.full_name)} (${escapeHtml(e.exempt_source || 'OFF')})`).join(', ')}`);
    }

    // 7. Chưa nộp
    if (missingEmployees.length > 0) {
        lines.push('');
        lines.push(`<b>⚠️ Chưa nộp (${missingEmployees.length}):</b> ${missingEmployees.map(e => escapeHtml(e.full_name)).join(', ')}`);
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
        `📊 <b>BÁO CÁO DOANH SỐ CÁ NHÂN — THÁNG ${escapeHtml(monthInfo?.monthLabel || '')}</b>`,
        `🏢 <b>${escapeHtml(groupName || 'Cơ sở')}</b> · 👤 <b>${escapeHtml(staffName || '')}</b>`,
        `📅 Đến ${formatDateVN(reportDate)} · Đã nộp: <b>${monthReports.length}/${monthInfo?.dayOfMonth || 0} ngày</b>`,
        ''
    ];

    const monthlyLines = formatCompactMonthlyBlock(monthlyAutoSummary);
    if (monthlyLines.length > 0) {
        lines.push(...monthlyLines);
    }

    const kpi = monthlyAutoSummary?.kpi || null;
    if (kpi && kpi.monthlyKpiTarget > 0) {
        lines.push('');
        lines.push('<b>🎯 KPI THÁNG</b>');
        lines.push(`• Chỉ tiêu: <b>${formatFieldValue(kpi.monthlyKpiTarget, 'currency')}</b> (${formatFieldValue(kpi.dailyKpi, 'currency')}/ngày)`);
        lines.push(`• Tiến độ ngày ${kpi.dayOfMonth}: <b>${kpi.progressPct}%</b> (mốc ${formatFieldValue(kpi.expectedKpiToDate, 'currency')})`);
        if (kpi.isWarning) {
            lines.push(`🚨 <b>WARNING KPI:</b> Chưa đạt tiến độ — còn thiếu <b>${formatFieldValue(kpi.shortfall, 'currency')}</b>`);
        } else {
            lines.push('✅ <b>Đạt tiến độ KPI</b>');
        }
    }

    lines.push('');
    if (monthReports.length === 0) {
        lines.push('<i>📭 Chưa có báo cáo nào trong tháng này.</i>');
    } else {
        const sorted = [...monthReports].sort((a, b) => String(b.report_date).localeCompare(String(a.report_date)));
        const recent = sorted.slice(0, 10);
        lines.push(`<b>🗓️ LỊCH SỬ THÁNG${sorted.length > 10 ? ' (10 ngày gần nhất)' : ''}:</b>`);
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
