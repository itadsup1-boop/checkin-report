/**
 * Lệnh & Nút bấm Quét bù sự cố / Mất điện / Sập máy (`/quetbu` và nút `sys_recovery_menu`):
 *   - Chỉ Chủ nhóm (Owner) / ADMIN_IDS / Quản lý-Kế toán (APPROVER) mới được thực thi.
 *   - Quét bù đồng bộ Báo cáo & Google Sheet (DT TỰ ĐỘNG (BOT)) + đẩy bù hàng đợi ảnh Drive.
 *   - Gỡ muộn & xóa phạt Check-in cho toàn bộ nhân sự bị ảnh hưởng trong ngày sự cố.
 *   - Chạy đối soát chênh lệch ngay lập tức.
 */

import { buildReconcileTelegramHtml } from '../../domain/sales-reconcile.js';

function isAdminId(telegramId) {
    return String(process.env.ADMIN_IDS || '')
        .split(',').map(s => s.trim()).filter(Boolean)
        .includes(String(telegramId || ''));
}

async function canRunRecovery(ctx, staffRepository, pool) {
    const actorId = ctx.from?.id;
    if (isAdminId(actorId)) return true;
    const chatId = ctx.chat?.id;
    if (ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup') {
        if (chatId && typeof ctx.telegram?.getChatMember === 'function') {
            try {
                const m = await ctx.telegram.getChatMember(chatId, actorId);
                if (m && (m.status === 'creator' || m.status === 'administrator')) return true;
            } catch { /* ignore */ }
        }
        if (chatId && staffRepository?.getMemberRole) {
            const role = await staffRepository.getMemberRole(chatId, actorId).catch(() => null);
            if (role === 'APPROVER') return true;
        }
    }
    if (pool && actorId) {
        try {
            const dmRes = await pool.query(
                `SELECT 1 FROM public.personal_dm_report_rules WHERE recipient_telegram_id = $1 AND is_active = TRUE LIMIT 1`,
                [String(actorId)]
            );
            if (dmRes.rowCount > 0) return true;
            const empRes = await pool.query(
                `SELECT 1 FROM public.employees WHERE telegram_id = $1 AND is_active = TRUE AND role IN ('Admin', 'Quản lý', 'Kế toán') LIMIT 1`,
                [String(actorId)]
            );
            if (empRes.rowCount > 0) return true;
        } catch { /* ignore */ }
    }
    return false;
}

function getTodayVN() {
    return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

function parseDateArg(text) {
    const m = String(text || '').match(/(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
    if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    const iso = String(text || '').match(/(\d{4}-\d{2}-\d{2})/);
    return iso ? iso[1] : getTodayVN();
}

function formatDateVN(isoDate) {
    const [y, m, d] = String(isoDate || '').split('-');
    return y && m && d ? `${d}/${m}/${y}` : isoDate;
}

function buildRecoveryMenu(isoDate) {
    const label = formatDateVN(isoDate);
    return {
        text: `🛠️ <b>QUÉT BÙ SỰ CỐ / MẤT ĐIỆN — NGÀY ${label}</b>\n\n`
            + `Chọn thao tác khôi phục dữ liệu (mặc định ngày <b>${label}</b>; có thể gõ <code>/quetbu DD/MM/YYYY</code> để chọn ngày khác):`,
        reply_markup: {
            inline_keyboard: [
                [{ text: `🔄 Quét bù TOÀN BỘ (Báo cáo + Sheet + Miễn muộn ${label})`, callback_data: `sys_rec_all:${isoDate}` }],
                [{ text: '📊 Chỉ quét bù Báo cáo & Đồng bộ Sheet', callback_data: `sys_rec_sync:${isoDate}` }],
                [{ text: `✅ Chỉ gỡ muộn & miễn phạt Check-in (${label})`, callback_data: `sys_rec_checkin:${isoDate}` }],
                [{ text: '⚖️ Chạy Đối soát chênh lệch ngay', callback_data: 'sys_rec_reconcile' }]
            ]
        }
    };
}

export function registerRecoveryCommand({
    bot,
    pool,
    salesRepository,
    salesSheet,
    reconcileSheet,
    reminderRepository,
    staffRepository,
    processCustomerMediaQueue,
    escapeHtml
}) {
    if (typeof bot?.command !== 'function' || typeof bot?.action !== 'function') return;

    async function runSyncReports() {
        let syncedSales = 0;
        let failedSales = 0;
        if (salesRepository?.findUnsyncedSalesRecords && salesSheet?.syncApprovedRecord) {
            const pending = await salesRepository.findUnsyncedSalesRecords(20);
            for (const rec of pending) {
                try {
                    const res = await salesSheet.syncApprovedRecord(rec.sales_sheet_id, rec);
                    if (res?.synced) {
                        await salesRepository.markSalesSheetSynced(rec.id, res.rowNumber);
                        syncedSales += 1;
                    }
                } catch (err) {
                    failedSales += 1;
                    if (String(err?.message || '').includes('429')) break;
                }
            }
        }
        let mediaFlushed = false;
        if (typeof processCustomerMediaQueue === 'function') {
            try {
                await processCustomerMediaQueue();
                mediaFlushed = true;
            } catch { /* ignore */ }
        }
        return { syncedSales, failedSales, mediaFlushed };
    }

    async function runExcuseCheckins(isoDate) {
        const label = formatDateVN(isoDate);
        const note = `Đúng giờ (quét bù sự cố hệ thống ${label})`;
        const cRes = await pool.query(
            `UPDATE public.tk_check_ins c
             SET checkin_penalty_amount = 0,
                 work_credit = GREATEST(COALESCE(work_credit, 1.00), 1.00),
                 admin_note = COALESCE(NULLIF(admin_note, ''), $2)
             WHERE c.date = $1::date
               AND (COALESCE(c.checkin_penalty_amount, 0) > 0 OR COALESCE(c.work_credit, 1.00) < 1.00)
             RETURNING c.user_id`,
            [isoDate, note]
        );
        const dRes = await pool.query(
            `UPDATE public.tk_attendance_daily_status
             SET result = 'ON_TIME', updated_at = NOW()
             WHERE date = $1::date AND result IN ('LATE', 'LATE_NOTIFIED')
             RETURNING user_id`,
            [isoDate]
        );
        const pRes = await pool.query(
            `DELETE FROM public.tk_penalties
             WHERE date = $1::date AND violation_type = 'LATE'
             RETURNING user_id, amount`,
            [isoDate]
        );
        const userIds = Array.from(new Set([
            ...cRes.rows.map(r => r.user_id),
            ...dRes.rows.map(r => r.user_id),
            ...pRes.rows.map(r => r.user_id)
        ].filter(Boolean)));
        let names = [];
        if (userIds.length > 0) {
            const nRes = await pool.query('SELECT full_name FROM public.employees WHERE id = ANY($1::uuid[])', [userIds]);
            names = nRes.rows.map(r => r.full_name).filter(Boolean);
        }
        return { fixedCheckins: cRes.rowCount, fixedDaily: dRes.rowCount, deletedPenalties: pRes.rowCount, names };
    }

    bot.command(['quetbu', 'quetsu_co', 'recovery'], async (ctx) => {
        if (!(await canRunRecovery(ctx, staffRepository, pool))) {
            return ctx.reply('⛔ Chỉ Chủ nhóm / Quản trị viên / Kế toán mới có quyền chạy lệnh Quét bù sự cố.');
        }
        const isoDate = parseDateArg(ctx.message?.text);
        const menu = buildRecoveryMenu(isoDate);
        await ctx.reply(menu.text, { parse_mode: 'HTML', reply_markup: menu.reply_markup });
    });

    if (typeof bot?.hears === 'function') {
        bot.hears('🛠️ Quét bù sự cố / Mất điện', async (ctx) => {
            if (!(await canRunRecovery(ctx, staffRepository, pool))) {
                return ctx.reply('⛔ Chỉ Chủ nhóm / Quản trị viên / Kế toán mới được dùng chức năng này.');
            }
            const menu = buildRecoveryMenu(getTodayVN());
            await ctx.reply(menu.text, { parse_mode: 'HTML', reply_markup: menu.reply_markup });
        });
    }

    bot.action('sys_recovery_menu', async (ctx) => {
        if (!(await canRunRecovery(ctx, staffRepository, pool))) {
            return ctx.answerCbQuery('⛔ Chỉ Chủ nhóm / Quản trị viên / Kế toán mới được dùng chức năng này!', { show_alert: true });
        }
        await ctx.answerCbQuery().catch(() => {});
        const menu = buildRecoveryMenu(getTodayVN());
        await ctx.reply(menu.text, { parse_mode: 'HTML', reply_markup: menu.reply_markup });
    });

    bot.action(/^sys_rec_(all|sync|checkin):(\d{4}-\d{2}-\d{2})$/, async (ctx) => {
        if (!(await canRunRecovery(ctx, staffRepository, pool))) {
            return ctx.answerCbQuery('⛔ Bạn không có quyền thực hiện thao tác này!', { show_alert: true });
        }
        const mode = ctx.match[1];
        const isoDate = ctx.match[2];
        const label = formatDateVN(isoDate);
        await ctx.answerCbQuery('⏳ Đang chạy quét bù dữ liệu...').catch(() => {});

        const lines = [`✅ <b>KẾT QUẢ QUÉT BÙ SỰ CỐ — NGÀY ${label}</b>`, ''];
        try {
            if (mode === 'all' || mode === 'sync') {
                const syncRes = await runSyncReports();
                lines.push(
                    `📊 <b>Đồng bộ Báo cáo & Sheet:</b>`,
                    `• Đẩy bù lên Sheet Doanh số: <b>${syncRes.syncedSales}</b> đơn${syncRes.failedSales ? ` (${syncRes.failedSales} lỗi/chờ lượt sau)` : ''}`,
                    `• Hàng đợi ảnh/hồ sơ Drive: <b>${syncRes.mediaFlushed ? 'Đã quét xử lý xong' : 'Bỏ qua'}</b>`,
                    ''
                );
            }
            if (mode === 'all' || mode === 'checkin') {
                const ckRes = await runExcuseCheckins(isoDate);
                lines.push(
                    `⏰ <b>Gỡ muộn & Miễn phạt Check-in (${label}):</b>`,
                    `• Đã chuyển Đúng giờ: <b>${Math.max(ckRes.fixedCheckins, ckRes.fixedDaily)}</b> nhân sự`,
                    `• Đã xóa lệnh phạt muộn: <b>${ckRes.deletedPenalties}</b> bản ghi`,
                    ...(ckRes.names.length > 0 ? [`• Danh sách: ${ckRes.names.map(escapeHtml).join(', ')}`] : ['• Không có nhân sự nào đang bị tính muộn.'])
                );
            }
            const actor = escapeHtml([ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(' ') || ctx.from?.username || 'Admin');
            lines.push('', `✍️ <i>Thực hiện bởi: ${actor}</i>`);
            await ctx.reply(lines.join('\n'), { parse_mode: 'HTML' });
        } catch (err) {
            await ctx.reply(`❌ Lỗi khi quét bù: ${escapeHtml(err.message)}`, { parse_mode: 'HTML' });
        }
    });

    bot.action('sys_rec_reconcile', async (ctx) => {
        if (!(await canRunRecovery(ctx, staffRepository, pool))) {
            return ctx.answerCbQuery('⛔ Bạn không có quyền chạy đối soát!', { show_alert: true });
        }
        await ctx.answerCbQuery('⏳ Đang quét đối soát chênh lệch...').catch(() => {});
        const chatId = ctx.chat?.id;
        const group = await salesRepository.findGroupByTelegramId(chatId);
        if (!group?.sales_sheet_id || !reconcileSheet) {
            return ctx.reply('⚠️ Nhóm này chưa gắn Google Sheet Doanh số để đối soát.');
        }
        try {
            const rules = reminderRepository ? await reminderRepository.listRules(group.id) : [];
            const cfg = rules.find(r => r.rule_type === 'RECONCILE')?.config || {};
            const resRec = await reconcileSheet.runReconciliation(group.sales_sheet_id, {
                sourceTab: cfg.source_tab || 'DT chi tiết ngày',
                botTab: cfg.bot_tab || 'DT TỰ ĐỘNG (BOT)',
                minDiffVnd: Number(cfg.min_diff_vnd) || 0
            });
            const html = buildReconcileTelegramHtml(resRec.report, {
                escapeHtml,
                title: `ĐỐI SOÁT CHÊNH LỆCH — ${group.group_name}`,
                sourceTab: resRec.sourceTab,
                botTab: resRec.botTab
            });
            await ctx.reply(html, { parse_mode: 'HTML' });
        } catch (err) {
            await ctx.reply(`❌ Lỗi đối soát: ${escapeHtml(err.message)}`, { parse_mode: 'HTML' });
        }
    });
}
