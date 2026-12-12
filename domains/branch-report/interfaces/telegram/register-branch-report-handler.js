/**
 * Telegram command handlers cho nhóm Báo Cáo Cơ Sở (bot_role = 'branch_report').
 */

import { buildBranchReportDeepLink } from '../../application/branch-report-service.js';

export function registerBranchReportTelegramHandler({
    bot,
    branchReportService,
    getGroupRole
}) {
    if (!bot) return;

    // Lệnh mở form báo cáo cơ sở: /baocao_cs, /baocaocs, /bc_cs
    bot.command(['baocao_cs', 'baocaocs', 'bc_cs', 'bccs'], async (ctx) => {
        try {
            const isGroup = ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup';
            if (!isGroup) {
                await ctx.reply('ℹ️ Vui lòng gõ lệnh này trong nhóm Báo Cáo Cơ Sở để mở form đúng cơ sở của bạn.');
                return;
            }

            const role = typeof getGroupRole === 'function' ? await getGroupRole(ctx.chat.id) : null;
            if (role !== 'branch_report') return;

            const formUrl = buildBranchReportDeepLink({
                telegramGroupId: ctx.chat.id,
                botUsername: ctx.botInfo?.username
            });

            await ctx.reply(
                `📋 <b>BÁO CÁO CƠ SỞ HÀNG NGÀY</b>\n\n👇 Bấm nút bên dưới để mở form điền báo cáo hoặc kiểm tra doanh số cá nhân trong tháng:`,
                {
                    parse_mode: 'HTML',
                    reply_markup: {
                        inline_keyboard: [
                            [{ text: '📝 Nộp Báo Cáo Cơ Sở', url: formUrl }],
                            [{ text: '📊 Kiểm tra doanh số cá nhân', callback_data: `br_my_sales:${ctx.chat.id}` }]
                        ]
                    }
                }
            );
        } catch (err) {
            console.error('[BranchReport Command Error]:', err.message || err);
        }
    });

    // Nút bấm "📊 Kiểm tra doanh số cá nhân" (gửi tin nhắn riêng cho nhân viên, fallback trả lời nhóm nếu chưa bật chat với bot)
    bot.action(/^br_my_sales:(-?\d+)$/, async (ctx) => {
        try {
            const telegramGroupId = ctx.match[1];
            const user = ctx.from;
            if (!user?.id) {
                await ctx.answerCbQuery('Không xác định được tài khoản Telegram của bạn.', { show_alert: true });
                return;
            }
            const fallbackName = [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || user.username || '';
            const result = await branchReportService.getPersonalMonthlySummary({
                telegramGroupId,
                telegramUserId: String(user.id),
                fallbackName
            });
            if (!result?.ok) {
                await ctx.answerCbQuery(result?.message || 'Không tải được dữ liệu doanh số.', { show_alert: true });
                return;
            }

            try {
                await bot.telegram.sendMessage(user.id, result.html, { parse_mode: 'HTML' });
                await ctx.answerCbQuery('✅ Đã gửi doanh số cá nhân vào tin nhắn riêng của bạn!');
            } catch (dmErr) {
                // Nhân viên chưa bấm Start ở chat riêng với bot -> gửi ngay tại nhóm để vẫn xem được
                await ctx.answerCbQuery('📊 Đang hiển thị doanh số cá nhân của bạn...');
                await ctx.reply(result.html, { parse_mode: 'HTML' });
            }
        } catch (err) {
            console.error('[BranchReport Personal Sales Action Error]:', err.message || err);
            await ctx.answerCbQuery('Có lỗi khi kiểm tra doanh số cá nhân.', { show_alert: true }).catch(() => {});
        }
    });

    // Lệnh kiểm tra doanh số cá nhân trực tiếp trong nhóm: /doanhso, /ds_canhan
    bot.command(['doanhso', 'ds_canhan', 'dscan'], async (ctx) => {
        try {
            const isGroup = ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup';
            if (!isGroup) return;

            const role = typeof getGroupRole === 'function' ? await getGroupRole(ctx.chat.id) : null;
            if (role !== 'branch_report') return;

            const user = ctx.from;
            const fallbackName = [user?.first_name, user?.last_name].filter(Boolean).join(' ').trim() || user?.username || '';
            const result = await branchReportService.getPersonalMonthlySummary({
                telegramGroupId: ctx.chat.id,
                telegramUserId: String(user.id),
                fallbackName
            });
            if (!result?.ok) {
                await ctx.reply(`⚠️ ${result?.message || 'Không tải được dữ liệu.'}`);
                return;
            }
            await ctx.reply(result.html, { parse_mode: 'HTML' });
        } catch (err) {
            console.error('[BranchReport Personal Sales Command Error]:', err.message || err);
        }
    });

    // Lệnh xem tổng hợp tức thì trong nhóm: /tongket_cs
    bot.command(['tongket_cs', 'tongketcs'], async (ctx) => {
        try {
            const isGroup = ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup';
            if (!isGroup) return;

            const role = typeof getGroupRole === 'function' ? await getGroupRole(ctx.chat.id) : null;
            if (role !== 'branch_report') return;

            await branchReportService.sendDailySummary({
                telegramGroupId: ctx.chat.id,
                bot,
                force: true
            });
        } catch (err) {
            console.error('[BranchReport Summary Command Error]:', err.message || err);
        }
    });
}
