/**
 * Xử lý nút Phê duyệt / Từ chối yêu cầu Sửa Công Tour trên Telegram.
 * Chỉ Quản lý / Admin / Chủ nhóm / APPROVER mới được duyệt.
 */

export async function isTourManagerOrAdmin({ tourEditRepo, bot, chatId, telegramId, adminIds = '' }) {
    const uid = String(telegramId || '').trim();
    if (!uid) return false;
    const envAdmins = String(adminIds || process.env.ADMIN_IDS || '')
        .split(',').map(s => s.trim()).filter(Boolean);
    if (envAdmins.includes(uid)) return true;

    if (chatId && typeof bot?.telegram?.getChatMember === 'function') {
        try {
            const m = await bot.telegram.getChatMember(chatId, Number(uid));
            if (m && (m.status === 'creator' || m.status === 'administrator')) return true;
        } catch { /* ignore */ }
    }
    if (tourEditRepo) {
        try {
            if (await tourEditRepo.isManagerOrAdminInDb(uid, chatId)) return true;
        } catch { /* ignore */ }
    }
    return false;
}

export function registerTourEditApproval({ kpiComposer, tourEditRepo, bot, processTourReport, escapeHtml, adminIds = '' }) {
    if (!kpiComposer || !tourEditRepo || !processTourReport) return;
    const esc = escapeHtml || (s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));

    kpiComposer.action(/^tour_edit_(approve|reject):([0-9a-f-]{36})$/i, async (ctx) => {
        const decision = ctx.match[1];
        const reqId = ctx.match[2];
        const chatId = ctx.chat?.id;
        const actorId = ctx.from?.id;
        const actorName = [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(' ') || ctx.from?.username || 'Quản lý';

        const allowed = await isTourManagerOrAdmin({ tourEditRepo, bot: bot || ctx, chatId, telegramId: actorId, adminIds });
        if (!allowed) {
            return ctx.answerCbQuery('Chỉ Quản lý hoặc Admin mới có quyền phê duyệt Sửa Công Tour!', { show_alert: true });
        }

        try {
            const nextStatus = decision === 'approve' ? 'APPROVED' : 'REJECTED';
            const row = await tourEditRepo.decideEditRequest(reqId, {
                status: nextStatus,
                reviewedByTelegramId: actorId,
                reviewedByName: actorName
            });
            if (!row) {
                return ctx.answerCbQuery('Yêu cầu sửa Công Tour này đã được xử lý trước đó.', { show_alert: true });
            }

            if (decision === 'approve') {
                const payload = row.new_payload || {};
                const outcome = await processTourReport.updateTour({ id: row.tour_id, ...payload });
                if (outcome && outcome.success === false) {
                    await tourEditRepo.revertEditRequestToPending(reqId).catch(() => {});
                    return ctx.answerCbQuery(`Lỗi cập nhật tour: ${outcome.error || 'Không xác định'}`, { show_alert: true });
                }
            }

            const oldText = ctx.callbackQuery?.message?.text || '';
            const footer = decision === 'approve'
                ? `\n\n<b>ĐÃ DUYỆT SỬA CÔNG TOUR</b> — duyệt bởi <b>${esc(actorName)}</b>`
                : `\n\n<b>ĐÃ TỪ CHỐI SỬA CÔNG TOUR</b> — bởi <b>${esc(actorName)}</b>`;
            await ctx.editMessageText(`${esc(oldText)}${footer}`, { parse_mode: 'HTML' }).catch(() => {});
            await ctx.answerCbQuery(decision === 'approve' ? 'Đã duyệt & cập nhật Công Tour!' : 'Đã từ chối yêu cầu sửa Công Tour!').catch(() => {});
        } catch (err) {
            console.error('[Tour Edit Approval Error]:', err);
            await ctx.answerCbQuery(`Lỗi xử lý: ${err.message}`, { show_alert: true }).catch(() => {});
        }
    });
}
