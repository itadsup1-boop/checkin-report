/**
 * REST API cho Mini App Báo Cáo Cơ Sở (trên Express port 3009).
 */

export function registerBranchReportMiniappRoutes({
    botApp,
    bot,
    branchReportService
}) {
    if (!botApp) return;

    botApp.get('/api/branch-report/bootstrap', async (req, res) => {
        try {
            const telegramGroupId = req.query.group_id || req.query.chat_id;
            const telegramUserId = req.query.user_id || req.headers['x-telegram-user-id'];
            const reportDate = req.query.report_date || null;

            if (!telegramGroupId || !telegramUserId) {
                return res.status(400).json({ ok: false, message: 'Thiếu group_id hoặc user_id' });
            }

            const result = await branchReportService.getBootstrap({
                telegramGroupId,
                telegramUserId,
                reportDate
            });

            if (!result.ok) {
                return res.status(result.status || 400).json(result);
            }
            return res.json(result);
        } catch (err) {
            console.error('[BranchReport MiniApp Bootstrap Error]:', err.message || err);
            return res.status(500).json({ ok: false, message: err.message || 'Lỗi máy chủ' });
        }
    });

    botApp.get('/api/branch-report/recent-customers', async (req, res) => {
        try {
            const telegramGroupId = req.query.group_id || req.query.chat_id;
            const query = String(req.query.q || '').trim();
            if (!telegramGroupId) {
                return res.status(400).json({ ok: false, message: 'Thiếu group_id' });
            }
            const result = await branchReportService.searchRecentCustomers({ telegramGroupId, query });
            return res.json(result);
        } catch (err) {
            console.error('[BranchReport Recent Customers Error]:', err.message || err);
            return res.status(500).json({ ok: false, message: err.message || 'Lỗi tải danh sách khách hàng' });
        }
    });

    botApp.post('/api/branch-report/submit', async (req, res) => {
        try {
            const { telegramGroupId, telegramUserId, payload } = req.body || {};
            if (!telegramGroupId || !telegramUserId) {
                return res.status(400).json({ ok: false, message: 'Thiếu telegramGroupId hoặc telegramUserId' });
            }

            const result = await branchReportService.submitReport({
                telegramGroupId,
                telegramUserId,
                payload: payload || {},
                bot
            });

            if (!result.ok && !result.needsConfirmation) {
                return res.status(result.status || 400).json(result);
            }
            return res.json(result);
        } catch (err) {
            console.error('[BranchReport MiniApp Submit Error]:', err.message || err);
            return res.status(500).json({ ok: false, message: err.message || 'Lỗi khi lưu báo cáo' });
        }
    });

    // Internal trigger (localhost từ Web Admin API gọi sang để đẩy nhắc việc / tổng kết ngay)
    botApp.post('/api/branch-report/internal/trigger', async (req, res) => {
        try {
            const remoteIp = req.ip || req.socket?.remoteAddress || '';
            const isLocal = remoteIp === '127.0.0.1' || remoteIp === '::1' || remoteIp === '::ffff:127.0.0.1';
            if (!isLocal) {
                return res.status(403).json({ ok: false, message: 'Forbidden' });
            }

            const { action, telegramGroupId, reportDate } = req.body || {};
            if (!telegramGroupId) {
                return res.status(400).json({ ok: false, message: 'Thiếu telegramGroupId' });
            }

            if (action === 'reminder') {
                const outcome = await branchReportService.sendGroupReminder({
                    telegramGroupId,
                    reportDate: reportDate || null,
                    bot,
                    force: true
                });
                return res.json({ ok: true, ...outcome });
            }

            if (action === 'summary') {
                const outcome = await branchReportService.sendDailySummary({
                    telegramGroupId,
                    reportDate: reportDate || null,
                    bot,
                    force: true
                });
                return res.json({ ok: true, ...outcome });
            }

            return res.status(400).json({ ok: false, message: 'Action không hợp lệ (reminder | summary)' });
        } catch (err) {
            console.error('[BranchReport Internal Trigger Error]:', err.message || err);
            return res.status(500).json({ ok: false, message: err.message || 'Lỗi máy chủ' });
        }
    });
}
