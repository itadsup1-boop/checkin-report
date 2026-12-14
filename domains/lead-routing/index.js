/**
 * Cổng duy nhất của domain Lead Routing (Page -> Chia số Tele -> Lịch hẹn -> Lễ tân -> Phễu).
 */
import { createLeadRepository } from './infrastructure/postgres/lead-repository.js';
import { createLeadService } from './application/lead-service.js';
import { createLeadSheetSync } from './infrastructure/google-sheet/lead-sheet-sync.js';
import { createCallRecordingService } from './infrastructure/pbx/call-recording-service.js';
import { registerLeadBot } from './interfaces/telegram/register-lead-bot.js';
import { registerLeadRoutes } from './interfaces/http/register-lead-routes.js';
import { registerLeadSlaCron } from './interfaces/cron/register-lead-sla-cron.js';

export function registerLeadRoutingModule({
    botApp, bot, pool, cron, getDocById, escapeHtml,
    getOrCreateCustomerFolder = null, uploadToDrive = null
}) {
    const repository = createLeadRepository({ pool });
    const leadService = createLeadService({ repository, pool, bot, escapeHtml });
    const leadSheetSync = getDocById ? createLeadSheetSync({ getDocById, repository, leadService }) : null;
    const callRecordingService = createCallRecordingService({
        pool,
        repository,
        getOrCreateCustomerFolder,
        uploadToDrive
    });
    registerLeadBot({ bot, leadService, repository, escapeHtml });
    registerLeadRoutes({ app: botApp, leadService, leadSheetSync, repository, callRecordingService });
    registerLeadSlaCron({ cron, leadService, leadSheetSync });
    if (botApp) {
        botApp.locals = botApp.locals || {};
        botApp.locals.leadService = leadService;
        botApp.locals.leadSheetSync = leadSheetSync;
        botApp.locals.callRecordingService = callRecordingService;
    }
    return { repository, leadService, leadSheetSync, callRecordingService };
}

export function registerLeadRoutingAdminApi({ app, pool, getAdminAuthContext, botUrl = 'http://localhost:3009' }) {
    const repository = createLeadRepository({ pool });
    const leadService = createLeadService({ repository, pool, bot: null });
    const callRecordingService = createCallRecordingService({ pool, repository });
    registerLeadRoutes({ app, leadService, leadSheetSync: null, repository, callRecordingService, getAdminAuthContext, botUrl });
    return { repository, leadService, callRecordingService };
}

export { parsePageLeadText, pickNextTeleRoundRobin, evaluateSlaAction, generateLeadCode } from './domain/lead-rules.js';
