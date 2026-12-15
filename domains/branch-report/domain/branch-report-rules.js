/**
 * Logic nghiệp vụ thuần của Báo Cáo Cơ Sở — không import Express/PG/Telegraf.
 */

import {
    DEFAULT_FEATURES,
    DEFAULT_POSITIONS,
    DEFAULT_STAFF_FIELDS,
    DEFAULT_SUPPLEMENT_FIELDS,
    VALID_FIELD_TYPES
} from './branch-report-defaults.js';

export function isValidTimeHHMM(value) {
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value || '').trim());
}

export function slugifyFieldKey(raw) {
    return String(raw || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 48);
}

/**
 * Chuẩn hóa số / tiền tệ VNĐ.
 * Hỗ trợ: "10tr", "10.5tr", "500k", "10.000.000", "10,000,000", 15000000.
 */
export function parseNumericValue(raw, fieldType = 'integer') {
    if (raw === null || raw === undefined || String(raw).trim() === '') {
        return { ok: true, value: 0, isEmpty: true };
    }

    if (typeof raw === 'number') {
        if (!Number.isFinite(raw) || raw < 0) {
            return { ok: false, error: 'Giá trị phải là số không âm' };
        }
        return {
            ok: true,
            value: fieldType === 'integer' ? Math.round(raw * 100) / 100 : Math.round(raw),
            isEmpty: false
        };
    }

    let str = String(raw).trim().toLowerCase().replace(/\s+/g, '');
    str = str.replace(/vnđ|vnd|đ/g, '');

    if (str.startsWith('-')) {
        return { ok: false, error: 'Không được nhập số âm' };
    }

    let multiplier = 1;
    if (fieldType === 'currency') {
        if (/(triệu|trieu|tr)$/.test(str)) {
            multiplier = 1_000_000;
            str = str.replace(/(triệu|trieu|tr)$/, '');
        } else if (/(nghìn|nghin|ngàn|ngan|k)$/.test(str)) {
            multiplier = 1_000;
            str = str.replace(/(nghìn|nghin|ngàn|ngan|k)$/, '');
        }
    }

    let num;
    if (multiplier > 1) {
        const normalized = str.replace(/,/g, '.');
        if (!/^\d+(\.\d+)?$/.test(normalized)) {
            return { ok: false, error: 'Định dạng số không hợp lệ' };
        }
        num = Number(normalized) * multiplier;
    } else {
        // Loại bỏ dấu phân tách hàng nghìn (. hoặc ,) nếu có dạng chuẩn 1.000.000 hoặc 1,000,000
        const cleaned = str.replace(/[.,](?=\d{3}(?:[.,]\d{3})*$)/g, '');
        if (fieldType === 'integer') {
            const normalized = cleaned.replace(/,/g, '.');
            if (!/^\d+(\.\d+)?$/.test(normalized)) {
                return { ok: false, error: 'Vui lòng nhập số không âm (VD: 1, 2 hoặc 0.5)' };
            }
            num = Math.round(Number(normalized) * 100) / 100;
        } else {
            const normalized = cleaned.replace(/,/g, '.');
            if (!/^\d+(\.\d+)?$/.test(normalized)) {
                return { ok: false, error: 'Định dạng tiền tệ không hợp lệ' };
            }
            num = Math.round(Number(normalized));
        }
    }

    if (!Number.isFinite(num) || num < 0) {
        return { ok: false, error: 'Giá trị số không hợp lệ' };
    }

    return {
        ok: true,
        value: fieldType === 'integer' ? Math.round(num * 100) / 100 : Math.round(num),
        isEmpty: false
    };
}

export function normalizeFieldsConfig(rawFields, { allowEmpty = false } = {}) {
    if (!Array.isArray(rawFields)) {
        return allowEmpty ? [] : DEFAULT_STAFF_FIELDS.map(f => ({ ...f }));
    }

    const seen = new Set();
    const result = [];
    for (let i = 0; i < rawFields.length; i++) {
        const item = rawFields[i] || {};
        const label = String(item.label || '').trim();
        if (!label) continue;

        let key = slugifyFieldKey(item.key || label);
        if (!key) key = `field_${i + 1}`;
        let uniqueKey = key;
        let suffix = 2;
        while (seen.has(uniqueKey)) {
            uniqueKey = `${key}_${suffix++}`;
        }
        seen.add(uniqueKey);

        const type = VALID_FIELD_TYPES.includes(item.type) ? item.type : 'text';
        const options = type === 'select' && Array.isArray(item.options)
            ? item.options.map(o => String(o || '').trim()).filter(Boolean)
            : [];

        result.push({
            key: uniqueKey,
            label,
            type,
            required: item.required !== false,
            visible: item.visible !== false,
            order: i + 1,
            ...(type === 'select' ? { options } : {})
        });
    }

    if (!allowEmpty && result.length === 0) {
        return DEFAULT_STAFF_FIELDS.map(f => ({ ...f }));
    }
    return result;
}

export function normalizeConfig(rawConfig = null) {
    const staffFields = rawConfig && Array.isArray(rawConfig.staff_fields) && rawConfig.staff_fields.length > 0
        ? normalizeFieldsConfig(rawConfig.staff_fields, { allowEmpty: false })
        : DEFAULT_STAFF_FIELDS.map(f => ({ ...f }));

    const supplementFields = rawConfig && Array.isArray(rawConfig.supplement_fields)
        ? normalizeFieldsConfig(rawConfig.supplement_fields, { allowEmpty: true })
        : DEFAULT_SUPPLEMENT_FIELDS.map(f => ({ ...f }));

    const positions = rawConfig && Array.isArray(rawConfig.positions) && rawConfig.positions.length > 0
        ? [...new Set(rawConfig.positions.map(p => String(p || '').trim()).filter(Boolean))]
        : [...DEFAULT_POSITIONS];

    const rawFeatures = rawConfig?.features || {};
    const features = {
        ...DEFAULT_FEATURES,
        ...rawFeatures,
        deadline_time: isValidTimeHHMM(rawFeatures.deadline_time) ? rawFeatures.deadline_time : DEFAULT_FEATURES.deadline_time,
        reminder_time: isValidTimeHHMM(rawFeatures.reminder_time) ? rawFeatures.reminder_time : DEFAULT_FEATURES.reminder_time,
        summary_send_time: isValidTimeHHMM(rawFeatures.summary_send_time) ? rawFeatures.summary_send_time : DEFAULT_FEATURES.summary_send_time,
        auto_reminder_enabled: rawFeatures.auto_reminder_enabled !== false,
        auto_summary_enabled: rawFeatures.auto_summary_enabled !== false,
        auto_sync_timekeep_off: rawFeatures.auto_sync_timekeep_off !== false,
        cross_check_mode: ['OFF', 'WARN', 'BLOCK'].includes(rawFeatures.cross_check_mode)
            ? rawFeatures.cross_check_mode
            : DEFAULT_FEATURES.cross_check_mode
    };

    return {
        staff_fields: staffFields,
        supplement_fields: supplementFields,
        positions,
        features,
        schema_version: Number(rawConfig?.schema_version || 1)
    };
}

/**
 * Kiểm tra dữ liệu đầu vào của nhân viên & tính toán các chỉ số tự cộng + đối chiếu chéo.
 */
export function validateAndComputeReport({
    staffName,
    position = '',
    rawValues = {},
    staffFields = DEFAULT_STAFF_FIELDS,
    crossCheckMode = 'OFF',
    ignoreWarnings = false
}) {
    const errors = [];
    const warnings = [];
    const cleanStaffName = String(staffName || '').trim();
    const cleanPosition = String(position || '').trim();

    if (!cleanStaffName) {
        errors.push('Vui lòng nhập Tên nhân viên');
    }

    const activeFields = staffFields.filter(f => f.visible !== false);
    const formValues = {};

    for (const field of activeFields) {
        const raw = rawValues[field.key];
        if (field.type === 'integer' || field.type === 'currency') {
            const parsed = parseNumericValue(raw, field.type);
            if (!parsed.ok) {
                errors.push(`${field.label}: ${parsed.error}`);
            } else if (field.required && parsed.isEmpty && raw !== 0 && raw !== '0') {
                errors.push(`Vui lòng nhập ${field.label}`);
            } else {
                formValues[field.key] = parsed.value;
            }
        } else {
            const textVal = String(raw ?? '').trim();
            if (field.required && !textVal) {
                errors.push(`Vui lòng nhập ${field.label}`);
            } else {
                formValues[field.key] = textVal;
            }
        }
    }

    // Chỉ số tự cộng
    const computedValues = {};
    const hasDonMoi = Object.prototype.hasOwnProperty.call(formValues, 'don_moi');
    const hasDonCu = Object.prototype.hasOwnProperty.call(formValues, 'don_cu');
    if (hasDonMoi || hasDonCu) {
        computedValues.tong_don = Math.round(((Number(formValues.don_moi) || 0) + (Number(formValues.don_cu) || 0)) * 100) / 100;
    }

    const hasDsMoi = Object.prototype.hasOwnProperty.call(formValues, 'ds_moi');
    const hasDsCu = Object.prototype.hasOwnProperty.call(formValues, 'ds_cu');
    if (hasDsMoi || hasDsCu) {
        computedValues.tong_ds = (Number(formValues.ds_moi) || 0) + (Number(formValues.ds_cu) || 0);
    }

    // Kiểm tra đối chiếu chéo nghiệp vụ (không bắt buộc DS khách 1 lần phải bằng DS khách liệu trình)
    if (errors.length === 0 && crossCheckMode !== 'OFF') {
        if (hasDsMoi && hasDonMoi && Number(formValues.ds_moi) > 0 && Number(formValues.don_moi) === 0) {
            warnings.push('DS mới > 0 nhưng số lượng Đón mới đang bằng 0.');
        }
        if (hasDsCu && hasDonCu && Number(formValues.ds_cu) > 0 && Number(formValues.don_cu) === 0) {
            warnings.push('DS cũ > 0 nhưng số lượng Đón cũ đang bằng 0.');
        }
    }

    if (crossCheckMode === 'BLOCK' && warnings.length > 0) {
        return {
            ok: false,
            blockedByCrossCheck: true,
            errors: [...errors, ...warnings],
            warnings,
            formValues,
            computedValues,
            fieldsSnapshot: activeFields.map(f => ({ key: f.key, label: f.label, type: f.type }))
        };
    }

    if (errors.length > 0) {
        return {
            ok: false,
            errors,
            warnings,
            formValues,
            computedValues,
            fieldsSnapshot: activeFields.map(f => ({ key: f.key, label: f.label, type: f.type }))
        };
    }

    if (crossCheckMode === 'WARN' && warnings.length > 0 && !ignoreWarnings) {
        return {
            ok: false,
            needsConfirmation: true,
            errors: [],
            warnings,
            formValues,
            computedValues,
            fieldsSnapshot: activeFields.map(f => ({ key: f.key, label: f.label, type: f.type }))
        };
    }

    return {
        ok: true,
        errors: [],
        warnings,
        staffName: cleanStaffName,
        position: cleanPosition,
        formValues,
        computedValues,
        fieldsSnapshot: activeFields.map(f => ({ key: f.key, label: f.label, type: f.type }))
    };
}

/**
 * Chuẩn hóa dữ liệu bổ sung tổng team do Admin nhập trên trang quản trị.
 */
export function validateSupplementValues({ rawValues = {}, supplementFields = [] }) {
    const errors = [];
    const values = {};
    const activeFields = supplementFields.filter(f => f.visible !== false);

    for (const field of activeFields) {
        const raw = rawValues[field.key];
        if (field.type === 'integer' || field.type === 'currency') {
            const parsed = parseNumericValue(raw, field.type);
            if (!parsed.ok) {
                errors.push(`${field.label}: ${parsed.error}`);
            } else {
                values[field.key] = parsed.value;
            }
        } else {
            values[field.key] = String(raw ?? '').trim();
        }
    }

    return {
        ok: errors.length === 0,
        errors,
        values,
        fieldsSnapshot: activeFields.map(f => ({ key: f.key, label: f.label, type: f.type }))
    };
}

/**
 * Cộng gộp toàn bộ báo cáo nhân viên trong ngày + dữ liệu bổ sung của Admin.
 */
// Một số chỉ thuộc một nhóm mới/cũ trong kỳ, theo lần đón đầu tiên.
export function branchPhoneCounts(records, start, end) {
    const normalize = phone => String(phone || '').replace(/\D/g, '').replace(/^(?:84|0)(\d{9})$/, '$1');
    const rows = records.filter(r => r.day <= end && !['DELETED','BONG'].includes(r.workflow_stage) &&
        r.approval_status !== 'REJECTED').map(r => ({ ...r, digits: normalize(r.phone) }));
    const suffixes = new Map();
    for (const { digits } of rows) {
        if (digits.length < 9) continue;
        for (let n = 4; n <= 8; n++) {
            const tail = digits.slice(-n);
            if (!suffixes.has(tail)) suffixes.set(tail, digits);
            else if (suffixes.get(tail) !== digits) suffixes.set(tail, null);
        }
    }
    const seenBefore = new Set();
    const visits = new Map();
    let unresolved = 0;
    for (const r of rows) {
        let key = r.digits;
        if (key.length < 9 && suffixes.has(key)) key = suffixes.get(key);
        if (!key || key.length < 4 || /^0+$/.test(key)) {
            if (r.day >= start) unresolved++;
            continue;
        }
        if (r.day < start) {
            seenBefore.add(key);
            continue;
        }
        const old = r.customer_type === 'OLD' || ['KC','TTCN'].includes(r.tour_type);
        const first = visits.get(key);
        if (!first || r.day < first.day) visits.set(key, { day: r.day, old });
        else if (r.day === first.day && old) first.old = true;
    }
    let oldC = 0, partial = 0;
    for (const [key, first] of visits) {
        if (first.old || seenBefore.has(key)) oldC++;
        if (key.length < 9) partial++;
    }
    return { newC: visits.size - oldC, oldC, totalC: visits.size, unresolved, partial };
}

export function aggregateBranchSummary({
    reports = [],
    phoneCounts = null,
    supplement = null,
    staffFields = DEFAULT_STAFF_FIELDS,
    supplementFields = []
}) {
    const staffTotals = {};
    for (const field of staffFields) {
        if (field.type === 'integer' || field.type === 'currency') {
            staffTotals[field.key] = 0;
        }
    }

    let totalDon = 0;
    let totalDs = 0;

    for (const report of reports) {
        const vals = report.form_values || {};
        for (const field of staffFields) {
            if (field.type === 'integer' || field.type === 'currency') {
                staffTotals[field.key] += Number(vals[field.key]) || 0;
            }
        }
        const computed = report.computed_values || {};
        totalDon += Number(computed.tong_don ?? ((Number(vals.don_moi) || 0) + (Number(vals.don_cu) || 0)));
        totalDs += Number(computed.tong_ds ?? ((Number(vals.ds_moi) || 0) + (Number(vals.ds_cu) || 0)));
    }

    if (phoneCounts) {
        totalDon = phoneCounts.totalC;
        staffTotals.don_moi = phoneCounts.newC;
        staffTotals.don_cu = phoneCounts.oldC;
    }
    const supplementValues = supplement?.supplement_values || {};
    const supplementItems = supplementFields
        .filter(f => f.visible !== false)
        .map(f => ({
            key: f.key,
            label: f.label,
            type: f.type,
            value: supplementValues[f.key] ?? (f.type === 'integer' || f.type === 'currency' ? 0 : '')
        }));

    return {
        reportCount: reports.length,
        ...(phoneCounts ? { phoneCounts } : {}),
        staffTotals,
        totalDon,
        totalDs,
        supplementItems,
        adminNote: String(supplement?.admin_note || '').trim()
    };
}

export function getMonthRangeInfo(dateStr) {
    const clean = String(dateStr || '').slice(0, 10);
    const [yStr, mStr, dStr] = clean.split('-');
    const year = Number(yStr) || new Date().getUTCFullYear();
    const month = Number(mStr) || (new Date().getUTCMonth() + 1);
    const dayOfMonth = Number(dStr) || 1;
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const mm = String(month).padStart(2, '0');
    return {
        monthKey: `${year}-${mm}`,
        monthLabel: `${mm}/${year}`,
        monthStart: `${year}-${mm}-01`,
        daysInMonth,
        dayOfMonth: Math.min(Math.max(dayOfMonth, 1), daysInMonth)
    };
}

export function sumNumericFormValues(reports = [], staffFields = DEFAULT_STAFF_FIELDS) {
    const numericKeys = new Set(
        staffFields
            .filter(f => f.type === 'integer' || f.type === 'currency')
            .map(f => f.key)
    );
    const totals = {};
    for (const key of numericKeys) {
        totals[key] = 0;
    }
    for (const report of reports) {
        const vals = report?.form_values || {};
        for (const key of numericKeys) {
            totals[key] += Number(vals[key]) || 0;
        }
    }
    return totals;
}

/**
 * Tính khối "BC tổng tự động" (cộng dồn lũy kế trong tháng) + Warning KPI theo ngày.
 */
export function computeMonthlyAutoSummary({
    previousTotals = {},
    todayValues = {},
    staffFields = DEFAULT_STAFF_FIELDS,
    monthlyKpiTarget = 0,
    kpiConfig = null,
    reportDate
}) {
    const monthInfo = getMonthRangeInfo(reportDate);
    const activeFields = staffFields.filter(f => f.visible !== false);
    const totals = {};

    for (const f of activeFields) {
        if (f.type === 'integer' || f.type === 'currency') {
            totals[f.key] = (Number(previousTotals[f.key]) || 0) + (Number(todayValues[f.key]) || 0);
        }
    }

    const tongMoi = Math.round((Number(totals.don_moi) || 0) * 100) / 100;
    const tongCu = Math.round((Number(totals.don_cu) || 0) * 100) / 100;
    const tongToi = Math.round((tongMoi + tongCu) * 100) / 100;
    const dsCu = Number(totals.ds_cu) || 0;
    const dsMoi = Number(totals.ds_moi) || 0;
    const ds1Lan = Number(totals.ds_khach_1_lan) || 0;
    const dsLieuTrinh = Number(totals.ds_khach_lieu_trinh) || 0;
    const tongDs = dsMoi + dsCu;

    // Thứ tự hàng chuẩn theo yêu cầu: Tổng tới, Tổng cũ, Tổng mới, DS cũ, DS mới, DS khách 1 lần, DS khách liệu trình
    const fieldByKey = new Map(activeFields.map(f => [f.key, f]));
    const rows = [];
    if (fieldByKey.has('don_moi') || fieldByKey.has('don_cu')) {
        rows.push({ key: 'tong_toi', label: 'Tổng tới', type: 'integer', value: tongToi });
    }
    if (fieldByKey.has('don_cu')) {
        rows.push({ key: 'don_cu', label: 'Tổng cũ', type: 'integer', value: tongCu });
    }
    if (fieldByKey.has('don_moi')) {
        rows.push({ key: 'don_moi', label: 'Tổng mới', type: 'integer', value: tongMoi });
    }
    if (fieldByKey.has('ds_cu')) {
        rows.push({ key: 'ds_cu', label: 'DS cũ', type: 'currency', value: dsCu });
    }
    if (fieldByKey.has('ds_moi')) {
        rows.push({ key: 'ds_moi', label: 'DS mới', type: 'currency', value: dsMoi });
    }
    if (fieldByKey.has('ds_khach_1_lan')) {
        rows.push({ key: 'ds_khach_1_lan', label: 'DS khách 1 lần', type: 'currency', value: ds1Lan });
    }
    if (fieldByKey.has('ds_khach_lieu_trinh')) {
        rows.push({ key: 'ds_khach_lieu_trinh', label: 'DS khách liệu trình', type: 'currency', value: dsLieuTrinh });
    }

    const standardKeys = new Set(['don_moi', 'don_cu', 'ds_moi', 'ds_cu', 'ds_khach_1_lan', 'ds_khach_lieu_trinh']);
    for (const f of activeFields) {
        if ((f.type === 'integer' || f.type === 'currency') && !standardKeys.has(f.key)) {
            rows.push({ key: f.key, label: f.label, type: f.type, value: totals[f.key] || 0 });
        }
    }

    const newTbbTarget = Math.max(0, Number(kpiConfig?.new_customer_tbb_target ?? kpiConfig?.newCustomerTbbTarget ?? 0) || 0);
    const newVisitTarget = Math.max(0, Number(kpiConfig?.new_customer_visit_target ?? kpiConfig?.newCustomerVisitTarget ?? 0) || 0);
    const computedNewDsTarget = newTbbTarget > 0 && newVisitTarget > 0
        ? Math.round(newTbbTarget * newVisitTarget)
        : Math.max(0, Math.round(Number(kpiConfig?.new_customer_ds_target ?? kpiConfig?.newCustomerDsTarget ?? 0) || 0));
    const oldDsTarget = Math.max(0, Math.round(Number(kpiConfig?.old_customer_ds_target ?? kpiConfig?.oldCustomerDsTarget ?? 0) || 0));
    const requireNewKpi = Boolean(kpiConfig?.require_new_kpi ?? kpiConfig?.requireNewKpi ?? false);
    const requireOldKpi = Boolean(kpiConfig?.require_old_kpi ?? kpiConfig?.requireOldKpi ?? false);

    const splitSum = computedNewDsTarget + oldDsTarget;
    const kpiMonth = splitSum > 0
        ? splitSum
        : Math.max(0, Number(kpiConfig?.monthly_kpi_target ?? monthlyKpiTarget) || 0);

    const dailyKpi = kpiMonth > 0 ? Math.round(kpiMonth / monthInfo.daysInMonth) : 0;
    const expectedKpiToDate = kpiMonth > 0
        ? Math.round((kpiMonth / monthInfo.daysInMonth) * monthInfo.dayOfMonth)
        : 0;
    const isWarning = kpiMonth > 0 && tongDs < expectedKpiToDate;
    const shortfall = isWarning ? (expectedKpiToDate - tongDs) : 0;
    const progressPct = expectedKpiToDate > 0 ? Math.round((tongDs / expectedKpiToDate) * 100) : 100;

    // Chi tiết KPI tách Khách mới (TBB * Khách tới) & Khách cũ (DS tổng)
    const actualNewTbb = tongMoi > 0 ? Math.round(dsMoi / tongMoi) : 0;
    const newExpectedDs = computedNewDsTarget > 0
        ? Math.round((computedNewDsTarget / monthInfo.daysInMonth) * monthInfo.dayOfMonth)
        : 0;
    const newExpectedVisits = newVisitTarget > 0
        ? Math.round(((newVisitTarget / monthInfo.daysInMonth) * monthInfo.dayOfMonth) * 100) / 100
        : 0;
    const newProgressPct = newExpectedDs > 0 ? Math.round((dsMoi / newExpectedDs) * 100) : 100;
    const newIsWarning = (computedNewDsTarget > 0 && dsMoi < newExpectedDs)
        || (newTbbTarget > 0 && tongMoi > 0 && actualNewTbb < newTbbTarget);

    const oldExpectedDs = oldDsTarget > 0
        ? Math.round((oldDsTarget / monthInfo.daysInMonth) * monthInfo.dayOfMonth)
        : 0;
    const oldProgressPct = oldExpectedDs > 0 ? Math.round((dsCu / oldExpectedDs) * 100) : 100;
    const oldIsWarning = oldDsTarget > 0 && dsCu < oldExpectedDs;

    return {
        title: 'BC tổng tự động',
        monthKey: monthInfo.monthKey,
        monthLabel: monthInfo.monthLabel,
        daysInMonth: monthInfo.daysInMonth,
        dayOfMonth: monthInfo.dayOfMonth,
        totals,
        tongToi: Math.round(tongToi * 100) / 100,
        tongDs,
        rows,
        kpi: {
            hasTarget: kpiMonth > 0,
            monthlyKpiTarget: kpiMonth,
            dailyKpi,
            daysInMonth: monthInfo.daysInMonth,
            dayOfMonth: monthInfo.dayOfMonth,
            expectedKpiToDate,
            actualDsToDate: tongDs,
            isWarning: isWarning || newIsWarning || oldIsWarning,
            shortfall,
            deficit: shortfall,
            progressPct,
            split: {
                newCustomer: {
                    tbbTarget: newTbbTarget,
                    visitTarget: newVisitTarget,
                    dsTarget: computedNewDsTarget,
                    actualVisits: Math.round(tongMoi * 100) / 100,
                    actualDs: dsMoi,
                    actualTbb: actualNewTbb,
                    expectedVisitsToDate: newExpectedVisits,
                    expectedDsToDate: newExpectedDs,
                    progressPct: newProgressPct,
                    isWarning: newIsWarning,
                    required: requireNewKpi
                },
                oldCustomer: {
                    dsTarget: oldDsTarget,
                    actualDs: dsCu,
                    expectedDsToDate: oldExpectedDs,
                    progressPct: oldProgressPct,
                    isWarning: oldIsWarning,
                    required: requireOldKpi
                }
            }
        }
    };
}
