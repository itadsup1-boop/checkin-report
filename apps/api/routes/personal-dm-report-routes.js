/**
 * Admin API Routes cho màn hình "Báo Cáo Cá Nhân Tự Động (DM)" trên Web Admin.
 * Cho phép chọn nick Telegram bằng ID, chọn nhóm, chọn loại báo cáo, tùy chỉnh nội dung & khung giờ gửi.
 */

export function registerPersonalDmReportRoutes({
    app,
    personalDmReportService,
    adminAuth
}) {
    if (!app || !personalDmReportService) return;

    const authMiddleware = adminAuth?.authenticateAdmin || ((req, res, next) => next());
    const requireGeneral = adminAuth?.requireGeneralAdmin || ((req, res, next) => next());

    app.get('/api/admin/personal-dm-reports', authMiddleware, requireGeneral, async (req, res) => {
        try {
            const [rules, groups, contacts] = await Promise.all([
                personalDmReportService.listRules(),
                personalDmReportService.listAvailableGroups(),
                personalDmReportService.listAvailableContacts
                    ? personalDmReportService.listAvailableContacts()
                    : Promise.resolve([])
            ]);
            res.json({ success: true, rules, groups, contacts });
        } catch (err) {
            console.error('[Personal DM API] Lỗi lấy danh sách:', err.message || err);
            res.status(500).json({ success: false, error: err.message || 'Lỗi máy chủ' });
        }
    });

    app.post('/api/admin/personal-dm-reports', authMiddleware, requireGeneral, async (req, res) => {
        try {
            const rule = await personalDmReportService.createRule(req.body || {});
            res.status(201).json({ success: true, rule, message: 'Đã tạo lịch báo cáo cá nhân mới.' });
        } catch (err) {
            console.error('[Personal DM API] Lỗi tạo lịch:', err.message || err);
            res.status(400).json({ success: false, error: err.message || 'Không thể tạo lịch báo cáo' });
        }
    });

    app.put('/api/admin/personal-dm-reports/by-recipient/:telegramId', authMiddleware, requireGeneral, async (req, res) => {
        try {
            const { recipient_label, items } = req.body || {};
            const rules = await personalDmReportService.syncRulesForRecipient({
                recipientTelegramId: req.params.telegramId,
                recipientLabel: recipient_label,
                items: Array.isArray(items) ? items : []
            });
            res.json({
                success: true,
                rules,
                message: `Đã lưu ${rules.length} cấu hình báo cáo cho ${recipient_label || req.params.telegramId}.`
            });
        } catch (err) {
            console.error('[Personal DM API] Lỗi đồng bộ theo người nhận:', err.message || err);
            res.status(400).json({ success: false, error: err.message || 'Không thể lưu cấu hình theo người nhận' });
        }
    });

    app.put('/api/admin/personal-dm-reports/:id', authMiddleware, requireGeneral, async (req, res) => {
        try {
            const rule = await personalDmReportService.updateRule(req.params.id, req.body || {});
            res.json({ success: true, rule, message: 'Đã cập nhật lịch báo cáo cá nhân.' });
        } catch (err) {
            console.error('[Personal DM API] Lỗi cập nhật lịch:', err.message || err);
            res.status(400).json({ success: false, error: err.message || 'Không thể cập nhật lịch báo cáo' });
        }
    });

    app.delete('/api/admin/personal-dm-reports/:id', authMiddleware, requireGeneral, async (req, res) => {
        try {
            await personalDmReportService.deleteRule(req.params.id);
            res.json({ success: true, message: 'Đã xóa lịch báo cáo cá nhân.' });
        } catch (err) {
            console.error('[Personal DM API] Lỗi xóa lịch:', err.message || err);
            res.status(400).json({ success: false, error: err.message || 'Không thể xóa lịch báo cáo' });
        }
    });

    // Quét mới & gửi cập nhật toàn bộ báo cáo hệ thống (có thể lọc theo danh mục: all | attendance | revenue | sale | marketing)
    app.post('/api/admin/personal-dm-reports/refresh-all', authMiddleware, requireGeneral, async (req, res) => {
        try {
            const { recipientTelegramId, category = 'all' } = req.body || {};
            const result = await personalDmReportService.refreshAllRules({
                recipientTelegramId: recipientTelegramId || null,
                category
            });
            res.json({
                success: true,
                message: `Đã quét mới & cập nhật ${result.sentCount}/${result.total} báo cáo lúc ${result.timeStr}${result.errors.length > 0 ? ` (${result.errors.length} lỗi)` : ''}.`,
                result
            });
        } catch (err) {
            console.error('[Personal DM API] Lỗi cập nhật toàn bộ báo cáo:', err.message || err);
            res.status(500).json({ success: false, error: err.message || 'Không thể cập nhật toàn bộ báo cáo' });
        }
    });

    // Gửi thử trực tiếp từ nháp (không cần bấm Lưu trước vẫn test được ngay)
    app.post('/api/admin/personal-dm-reports/test-draft', authMiddleware, requireGeneral, async (req, res) => {
        try {
            const body = req.body || {};
            const recipientId = String(body.recipient_telegram_id || '').trim();
            if (!/^-?\d+$/.test(recipientId)) {
                return res.status(400).json({ success: false, error: 'Telegram ID nơi nhận không hợp lệ.' });
            }
            const draftRule = {
                id: null,
                recipient_telegram_id: recipientId,
                recipient_label: String(body.recipient_label || '').trim(),
                source_group_id: String(body.source_group_id || '').trim(),
                source_group_name: String(body.source_group_name || '').trim(),
                report_type: String(body.report_type || 'telesale_team').trim(),
                trigger_mode: String(body.trigger_mode || 'FIXED_TIME').trim(),
                send_time: String(body.send_time || '19:00').trim(),
                interval_days: Number(body.interval_days) || 1,
                content_options: body.content_options || {},
                is_active: true
            };
            const result = await personalDmReportService.executeRule(draftRule, { manual: true, force: true });
            res.json({
                success: true,
                message: `Đã gửi thử báo cáo tới ${draftRule.recipient_label || recipientId} thành công!`,
                result
            });
        } catch (err) {
            console.error('[Personal DM API] Lỗi gửi thử nháp:', err.message || err);
            res.status(500).json({ success: false, error: err.message || 'Gửi thử thất bại' });
        }
    });

    app.post('/api/admin/personal-dm-reports/:id/test', authMiddleware, requireGeneral, async (req, res) => {
        try {
            const rule = await personalDmReportService.getRuleById(req.params.id);
            if (!rule) {
                return res.status(404).json({ success: false, error: 'Không tìm thấy lịch báo cáo.' });
            }
            const result = await personalDmReportService.executeRule(rule, { manual: true, force: true });
            res.json({
                success: true,
                message: `Đã gửi thử báo cáo về Telegram ID ${rule.recipient_telegram_id} (${rule.recipient_label || ''}) thành công!`,
                result
            });
        } catch (err) {
            console.error('[Personal DM API] Lỗi gửi thử:', err.message || err);
            res.status(500).json({ success: false, error: err.message || 'Gửi thử thất bại' });
        }
    });
}
