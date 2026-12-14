import { randomBytes } from 'node:crypto';
import { maskCustomerPhone, isMaskedPhone } from '../../../../packages/shared/mask-phone.js';
import { computeNetRevenueAfterVat, parsePaymentBreakdown, parseRevenueSplits, resolveTourType } from '../../domain/sales-rules.js';
import { buildCustomerEditDiff } from '../../domain/edit-diff-rules.js';
import { createHandoverRepository, handoverFields } from '../../infrastructure/postgres/handover-repository.js';

import { checkHandoverChat } from '../../infrastructure/postgres/handover-repository.js';
const nameOf = user => [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || String(user.id);

function editFields(cur, body) {
    const fields = Object.fromEntries(handoverFields.map(key => [key, cur[key]]));
    for (const key of ['customer_name', 'customer_type', 'address', 'consultant', 'service', 'gift',
        'doctor_name', 'funnel', 'commitment', 'warranty', 'sales_note', 'debt_due_date', 'operator']) {
        if (typeof body[key] === 'string') fields[key] = body[key].trim();
    }
    if (body.phone && !isMaskedPhone(body.phone)) fields.phone = String(body.phone).trim();
    fields.nurse_ktv = fields.operator;
    fields.tour_type = resolveTourType(body.tour_type, fields.customer_type);
    fields.bill_amount = Number(body.bill_amount);
    fields.paid_amount = Number(body.paid_amount);
    fields.debt_amount = Math.max(0, fields.bill_amount - fields.paid_amount);
    fields.payment_breakdown = parsePaymentBreakdown(body.payment_breakdown, fields.paid_amount);
    fields.revenue_splits = parseRevenueSplits(body.revenue_splits ?? cur.revenue_splits, fields.consultant, computeNetRevenueAfterVat(fields.paid_amount, fields.payment_breakdown));
    if (body.custom_fields) fields.custom_fields = { ...cur.custom_fields, ...JSON.parse(body.custom_fields) };
    return fields;
}

export function registerHandoverReview({ botApp, bot, pool, authenticateTelegramMiniApp, salesSheet, salesRepository }) {
    botApp.post('/api/customer/handover-review/:kind', authenticateTelegramMiniApp, async (req, res) => {
        const body = req.body;
        const kind = req.params.kind;
        const fail = (status, message) => res.status(status).json({ success: false, message });
        const chatId = String(body.chat_id);
        const repo = createHandoverRepository(pool, chatId);
        if (!await checkHandoverChat(pool, chatId) || Object.keys(req.query).length ||
            !['customer', 'customeredit'].includes(body.action) || !req.verifiedTelegramId) {
            return fail(403, 'Vui lòng mở lại từ nhóm bàn giao.');
        }
        try {
            const member = await bot.telegram.getChatMember(chatId, Number(req.verifiedTelegramId));
            if (!['administrator', 'creator', 'member'].includes(member.status)) return fail(403, 'Bạn cần là thành viên nhóm bàn giao.');
            if (kind === 'list') {
                const records = await repo.list(String(body.q || '').trim());
                return res.json({ success: true, records: records.map(r => ({ ...r, phone: maskCustomerPhone(r.phone) })) });
            }
            if (!['edit', 'delete'].includes(kind)) return fail(400, 'Thao tác không hợp lệ.');
            const cur = await repo.find(body.id);
            if (!cur || cur.revision !== body.revision) return fail(409, 'Phiếu đã thay đổi. Hãy mở lại danh sách.');
            const reason = String(body.reason || '').trim();
            const fields = kind === 'edit' ? editFields(cur, body) : null;
            if (fields && (!fields.customer_name || ![fields.bill_amount, fields.paid_amount].every(n => Number.isSafeInteger(n) && n >= 0))) {
                return fail(400, 'Kiểm tra tên khách, tổng bill và thực thu.');
            }
            const changes = fields ? buildCustomerEditDiff(cur, fields).changes
                : [{ label: 'Xóa bàn giao', before: cur.customer_name, after: reason || 'Không ghi lý do' }];
            if (fields) {
                for (const [field, label] of Object.entries({ consultant: 'Tư vấn', address: 'Địa chỉ', phone: 'SĐT', tour_type: 'Loại tour', custom_fields: 'Thông tin bổ sung' })) {
                    const display = value => field === 'phone' ? maskCustomerPhone(value) : (typeof value === 'object' && value ? JSON.stringify(value) : String(value || ''));
                    if (display(cur[field]) !== display(fields[field]) || (field === 'phone' && fields.phone !== cur.phone)) {
                        changes.push({ field, label, before: display(cur[field]), after: display(fields[field]) });
                    }
                }
                if (!changes.length) return fail(400, 'Chưa có thay đổi để gửi duyệt.');
            }
            const handoverKey = randomBytes(12).toString('base64url');
            const name = nameOf(req.telegramUser);
            const request = { handoverKey, chatId, kind, fields, changes, reason,
                revision: cur.revision, uid: req.verifiedTelegramId, name };
            const text = [
                fields ? '✅ ĐÃ CẬP NHẬT BÀN GIAO · TỰ ĐỘNG DUYỆT' : 'YÊU CẦU XÓA BÀN GIAO',
                'Người gửi: ' + name,
                'Khách: ' + cur.customer_name + ' · ' + maskCustomerPhone(cur.phone),
                'Dịch vụ: ' + (cur.service || '—') + ' · Thực thu: ' + Number(cur.paid_amount).toLocaleString('vi-VN') + 'đ',
                ...changes.map(c => c.label + ': ' + c.before + ' → ' + c.after)
            ].join('\n');
            if (text.length > 3800) return fail(400, 'Nội dung quá dài. Hãy rút gọn ghi chú.');
            if (fields) {
                const result = await repo.decide(cur.id, handoverKey, true, { id: request.uid, name }, request);
                if (!result?.record) return fail(409, 'Phiếu đã thay đổi hoặc đang chờ xóa. Hãy mở lại danh sách.');
                const messages = ['Đã lưu và tự động duyệt thay đổi.'];
                try {
                    await bot.telegram.sendMessage(chatId, text);
                    messages.push('Đã đăng vào nhóm bàn giao.');
                } catch {
                    messages.push('Chưa đăng được thông báo vào nhóm bàn giao.');
                }
                if (result.sheet && (result.row || fields.bill_amount || fields.paid_amount)) {
                    try {
                        const sync = await salesSheet.syncApprovedRecord(result.sheet, result.record);
                        if (!sync?.synced) throw Error('Sheet unavailable');
                        if (sync.rowNumber !== result.row) await salesRepository.markSalesSheetSynced(cur.id, sync.rowNumber);
                    } catch {
                        messages.push('Chưa xác nhận đồng bộ Google Sheet.');
                    }
                }
                return res.json({ success: true, auto_approved: true, message: messages.join(' ') });
            }
            if (!await repo.reserve(cur.id, request)) return fail(409, 'Phiếu đã thay đổi hoặc có yêu cầu chờ duyệt.');
            try {
                await bot.telegram.sendMessage(chatId, text, { reply_markup: { inline_keyboard: [[
                    { text: 'Duyệt xóa', callback_data: 'ho:y:' + cur.id + ':' + handoverKey },
                    { text: 'Từ chối', callback_data: 'ho:n:' + cur.id + ':' + handoverKey }
                ]] } });
            } catch {
                await repo.cancel(cur.id, handoverKey);
                return fail(502, 'Chưa gửi được yêu cầu vào nhóm. Hãy thử lại.');
            }
            return res.json({ success: true, message: 'Đã gửi yêu cầu vào nhóm bàn giao, chờ quản trị viên hoặc chủ nhóm duyệt.' });
        } catch (error) {
            console.error('[Handover request]', error.code || error.name);
            return fail(500, 'Không xử lý được yêu cầu bàn giao. Hãy mở lại từ nhóm bàn giao.');
        }
    });

    bot.action(/^ho:([yn]):([a-f0-9-]{36}):([\w-]{16})$/, async ctx => {
        const [, decision, id, key] = ctx.match;
        const notify = message => ctx.answerCbQuery(message, { show_alert: true }).catch(() => {});
        const chatId = String(ctx.chat?.id);
        const repo = createHandoverRepository(pool, chatId);
        if (!await checkHandoverChat(pool, chatId)) return notify('Hãy duyệt tại nhóm bàn giao.');
        try {
            const member = await ctx.telegram.getChatMember(chatId, ctx.from.id);
            if (!['administrator', 'creator'].includes(member.status)) return notify('Chỉ quản trị viên hoặc chủ nhóm được duyệt.');
            const actor = { id: String(ctx.from.id), name: nameOf(ctx.from) };
            const result = await repo.decide(id, key, decision === 'y', actor);
            if (!result) return notify('Yêu cầu đã được xử lý hoặc hết hiệu lực.');
            const status = result.stale ? 'Phiếu đã thay đổi, cần gửi lại yêu cầu'
                : !result.record ? 'Đã từ chối' : result.deleting ? 'Đã duyệt xóa' : 'Đã duyệt sửa';
            await notify(status);
            const text = ctx.callbackQuery.message.text + '\n\n' + status + ' · ' + actor.name;
            await ctx.editMessageText(text).catch(() => {});
            if (result.record && result.row && result.sheet) {
                try {
                    const sync = result.deleting
                        ? await salesSheet.clearSyncedRow(result.sheet, result.row)
                        : await salesSheet.syncApprovedRecord(result.sheet, result.record);
                    if (!sync?.cleared && !sync?.synced) throw Error('Sheet unavailable');
                } catch {
                    await ctx.editMessageText(text + '\nChưa đồng bộ được Google Sheet. Cần kiểm tra lại dòng ' + result.row + '.').catch(() => {});
                }
            }
        } catch (error) {
            console.error('[Handover review]', error.code || error.name);
            await notify('Chưa xác nhận được kết quả. Hãy kiểm tra lại phiếu.');
        }
    });
}
