/**
 * Cổng vào công khai duy nhất của domain Báo Cáo Cơ Sở (bot_role = 'branch_report').
 */

import { createBranchReportRepository } from './infrastructure/postgres/branch-report-repository.js';
import { createBranchReportSheetSync } from './infrastructure/google-sheet/branch-report-sheet-sync.js';
import { createBranchReportService } from './application/branch-report-service.js';
import { registerBranchReportTelegramHandler } from './interfaces/telegram/register-branch-report-handler.js';
import { registerBranchReportMiniappRoutes } from './interfaces/miniapp-api/branch-report-miniapp-routes.js';
import { registerBranchReportCrons } from './interfaces/cron/register-branch-report-crons.js';
import { registerBranchReportAdminRoutes } from './interfaces/admin-api/branch-report-admin-routes.js';

export function registerBranchReportBotModule({
    botApp,
    bot,
    pool,
    cron,
    getDocById = null,
    getGroupRole,
    sendMessageToRoleGroup
}) {
    const repository = createBranchReportRepository({ pool });
    const sheetSync = getDocById ? createBranchReportSheetSync({ getDocById }) : null;
    const branchReportService = createBranchReportService({
        repository,
        sendMessageToRoleGroup,
        sheetSync
    });

    registerBranchReportTelegramHandler({ bot, branchReportService, getGroupRole });
    registerBranchReportMiniappRoutes({ botApp, bot, branchReportService });
    const cronTask = registerBranchReportCrons({ cron, bot, pool, repository, branchReportService });

    console.log('[BranchReport Module] Đã khởi tạo thành công module Báo Cáo Cơ Sở.');
    return { repository, branchReportService, cronTask };
}

export function registerBranchReportAdminModule({
    app,
    pool,
    adminAuth,
    getDocById = null,
    botUrl
}) {
    const repository = createBranchReportRepository({ pool });
    const sheetSync = getDocById ? createBranchReportSheetSync({ getDocById }) : null;
    const branchReportService = createBranchReportService({
        repository,
        sendMessageToRoleGroup: null,
        sheetSync
    });

    registerBranchReportAdminRoutes({
        app,
        adminAuth,
        repository,
        branchReportService,
        botUrl
    });

    return { repository, branchReportService };
}
