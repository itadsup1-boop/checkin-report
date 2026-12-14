/**
 * CỔNG DUY NHẤT của domain hồ sơ khách hàng.
 *
 * Code ngoài domain chỉ được import file này. Đừng import thẳng vào
 * `application/`, `infrastructure/` hay `interfaces/` — đó là ruột, đổi lúc nào
 * cũng được miễn là cổng này giữ nguyên.
 *
 * Domain tự lắp: HTTP + handler Telegram + worker Drive + cron 22:00.
 *
 * @param {object} deps mọi thứ domain cần, do `apps/bot/timekeep_bot.js` truyền vào
 * @returns {{ processCustomerMediaQueue: Function, stopCustomerMediaWorker: Function }}
 */

import { createCustomerRepository } from './infrastructure/postgres/customer-repository.js';
import { createCustomerSalesRepository } from './infrastructure/postgres/customer-sales-repository.js';
import { createCustomerFormRepository } from './infrastructure/postgres/customer-form-repository.js';
import { createCustomerStaffRepository } from './infrastructure/postgres/customer-staff-repository.js';
import { createGroupReminderRepository } from './infrastructure/postgres/group-reminder-repository.js';
import { createCustomerDrive } from './infrastructure/drive/customer-drive.js';
import { createCustomerSheet } from './infrastructure/google-sheet/customer-sheet.js';
import { createCustomerSalesSheet } from './infrastructure/google-sheet/sales-sheet.js';
import { refreshLiveSales } from './infrastructure/google-sheet/live-sales-report.js';
import { createSalesReconcileSheet } from './infrastructure/google-sheet/sales-reconcile-sheet.js';
import { createCustomerNotifier } from './infrastructure/telegram/customer-notifier.js';
import { createCustomerRecordUseCase } from './application/create-customer-record.js';
import { createAcceptTelegramMedia } from './application/accept-telegram-media.js';
import { createTelegramMediaCollector } from './application/collect-telegram-media.js';
import { createSummarizeDailyCustomers } from './application/summarize-daily-customers.js';
import { createReviewCustomerSales } from './application/review-customer-sales.js';
import { registerCustomerRoutes } from './interfaces/miniapp-api/customer-routes.js';
import { registerCustomerPipelineRoutes } from './interfaces/miniapp-api/customer-pipeline-routes.js';
import { registerHandoverReview } from './interfaces/telegram/handover-review.js';
import { registerCustomerSalesAdminRoutes } from './interfaces/admin-api/customer-sales-admin-routes.js';
import { registerGroupReminderAdminRoutes } from './interfaces/admin-api/group-reminder-admin-routes.js';
import { registerCrossAuditRoutes } from './interfaces/admin-api/cross-audit-routes.js';
import { runMonthlySalesIntegrityAudit, formatSalesAuditAlertHtml } from './application/audit-sales-integrity.js';
import { registerCustomerMediaReply } from './interfaces/telegram/register-media-reply.js';
import { registerCustomerSalesApproval } from './interfaces/telegram/register-sales-approval.js';
import { registerSalesGroupButtons } from './interfaces/telegram/register-sales-group-buttons.js';
import { registerRecoveryCommand } from './interfaces/telegram/register-recovery-command.js';
import { registerCustomerDailySummary } from './interfaces/cron/register-daily-summary.js';
import { registerGroupRemindersCron } from './interfaces/cron/register-group-reminders-cron.js';
import { registerSalesRealtimeSyncCron } from './interfaces/cron/register-sales-realtime-sync-cron.js';
import { createTourReportRepository, createTourSheetSync } from '../scheduling/index.js';

export function registerCustomerModule({
    botApp,
    bot,
    pool,
    cron,
    moment,
    fs,
    escapeHtml,
    getGroupRole,
    authenticateTelegramMiniApp,
    uploadCustomerMedia,
    getOrCreateCustomerFolder,
    uploadToDrive,
    getCustomerDocForGroup,
    getDocById,
    driveParentFolderId
}) {
    const repository = createCustomerRepository({ pool });
    const salesRepository = createCustomerSalesRepository({ pool });
    const formRepository = createCustomerFormRepository({ pool });
    const staffRepository = createCustomerStaffRepository({ pool });
    const reminderRepository = createGroupReminderRepository({ pool });
    const drive = createCustomerDrive({
        getOrCreateCustomerFolder,
        uploadToDrive,
        defaultParentFolderId: driveParentFolderId
    });
    const sheet = createCustomerSheet({ getCustomerDocForGroup });
    const salesSheet = getDocById ? createCustomerSalesSheet({ getDocById, pool }) : null;
    const reconcileSheet = getDocById ? createSalesReconcileSheet({ getDocById }) : null;
    const notifier = createCustomerNotifier({ bot });

    // Ảnh reply có thể về trước khi hồ sơ tạo xong thư mục Drive. Map này là chỗ
    // hai luồng gặp nhau, nên phải dùng CHUNG một thể hiện cho cả use case ghi hồ
    // sơ lẫn worker tải file.
    const initializationJobs = new Map();

    const createCustomerRecord = createCustomerRecordUseCase({
        repository, staffRepository, salesRepository, salesSheet, bot, pool, drive, sheet, notifier, moment, fs, escapeHtml, initializationJobs
    });
    const acceptTelegramMedia = createAcceptTelegramMedia({ repository });
    const collector = createTelegramMediaCollector({ repository, drive, notifier, initializationJobs });
    const { summarizeDailyCustomers, sendEndOfDayReminder, debtList } = createSummarizeDailyCustomers({
        repository, notifier, moment, escapeHtml
    });
    const reviewCustomerSales = createReviewCustomerSales({ salesRepository, salesSheet });
    if (botApp) {
        botApp.locals = botApp.locals || {};
        botApp.locals.reviewCustomerSales = reviewCustomerSales;
        botApp.locals.salesSheet = salesSheet;
        botApp.locals.drive = drive;
        botApp.locals.notifier = notifier;
        botApp.locals.uploadCustomerMedia = uploadCustomerMedia;
        botApp.locals.refreshLiveSales = (sheetId) => refreshLiveSales(pool, getDocById, sheetId);
        botApp.locals.bot = bot;
    }

    const tourRepository = createTourReportRepository({ pool });
    const tourSheetSync = getDocById ? createTourSheetSync({ getDocById, pool, moment }) : null;

    registerCustomerRoutes({ botApp, authenticateTelegramMiniApp, uploadCustomerMedia, createCustomerRecord });
    registerHandoverReview({ botApp, bot, pool, authenticateTelegramMiniApp, salesSheet, salesRepository });
    registerCustomerPipelineRoutes({ botApp, pool, bot, notifier, drive, salesRepository, salesSheet, tourRepository, tourSheetSync, uploadCustomerMedia, escapeHtml, authenticateTelegramMiniApp });
    registerCustomerMediaReply({ bot, getGroupRole, acceptTelegramMedia });
    registerCustomerSalesApproval({ bot, reviewCustomerSales, staffRepository, escapeHtml });
    registerSalesGroupButtons({ bot, pool, staffRepository, formRepository, salesRepository, salesSheet, reminderRepository, reconcileSheet, escapeHtml, debtList });
    registerRecoveryCommand({
        bot, pool, salesRepository, salesSheet, reconcileSheet, reminderRepository,
        staffRepository, processCustomerMediaQueue: collector.processQueue, escapeHtml
    });
    registerCustomerDailySummary({ cron, summarizeDailyCustomers, sendEndOfDayReminder });
    registerGroupRemindersCron({ cron, pool, reminderRepository, staffRepository, notifier, reconcileSheet });
    registerSalesRealtimeSyncCron({ cron, salesRepository, salesSheet, refresh: () => refreshLiveSales(pool, getDocById) });

    // Tự động kiểm toán 5 lớp rủi ro doanh số mỗi ngày lúc 21:30 (giờ VN) — chỉ cảnh báo Admin khi có bất thường
    if (cron?.schedule && bot?.telegram?.sendMessage) {
        cron.schedule('30 21 * * *', async () => {
            try {
                const report = await runMonthlySalesIntegrityAudit({ pool });
                if (report.totalIssues <= 0) return;
                const html = formatSalesAuditAlertHtml(report.period, report, escapeHtml);
                const adminIds = String(process.env.ADMIN_IDS || '').split(',').map(s => s.trim()).filter(Boolean);
                for (const aid of adminIds) {
                    await bot.telegram.sendMessage(aid, html, { parse_mode: 'HTML' }).catch(() => {});
                }
            } catch (err) {
                console.error('[SalesIntegrityAudit Cron] Error:', err?.message || err);
            }
        }, { timezone: 'Asia/Ho_Chi_Minh' });
    }

    const stopCustomerMediaWorker = collector.start();

    return {
        processCustomerMediaQueue: collector.processQueue,
        stopCustomerMediaWorker,
        reviewCustomerSales
    };
}

/** Lắp API quản trị Form báo cáo & CRUD xét duyệt doanh số vào tiến trình Web Admin (apps/api). */
export function registerCustomerSalesAdminModule({ app, pool, getDocById }) {
    const formRepository = createCustomerFormRepository({ pool });
    const staffRepository = createCustomerStaffRepository({ pool });
    const reminderRepository = createGroupReminderRepository({ pool });
    const salesRepository = createCustomerSalesRepository({ pool });
    const salesSheet = getDocById ? createCustomerSalesSheet({ getDocById, pool }) : null;
    const reconcileSheet = getDocById ? createSalesReconcileSheet({ getDocById }) : null;
    const reviewCustomerSales = createReviewCustomerSales({ salesRepository, salesSheet });
    registerCustomerSalesAdminRoutes({
        app,
        formRepository,
        staffRepository,
        reviewCustomerSales,
        salesSheet,
        refreshLiveSales: getDocById ? (sheetId) => refreshLiveSales(pool, getDocById, sheetId) : null
    });
    registerGroupReminderAdminRoutes({ app, pool, reminderRepository, staffRepository, reconcileSheet });
    registerCrossAuditRoutes({ app, pool });
    app.get('/api/admin/sales/audit', async (req, res) => {
        try {
            const report = await runMonthlySalesIntegrityAudit({ pool, period: req.query.month });
            res.json({ ok: true, ...report });
        } catch (err) {
            res.status(500).json({ ok: false, error: err.message });
        }
    });
}
