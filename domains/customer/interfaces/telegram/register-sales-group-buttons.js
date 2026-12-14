/**
 * Nút bấm tương tác ngay trong nhóm Telegram cho role `customer`:
 *   - `cust_auto_register_members`           : Quét thành viên nhóm (KHÔNG tự cấp quyền duyệt) → hiện bảng để Owner/Admin phân quyền
 *   - `cust_sales_roles_menu`                : Tải lại danh sách nick trong nhóm
 *   - `cust_sales_set_role:<tgId>:<ROLE>`    : Owner/Admin bấm đổi quyền 1 chạm (PENDING → REPORTER → APPROVER → VIEWER → BLOCKED)
 */

function isTelegramAdmin(telegramId) {
    const raw = String(process.env.ADMIN_IDS || '');
    return raw.split(',').map(s => s.trim()).filter(Boolean).includes(String(telegramId || ''));
}

async function isGroupOwnerOrAdmin(ctx, staffRepository) {
    const actorId = ctx.from?.id;
    if (isTelegramAdmin(actorId)) return true;
    const chatId = ctx.chat?.id;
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
    return false;
}

const ROLE_BADGE = {
    PENDING: '⏳ Chờ phân quyền',
    REPORTER: '📝 Báo cáo',
    APPROVER: '✅ Xét duyệt',
    VIEWER: '👁️ Chỉ xem',
    BLOCKED: '⛔ Khóa'
};
const NEXT_ROLE = {
    PENDING: 'REPORTER',
    REPORTER: 'APPROVER',
    APPROVER: 'VIEWER',
    VIEWER: 'BLOCKED',
    BLOCKED: 'REPORTER'
};

import crypto from 'node:crypto';
import { buildReconcileTelegramHtml } from '../../domain/sales-reconcile.js';

function buildCustomerEditDeepLink(chatId, botUsername) {
    const token = process.env.TELEGRAM_BOT_TOKEN || '';
    const user = botUsername || process.env.BOT_USERNAME || 'baocao_kpi_adsup_bot';
    const shortName = process.env.TELEGRAM_MINI_APP_SHORT_NAME || 'app';
    if (!token || !chatId) return '';
    const ts = Date.now();
    const sig = crypto.createHmac('sha256', token).update(`customeredit:${String(chatId)}:${ts}`).digest('hex');
    return `https://t.me/${user}/${shortName}?startapp=customeredit_${String(chatId)}_${ts}_${sig}`;
}

export function registerSalesGroupButtons({ bot, pool, staffRepository, formRepository, salesRepository, salesSheet = null, reminderRepository, reconcileSheet, escapeHtml, debtList }) {
    if (typeof bot?.action !== 'function') return;

    async function showDebts(ctx, match) {
        const answer = text => match ? ctx.answerCbQuery(text).catch(() => {}) : Promise.resolve();
        if (!['group', 'supergroup'].includes(ctx.chat?.type) || !ctx.from?.id) return answer('Mở trong nhóm xét duyệt.');
        try {
            const role = await staffRepository?.getMemberRole?.(String(ctx.chat.id), String(ctx.from.id));
            if (role === 'BLOCKED') return answer('Bạn không có quyền xem công nợ.');
            const list = await debtList(ctx.chat.id, match?.[2], match?.[3], Number(match?.[4] || 0));
            if (!list) return answer('Chỉ dùng trong nhóm xét duyệt đã liên kết.');
            const opts = { parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: list.reply_markup };
            if (match?.[1]) await ctx.editMessageText(list.text, opts);
            else await ctx.reply(list.text, opts);
            return answer('Đã cập nhật công nợ');
        } catch (error) {
            if (String(error.description || error.message).includes('message is not modified')) return answer('Danh sách đã cập nhật.');
            console.error('[Customer debt] Không đọc được danh sách', error.code || error.name);
            return answer('Chưa tải được danh sách. Vui lòng thử lại.');
        }
    }
    if (debtList) {
        bot.action(/^cust_debt(_view)?:(now|0|\d{4}-\d{2}-\d{2}):(all|late|today|future|unknown|pending):(\d{1,6})$/, ctx => showDebts(ctx, ctx.match));
        bot.command?.('congno', ctx => showDebts(ctx));
    }

    // Admin / Quản trị viên duyệt hoặc từ chối yêu cầu Xóa phiếu xét duyệt
    bot.action(/^cust_del_(approve|reject):([0-9a-f-]{36})(?::(\d+))?$/i, async (ctx) => {
        const decision = ctx.match[1];
        const recordId = ctx.match[2];
        const allowed = await isGroupOwnerOrAdmin(ctx, staffRepository);
        if (!allowed) {
            return ctx.answerCbQuery('Chỉ Admin hoặc Quản trị viên mới có quyền phê duyệt Xóa xét duyệt!', { show_alert: true });
        }
        const adminName = [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(' ') || ctx.from?.username || 'Admin';
        try {
            if (!pool) return ctx.answerCbQuery('Thiếu kết nối dữ liệu.', { show_alert: true });
            const curRes = await pool.query(
                `SELECT cr.*, cr.xmin::text AS version_id, tg.telegram_group_id, tg.sales_sheet_id, tg.sync_routing
                 FROM public.customer_records cr
                 JOIN public.telegram_groups tg ON tg.id = cr.group_id
                 WHERE cr.id = $1 LIMIT 1`,
                [recordId]
            );
            const cur = curRes.rows[0];
            if (!cur || !cur.pending_edit_payload || cur.pending_edit_payload.__action !== 'DELETE') {
                return ctx.answerCbQuery('Yêu cầu xóa này đã được xử lý trước đó.', { show_alert: true });
            }

            const reqMeta = cur.pending_edit_payload || {};
            if (String(ctx.chat?.id) !== String(reqMeta.target_group_id) || !ctx.match[3] || ctx.match[3] !== cur.version_id) {
                return ctx.answerCbQuery('Yêu cầu cũ hoặc phiếu đã thay đổi. Không xóa.', { show_alert: true });
            }
            const requester = String(reqMeta.requested_by || cur.pending_edit_by || 'Nhân viên').trim();
            const reason = String(reqMeta.reason || '').trim();
            const oldText = ctx.callbackQuery?.message?.text || '';

            if (decision === 'reject') {
                await pool.query(
                    `UPDATE public.customer_records
                     SET pending_edit_payload = NULL, pending_edit_by = NULL, pending_edit_at = NULL
                     WHERE id = $1 AND xmin::text = $2`,
                    [recordId, cur.version_id]
                );
                await ctx.editMessageText(
                    `${escapeHtml(oldText)}\n\n<b>ĐÃ TỪ CHỐI YÊU CẦU XÓA</b> — bởi <b>${escapeHtml(adminName)}</b>`,
                    { parse_mode: 'HTML' }
                ).catch(() => {});
                return ctx.answerCbQuery('Đã từ chối yêu cầu xóa phiếu xét duyệt!');
            }

            // decision === 'approve'
            const removed = await pool.query(
                `UPDATE public.customer_records
                 SET approval_status = 'REJECTED',
                     workflow_stage = 'DELETED',
                     rejection_reason = $2,
                     sales_sheet_row_number = NULL,
                     pending_edit_payload = NULL,
                     pending_edit_by = NULL,
                     pending_edit_at = NULL
                 WHERE id = $1 AND xmin::text = $3`,
                [recordId, reason ? `${reason} (Admin duyệt: ${adminName})` : `Admin ${adminName} duyệt xóa theo yêu cầu của ${requester}`, cur.version_id]
            );
            if (!removed.rowCount) return ctx.answerCbQuery('Phiếu đã thay đổi. Không xóa.', { show_alert: true });
            let sheetClearedRow = null;
            let sheetIdToClear = cur.sales_sheet_id || null;
            const approvalTg = String(cur.sync_routing?.approval_group_id || reqMeta.target_group_id || '').trim();
            if (!sheetIdToClear && approvalTg && approvalTg !== String(cur.telegram_group_id)) {
                const tgSheetRes = await pool.query(
                    `SELECT sales_sheet_id FROM public.telegram_groups WHERE telegram_group_id = $1 LIMIT 1`,
                    [approvalTg]
                ).catch(() => ({ rows: [] }));
                sheetIdToClear = tgSheetRes.rows[0]?.sales_sheet_id || null;
            }
            if (cur.sales_sheet_row_number && sheetIdToClear && salesSheet?.clearSyncedRow) {
                try {
                    const clr = await salesSheet.clearSyncedRow(sheetIdToClear, cur.sales_sheet_row_number, cur);
                    if (clr?.cleared) sheetClearedRow = cur.sales_sheet_row_number;
                } catch (sheetErr) {
                    console.error('[Approve Delete Sheet Clear Error]:', sheetErr?.message || sheetErr);
                }
            }

            const fmtShort = n => {
                const v = Math.round(Number(n) || 0);
                if (v === 0) return '0';
                if (v >= 1_000_000) return `${String(Math.round((v / 1_000_000) * 100) / 100).replace('.', ',')}tr`;
                if (v >= 1_000) return `${String(Math.round((v / 1_000) * 10) / 10).replace('.', ',')}k`;
                return `${v}đ`;
            };
            const deleteChange = [{
                field: 'DELETE',
                label: 'Xóa phiếu xét duyệt',
                before: `Bill ${fmtShort(cur.bill_amount)} | Thực thu ${fmtShort(cur.paid_amount)} | Nợ ${fmtShort(cur.debt_amount)}`,
                after: `ĐÃ XÓA (yêu cầu: ${requester}, Admin duyệt: ${adminName}${reason ? ` — ${reason}` : ''})`
            }];
            await pool.query(
                `INSERT INTO public.customer_record_edit_logs
                    (record_id, telegram_group_id, editor_telegram_id, editor_name, changes, before_snapshot, after_snapshot)
                 VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb)`,
                [
                    recordId,
                    String(ctx.chat?.id || cur.telegram_group_id),
                    String(ctx.from?.id || ''),
                    `${requester} (duyệt: ${adminName})`,
                    JSON.stringify(deleteChange),
                    JSON.stringify({
                        customer_name: cur.customer_name,
                        service: cur.service,
                        bill_amount: Number(cur.bill_amount) || 0,
                        paid_amount: Number(cur.paid_amount) || 0,
                        debt_amount: Number(cur.debt_amount) || 0,
                        revenue_splits: cur.revenue_splits
                    }),
                    JSON.stringify({ deleted: true, requested_by: requester, approved_by: adminName, reason })
                ]
            ).catch(() => {});



            const sheetNote = sheetClearedRow ? `\nĐã tự động xóa dữ liệu dòng ${sheetClearedRow} trên Google Sheet.` : '';
            await ctx.editMessageText(
                `${escapeHtml(oldText)}\n\n<b>ĐÃ DUYỆT XÓA PHIẾU XÉT DUYỆT</b> — duyệt bởi <b>${escapeHtml(adminName)}</b>${sheetNote}`,
                { parse_mode: 'HTML' }
            ).catch(() => {});
            return ctx.answerCbQuery('Đã duyệt xóa phiếu xét duyệt!');
        } catch (err) {
            return ctx.answerCbQuery(`Lỗi: ${err.message}`, { show_alert: true }).catch(() => {});
        }
    });

    // Nút 1 chạm cho Thủ kho xác nhận / bỏ qua phiếu đề xuất xuất kho theo khách hàng
    bot.action(/^cust_wh_(confirm|skip):([0-9a-f-]{36})$/i, async (ctx) => {
        const mode = ctx.match[1];
        const recordId = ctx.match[2];
        const actor = [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(' ') || ctx.from?.username || 'Thủ kho';
        const statusVal = mode === 'confirm' ? 'CONFIRMED' : 'SKIPPED';
        try {
            if (pool) {
                await pool.query(
                    `UPDATE public.customer_records
                     SET warehouse_export_status = $2,
                         warehouse_exported_by = $3,
                         warehouse_exported_at = NOW()
                     WHERE id = $1`,
                    [recordId, statusVal, actor]
                );
            }
            const badge = mode === 'confirm'
                ? `\n\n✅ <b>ĐÃ XÁC NHẬN XUẤT KHO</b> bởi <b>${escapeHtml(actor)}</b>`
                : `\n\n⏭️ <b>KHÔNG DÙNG VẬT TƯ KHO</b> — xác nhận bởi <b>${escapeHtml(actor)}</b>`;
            const oldText = ctx.callbackQuery?.message?.text || '';
            await ctx.editMessageText(`${escapeHtml(oldText)}${badge}`, { parse_mode: 'HTML' }).catch(() => {});
            await ctx.answerCbQuery(mode === 'confirm' ? '✅ Đã xác nhận xuất kho!' : '⏭️ Đã đánh dấu không dùng vật tư kho!').catch(() => {});
        } catch (err) {
            await ctx.answerCbQuery(`Lỗi: ${err.message}`, { show_alert: true }).catch(() => {});
        }
    });

    // Nút 1 chạm cho Tư vấn viên nhận khách từ phiếu Lễ tân vừa chuyển sang
    bot.action(/^cust_claim_reception:([0-9a-f-]{36})$/i, async (ctx) => {
        const recordId = ctx.match[1];
        const actor = [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(' ') || ctx.from?.username || 'Tư vấn viên';
        try {
            if (pool) {
                const claimed = await pool.query(
                    `UPDATE public.customer_records
                     SET consultant = COALESCE(NULLIF(consultant, ''), $2)
                     WHERE id = $1 AND workflow_stage = 'RECEPTION'`,
                    [recordId, actor]
                );
                if (!claimed.rowCount) return ctx.answerCbQuery('Phiếu đã xử lý.', { show_alert: true });
            }
            const oldText = ctx.callbackQuery?.message?.text || '';
            const oldMarkup = ctx.callbackQuery?.message?.reply_markup;
            const urlBtn = oldMarkup?.inline_keyboard?.[0]?.find(b => b.url);
            const bongRow = [{ text: 'Khách bong', callback_data: `cust_bong:${recordId}` }];
            const nextKeyboard = urlBtn ? [[urlBtn], bongRow] : [bongRow];
            await ctx.editMessageText(
                `${escapeHtml(oldText)}\n\n<b>ĐÃ NHẬN KHÁCH</b> bởi <b>${escapeHtml(actor)}</b>`,
                {
                    parse_mode: 'HTML',
                    reply_markup: { inline_keyboard: nextKeyboard }
                }
            ).catch(() => {});
            await ctx.answerCbQuery(`Đã nhận khách cho ${actor}!`).catch(() => {});
        } catch (err) {
            await ctx.answerCbQuery(`Lỗi: ${err.message}`, { show_alert: true }).catch(() => {});
        }
    });

    // Nút 1 chạm đánh dấu Khách bong (không làm dịch vụ / hủy) tại nhóm Hồ sơ KH (22.) & Bàn giao (11.)
    bot.action(/^cust_bong:([0-9a-f-]{36})$/i, async (ctx) => {
        const recordId = ctx.match[1];
        const actor = [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(' ') || ctx.from?.username || 'Nhân viên';
        try {
            if (pool) {
                const marked = await pool.query(
                    `UPDATE public.customer_records
                     SET workflow_stage = 'BONG',
                         approval_status = 'REJECTED',
                         sales_note = CASE
                             WHEN COALESCE(sales_note, '') = '' THEN $2
                             ELSE sales_note || ' | ' || $2
                         END
                     WHERE id = $1 AND workflow_stage = 'RECEPTION' AND pending_edit_payload IS NULL`,
                    [recordId, `Khách bong — ${actor}`]
                );
                if (!marked.rowCount) return ctx.answerCbQuery('Phiếu đã xử lý. Vui lòng gửi yêu cầu sửa hoặc xóa.', { show_alert: true });
            }
            const oldText = ctx.callbackQuery?.message?.text || '';
            await ctx.editMessageText(
                `${escapeHtml(oldText)}\n\n<b>KHÁCH BONG</b> — ghi nhận bởi <b>${escapeHtml(actor)}</b>`,
                { parse_mode: 'HTML' }
            ).catch(() => {});
            await ctx.answerCbQuery('Đã đánh dấu Khách bong!').catch(() => {});
        } catch (err) {
            await ctx.answerCbQuery(`Lỗi: ${err.message}`, { show_alert: true }).catch(() => {});
        }
    });

    // Nút 1 chạm cho KTV xác nhận hoàn thành Công Tour
    bot.action(/^cust_tour_confirm:([0-9a-f-]{36})$/i, async (ctx) => {
        const actor = [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(' ') || ctx.from?.username || 'KTV';
        try {
            const oldText = ctx.callbackQuery?.message?.text || '';
            await ctx.editMessageText(`${escapeHtml(oldText)}\n\n✅ <b>ĐÃ HOÀN THÀNH TOUR</b> — xác nhận bởi <b>${escapeHtml(actor)}</b>`, { parse_mode: 'HTML' }).catch(() => {});
            await ctx.answerCbQuery('✅ Đã xác nhận hoàn thành Tour!').catch(() => {});
        } catch (err) {
            await ctx.answerCbQuery(`Lỗi: ${err.message}`, { show_alert: true }).catch(() => {});
        }
    });

    // Nút 1 chạm cho KTV xác nhận đã đón khách & hoàn tất Hồ sơ KH
    bot.action(/^cust_ktv_done:([0-9a-f-]{36})$/i, async (ctx) => {
        const actor = [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(' ') || ctx.from?.username || 'KTV';
        try {
            const oldText = ctx.callbackQuery?.message?.text || '';
            await ctx.editMessageText(`${escapeHtml(oldText)}\n\n✅ <b>KTV ĐÃ ĐÓN KHÁCH & HOÀN TẤT HỒ SƠ KH</b> — bởi <b>${escapeHtml(actor)}</b>`, { parse_mode: 'HTML' }).catch(() => {});
            await ctx.answerCbQuery('✅ Đã xác nhận hoàn tất Hồ sơ KH!').catch(() => {});
        } catch (err) {
            await ctx.answerCbQuery(`Lỗi: ${err.message}`, { show_alert: true }).catch(() => {});
        }
    });

    if (typeof bot?.command === 'function' && reconcileSheet) {
        bot.command('doisoat', async (ctx) => {
            const chatId = ctx.chat?.id;
            const group = await salesRepository.findGroupByTelegramId(chatId);
            if (!group || !group.sales_sheet_id) {
                return ctx.reply('⚠️ Nhóm này chưa gắn Google Sheet Doanh số để đối soát.');
            }
            const waitMsg = await ctx.reply('⏳ Đang quét đối soát chênh lệch giữa Báo cáo Xét duyệt & Doanh số...');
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
                await ctx.telegram.editMessageText(chatId, waitMsg.message_id, undefined, html, { parse_mode: 'HTML' }).catch(() => ctx.reply(html, { parse_mode: 'HTML' }));
            } catch (err) {
                await ctx.telegram.editMessageText(chatId, waitMsg.message_id, undefined, `❌ Lỗi đối soát: ${err.message}`).catch(() => {});
            }
        });
    }

    bot.action('cust_sales_edit_list', async (ctx) => {
        await ctx.answerCbQuery().catch(() => {});
        const chatId = String(ctx.chat?.id || '');
        const group = await salesRepository.findGroupByTelegramId(chatId);
        if (!group) return ctx.reply('Nhóm chưa được đăng ký trong hệ thống.');

        const routing = group.sync_routing || {};
        const relatedTgIds = new Set([
            chatId,
            routing.reception_group_id,
            routing.handover_group_id,
            routing.profile_group_id,
            routing.approval_group_id
        ].filter(Boolean).map(String));

        const month = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 7);
        const allMonth = await formRepository.listSalesRecords({ month, status: 'ALL' });
        const recent = allMonth.filter(r =>
            relatedTgIds.has(String(r.telegram_group_id || ''))
            && (String(r.telegram_group_id) === chatId || (Number(r.bill_amount) || 0) > 0 || (Number(r.paid_amount) || 0) > 0)
        );
        const fmtShort = n => {
            const v = Math.round(Number(n) || 0);
            if (v === 0) return '0';
            if (v >= 1_000_000) return `${String(Math.round((v / 1_000_000) * 100) / 100).replace('.', ',')}tr`;
            if (v >= 1_000) return `${String(Math.round((v / 1_000) * 10) / 10).replace('.', ',')}k`;
            return `${v}đ`;
        };
        const preview = recent.slice(0, 6).map((r, i) =>
            `${i + 1}. <b>${escapeHtml(r.customer_name)}</b> — ${fmtShort(r.paid_amount)} (${r.approval_status === 'APPROVED' ? 'Đã duyệt' : 'Chờ duyệt'})`
        ).join('\n');

        const isAutoApprove = group.approval_settings?.sales_approval !== 'MANUAL';
        const editUrl = buildCustomerEditDeepLink(chatId, ctx.botInfo?.username || bot?.botInfo?.username);
        const guide = isAutoApprove
            ? 'Bấm nút <b>Sửa xét duyệt</b> bên dưới để chọn khách hoặc SĐT cần chỉnh — hệ thống sẽ tự động phê duyệt và lưu lại lịch sử đã sửa.'
            : 'Bấm nút <b>Sửa xét duyệt</b> bên dưới để gửi yêu cầu sửa (Quản trị viên hoặc Kế toán bấm duyệt là hệ thống & Google Sheet tự động cập nhật).';

        await ctx.reply(
            `<b>SỬA XÉT DUYỆT — ${escapeHtml(group.group_name)}</b>\n\n`
            + (preview ? `${preview}\n\n` : '<i>Chưa có báo cáo nào trong tháng này.</i>\n\n')
            + guide,
            {
                parse_mode: 'HTML',
                ...(editUrl ? {
                    reply_markup: {
                        inline_keyboard: [[{ text: 'Sửa xét duyệt', url: editUrl }]]
                    }
                } : {})
            }
        ).catch(() => {});
    });

    async function renderRoleKeyboard(chatId) {
        const group = await salesRepository.findGroupByTelegramId(chatId);
        if (!group) return null;
        const members = await staffRepository.listGroupMembersWithRoles(group.id);
        const rows = members.slice(0, 15).map(m => {
            const name = m.display_name || m.full_name || (m.username ? `@${m.username}` : m.telegram_id);
            const pos = m.position && m.position !== 'Nhân viên' ? ` (${m.position})` : '';
            const cur = m.role || 'PENDING';
            const next = NEXT_ROLE[cur] || 'REPORTER';
            return [{
                text: `${name}${pos} — ${ROLE_BADGE[cur] || cur}`,
                callback_data: `cust_sales_set_role:${m.telegram_id}:${next}`
            }];
        });
        rows.push([{ text: '🔄 Tải lại danh sách thành viên', callback_data: 'cust_sales_roles_menu' }]);
        return { group, members, keyboard: rows };
    }

    bot.action('cust_auto_register_members', async (ctx) => {
        if (!(await isGroupOwnerOrAdmin(ctx, staffRepository))) {
            return ctx.answerCbQuery('⛔ Chỉ Chủ nhóm (Owner) / Quản trị viên mới được phân quyền thành viên!', { show_alert: true });
        }
        await ctx.answerCbQuery('⏳ Đang quét danh sách thành viên nhóm...').catch(() => {});

        const chatId = ctx.chat?.id;
        const group = await salesRepository.findGroupByTelegramId(chatId);
        if (!group) return ctx.reply('⚠️ Nhóm chưa được đăng ký trong hệ thống.');

        // Quét các thành viên/quản trị viên từ Telegram đưa vào danh sách CHỜ PHÂN QUYỀN (KHÔNG tự cấp quyền duyệt)
        const existing = await staffRepository.listGroupMembersWithRoles(group.id);
        const existingIds = new Set(existing.map(m => String(m.telegram_id)));
        let added = 0;

        try {
            const admins = await ctx.telegram.getChatAdministrators(chatId);
            for (const item of admins || []) {
                const u = item?.user;
                if (!u || u.is_bot) continue;
                const tgId = String(u.id);
                if (!existingIds.has(tgId)) {
                    const name = [u.first_name, u.last_name].filter(Boolean).join(' ').trim() || u.username || `TV ${tgId.slice(-4)}`;
                    await staffRepository.upsertMemberRole({
                        telegramGroupId: chatId,
                        telegramId: tgId,
                        username: u.username || '',
                        fullName: name,
                        displayName: name,
                        position: item.status === 'creator' ? 'Quản lý' : 'Nhân viên',
                        role: item.status === 'creator' ? 'APPROVER' : 'PENDING'
                    }).catch(() => {});
                    existingIds.add(tgId);
                    added += 1;
                }
            }
        } catch { /* ignore */ }

        const roleData = await renderRoleKeyboard(chatId);
        await ctx.reply(
            `🛡️ <b>PHÂN QUYỀN THÀNH VIÊN — ${escapeHtml(group.group_name)}</b>\n\n`
            + `• Ghi nhận thêm: <b>${added}</b> nick · Tổng trong nhóm: <b>${roleData?.members.length || 0}</b>\n`
            + '• Bấm vào từng nick để đổi quyền: ⏳ Chờ → 📝 Báo cáo → ✅ Xét duyệt → 👁️ Chỉ xem → ⛔ Khóa\n'
            + '• Để <b>đặt tên thật & chia vị trí vai trò</b> (Tư vấn / KTV / Bác sĩ / Kế toán...), vào Web Admin → <b>10. Doanh số → Form & Xét duyệt DS → Phân quyền & Nhân sự</b>.',
            {
                parse_mode: 'HTML',
                reply_markup: roleData ? { inline_keyboard: roleData.keyboard } : undefined
            }
        ).catch(() => {});
    });

    bot.action('cust_sales_roles_menu', async (ctx) => {
        if (!(await isGroupOwnerOrAdmin(ctx, staffRepository))) {
            return ctx.answerCbQuery('⛔ Chỉ Chủ nhóm (Owner) / Quản trị viên mới xem được!', { show_alert: true });
        }
        await ctx.answerCbQuery().catch(() => {});
        const data = await renderRoleKeyboard(ctx.chat?.id);
        if (!data) return;
        const text = `🛡️ <b>PHÂN QUYỀN THÀNH VIÊN — ${escapeHtml(data.group.group_name)}</b>\n`
            + 'Bấm vào từng nick để đổi quyền: ⏳ Chờ → 📝 Báo cáo → ✅ Xét duyệt → 👁️ Chỉ xem → ⛔ Khóa';
        await ctx.editMessageText(text, {
            parse_mode: 'HTML',
            reply_markup: { inline_keyboard: data.keyboard }
        }).catch(() => ctx.reply(text, { parse_mode: 'HTML', reply_markup: { inline_keyboard: data.keyboard } }).catch(() => {}));
    });

    bot.action(/^cust_sales_set_role:(\d+):(PENDING|APPROVER|REPORTER|VIEWER|BLOCKED)$/, async (ctx) => {
        if (!(await isGroupOwnerOrAdmin(ctx, staffRepository))) {
            return ctx.answerCbQuery('⛔ Chỉ Chủ nhóm (Owner) / Quản trị viên mới được phân quyền!', { show_alert: true });
        }
        const targetTgId = ctx.match[1];
        const nextRole = ctx.match[2];

        await staffRepository.upsertMemberRole({
            telegramGroupId: ctx.chat?.id,
            telegramId: targetTgId,
            role: nextRole
        });
        await ctx.answerCbQuery(`Đã chuyển sang ${ROLE_BADGE[nextRole]}`).catch(() => {});

        const data = await renderRoleKeyboard(ctx.chat?.id);
        if (!data) return;
        const text = `🛡️ <b>PHÂN QUYỀN THÀNH VIÊN — ${escapeHtml(data.group.group_name)}</b>\n`
            + 'Bấm vào từng nick để đổi quyền: ⏳ Chờ → 📝 Báo cáo → ✅ Xét duyệt → 👁️ Chỉ xem → ⛔ Khóa';
        await ctx.editMessageText(text, {
            parse_mode: 'HTML',
            reply_markup: { inline_keyboard: data.keyboard }
        }).catch(() => {});
    });
}
