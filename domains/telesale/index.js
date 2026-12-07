/**
 * CỔNG VÀO CÔNG KHAI DUY NHẤT CỦA DOMAIN TELESALE
 */

import { Telegraf } from 'telegraf';
import { createTelesaleRepository } from './infrastructure/postgres/telesale-repository.js';
import { createTelesaleSheetSync } from './infrastructure/google-sheet/telesale-sheet-sync.js';
import { createTelesaleMonthlySheetReader, mergeMonthlyRowsWithSheet } from './infrastructure/google-sheet/telesale-monthly-sheet-reader.js';
import { createTelesaleLeadShareReader } from './infrastructure/google-sheet/telesale-lead-share-reader.js';
import { createSubmitTelesaleReport } from './application/submit-telesale-report.js';
import { createGetTelesaleBootstrap } from './application/get-telesale-bootstrap.js';
import { createSendTelesaleReminder } from './application/send-telesale-reminder.js';
import { createScanTelesaleDeadline } from './application/scan-telesale-deadline.js';
import { createSummarizeDailyTelesale } from './application/summarize-daily-telesale.js';
import { createSendMonthlyAdsSummary } from './application/send-monthly-ads-summary.js';
import { createSendEveningAdsSummary } from './application/send-evening-ads-summary.js';
import { createTelesaleDailyDispatch } from './application/send-telesale-daily-dispatch.js';
import { createPersonalDmReportService } from './application/personal-dm-report-service.js';
import { createGroupTelesaleReport } from './application/build-group-telesale-report.js';
import { registerTelesaleTelegramHandler } from './interfaces/telegram/register-telesale-handler.js';
import { registerTelesaleMiniappRoutes } from './interfaces/miniapp-api/telesale-routes.js';
import { registerTelesaleCrons } from './interfaces/cron/register-telesale-crons.js';

import { registerTelesaleAdminRoutes } from './interfaces/admin-api/telesale-admin-routes.js';
import { registerPersonalDmReportRoutes } from '../../apps/api/routes/personal-dm-report-routes.js';

function createSyncedTelesaleRepository({ pool, getDocById = null }) {
    const baseRepository = createTelesaleRepository({ pool });
    const monthlySheetReader = getDocById ? createTelesaleMonthlySheetReader({ getDocById }) : null;

    return {
        ...baseRepository,
        async getMonthlyEmployeeSummary(params) {
            const dbRows = await baseRepository.getMonthlyEmployeeSummary(params);
            if (!monthlySheetReader || !params?.telegramGroupId) {
                return dbRows;
            }
            try {
                const cfg = await baseRepository.getFormConfig(params.telegramGroupId);
                const src = cfg?.features?.monthly_source_sheet;
                if (!src?.spreadsheet_id) {
                    return dbRows;
                }
                const refDate = String(params.toDate || params.fromDate || '');
                const parts = refDate.split('-');
                const year = Number(parts[0]) || new Date().getUTCFullYear();
                const month = Number(parts[1]) || (new Date().getUTCMonth() + 1);
                const sheetData = await monthlySheetReader.readMonthlySummary({
                    spreadsheetId: src.spreadsheet_id,
                    year,
                    month,
                    tabPattern: src.tab_pattern || 'BC Tele T{M}/{YY}'
                });
                if (sheetData?.rows?.length > 0) {
                    return mergeMonthlyRowsWithSheet({
                        dbRows,
                        sheetRows: sheetData.rows,
                        nameAliases: src.name_aliases || {}
                    });
                }
            } catch (syncErr) {
                console.warn(`[Telesale Monthly Sheet Sync] Fallback về DB cho nhóm ${params.telegramGroupId}:`, syncErr.message || syncErr);
            }
            return dbRows;
        }
    };
}

export function registerTelesaleAdminModule({ app, pool, adminAuth, bot = null, getDocById = null }) {
    const effectiveBot = bot || (process.env.TELEGRAM_BOT_TOKEN ? new Telegraf(process.env.TELEGRAM_BOT_TOKEN) : null);
    const telesaleRepository = createSyncedTelesaleRepository({ pool, getDocById });
    const sendTelesaleReminder = createSendTelesaleReminder({
        telesaleRepository,
        bot: effectiveBot
    });

    const telesaleSheetSync = getDocById ? createTelesaleSheetSync({ getDocById }) : null;
    const leadShareReader = getDocById ? createTelesaleLeadShareReader({ getDocById }) : null;
    const {
        sendLeadShareNotification,
        sendPersonalTeamSummaryDM
    } = createTelesaleDailyDispatch({
        telesaleRepository,
        leadShareReader,
        bot: effectiveBot
    });

    const personalDmReportService = createPersonalDmReportService({
        pool,
        telesaleRepository,
        leadShareReader,
        bot: effectiveBot
    });

    registerTelesaleAdminRoutes({
        app,
        telesaleRepository,
        sendTelesaleReminder,
        sendLeadShareNotification,
        sendPersonalTeamSummaryDM,
        adminAuth,
        telesaleSheetSync
    });

    registerPersonalDmReportRoutes({
        app,
        personalDmReportService,
        adminAuth
    });

    return {
        telesaleRepository,
        sendTelesaleReminder,
        sendLeadShareNotification,
        sendPersonalTeamSummaryDM,
        personalDmReportService,
        telesaleSheetSync
    };
}

export function registerTelesaleModule({
    botApp,
    bot,
    pool,
    cron,
    getDocById,
    getGroupRole
}) {
    const telesaleRepository = createSyncedTelesaleRepository({ pool, getDocById });
    const telesaleSheetSync = createTelesaleSheetSync({ getDocById });
    const leadShareReader = getDocById ? createTelesaleLeadShareReader({ getDocById }) : null;

    const {
        sendLeadShareNotification,
        sendPersonalTeamSummaryDM
    } = createTelesaleDailyDispatch({
        telesaleRepository,
        leadShareReader,
        bot
    });

    const personalDmReportService = createPersonalDmReportService({
        pool,
        telesaleRepository,
        leadShareReader,
        bot
    });

    // Nút bấm & lệnh trong DM Trợ Lí Cá Nhân: "🔄 Cập nhật toàn bộ báo cáo hệ thống"
    if (bot) {
        const triggerDmRefresh = async (ctx) => {
            if (ctx.chat?.type !== 'private') return;
            const userId = String(ctx.from?.id || '').trim();
            if (!userId) return;
            try {
                if (typeof ctx.answerCbQuery === 'function') {
                    await ctx.answerCbQuery('Đang quét lại toàn bộ dữ liệu mới nhất...').catch(() => {});
                }
                const waitMsg = await ctx.reply('🔄 <i>Đang quét lại toàn bộ dữ liệu mới nhất của tất cả nhóm đã chọn...</i>', {
                    parse_mode: 'HTML'
                });
                const res = await personalDmReportService.refreshAllRules({ recipientTelegramId: userId });
                if (waitMsg?.message_id) {
                    await ctx.telegram.deleteMessage(ctx.chat.id, waitMsg.message_id).catch(() => {});
                }
                if (res.total === 0) {
                    await ctx.reply('ℹ️ Tài khoản của bạn chưa được cấu hình nhóm báo cáo nào trong mục <b>8. Báo cáo &amp; Thông báo tự động</b> trên Web Admin.', {
                        parse_mode: 'HTML'
                    });
                    return;
                }
                await ctx.reply(
                    `✅ <b>Đã quét &amp; cập nhật toàn bộ ${res.sentCount}/${res.total} báo cáo</b> lúc <b>${res.timeStr}</b> (${res.displayDate}).`,
                    {
                        parse_mode: 'HTML',
                        reply_markup: {
                            keyboard: [[{ text: '🔄 Cập nhật toàn bộ báo cáo hệ thống' }]],
                            resize_keyboard: true,
                            is_persistent: true
                        }
                    }
                );
            } catch (err) {
                console.error('[Personal DM Refresh Error]:', err.message || err);
                await ctx.reply(`❌ Lỗi khi quét báo cáo: ${err.message || 'Không xác định'}`);
            }
        };

        bot.hears('🔄 Cập nhật toàn bộ báo cáo hệ thống', triggerDmRefresh);
        bot.command(['capnhat', 'refresh'], triggerDmRefresh);
        bot.action('dm_refresh_all_reports', triggerDmRefresh);
    }

    const summarizeDailyTelesale = createSummarizeDailyTelesale({
        telesaleRepository,
        bot
    });

    const sendMonthlyAdsSummary = createSendMonthlyAdsSummary({
        telesaleRepository,
        bot
    });

    const sendEveningAdsSummary = createSendEveningAdsSummary({
        telesaleRepository,
        summarizeDailyTelesale
    });

    const submitTelesaleReport = createSubmitTelesaleReport({
        telesaleRepository,
        telesaleSheetSync,
        bot,
        sendMonthlyAdsSummary,
        sendEveningAdsSummary
    });

    const getTelesaleBootstrap = createGetTelesaleBootstrap({
        telesaleRepository
    });

    const sendTelesaleReminder = createSendTelesaleReminder({
        telesaleRepository,
        bot
    });

    const scanTelesaleDeadline = createScanTelesaleDeadline({
        telesaleRepository,
        telesaleSheetSync,
        bot
    });

    const buildGroupTelesaleReport = createGroupTelesaleReport({ telesaleRepository });

    // 1. Đăng ký Telegram handler
    registerTelesaleTelegramHandler({
        bot,
        telesaleRepository,
        summarizeDailyTelesale,
        submitTelesaleReport,
        getGroupRole
    });

    // 2. Đăng ký Mini App routes
    registerTelesaleMiniappRoutes({
        botApp,
        getTelesaleBootstrap,
        submitTelesaleReport,
        telesaleRepository
    });

    // 3. Đăng ký Cron tự động
    const crons = registerTelesaleCrons({
        cron,
        telesaleRepository,
        sendTelesaleReminder,
        scanTelesaleDeadline,
        summarizeDailyTelesale,
        sendMonthlyAdsSummary,
        sendEveningAdsSummary,
        sendLeadShareNotification,
        sendPersonalTeamSummaryDM,
        runPersonalDmRulesTick: personalDmReportService.runDueRulesTick
    });

    console.log('[Telesale Module] Đã khởi tạo thành công module Báo Cáo Telesale.');

    return {
        telesaleRepository,
        telesaleSheetSync,
        submitTelesaleReport,
        getTelesaleBootstrap,
        sendTelesaleReminder,
        scanTelesaleDeadline,
        summarizeDailyTelesale,
        sendMonthlyAdsSummary,
        sendEveningAdsSummary,
        sendLeadShareNotification,
        sendPersonalTeamSummaryDM,
        buildGroupTelesaleReport,
        crons
    };
}
