/**
 * Cron chạy mỗi phút kiểm tra lịch Nhắc việc / Cảnh báo / Báo cáo tự động (GMT+7)
 * và gửi thẳng vào nhóm Telegram kèm @tag đúng đối tượng đã cấu hình.
 */

import { buildMentionsLine, buildReminderTelegramHtml, buildSmartRuleTelegramHtml } from '../admin-api/group-reminder-admin-routes.js';
import { buildReconcileTelegramHtml } from '../../domain/sales-reconcile.js';

const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function registerGroupRemindersCron({ cron, pool, reminderRepository, staffRepository, notifier, reconcileSheet }) {
    if (typeof cron?.schedule !== 'function') return;

    cron.schedule('* * * * *', async () => {
        try {
            const vn = new Date(Date.now() + 7 * 3600 * 1000);
            const hh = String(vn.getUTCHours()).padStart(2, '0');
            const mm = String(vn.getUTCMinutes()).padStart(2, '0');
            const hhmm = `${hh}:${mm}`;
            const todayStr = vn.toISOString().slice(0, 10);
            const jsDow = vn.getUTCDay(); // 0=CN, 1=T2..6=T7
            const isoDow = jsDow === 0 ? 7 : jsDow;

            const dueRules = await reminderRepository.findDueRules(hhmm, todayStr);
            for (const rule of dueRules) {
                const days = Array.isArray(rule.days_of_week) ? rule.days_of_week.map(Number) : [1, 2, 3, 4, 5, 6, 7];
                if (!days.includes(isoDow)) continue;

                if (rule.rule_type === 'RECONCILE') {
                    if (!reconcileSheet || !rule.sales_sheet_id) continue;
                    const cfg = rule.config || {};
                    const resRec = await reconcileSheet.runReconciliation(rule.sales_sheet_id, {
                        sourceTab: cfg.source_tab || 'DT chi tiết ngày',
                        botTab: cfg.bot_tab || 'DT TỰ ĐỘNG (BOT)',
                        minDiffVnd: Number(cfg.min_diff_vnd) || 0
                    });
                    if (!cfg.only_alert_on_diff || resRec.report.summary.issueCount > 0) {
                        const mentions = await buildMentionsLine(rule, staffRepository);
                        const html = buildReconcileTelegramHtml(resRec.report, {
                            escapeHtml: esc,
                            title: rule.title,
                            sourceTab: resRec.sourceTab,
                            botTab: resRec.botTab,
                            mentions
                        });
                        await notifier.sendHtml(rule.telegram_group_id, html);
                    }
                    await reminderRepository.markSent(rule.id, todayStr);
                    continue;
                }

                if (rule.rule_type === 'DEBT_REMINDER' || rule.rule_type === 'MISSING_REPORT') {
                    const built = await buildSmartRuleTelegramHtml(rule, { pool, staffRepository });
                    if (!rule.config?.only_alert_on_diff || built.hasIssue) {
                        await notifier.sendHtml(rule.telegram_group_id, built.html);
                    }
                    await reminderRepository.markSent(rule.id, todayStr);
                    continue;
                }

                const html = await buildReminderTelegramHtml(rule, staffRepository);
                await notifier.sendHtml(rule.telegram_group_id, html);
                await reminderRepository.markSent(rule.id, todayStr);
            }
        } catch (err) {
            console.error('[Group Reminders Cron Error]:', err.message);
        }
    });
}
