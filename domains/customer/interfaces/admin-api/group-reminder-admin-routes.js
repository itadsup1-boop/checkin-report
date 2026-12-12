/**
 * REST API cấu hình Nhắc việc / Cảnh báo / Báo cáo tự động theo từng nhóm (Thêm / Sửa / Xóa / Gửi thử).
 */

import { buildReconcileTelegramHtml } from '../../domain/sales-reconcile.js';
import { queryCheckedInMissingReport, queryDebtItems } from './cross-audit-routes.js';

const TYPE_META = {
    REMINDER: { icon: '📌', label: 'NHẮC VIỆC' },
    WARNING: { icon: '⚠️', label: 'CẢNH BÁO' },
    SUMMARY: { icon: '📊', label: 'BÁO CÁO TỰ ĐỘNG' },
    RECONCILE: { icon: '⚖️', label: 'ĐỐI SOÁT CHÊNH LỆCH' },
    DEBT_REMINDER: { icon: '💳', label: 'NHẮC THU CÔNG NỢ' },
    MISSING_REPORT: { icon: '🚨', label: 'ĐI LÀM CHƯA NỘP BÁO CÁO' }
};

const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function buildMentionsLine(rule, staffRepository) {
    if (rule.target_mode === 'ALL' || !staffRepository) return '';
    const members = await staffRepository.listGroupMembersWithRoles(rule.group_id);
    let picked = [];
    if (rule.target_mode === 'POSITION') {
        const posSet = new Set((rule.target_positions || []).map(p => String(p).toLowerCase()));
        picked = members.filter(m => posSet.has(String(m.position || '').toLowerCase()));
    } else if (rule.target_mode === 'SPECIFIC') {
        const idSet = new Set((rule.target_telegram_ids || []).map(String));
        picked = members.filter(m => idSet.has(String(m.telegram_id)));
    }
    if (picked.length === 0) return '';
    const tags = picked.map(m => {
        const name = esc(m.display_name || m.full_name || m.username || m.telegram_id);
        return `<a href="tg://user?id=${m.telegram_id}">${name}</a>`;
    });
    return `\n👥 <b>Nhắc tới:</b> ${tags.join(' · ')}`;
}

export async function buildReminderTelegramHtml(rule, staffRepository) {
    const meta = TYPE_META[rule.rule_type] || TYPE_META.REMINDER;
    const mentions = await buildMentionsLine(rule, staffRepository);
    return `${meta.icon} <b>${meta.label}: ${esc(rule.title)}</b>\n\n`
        + `${esc(rule.message)}${mentions}\n\n`
        + `⏰ <i>Lịch tự động ${esc(rule.schedule_time)}</i>`;
}

export async function buildSmartRuleTelegramHtml(rule, { pool, staffRepository }) {
    const mentions = await buildMentionsLine(rule, staffRepository);
    if (rule.rule_type === 'DEBT_REMINDER' && pool) {
        const debts = await queryDebtItems(pool, { groupId: rule.group_id, limit: 15 });
        const total = debts.reduce((s, d) => s + (Number(d.debt_amount) || 0), 0);
        const lines = [
            `💳 <b>${esc(rule.title || 'NHẮC THU CÔNG NỢ KHÁCH HÀNG')}</b>`,
            `• Tổng công nợ chưa thu: <b>${total.toLocaleString('vi-VN')}đ</b> (${debts.length} khách)`,
            '————————————'
        ];
        if (debts.length === 0) {
            lines.push('🎉 Hiện không có khách hàng nào còn công nợ!');
        } else {
            debts.forEach((d, i) => {
                const due = d.debt_due_date ? ` · Hạn: <b>${esc(d.debt_due_date)}</b>` : '';
                lines.push(`${i + 1}. <b>${esc(d.customer_name)}</b> (${esc(d.phone || '—')}) — Nợ: <b>${Number(d.debt_amount).toLocaleString('vi-VN')}đ</b>${due}`);
            });
        }
        if (mentions) lines.push(mentions);
        return { html: lines.join('\n'), hasIssue: debts.length > 0 };
    }
    if (rule.rule_type === 'MISSING_REPORT' && pool) {
        const missing = await queryCheckedInMissingReport(pool, { groupId: rule.group_id });
        const lines = [
            `🚨 <b>${esc(rule.title || 'CẢNH BÁO ĐI LÀM CHƯA NỘP BÁO CÁO')}</b>`,
            `• Nhân sự đã check-in hôm nay nhưng chưa nộp báo cáo: <b>${missing.length}</b>`,
            '————————————'
        ];
        if (missing.length === 0) {
            lines.push('✅ Toàn bộ nhân sự đi làm hôm nay đều đã nộp báo cáo đầy đủ!');
        } else {
            missing.forEach((m, i) => {
                const tag = m.telegram_id ? `<a href="tg://user?id=${m.telegram_id}">${esc(m.full_name)}</a>` : esc(m.full_name);
                lines.push(`${i + 1}. ${tag} (Check-in lúc ${esc(m.checkin_time)})`);
            });
        }
        if (mentions) lines.push(mentions);
        return { html: lines.join('\n'), hasIssue: missing.length > 0 };
    }
    return { html: await buildReminderTelegramHtml(rule, staffRepository), hasIssue: true };
}

export function registerGroupReminderAdminRoutes({ app, pool, reminderRepository, staffRepository, reconcileSheet }) {
    app.get('/api/admin/group-reminders', async (req, res) => {
        try {
            if (!req.query.group_id) return res.json({ success: true, rules: [] });
            const rules = await reminderRepository.listRules(req.query.group_id);
            res.json({ success: true, rules });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.post('/api/admin/group-reminders', async (req, res) => {
        try {
            const b = req.body || {};
            const isAutoType = ['RECONCILE', 'DEBT_REMINDER', 'MISSING_REPORT'].includes(b.rule_type);
            const msgText = String(b.message || '').trim() || (isAutoType ? 'Tự động quét kiểm soát chéo theo lịch đã cấu hình.' : '');
            if (!b.group_id || !String(b.title || '').trim() || !msgText) {
                return res.status(400).json({ success: false, message: 'Vui lòng nhập tiêu đề và nội dung nhắc/cảnh báo.' });
            }
            const created = await reminderRepository.createRule({
                groupId: b.group_id,
                ruleType: b.rule_type || 'REMINDER',
                title: String(b.title).trim(),
                message: msgText,
                scheduleTime: String(b.schedule_time || '18:00').slice(0, 5),
                daysOfWeek: Array.isArray(b.days_of_week) && b.days_of_week.length > 0 ? b.days_of_week : [1, 2, 3, 4, 5, 6, 7],
                targetMode: b.target_mode || 'ALL',
                targetPositions: Array.isArray(b.target_positions) ? b.target_positions : [],
                targetTelegramIds: Array.isArray(b.target_telegram_ids) ? b.target_telegram_ids : [],
                isActive: b.is_active !== false,
                config: b.config && typeof b.config === 'object' ? b.config : {}
            });
            res.json({ success: true, rule: created });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.put('/api/admin/group-reminders/:id', async (req, res) => {
        try {
            const b = req.body || {};
            const updated = await reminderRepository.updateRule(req.params.id, {
                ruleType: b.rule_type,
                title: b.title !== undefined ? String(b.title).trim() : undefined,
                message: b.message !== undefined ? String(b.message).trim() : undefined,
                scheduleTime: b.schedule_time !== undefined ? String(b.schedule_time).slice(0, 5) : undefined,
                daysOfWeek: b.days_of_week,
                targetMode: b.target_mode,
                targetPositions: b.target_positions,
                targetTelegramIds: b.target_telegram_ids,
                isActive: b.is_active,
                config: b.config
            });
            if (!updated) return res.status(404).json({ success: false, message: 'Không tìm thấy lịch nhắc.' });
            res.json({ success: true, rule: updated });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.delete('/api/admin/group-reminders/:id', async (req, res) => {
        try {
            const deleted = await reminderRepository.deleteRule(req.params.id);
            if (!deleted) return res.status(404).json({ success: false, message: 'Không tìm thấy lịch nhắc.' });
            res.json({ success: true });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.post('/api/admin/group-reminders/:id/test-send', async (req, res) => {
        try {
            const rule = await reminderRepository.getRuleById(req.params.id);
            if (!rule) return res.status(404).json({ success: false, message: 'Không tìm thấy lịch nhắc.' });
            const token = process.env.TELEGRAM_BOT_TOKEN;
            if (!token) return res.status(500).json({ success: false, message: 'Thiếu TELEGRAM_BOT_TOKEN.' });

            let html;
            if (rule.rule_type === 'RECONCILE') {
                if (!reconcileSheet || !rule.sales_sheet_id) {
                    return res.status(400).json({ success: false, message: 'Nhóm này chưa gắn Google Sheet Doanh số để đối soát.' });
                }
                const cfg = rule.config || {};
                const resRec = await reconcileSheet.runReconciliation(rule.sales_sheet_id, {
                    sourceTab: cfg.source_tab || 'DT chi tiết ngày',
                    botTab: cfg.bot_tab || 'DT TỰ ĐỘNG (BOT)',
                    minDiffVnd: Number(cfg.min_diff_vnd) || 0
                });
                const mentions = await buildMentionsLine(rule, staffRepository);
                html = buildReconcileTelegramHtml(resRec.report, {
                    escapeHtml: esc,
                    title: rule.title,
                    sourceTab: resRec.sourceTab,
                    botTab: resRec.botTab,
                    mentions
                });
            } else if (rule.rule_type === 'DEBT_REMINDER' || rule.rule_type === 'MISSING_REPORT') {
                const built = await buildSmartRuleTelegramHtml(rule, { pool, staffRepository });
                html = built.html;
            } else {
                html = await buildReminderTelegramHtml(rule, staffRepository);
            }
            const tgRes = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ chat_id: rule.telegram_group_id, parse_mode: 'HTML', text: html })
            });
            const tgData = await tgRes.json();
            if (!tgData.ok) return res.status(400).json({ success: false, message: tgData.description || 'Telegram từ chối gửi.' });
            res.json({ success: true, message: rule.rule_type === 'RECONCILE' ? 'Đã chạy đối soát, ghi tab Sheet & gửi báo cáo vào nhóm Telegram!' : 'Đã gửi thử vào nhóm Telegram!' });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });
}
