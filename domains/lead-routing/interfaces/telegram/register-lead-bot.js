/**
 * Telegram Bot commands & callbacks cho luồng Team Page -> Chia số Tele -> Báo hẹn.
 */
import { parsePageLeadText } from '../../domain/lead-rules.js';
import { buildTeleLeadCardHtml, buildTeleLeadKeyboard } from '../../application/lead-service.js';

export function registerLeadBot({ bot, leadService, repository, escapeHtml }) {
    if (!bot || !leadService) return;
    const esc = escapeHtml || (s => String(s || ''));

    // Lệnh nhập số nhanh từ nhóm TEAM PAGE (hoặc bất kỳ nhóm nào)
    bot.command(['lead', 'layso', 'capso'], async (ctx) => {
        try {
            const parsed = parsePageLeadText(ctx.message?.text || '');
            if (!parsed) {
                await ctx.reply(
                    `📥 <b>Cú pháp đẩy số mới từ Page sang Tele:</b>\n` +
                    `<code>/lead 0912345678 | Tên khách | US hoặc UK | Nguồn Page | Dịch vụ quan tâm</code>\n\n` +
                    `<i>Ví dụ:</i> <code>/lead 0987654321 | Nguyễn Lan | UK | Page Ads | Căng chỉ</code>`,
                    { parse_mode: 'HTML' }
                );
                return;
            }
            const actorName = [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(' ') || ctx.from?.username || 'Page';
            const res = await leadService.intakeLead({
                ...parsed,
                createdByTgId: ctx.from?.id,
                createdByName: actorName
            });
            if (!res.ok) {
                await ctx.reply(`⚠️ ${esc(res.message)}`, { parse_mode: 'HTML' });
                return;
            }
            const { lead, assignedTele } = res;
            await ctx.reply(
                `✅ Đã tạo mã <b>${esc(lead.lead_code)}</b> · Cơ sở <b>${esc(lead.branch_code)}</b>\n` +
                (assignedTele
                    ? `➡️ Đã chia tự động cho Tele <b>${esc(assignedTele.name)}</b> (SLA nhắc 10p / thu hồi 20p).`
                    : `⚠️ Hiện chưa có Tele online trong nhóm — đã lưu hàng chờ.`),
                { parse_mode: 'HTML' }
            );
        } catch (err) {
            console.error('[LeadBot] /lead error:', err?.message || err);
        }
    });

    // Xem nhanh phễu chuyển đổi Page -> Tele -> Hẹn -> Đến -> Chốt ngay trên Telegram
    bot.command('pheu', async (ctx) => {
        try {
            const month = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7);
            const [us, uk] = await Promise.all([
                repository.getFunnelSummary({ branchCode: 'US', month }),
                repository.getFunnelSummary({ branchCode: 'UK', month })
            ]);
            const fmtRow = (label, s) => {
                const showUp = s.booked > 0 ? Math.round((s.arrived / s.booked) * 100) : 0;
                const close = s.arrived > 0 ? Math.round((s.converted / s.arrived) * 100) : 0;
                return `<b>${label}:</b> ${s.total_leads || 0} số → ${s.booked || 0} hẹn → ${s.arrived || 0} đến (${showUp}%) → ${s.converted || 0} chốt (${close}%) | Thu hồi SLA: ${s.sla_reassignments || 0}`;
            };
            await ctx.reply(
                `📊 <b>PHỄU CHUYỂN ĐỔI THÁNG ${month}</b>\n\n${fmtRow('MEDITECH (US)', us)}\n${fmtRow('UK', uk)}`,
                { parse_mode: 'HTML' }
            );
        } catch (err) {
            console.error('[LeadBot] /pheu error:', err?.message || err);
        }
    });

    // Callback buttons 1 chạm cho Tele trên thẻ Lead
    bot.action(/^lead_act:(claim|called|book_today|book_tomorrow|need_page|no_answer|junk):([0-9a-f-]+)$/i, async (ctx) => {
        try {
            const [, action, leadId] = ctx.match;
            const actorName = [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(' ') || ctx.from?.username || 'Tele';
            const res = await leadService.handleTeleAction({
                leadId,
                action,
                actorTgId: ctx.from?.id,
                actorName
            });
            await ctx.answerCbQuery(res.message || 'Đã cập nhật').catch(() => {});
            if (res.ok && res.lead) {
                await ctx.editMessageText(buildTeleLeadCardHtml(res.lead, esc), {
                    parse_mode: 'HTML',
                    reply_markup: buildTeleLeadKeyboard(res.lead)
                }).catch(() => {});
            }
        } catch (err) {
            console.error('[LeadBot] callback error:', err?.message || err);
            await ctx.answerCbQuery('Có lỗi xảy ra, vui lòng thử lại.').catch(() => {});
        }
    });
}
