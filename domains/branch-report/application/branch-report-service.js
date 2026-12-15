/**
 * Application Use Cases cho domain Báo Cáo Cơ Sở (bot_role = 'branch_report').
 */

import crypto from 'node:crypto';
import {
    aggregateBranchSummary,
    computeMonthlyAutoSummary,
    getMonthRangeInfo,
    sumNumericFormValues,
    validateAndComputeReport
} from '../domain/branch-report-rules.js';
import {
    buildDailySummaryMessage,
    buildPersonalSalesMessage,
    buildReminderMessage
} from '../domain/branch-report-messages.js';

export function getTodayDateVN(now = new Date()) {
    const vn = new Date(now.getTime() + 7 * 60 * 60 * 1000);
    return vn.toISOString().slice(0, 10);
}

export function getCurrentHHMMVN(now = new Date()) {
    const vn = new Date(now.getTime() + 7 * 60 * 60 * 1000);
    const hh = String(vn.getUTCHours()).padStart(2, '0');
    const mm = String(vn.getUTCMinutes()).padStart(2, '0');
    return `${hh}:${mm}`;
}

export function buildBranchReportDeepLink({ telegramGroupId, botUsername }) {
    const username = botUsername || process.env.BOT_USERNAME || 'baocao_kpi_adsup_bot';
    const appShortName = process.env.TELEGRAM_MINI_APP_SHORT_NAME || 'app';
    const token = process.env.TELEGRAM_BOT_TOKEN || '';
    const ts = Date.now();
    const groupId = String(telegramGroupId);
    const sig = crypto.createHmac('sha256', token).update(`branchreport:${groupId}:${ts}`).digest('hex');
    return `https://t.me/${username}/${appShortName}?startapp=branchreport_${groupId}_${ts}_${sig}`;
}

function normalizeFieldEquality(a, b) {
    if (a === b) return true;
    const strA = String(a ?? '').trim();
    const strB = String(b ?? '').trim();
    if (strA === strB) return true;
    if (strA !== '' && strB !== '' && Number.isFinite(Number(strA)) && Number.isFinite(Number(strB))) {
        return Number(strA) === Number(strB);
    }
    return false;
}

function isSameReportPayload(existing, validation) {
    if (!existing || !validation) return false;
    if (String(existing.staff_name || '').trim() !== String(validation.staffName || '').trim()) return false;
    if (String(existing.position || '').trim() !== String(validation.position || '').trim()) return false;
    const prevVals = existing.form_values || {};
    const nextVals = validation.formValues || {};
    const keys = new Set([...Object.keys(prevVals), ...Object.keys(nextVals)]);
    for (const k of keys) {
        if (!normalizeFieldEquality(prevVals[k], nextVals[k])) return false;
    }
    return true;
}

function isAdminUser(telegramUserId) {
    const uid = String(telegramUserId || '').trim();
    if (!uid) return false;
    return String(process.env.ADMIN_IDS || '')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
        .includes(uid);
}

export function createBranchReportService({ repository, sendMessageToRoleGroup, sheetSync = null }) {
    // Khóa tuần tự theo (group, user, date) để chặn double-tap hoặc gửi trùng 2 request cùng lúc
    const inflightSubmitMap = new Map();
    async function getBootstrap({ telegramGroupId, telegramUserId, reportDate = null }) {
        const targetDate = reportDate || getTodayDateVN();
        const group = await repository.findGroupByTelegramId(telegramGroupId);
        if (!group) {
            return { ok: false, status: 404, message: 'Không tìm thấy nhóm cơ sở tương ứng.' };
        }
        if (group.bot_role !== 'branch_report') {
            return { ok: false, status: 403, message: 'Nhóm này chưa được cấu hình vai trò Báo cáo cơ sở.' };
        }

        const config = await repository.getConfig(telegramGroupId);
        const employee = await repository.findEmployeeByTelegramIdInGroup(telegramGroupId, telegramUserId);
        const roleStatus = typeof repository.getMemberRoleStatus === 'function'
            ? await repository.getMemberRoleStatus(telegramGroupId, telegramUserId)
            : { hasConfiguredRoles: false, memberRoleRow: null };
        const roleRow = roleStatus?.memberRoleRow || null;
        const resolvedName = employee?.full_name || roleRow?.display_name || roleRow?.full_name || '';
        const resolvedPosition = roleRow?.position || employee?.position || employee?.role || '';
        const existingReport = await repository.findReportByUserAndDate(telegramGroupId, telegramUserId, targetDate);
        const monthInfo = getMonthRangeInfo(targetDate);
        const prevMonthReports = typeof repository.findMonthReportsForUser === 'function'
            ? await repository.findMonthReportsForUser({
                telegramGroupId,
                telegramId: telegramUserId,
                monthStart: monthInfo.monthStart,
                endDate: targetDate,
                excludeDate: targetDate
            })
            : [];
        const previousTotals = sumNumericFormValues(prevMonthReports, config.staff_fields);
        const kpiRow = typeof repository.getEmployeeKpi === 'function'
            ? await repository.getEmployeeKpi({
                telegramGroupId,
                telegramId: telegramUserId,
                monthKey: monthInfo.monthKey
            })
            : null;
        const monthlyKpiTarget = Number(kpiRow?.monthly_kpi_target || 0);
        const monthlyAutoSummary = computeMonthlyAutoSummary({
            previousTotals,
            todayValues: existingReport?.form_values || {},
            staffFields: config.staff_fields,
            monthlyKpiTarget,
            reportDate: targetDate
        });

        const recentCustomers = typeof repository.findRecentCustomersForBranch === 'function'
            ? await repository.findRecentCustomersForBranch({ telegramGroupId, days: 3 }).catch(() => [])
            : [];

        return {
            ok: true,
            group: {
                telegram_group_id: group.telegram_group_id,
                group_name: group.group_name
            },
            reportDate: targetDate,
            monthInfo,
            employee: (employee || roleRow)
                ? {
                    id: employee?.id || null,
                    full_name: resolvedName,
                    position: resolvedPosition,
                    role: roleRow?.role || null
                }
                : null,
            roleAuthorized: isAdminUser(telegramUserId)
                || !roleStatus?.hasConfiguredRoles
                || ['REPORTER', 'APPROVER'].includes(String(roleRow?.role || '').toUpperCase()),
            config,
            existingReport,
            monthlyBeforeTodayTotals: previousTotals,
            monthlyKpiTarget,
            monthlyAutoSummary,
            recentCustomers
        };
    }

    async function searchRecentCustomers({ telegramGroupId, query = '' }) {
        if (typeof repository.findRecentCustomersForBranch !== 'function') {
            return { ok: true, customers: [] };
        }
        const customers = await repository.findRecentCustomersForBranch({
            telegramGroupId,
            days: 3,
            search: query
        });
        return { ok: true, customers };
    }

    async function submitReport({
        telegramGroupId,
        telegramUserId,
        payload = {},
        bot = null
    }) {
        const reportDate = payload.report_date || getTodayDateVN();
        const lockKey = `${String(telegramGroupId)}:${String(telegramUserId)}:${String(reportDate)}`;
        const previousLock = inflightSubmitMap.get(lockKey) || Promise.resolve();
        const runTask = previousLock
            .catch(() => {})
            .then(() => executeSubmitReport({ telegramGroupId, telegramUserId, payload, bot }));
        inflightSubmitMap.set(lockKey, runTask);
        try {
            return await runTask;
        } finally {
            if (inflightSubmitMap.get(lockKey) === runTask) {
                inflightSubmitMap.delete(lockKey);
            }
        }
    }

    async function executeSubmitReport({
        telegramGroupId,
        telegramUserId,
        payload = {},
        bot = null
    }) {
        const group = await repository.findGroupByTelegramId(telegramGroupId);
        if (!group || group.bot_role !== 'branch_report') {
            return { ok: false, status: 403, message: 'Nhóm chưa được kích hoạt chức năng Báo cáo cơ sở.' };
        }

        const reportDate = payload.report_date || getTodayDateVN();
        const config = await repository.getConfig(telegramGroupId);
        const employee = await repository.findEmployeeByTelegramIdInGroup(telegramGroupId, telegramUserId);
        const roleStatus = typeof repository.getMemberRoleStatus === 'function'
            ? await repository.getMemberRoleStatus(telegramGroupId, telegramUserId)
            : { hasConfiguredRoles: false, memberRoleRow: null };
        const roleRow = roleStatus?.memberRoleRow || null;
        const assignedRole = String(roleRow?.role || '').toUpperCase();
        const isRoleAllowed = isAdminUser(telegramUserId)
            || !roleStatus?.hasConfiguredRoles
            || assignedRole === 'REPORTER'
            || assignedRole === 'APPROVER';

        if (!isRoleAllowed) {
            return {
                ok: false,
                status: 403,
                message: 'Tài khoản của bạn chưa được gán vai trò Báo cáo (REPORTER/APPROVER) trong nhóm này.'
            };
        }

        const fallbackName = employee?.full_name || roleRow?.display_name || roleRow?.full_name || '';
        const fallbackPosition = roleRow?.position || employee?.position || employee?.role || '';

        const validation = validateAndComputeReport({
            staffName: payload.staff_name || fallbackName,
            position: payload.position !== undefined ? payload.position : fallbackPosition,
            rawValues: payload.form_values || payload.values || {},
            staffFields: config.staff_fields,
            crossCheckMode: config.features.cross_check_mode,
            ignoreWarnings: Boolean(payload.ignore_warnings)
        });

        if (!validation.ok) {
            return {
                ok: false,
                status: validation.needsConfirmation ? 200 : 400,
                needsConfirmation: Boolean(validation.needsConfirmation),
                blockedByCrossCheck: Boolean(validation.blockedByCrossCheck),
                errors: validation.errors,
                warnings: validation.warnings,
                message: validation.errors[0] || validation.warnings[0] || 'Dữ liệu không hợp lệ'
            };
        }

        const existing = await repository.findReportByUserAndDate(telegramGroupId, telegramUserId, reportDate);
        const unchanged = Boolean(existing && isSameReportPayload(existing, validation));

        const saved = unchanged
            ? existing
            : await repository.upsertDailyReport({
                telegramGroupId,
                employeeId: employee?.id || null,
                telegramId: String(telegramUserId),
                reportDate,
                staffName: validation.staffName,
                position: validation.position,
                formValues: validation.formValues,
                computedValues: validation.computedValues,
                fieldsSnapshot: validation.fieldsSnapshot,
                schemaVersion: config.schema_version,
                submittedBy: `tg:${telegramUserId}`
            });

        // Tính BC tổng tự động (lũy kế tháng + Warning KPI) sau khi lưu
        const monthInfo = getMonthRangeInfo(reportDate);
        const prevMonthReports = typeof repository.findMonthReportsForUser === 'function'
            ? await repository.findMonthReportsForUser({
                telegramGroupId,
                telegramId: telegramUserId,
                monthStart: monthInfo.monthStart,
                endDate: reportDate,
                excludeDate: reportDate
            })
            : [];
        const previousTotals = sumNumericFormValues(prevMonthReports, config.staff_fields);
        const kpiRow = typeof repository.getEmployeeKpi === 'function'
            ? await repository.getEmployeeKpi({
                telegramGroupId,
                telegramId: telegramUserId,
                monthKey: monthInfo.monthKey
            })
            : null;
        const monthlyAutoSummary = computeMonthlyAutoSummary({
            previousTotals,
            todayValues: saved.form_values || {},
            staffFields: config.staff_fields,
            monthlyKpiTarget: Number(kpiRow?.monthly_kpi_target || 0),
            reportDate
        });

        // Nếu dữ liệu giống hệt báo cáo vừa nộp -> không gửi lặp lại làm rác nhóm Telegram
        if (!unchanged && bot && typeof sendMessageToRoleGroup === 'function') {
            await publishOrUpdateDailySummaryMessage({
                telegramGroupId,
                reportDate,
                bot,
                fallbackReport: saved,
                fallbackMsgId: existing?.telegram_message_id || null,
                savedReportId: saved.id,
                sourceTag: 'branch_report_submit'
            });
        }

        // Đồng bộ Google Sheet chạy nền, không chặn phản hồi cho nhân viên
        if (!unchanged && sheetSync && group.customer_sheet_id) {
            syncDayToSheet({ telegramGroupId, reportDate }).catch(err => {
                console.error('[BranchReport Sheet] Lỗi đồng bộ sau khi nộp báo cáo:', err.message || err);
            });
        }

        return {
            ok: true,
            isUpdate: Boolean(existing),
            unchanged,
            warnings: validation.warnings,
            report: saved,
            monthlyAutoSummary
        };
    }

    async function publishOrUpdateDailySummaryMessage({
        telegramGroupId,
        reportDate,
        bot,
        overview = null,
        fallbackReport = null,
        fallbackMsgId = null,
        savedReportId = null,
        sourceTag = 'branch_report_daily_summary'
    }) {
        if (!bot || typeof sendMessageToRoleGroup !== 'function') return null;

        let summaryOverview = overview;
        if (!summaryOverview) {
            if (typeof repository.findReportsByGroupAndRange === 'function') {
                summaryOverview = await getDailyOverview({ telegramGroupId, reportDate });
            } else {
                const group = await repository.findGroupByTelegramId(telegramGroupId);
                const config = await repository.getConfig(telegramGroupId);
                const reports = fallbackReport ? [fallbackReport] : [];
                const aggregate = aggregateBranchSummary({
                    reports,
                    supplement: null,
                    staffFields: config.staff_fields,
                    supplementFields: config.supplement_fields
                });
                const monthInfo = getMonthRangeInfo(reportDate);
                const monthReports = fallbackReport ? [fallbackReport] : [];
                const monthlyAutoSummary = computeMonthlyAutoSummary({
                    previousTotals: sumNumericFormValues(monthReports, config.staff_fields),
                    todayValues: {},
                    staffFields: config.staff_fields,
                    monthlyKpiTarget: 0,
                    reportDate
                });
                summaryOverview = {
                    group,
                    reportDate,
                    monthInfo,
                    config,
                    reports,
                    aggregate,
                    monthlyAutoSummary,
                    employeeKpiStatuses: [],
                    missingEmployees: [],
                    exemptedEmployees: []
                };
            }
        }

        const text = buildDailySummaryMessage({
            groupName: summaryOverview.group?.group_name,
            reportDate,
            reports: summaryOverview.reports,
            aggregate: summaryOverview.aggregate,
            monthlyAutoSummary: summaryOverview.monthlyAutoSummary,
            warningEmployees: (summaryOverview.employeeKpiStatuses || []).filter(e => e.kpi?.isWarning),
            employeeKpiStatuses: summaryOverview.employeeKpiStatuses || [],
            staffFields: summaryOverview.config.staff_fields,
            missingEmployees: summaryOverview.missingEmployees,
            exemptedEmployees: summaryOverview.exemptedEmployees
        });

        const storedMsgId = typeof repository.getDailySummaryMessageId === 'function'
            ? await repository.getDailySummaryMessageId(telegramGroupId, reportDate).catch(() => null)
            : null;
        const targetMsgId = storedMsgId || fallbackMsgId;
        const tgClient = bot.telegram || bot;
        let editedInPlace = false;

        if (targetMsgId && typeof tgClient?.editMessageText === 'function') {
            try {
                await tgClient.editMessageText(
                    String(telegramGroupId),
                    Number(targetMsgId),
                    undefined,
                    text,
                    { parse_mode: 'HTML' }
                );
                editedInPlace = true;
            } catch (editErr) {
                const errMsg = String(editErr?.message || '');
                if (errMsg.toLowerCase().includes('message is not modified')) {
                    editedInPlace = true;
                }
            }
        }

        if (!editedInPlace) {
            const sentMsg = await sendMessageToRoleGroup(
                bot,
                telegramGroupId,
                'branch_report',
                text,
                { parse_mode: 'HTML' },
                sourceTag
            );
            if (sentMsg?.message_id) {
                if (typeof repository.upsertDailySummaryMessageId === 'function') {
                    await repository.upsertDailySummaryMessageId(telegramGroupId, reportDate, sentMsg.message_id).catch(() => {});
                }
                if (savedReportId && typeof repository.updateReportMessageId === 'function') {
                    await repository.updateReportMessageId(savedReportId, sentMsg.message_id).catch(() => {});
                }
            }
            return sentMsg;
        }
        return { message_id: targetMsgId, editedInPlace: true };
    }

    async function getDailyOverview({ telegramGroupId, reportDate = null, startDate = null, endDate = null }) {
        const targetDate = endDate || reportDate || getTodayDateVN();
        const rangeStart = startDate || targetDate;
        const rangeEnd = endDate || targetDate;
        const group = await repository.findGroupByTelegramId(telegramGroupId);
        const config = await repository.getConfig(telegramGroupId);
        const reports = typeof repository.findReportsByGroupAndRange === 'function'
            ? await repository.findReportsByGroupAndRange({
                telegramGroupId,
                startDate: rangeStart,
                endDate: rangeEnd
            })
            : [];
        const supplement = typeof repository.getSupplement === 'function'
            ? await repository.getSupplement(telegramGroupId, targetDate)
            : null;
        const roster = typeof repository.findExemptStatusForGroup === 'function'
            ? await repository.findExemptStatusForGroup({
                telegramGroupId,
                reportDate: targetDate,
                autoSyncTimekeepOff: config.features.auto_sync_timekeep_off !== false
            })
            : { isCompanyHoliday: false, allMembers: [], workingMembers: [], exemptedMembers: [] };

        const submittedTgIds = new Set(reports.map(r => String(r.telegram_id)));
        const missingEmployees = roster.workingMembers.filter(m => {
            const tokens = String(m.telegram_id || '').replace(/\s+/g, '').split(',').filter(Boolean);
            return tokens.length === 0 || !tokens.some(t => submittedTgIds.has(t));
        });

        const phones = await repository.getBranchPhoneCounts?.(telegramGroupId, rangeStart, rangeEnd);
        const aggregate = aggregateBranchSummary({
            reports,
            phoneCounts: phones?.range,
            supplement,
            staffFields: config.staff_fields,
            supplementFields: config.supplement_fields
        });

        // BC tổng tự động lũy kế tháng của cả cơ sở + KPI theo từng nhân viên
        const monthInfo = getMonthRangeInfo(targetDate);
        const monthReports = typeof repository.findMonthReportsForGroup === 'function'
            ? await repository.findMonthReportsForGroup({
                telegramGroupId,
                monthStart: monthInfo.monthStart,
                endDate: targetDate
            })
            : reports;
        const kpiRows = typeof repository.listEmployeeKpis === 'function'
            ? await repository.listEmployeeKpis({ telegramGroupId, monthKey: monthInfo.monthKey })
            : [];
        const kpiRowMap = new Map(kpiRows.map(k => [String(k.telegram_id), k]));

        const groupMonthTotals = sumNumericFormValues(monthReports, config.staff_fields);
        if (phones) {
            groupMonthTotals.don_moi = phones.month.newC;
            groupMonthTotals.don_cu = phones.month.oldC;
        }
        const totalGroupKpi = kpiRows.reduce((sum, k) => sum + Number(k.monthly_kpi_target || 0), 0);
        const monthlyAutoSummary = computeMonthlyAutoSummary({
            previousTotals: groupMonthTotals,
            todayValues: {},
            staffFields: config.staff_fields,
            monthlyKpiTarget: totalGroupKpi,
            reportDate: targetDate
        });

        // Gom nhân sự từ roster + những người đã nộp trong tháng + KPI đã đặt thủ công
        const staffMap = new Map();
        for (const m of (roster.allMembers || [])) {
            const tg = String(m.telegram_id || '').split(',')[0].trim();
            if (!tg) continue;
            staffMap.set(tg, { telegram_id: tg, full_name: m.full_name, position: m.position || m.role || '', isManualKpi: false });
        }
        for (const r of monthReports) {
            const tg = String(r.telegram_id || '').trim();
            if (!tg) continue;
            if (!staffMap.has(tg)) {
                staffMap.set(tg, { telegram_id: tg, full_name: r.staff_name, position: r.position || '', isManualKpi: false });
            }
        }
        for (const k of kpiRows) {
            const tg = String(k.telegram_id || '').trim();
            if (!tg) continue;
            if (!staffMap.has(tg)) {
                staffMap.set(tg, { telegram_id: tg, full_name: k.staff_name || tg, position: '', isManualKpi: true });
            }
        }

        const employeeKpiStatuses = [];
        for (const [tg, info] of staffMap.entries()) {
            const userMonthReports = monthReports.filter(r => String(r.telegram_id) === tg);
            const userTotals = sumNumericFormValues(userMonthReports, config.staff_fields);
            const kpiRecord = kpiRowMap.get(tg) || null;
            const userAuto = computeMonthlyAutoSummary({
                previousTotals: userTotals,
                todayValues: {},
                staffFields: config.staff_fields,
                monthlyKpiTarget: Number(kpiRecord?.monthly_kpi_target || 0),
                kpiConfig: kpiRecord,
                reportDate: targetDate
            });
            employeeKpiStatuses.push({
                telegram_id: tg,
                full_name: info.full_name,
                position: info.position,
                isManualKpi: info.isManualKpi,
                hasSavedKpi: kpiRowMap.has(tg),
                reportDaysCount: userMonthReports.length,
                monthlyTotals: userAuto.totals,
                monthlyAutoSummary: userAuto,
                tongToi: userAuto.tongToi,
                tongDs: userAuto.tongDs,
                kpi: userAuto.kpi
            });
        }
        employeeKpiStatuses.sort((a, b) => a.full_name.localeCompare(b.full_name, 'vi'));

        return {
            group,
            reportDate: targetDate,
            monthInfo,
            config,
            reports,
            supplement,
            aggregate,
            monthlyAutoSummary,
            employeeKpiStatuses,
            roster,
            missingEmployees,
            exemptedEmployees: roster.exemptedMembers
        };
    }

    async function sendGroupReminder({ telegramGroupId, reportDate = null, bot, force = false }) {
        const targetDate = reportDate || getTodayDateVN();
        const group = await repository.findGroupByTelegramId(telegramGroupId);
        if (!group || group.bot_role !== 'branch_report') {
            return { sent: false, reason: 'not_branch_report_group' };
        }

        const overview = await getDailyOverview({ telegramGroupId, reportDate: targetDate });
        if (overview.roster.isCompanyHoliday && !force) {
            return { sent: false, reason: 'company_holiday' };
        }
        if (overview.missingEmployees.length === 0) {
            return { sent: false, reason: 'all_submitted' };
        }

        if (!force) {
            const claimed = await repository.tryClaimCronRun({
                telegramGroupId,
                jobType: 'REMINDER',
                reportDate: targetDate
            });
            if (!claimed) {
                return { sent: false, reason: 'already_sent' };
            }
        }

        const text = buildReminderMessage({
            groupName: group.group_name,
            reportDate: targetDate,
            deadlineTime: overview.config.features.deadline_time,
            missingEmployees: overview.missingEmployees
        });

        const formUrl = buildBranchReportDeepLink({
            telegramGroupId,
            botUsername: bot?.botInfo?.username
        });

        if (bot && typeof sendMessageToRoleGroup === 'function') {
            await sendMessageToRoleGroup(
                bot,
                telegramGroupId,
                'branch_report',
                text,
                {
                    parse_mode: 'HTML',
                    reply_markup: {
                        inline_keyboard: [[{ text: '📝 Điền Báo Cáo Cơ Sở', url: formUrl }]]
                    }
                },
                'branch_report_reminder'
            );
        }

        return { sent: true, missingCount: overview.missingEmployees.length };
    }

    async function sendDailySummary({ telegramGroupId, reportDate = null, bot, force = false }) {
        const targetDate = reportDate || getTodayDateVN();
        const group = await repository.findGroupByTelegramId(telegramGroupId);
        if (!group || group.bot_role !== 'branch_report') {
            return { sent: false, reason: 'not_branch_report_group' };
        }

        const overview = await getDailyOverview({ telegramGroupId, reportDate: targetDate });
        if (overview.roster.isCompanyHoliday && !force && overview.reports.length === 0) {
            return { sent: false, reason: 'company_holiday' };
        }

        if (!force) {
            const claimed = await repository.tryClaimCronRun({
                telegramGroupId,
                jobType: 'SUMMARY',
                reportDate: targetDate
            });
            if (!claimed) {
                return { sent: false, reason: 'already_sent' };
            }
        }

        await publishOrUpdateDailySummaryMessage({
            telegramGroupId,
            reportDate: targetDate,
            bot,
            overview,
            sourceTag: 'branch_report_daily_summary'
        });

        if (sheetSync && group.customer_sheet_id) {
            syncDayToSheet({ telegramGroupId, reportDate: targetDate }).catch(err => {
                console.error('[BranchReport Sheet] Lỗi đồng bộ sau chốt tổng hợp ngày:', err.message || err);
            });
        }

        return { sent: true, reportCount: overview.reports.length };
    }

    async function syncDayToSheet({ telegramGroupId, reportDate = null }) {
        const targetDate = reportDate || getTodayDateVN();
        const group = await repository.findGroupByTelegramId(telegramGroupId);
        if (!group) {
            return { ok: false, status: 404, message: 'Không tìm thấy nhóm cơ sở.' };
        }
        if (!group.customer_sheet_id) {
            return { ok: false, status: 400, message: 'Nhóm này chưa gắn link/ID Google Sheet trong tab Cấu hình nhóm.' };
        }
        if (!sheetSync) {
            return { ok: false, status: 500, message: 'Chưa khởi tạo kết nối Google Sheets.' };
        }

        const overview = await getDailyOverview({ telegramGroupId, reportDate: targetDate });
        return sheetSync.syncOverviewToSheet({
            spreadsheetId: group.customer_sheet_id,
            overview: { ...overview, group }
        });
    }

    async function getPersonalMonthlySummary({ telegramGroupId, telegramUserId, fallbackName = '', reportDate = null }) {
        const targetDate = reportDate || getTodayDateVN();
        const group = await repository.findGroupByTelegramId(telegramGroupId);
        if (!group || group.bot_role !== 'branch_report') {
            return { ok: false, message: 'Nhóm này chưa được cấu hình Báo cáo cơ sở.' };
        }

        const config = await repository.getConfig(telegramGroupId);
        const employee = await repository.findEmployeeByTelegramIdInGroup(telegramGroupId, telegramUserId);
        const monthInfo = getMonthRangeInfo(targetDate);

        const monthReports = typeof repository.findMonthReportsForUser === 'function'
            ? await repository.findMonthReportsForUser({
                telegramGroupId,
                telegramId: telegramUserId,
                monthStart: monthInfo.monthStart,
                endDate: targetDate
            })
            : [];

        const totals = sumNumericFormValues(monthReports, config.staff_fields);
        const kpiRow = typeof repository.getEmployeeKpi === 'function'
            ? await repository.getEmployeeKpi({
                telegramGroupId,
                telegramId: telegramUserId,
                monthKey: monthInfo.monthKey
            })
            : null;

        const monthlyAutoSummary = computeMonthlyAutoSummary({
            previousTotals: totals,
            todayValues: {},
            staffFields: config.staff_fields,
            monthlyKpiTarget: Number(kpiRow?.monthly_kpi_target || 0),
            kpiConfig: kpiRow,
            reportDate: targetDate
        });

        const latestReport = monthReports[monthReports.length - 1] || null;
        const staffName = employee?.full_name || latestReport?.staff_name || fallbackName || `User ${telegramUserId}`;
        const position = employee?.position || employee?.role || latestReport?.position || '';

        const html = buildPersonalSalesMessage({
            groupName: group.group_name,
            staffName,
            position,
            reportDate: targetDate,
            monthInfo,
            monthReports,
            monthlyAutoSummary
        });

        return {
            ok: true,
            group,
            staffName,
            monthInfo,
            monthReports,
            monthlyAutoSummary,
            html
        };
    }

    return {
        getBootstrap,
        searchRecentCustomers,
        submitReport,
        getDailyOverview,
        sendGroupReminder,
        sendDailySummary,
        syncDayToSheet,
        getPersonalMonthlySummary
    };
}
