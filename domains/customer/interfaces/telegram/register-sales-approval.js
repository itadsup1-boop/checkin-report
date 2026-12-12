/**
 * Handler Telegram cho luồng xét duyệt doanh số khách hàng & gắn Sheet Doanh số theo cơ sở:
 *   - Callback `cust_sales_approve:<uuid>` : Admin bấm duyệt → đồng bộ thẳng `DT chi tiết ngày`
 *   - Callback `cust_sales_reject:<uuid>`  : Admin bấm từ chối → không đồng bộ Sheet
 *   - Lệnh `/set_sales_sheet <link>`       : gắn link Sheet Doanh số cho nhóm cơ sở hiện tại
 *   - Lệnh `/init_sales_sheet <link>`      : dựng mới 3 tab chuẩn (DT chi tiết ngày, DOANH THU, BÁO CÁO NGÀY) + gắn cho nhóm
 */

import { APPROVAL_STATUS, buildApprovalCardHtml } from '../../domain/sales-rules.js';

function isTelegramAdmin(telegramId) {
    const raw = String(process.env.ADMIN_IDS || '');
    const ids = raw.split(',').map(s => s.trim()).filter(Boolean);
    return ids.includes(String(telegramId || ''));
}

function getActorDisplayName(from) {
    if (!from) return 'Admin';
    const full = [from.first_name, from.last_name].filter(Boolean).join(' ').trim();
    return full || (from.username ? `@${from.username}` : String(from.id));
}

export function registerCustomerSalesApproval({ bot, reviewCustomerSales, staffRepository, escapeHtml }) {
    async function canApproveInGroup(ctx, actorId) {
        if (isTelegramAdmin(actorId)) return true;
        const chatId = ctx.chat?.id;
        if (chatId && staffRepository?.getMemberRole) {
            const role = await staffRepository.getMemberRole(chatId, actorId).catch(() => null);
            if (role === 'APPROVER') return true;
        }
        if (chatId && staffRepository?.listGroupMembersWithRoles) {
            // Kế toán được gán vị trí "Kế toán" trong nhóm cũng có quyền duyệt & duyệt sửa
            try {
                const grp = await staffRepository.findGroupByTelegramId?.(chatId);
                if (grp) {
                    const members = await staffRepository.listGroupMembersWithRoles(grp.id);
                    const me = members.find(m => String(m.telegram_id) === String(actorId));
                    if (me && (me.role === 'APPROVER' || String(me.position || '').toLowerCase().includes('kế toán'))) {
                        return true;
                    }
                }
            } catch { /* ignore */ }
        }
        if (chatId && typeof ctx.telegram?.getChatMember === 'function') {
            try {
                const member = await ctx.telegram.getChatMember(chatId, actorId);
                if (member && member.status === 'creator') return true;
            } catch { /* ignore */ }
        }
        return false;
    }

    if (typeof bot?.action === 'function') {
        bot.action(/^cust_sales_approve:([0-9a-f-]+)$/i, async (ctx) => {
            const recordId = ctx.match[1];
            const actorId = ctx.from?.id;
            if (!(await canApproveInGroup(ctx, actorId))) {
                return ctx.answerCbQuery('⛔ Chỉ Quản trị viên hoặc người được phân quyền Xét duyệt mới bấm được!', { show_alert: true });
            }

            const actorName = getActorDisplayName(ctx.from);
            await ctx.answerCbQuery('⏳ Đang duyệt và đồng bộ bảng Doanh số...').catch(() => {});

            const outcome = await reviewCustomerSales.approveRecord({
                recordId,
                approverTelegramId: actorId,
                approverName: actorName
            });

            if (!outcome.ok) {
                await ctx.reply(`⚠️ ${outcome.message}`).catch(() => {});
                return;
            }

            const html = buildApprovalCardHtml(outcome.record, {
                escapeHtml,
                status: APPROVAL_STATUS.APPROVED,
                actorName,
                rowNumber: outcome.syncResult?.rowNumber || null
            });

            const suffix = outcome.syncResult?.synced
                ? `\n📊 Đã đồng bộ tab <b>${escapeHtml(outcome.syncResult.sheetTitle)}</b> (dòng ${outcome.syncResult.rowNumber}).`
                : '\nℹ️ Nhóm chưa gắn link Sheet Doanh số (dùng /set_sales_sheet &lt;link&gt; để gắn).';

            await ctx.editMessageText(html + suffix, {
                parse_mode: 'HTML',
                disable_web_page_preview: true
            }).catch(() => {});
        });

        bot.action(/^cust_sales_reject:([0-9a-f-]+)$/i, async (ctx) => {
            const recordId = ctx.match[1];
            const actorId = ctx.from?.id;
            if (!(await canApproveInGroup(ctx, actorId))) {
                return ctx.answerCbQuery('⛔ Chỉ Quản trị viên hoặc người được phân quyền Xét duyệt mới từ chối được!', { show_alert: true });
            }

            const actorName = getActorDisplayName(ctx.from);
            const outcome = await reviewCustomerSales.rejectRecord({
                recordId,
                approverTelegramId: actorId,
                approverName: actorName
            });

            if (!outcome.ok) {
                return ctx.answerCbQuery(`⚠️ ${outcome.message}`, { show_alert: true });
            }

            await ctx.answerCbQuery('❌ Đã từ chối hồ sơ.').catch(() => {});
            const html = buildApprovalCardHtml(outcome.record, {
                escapeHtml,
                status: APPROVAL_STATUS.REJECTED,
                actorName
            });
            await ctx.editMessageText(html, {
                parse_mode: 'HTML',
                disable_web_page_preview: true
            }).catch(() => {});
        });

        bot.action(/^cust_edit_approve:([0-9a-f-]+)$/i, async (ctx) => {
            const recordId = ctx.match[1];
            const actorId = ctx.from?.id;
            if (!(await canApproveInGroup(ctx, actorId))) {
                return ctx.answerCbQuery('⛔ Chỉ Quản trị viên hoặc Kế toán mới được duyệt sửa báo cáo!', { show_alert: true });
            }
            const actorName = getActorDisplayName(ctx.from);
            await ctx.answerCbQuery('⏳ Đang duyệt sửa & tự động cập nhật Google Sheet...').catch(() => {});

            const outcome = await reviewCustomerSales.approveEdit({
                recordId,
                approverTelegramId: actorId,
                approverName: actorName
            });
            if (!outcome.ok) return ctx.reply(`⚠️ ${outcome.message}`).catch(() => {});

            const html = buildApprovalCardHtml(outcome.record, {
                escapeHtml,
                status: APPROVAL_STATUS.APPROVED,
                actorName,
                rowNumber: outcome.syncResult?.rowNumber || null
            });
            const note = outcome.syncResult?.synced
                ? `\n✏️ <b>ĐÃ DUYỆT SỬA & CẬP NHẬT LẠI</b> dòng ${outcome.syncResult.rowNumber} trên tab <b>${escapeHtml(outcome.syncResult.sheetTitle)}</b>.`
                : '\n✏️ <b>ĐÃ DUYỆT SỬA</b> và cập nhật vào hệ thống.';
            await ctx.editMessageText(html + note, { parse_mode: 'HTML', disable_web_page_preview: true }).catch(() => {});
        });

        bot.action(/^cust_edit_reject:([0-9a-f-]+)$/i, async (ctx) => {
            const recordId = ctx.match[1];
            const actorId = ctx.from?.id;
            if (!(await canApproveInGroup(ctx, actorId))) {
                return ctx.answerCbQuery('⛔ Chỉ Quản trị viên hoặc Kế toán mới từ chối được!', { show_alert: true });
            }
            const outcome = await reviewCustomerSales.rejectEdit({ recordId });
            if (!outcome.ok) return ctx.answerCbQuery(`⚠️ ${outcome.message}`, { show_alert: true });
            await ctx.answerCbQuery('❌ Đã từ chối yêu cầu sửa.').catch(() => {});
            await ctx.editMessageText(
                `❌ <b>ĐÃ TỪ CHỐI YÊU CẦU SỬA BÁO CÁO</b>\nKhách hàng: <b>${escapeHtml(outcome.record?.customer_name || '')}</b>\nNgười xử lý: ${escapeHtml(getActorDisplayName(ctx.from))}`,
                { parse_mode: 'HTML' }
            ).catch(() => {});
        });
    }

    if (typeof bot?.command === 'function') {
        bot.command('set_sales_sheet', async (ctx) => {
            if (!isTelegramAdmin(ctx.from?.id)) {
                return ctx.reply('⛔ Chỉ Admin mới được cấu hình Google Sheet Doanh số.');
            }
            const arg = String(ctx.message?.text || '').replace(/^\/set_sales_sheet(@\S+)?\s*/i, '').trim();
            if (!arg) {
                return ctx.reply('Cú pháp: /set_sales_sheet <link_hoặc_ID_Google_Sheet>');
            }

            try {
                const res = await reviewCustomerSales.configureGroupSalesSheet({
                    telegramGroupId: ctx.chat?.id,
                    rawLinkOrId: arg,
                    initializeTemplate: false
                });
                if (!res.ok) return ctx.reply(`⚠️ ${res.message}`);
                return ctx.reply(
                    `✅ Đã gắn Sheet Doanh số cho nhóm <b>${escapeHtml(res.group?.group_name || '')}</b>!\n`
                    + `📄 ID: <code>${escapeHtml(res.sheetId)}</code>\n`
                    + 'Từ giờ khi nhân viên nộp hồ sơ khách hàng, bot sẽ gửi thẻ xét duyệt và tự đồng bộ vào tab <b>DT chi tiết ngày</b> sau khi Admin bấm ✅ Duyệt.',
                    { parse_mode: 'HTML' }
                );
            } catch (err) {
                return ctx.reply(`❌ Không thể cấu hình Sheet: ${err.message}`);
            }
        });

        bot.command('init_sales_sheet', async (ctx) => {
            if (!isTelegramAdmin(ctx.from?.id)) {
                return ctx.reply('⛔ Chỉ Admin mới được khởi tạo mẫu Google Sheet Doanh số.');
            }
            const arg = String(ctx.message?.text || '').replace(/^\/init_sales_sheet(@\S+)?\s*/i, '').trim();
            if (!arg) {
                return ctx.reply('Cú pháp: /init_sales_sheet <link_Google_Sheet_trống_đã_share_Editor_cho_bot>');
            }

            await ctx.reply('⏳ Đang khởi tạo 3 tab chuẩn (DT chi tiết ngày, DOANH THU, BÁO CÁO NGÀY)...');
            try {
                const res = await reviewCustomerSales.configureGroupSalesSheet({
                    telegramGroupId: ctx.chat?.id,
                    rawLinkOrId: arg,
                    initializeTemplate: true
                });
                if (!res.ok) return ctx.reply(`⚠️ ${res.message}`);
                return ctx.reply(
                    `✅ Đã khởi tạo bảng mẫu Doanh số mới và gắn cho nhóm <b>${escapeHtml(res.group?.group_name || '')}</b>!\n`
                    + `📄 ID: <code>${escapeHtml(res.sheetId)}</code>\n`
                    + '📊 3 tab đã tạo: <b>DT chi tiết ngày</b> · <b>DOANH THU</b> · <b>BÁO CÁO NGÀY</b> (đã cài sẵn công thức tự nhảy số).',
                    { parse_mode: 'HTML' }
                );
            } catch (err) {
                return ctx.reply(`❌ Lỗi khởi tạo Sheet (kiểm tra đã share quyền Editor cho bot chưa): ${err.message}`);
            }
        });
    }
}
