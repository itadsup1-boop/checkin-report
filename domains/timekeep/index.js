/**
 * CỔNG DUY NHẤT của domain chấm công.
 *
 * Code ngoài domain chỉ được import file này. Đừng import thẳng vào
 * `application/`, `infrastructure/` hay `interfaces/` — đó là ruột, đổi lúc nào
 * cũng được miễn cổng này giữ nguyên.
 *
 * Phạm vi: đăng ký nhân sự · mở/đóng đăng ký lịch · cấu hình nhóm · bảng điều
 * khiển · quản trị ca trực · đồng bộ Sheet · cron xuất Sheet 23:00 · đăng ký
 * lịch tuần (Mini App + duyệt >= 2 ngày nghỉ) · xin nghỉ đột xuất/đi muộn ·
 * điểm danh video (Mini App + Telegram) · số liệu cá nhân · cron chấm công mỗi
 * phút (nhắc ca, phạt muộn, chốt vắng 14:00) · cron nhắc lịch Chủ Nhật · xuất
 * Excel điểm danh.
 */

import { createEmployeeRepository } from './infrastructure/postgres/employee-repository.js';
import { createScheduleRepository } from './infrastructure/postgres/schedule-repository.js';
import { createGroupSettingsRepository } from './infrastructure/postgres/group-settings-repository.js';
import { createAttendanceRepository } from './infrastructure/postgres/attendance-repository.js';
import { createAttendanceCronRepository } from './infrastructure/postgres/attendance-cron-repository.js';
import { createCheckinRepository } from './infrastructure/postgres/checkin-repository.js';
import { createWeeklyPenaltyRepository } from './infrastructure/postgres/weekly-penalty-repository.js';
import { createSundayReminderRepository } from './infrastructure/postgres/sunday-reminder-repository.js';
import { createRegistrationReviewRepository } from './infrastructure/postgres/registration-review-repository.js';
import { createDailyExportSheet } from './infrastructure/google-sheet/daily-export-sheet.js';

import { createRegisterEmployeeService } from './application/register-employee.js';
import { createToggleScheduleRegistration } from './application/toggle-schedule-registration.js';
import { createSaveGroupSettings } from './application/save-group-settings.js';
import { createBuildAttendanceDashboard } from './application/build-attendance-dashboard.js';
import { createManageAdminSchedules } from './application/manage-admin-schedules.js';
import { createExportDailySheet } from './application/export-daily-sheet.js';
import { createGetScheduleView } from './application/get-schedule-view.js';
import { createSaveWeeklySchedule } from './application/save-weekly-schedule.js';
import { createSaveLeaveRequest } from './application/save-leave-request.js';
import { createReviewLeaveRequest } from './application/review-leave-request.js';
import { createSaveCheckin } from './application/save-checkin.js';
import { createGetPersonalStats } from './application/get-personal-stats.js';
import { createRunShiftReminders } from './application/run-shift-reminders.js';
import { createRunLatePenaltyCheck } from './application/run-late-penalty-check.js';
import { createSendSundayScheduleReminder } from './application/send-sunday-schedule-reminder.js';
import { createExportAttendanceExcel } from './application/export-attendance-excel.js';
import { createScanMarketingCheckout } from './application/scan-marketing-checkout.js';
import { createRunWeeklyPenaltySummary } from './application/run-weekly-penalty-summary.js';
import { createReviewRegistrationService } from './application/review-registration.js';
import {
    finalizeUnauthorizedAbsences, getPendingAbsenceNotifications, markAbsenceNotificationsSent,
    groupAbsenceNotifications, buildAbsenceNotificationText
} from './application/attendance-penalties.js';

import { registerTimekeepRegistrationRoutes } from './interfaces/miniapp-api/registration-routes.js';
import { registerTimekeepSettingsRoutes } from './interfaces/admin-api/settings-routes.js';
import { registerTimekeepDashboardRoutes } from './interfaces/admin-api/dashboard-routes.js';
import { registerTimekeepScheduleRoutes } from './interfaces/admin-api/schedule-routes.js';
import { registerExportExcelRoutes } from './interfaces/admin-api/export-excel-routes.js';
import { registerRegistrationReviewRoutes } from './interfaces/admin-api/registration-review-routes.js';
import { registerScheduleMiniAppRoutes } from './interfaces/miniapp-api/schedule-mini-app-routes.js';
import { registerLeaveRequestRoutes } from './interfaces/miniapp-api/leave-request-routes.js';
import { registerCheckinRoutes } from './interfaces/miniapp-api/checkin-routes.js';
import { registerPersonalStatsRoutes } from './interfaces/miniapp-api/personal-stats-routes.js';
import { registerLeaveApprovalActions } from './interfaces/telegram/register-leave-approval-actions.js';
import { registerVideoCheckinHandler } from './interfaces/telegram/register-video-checkin-handler.js';
import { registerLateReportHandler } from './interfaces/telegram/register-late-report-handler.js';
import { registerTimekeepCrons } from './interfaces/cron/register-export-cron.js';
import { registerAttendanceCron } from './interfaces/cron/register-attendance-cron.js';
import { registerSundayReminderCrons } from './interfaces/cron/register-sunday-reminder-crons.js';
import { registerWeeklyPenaltyCron } from './interfaces/cron/register-weekly-penalty-cron.js';

// Only rounded cells leave this server. Never send Telegram or employee data.
const areaCache = new Map();

function formatParts(parts) {
    return [...new Set(parts.filter(v => typeof v === 'string' && v.trim()).map(v => v.trim()))].join(', ').slice(0, 100);
}

async function lookupPhoton(lat, lon, request) {
    try {
        const res = await request('https://photon.komoot.io/reverse?lat=' + lat + '&lon=' + lon + '&limit=1&radius=0.3', {
            signal: AbortSignal.timeout(2000), headers: { 'Accept-Language': 'vi' }
        });
        if (!res.ok) return '';
        const p = (await res.json())?.features?.[0]?.properties;
        if (!p) return '';
        const street = p.street || (p.osm_key === 'highway' ? p.name : '');
        return formatParts([street, p.district || p.locality, p.city || p.county || p.state]);
    } catch { return ''; }
}

async function lookupNominatim(lat, lon, request) {
    try {
        const res = await request(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&accept-language=vi&zoom=18`,
            {
                signal: AbortSignal.timeout(3000),
                headers: { 'User-Agent': 'MeditechTimekeepBot/1.0 (admin@adsup.vn)', 'Accept-Language': 'vi' }
            }
        );
        if (!res.ok) return '';
        const data = await res.json();
        const a = data?.address || {};
        const road = [a.house_number, a.road || a.pedestrian || a.residential].filter(Boolean).join(' ').trim() || data?.name || '';
        const ward = a.suburb || a.quarter || a.neighbourhood || a.village || '';
        const district = a.city_district || a.district || a.county || '';
        const city = a.city || a.state || '';
        return formatParts([road, ward, district, city]);
    } catch { return ''; }
}

async function lookupBigDataCloud(lat, lon, request) {
    try {
        const res = await request(
            `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=vi`,
            { signal: AbortSignal.timeout(2500) }
        );
        if (!res.ok) return '';
        const data = await res.json();
        return formatParts([data?.locality, data?.city || data?.principalSubdivision]);
    } catch { return ''; }
}

export async function lookupAttendanceArea(location, request = fetch) {
    if (!location?.valid) return '';
    const lat = location.latitude.toFixed(3);
    const lon = location.longitude.toFixed(3);
    const key = lat + ',' + lon;
    const cached = areaCache.get(key);
    if (cached?.until > Date.now()) return cached.value;
    if (areaCache.size >= 512) areaCache.delete(areaCache.keys().next().value);
    const entry = { until: Date.now() + 30000 };
    entry.value = (async () => {
        const name = (await lookupPhoton(lat, lon, request))
            || (await lookupNominatim(lat, lon, request))
            || (await lookupBigDataCloud(lat, lon, request));
        if (name) entry.until = Date.now() + 86400000;
        return name;
    })();
    areaCache.set(key, entry);
    return entry.value;
}

export function registerTimekeepModule({
    botApp,
    bot,
    pool,
    cron,
    kpiGroupRoles,
    registerEmployeeInKpiGroup,
    syncAllTimekeepSheets,
    adminIds,
    spreadsheetId,
    findEmployeeForTimekeepContext,
    requireGroupRole,
    sendMessageToRoleGroup,
    sendVideoToRoleGroup,
    sendPhotoToRoleGroup = async () => ({}),
    multer,
    fs,
    path,
    exec,
    moment,
    crypto,
    ExcelJS,
    checkinUploadDir,
    extraUnannouncedLatePenaltyEnabled = false,
    cors,
    corsOptions,
    isCompanyHoliday = async () => null
}) {
    const employees = createEmployeeRepository({ pool });
    const schedules = createScheduleRepository({ pool });
    const groupSettings = createGroupSettingsRepository({ pool });
    const attendance = createAttendanceRepository({ pool });
    const attendanceCron = createAttendanceCronRepository({ pool });
    const checkins = createCheckinRepository({ pool });
    const weeklyPenalties = createWeeklyPenaltyRepository({ pool });
    const sundayReminders = createSundayReminderRepository({ pool });
    const exportSheet = createDailyExportSheet({ spreadsheetId });

    // Đọc ADMIN_IDS mỗi lần gọi, không chụp lại một lần: chủ hệ thống sửa .env là
    // có hiệu lực ngay, không phải khởi động lại bot. Giữ đúng thói quen cũ.
    const isSystemAdmin = telegramId =>
        Boolean(adminIds()) && adminIds().split(',').includes(String(telegramId));

    // Bó sẵn `pool` — các application/ service ở dưới gọi hàm này chỉ với
    // (telegramId, chatId), không phải tự truyền pool mỗi lần.
    const findEmployeeContext = (telegramId, chatId) => findEmployeeForTimekeepContext(pool, telegramId, chatId);

    const registerEmployee = createRegisterEmployeeService({
        pool, repository: employees, kpiGroupRoles, registerInKpiGroup: registerEmployeeInKpiGroup
    });
    const toggleScheduleRegistration = createToggleScheduleRegistration({
        repository: schedules, isSystemAdmin
    });
    const saveGroupSettings = createSaveGroupSettings({ repository: groupSettings });
    const buildAttendanceDashboard = createBuildAttendanceDashboard({ repository: attendance });
    const manageSchedules = createManageAdminSchedules({
        repository: schedules, syncSheets: syncAllTimekeepSheets
    });
    const exportDailySheet = createExportDailySheet({
        repository: attendance, sheetWriter: exportSheet, syncExisting: syncAllTimekeepSheets
    });

    const { getScheduleView } = createGetScheduleView({
        repository: schedules, checkinRepository: checkins, findEmployeeContext, isSystemAdmin, moment
    });
    const { saveWeeklySchedule } = createSaveWeeklySchedule({
        repository: schedules, findEmployeeContext, isSystemAdmin,
        syncSheets: syncAllTimekeepSheets, fs, path, moment,
        uploadDir: path.join(path.dirname(checkinUploadDir), 'proofs'),
        bot, sendMessageToRoleGroup, publicBaseUrl: process.env.MINI_APP_URL || 'https://bot.adsup.vn'
    });
    const { saveLeaveRequest } = createSaveLeaveRequest({
        pool, repository: schedules, findEmployeeContext, isSystemAdmin,
        syncSheets: syncAllTimekeepSheets, fs, path, moment,
        uploadDir: path.join(path.dirname(checkinUploadDir), 'proofs'),
        bot, sendMessageToRoleGroup,
        publicBaseUrl: process.env.MINI_APP_URL || 'https://YOUR_TUNNEL.trycloudflare.com'
    });
    const { reviewLeaveRequest, excusePenalty } = createReviewLeaveRequest({
        pool, isSystemAdmin, isManager: schedules.isManager, moment, syncSheets: syncAllTimekeepSheets
    });
    const { saveCheckin } = createSaveCheckin({
        lookupAttendanceArea,
        checkinRepository: checkins, scheduleRepository: schedules, findEmployeeContext, isSystemAdmin,
        moment, fs, path, exec, bot, sendVideoToRoleGroup, sendPhotoToRoleGroup, uploadDir: checkinUploadDir, syncSheets: syncAllTimekeepSheets
    });
    const { getPersonalStats } = createGetPersonalStats({
        attendanceRepository: attendance, scheduleRepository: schedules, findEmployeeContext, isSystemAdmin, moment
    });
    const { runShiftReminders } = createRunShiftReminders({ repository: attendanceCron, sendMessageToRoleGroup, bot, moment });
    const { runLatePenaltyCheck } = createRunLatePenaltyCheck({
        repository: attendanceCron, sendMessageToRoleGroup, bot, moment, extraUnannouncedLatePenaltyEnabled
    });
    const { sendSundayScheduleReminder } = createSendSundayScheduleReminder({ repository: sundayReminders, bot, moment, crypto });
    const { runWeeklyPenaltySummary } = createRunWeeklyPenaltySummary({
        repository: weeklyPenalties, sendMessageToRoleGroup, bot, moment
    });
    const { exportAttendanceExcel } = createExportAttendanceExcel({ repository: attendance, ExcelJS, moment });

    registerTimekeepRegistrationRoutes({
        botApp,
        registerEmployee,
        toggleScheduleRegistration,
        listActiveRegistrationRoles: employees.listActiveRegistrationRoles
    });
    registerTimekeepSettingsRoutes({ botApp, saveGroupSettings });
    registerTimekeepDashboardRoutes({ botApp, buildAttendanceDashboard });
    registerTimekeepScheduleRoutes({ botApp, manageSchedules, syncSheets: syncAllTimekeepSheets });
    registerExportExcelRoutes({ botApp, exportAttendanceExcel, cors, corsOptions });

    // Báo bù/lịch tuần đăng ký TRƯỚC các route '/api/timekeep/schedule/:id'-kiểu
    // wildcard nếu có; hiện các route Mini App ở đây đều có đường dẫn cụ thể, không
    // có ký tự đại diện, nên thứ tự không ảnh hưởng lẫn nhau.
    registerScheduleMiniAppRoutes({ botApp, getScheduleView, saveWeeklySchedule });
    const scanMarketingCheckout = createScanMarketingCheckout({
        checkinRepository: checkins,
        bot,
        sendMessageToRoleGroup,
        moment,
        syncSheets: syncAllTimekeepSheets,
        effectiveStartDate: '2026-09-29'
    });

    registerLeaveRequestRoutes({ botApp, saveLeaveRequest });
    registerCheckinRoutes({ botApp, multer, fs, path, uploadDir: checkinUploadDir, saveCheckin });
    registerPersonalStatsRoutes({ botApp, getPersonalStats });

    // bot tuỳ chọn: harness test đăng ký route không cần Telegraf.
    if (bot) {
        registerLeaveApprovalActions({ bot, requireGroupRole, reviewLeaveRequest, excusePenalty });
        registerVideoCheckinHandler({
            lookupAttendanceArea,
            bot, checkinRepository: checkins, findEmployeeContext, syncSheets: syncAllTimekeepSheets, moment
        });
        registerLateReportHandler({ bot, findEmployeeContext, saveLeaveRequest, moment, scheduleRepository: schedules });
    }

    // cron tuỳ chọn: harness test đăng ký route không cần lịch chạy nền.
    const scheduledJobs = cron
        ? [
            ...registerTimekeepCrons({ cron, exportDailySheet }),
            registerAttendanceCron({
                cron, runShiftReminders, runLatePenaltyCheck,
                finalizeUnauthorizedAbsences, getPendingAbsenceNotifications, markAbsenceNotificationsSent,
                groupAbsenceNotifications, buildAbsenceNotificationText,
                scanMarketingCheckout,
                pool, sendMessageToRoleGroup, bot, syncSheets: syncAllTimekeepSheets, moment,
                isCompanyHoliday
            }),
            ...registerSundayReminderCrons({ cron, sendSundayScheduleReminder }),
            registerWeeklyPenaltyCron({ cron, runWeeklyPenaltySummary, moment })
        ]
        : [];

    return Object.freeze({
        registerEmployee, toggleScheduleRegistration, saveGroupSettings,
        buildAttendanceDashboard, manageSchedules, exportDailySheet,
        getScheduleView, saveWeeklySchedule, saveLeaveRequest, reviewLeaveRequest, excusePenalty,
        saveCheckin, getPersonalStats, exportAttendanceExcel, sendSundayScheduleReminder, scanMarketingCheckout,
        runWeeklyPenaltySummary,
        scheduledJobs
    });
}

/** Lắp riêng API duyệt đăng ký vào tiến trình Web Admin. */
export function registerTimekeepRegistrationReview({
    app,
    pool,
    getAdminAuthContext,
    kpiGroupRoles,
    registerEmployeeInKpiGroup
}) {
    const repository = createRegistrationReviewRepository({ pool });
    const reviewRegistrations = createReviewRegistrationService({
        pool,
        repository,
        kpiGroupRoles,
        registerInKpiGroup: registerEmployeeInKpiGroup
    });
    registerRegistrationReviewRoutes({ app, reviewRegistrations, getAdminAuthContext });
    return Object.freeze({ reviewRegistrations });
}
