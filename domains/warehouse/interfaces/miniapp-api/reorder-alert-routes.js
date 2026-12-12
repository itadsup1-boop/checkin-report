/**
 * Endpoint cho tính năng tích chọn hàng sắp hết/hết hàng từ Mini App Tồn kho
 * để gửi phiếu đặt hàng (Order) vào nhóm Telegram và gửi cảnh báo (Warning)
 * trực tiếp qua tin nhắn riêng cho các cá nhân được chọn.
 */

function escapeHtmlSafe(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

export function registerWarehouseReorderAlertRoutes({
    botApp,
    pool,
    bot,
    authenticateTelegramMiniApp,
    warehouseOrderService,
    escapeHtml = escapeHtmlSafe
}) {
    const esc = escapeHtml || escapeHtmlSafe;

    async function authorize(req, res) {
        const chatId = req.query.chat_id || req.body?.chat_id;
        if (!chatId) {
            res.status(400).json({ success: false, message: 'Thiếu thông tin ID nhóm.' });
            return null;
        }
        try {
            return await warehouseOrderService.authorizeActor({
                telegramId: req.verifiedTelegramId,
                chatId
            });
        } catch (error) {
            res.status(error.status || 403).json({ success: false, message: error.message });
            return null;
        }
    }

    // 1. Lấy danh sách nhóm Telegram (để chọn nhóm Order) và danh sách cá nhân (để gửi Warning DM)
    botApp.get('/api/warehouse/reorder-targets', authenticateTelegramMiniApp, async (req, res) => {
        try {
            const context = await authorize(req, res);
            if (!context) return;

            const [groupsRes, empRes] = await Promise.all([
                pool.query(`
                    SELECT telegram_group_id, group_name, bot_role
                    FROM telegram_groups
                    WHERE telegram_group_id IS NOT NULL
                    ORDER BY
                        CASE WHEN telegram_group_id = $1 THEN 0
                             WHEN bot_role = 'warehouse' THEN 1
                             ELSE 2 END,
                        group_name ASC
                `, [String(context.group.telegram_group_id)]),
                pool.query(`
                    SELECT DISTINCT ON (telegram_id)
                           telegram_id, full_name, role, position
                    FROM employees
                    WHERE telegram_id IS NOT NULL
                      AND TRIM(telegram_id) <> ''
                      AND COALESCE(is_active, TRUE) = TRUE
                    ORDER BY telegram_id,
                             CASE WHEN role IN ('Admin', 'Quản lý', 'Kế toán') THEN 0 ELSE 1 END,
                             full_name ASC
                `)
            ]);

            const recipients = empRes.rows.sort((a, b) => {
                const prio = r => (['Admin', 'Quản lý', 'Kế toán'].includes(r) ? 0 : 1);
                const diff = prio(a.role) - prio(b.role);
                return diff !== 0 ? diff : String(a.full_name || '').localeCompare(String(b.full_name || ''), 'vi');
            });

            return res.json({
                success: true,
                currentGroupId: String(context.group.telegram_group_id),
                groups: groupsRes.rows.map(g => ({
                    id: String(g.telegram_group_id),
                    name: g.group_name || String(g.telegram_group_id),
                    botRole: g.bot_role || ''
                })),
                recipients: recipients.map(e => ({
                    telegramId: String(e.telegram_id),
                    name: e.full_name || String(e.telegram_id),
                    role: e.role || e.position || ''
                }))
            });
        } catch (err) {
            console.error('[Warehouse Reorder Targets Error]:', err);
            return res.status(500).json({ success: false, message: 'Không tải được danh sách nhóm và nhân sự.' });
        }
    });

    // 2. Gửi danh sách hàng sắp hết vào nhóm Order và cảnh báo (Warning) cá nhân
    botApp.post('/api/warehouse/reorder-alert', authenticateTelegramMiniApp, async (req, res) => {
        try {
            const context = await authorize(req, res);
            if (!context) return;

            const body = req.body || {};
            const items = Array.isArray(body.items) ? body.items.filter(it => it && it.name) : [];
            if (items.length === 0) {
                return res.status(400).json({ success: false, message: 'Vui lòng tích chọn ít nhất 1 mặt hàng.' });
            }

            const targetGroupId = body.sendToGroup === false
                ? ''
                : String(body.targetGroupId || context.group.telegram_group_id || '').trim();
            const recipientIds = Array.isArray(body.recipientTelegramIds)
                ? [...new Set(body.recipientTelegramIds.map(id => String(id || '').trim()).filter(Boolean))]
                : [];

            if (!targetGroupId && recipientIds.length === 0) {
                return res.status(400).json({ success: false, message: 'Vui lòng chọn nhóm Order hoặc ít nhất 1 cá nhân nhận cảnh báo.' });
            }

            const branch = String(body.branch || 'all').toUpperCase();
            const branchLabel = branch === 'US' ? 'Cơ sở US' : (branch === 'UK' ? 'Cơ sở UK' : 'Toàn hệ thống (US + UK)');
            const actorName = context.employee?.full_name || body.actorName || 'Nhân sự kho';
            const note = String(body.note || '').trim().slice(0, 400);

            const itemLines = items.map((it, idx) => {
                const unit = it.baseUnit || 'chiếc';
                const qtyVal = branch === 'US'
                    ? Number(it.stockUS || 0)
                    : (branch === 'UK' ? Number(it.stockUK || 0) : Number(it.stockUS || 0) + Number(it.stockUK || 0));
                const statusTxt = qtyVal <= 0 ? 'HẾT HÀNG' : 'Sắp hết';
                const orderPart = Number(it.orderQty) > 0 ? ` | Đặt thêm: <b>${esc(it.orderQty)} ${esc(unit)}</b>` : '';
                const codePart = it.barcode ? ` (${esc(it.barcode)})` : '';
                return `${idx + 1}. <b>${esc(it.name)}</b>${codePart} — Tồn: ${esc(qtyVal)} ${esc(unit)} [${statusTxt}]${orderPart}`;
            });

            const buildMsg = (title) => [
                `<b>${title}</b>`,
                `Phạm vi: ${esc(branchLabel)}`,
                `Người báo: ${esc(actorName)}`,
                `Số mặt hàng cần nhập: <b>${items.length}</b>`,
                '',
                ...itemLines,
                ...(note ? ['', `Ghi chú: ${esc(note)}`] : [])
            ].join('\n');

            let groupSent = false;
            if (targetGroupId && bot?.telegram?.sendMessage) {
                try {
                    await bot.telegram.sendMessage(targetGroupId, buildMsg('ĐỀ XUẤT ĐẶT HÀNG (ORDER) — HÀNG SẮP HẾT / HẾT HÀNG'), {
                        parse_mode: 'HTML'
                    });
                    groupSent = true;
                } catch (err) {
                    console.error('[Warehouse Reorder] send group error:', err.message || err);
                }
            }

            const dmSent = [];
            const dmFailed = [];
            if (recipientIds.length > 0 && bot?.telegram?.sendMessage) {
                const dmHtml = buildMsg('CẢNH BÁO TỒN KHO THẤP (WARNING) — CẦN ĐẶT HÀNG');
                for (const uid of recipientIds) {
                    try {
                        await bot.telegram.sendMessage(uid, dmHtml, { parse_mode: 'HTML' });
                        dmSent.push(uid);
                    } catch (err) {
                        console.warn(`[Warehouse Reorder] DM failed to ${uid}:`, err.message || err);
                        dmFailed.push(uid);
                    }
                }
            }

            return res.json({
                success: groupSent || dmSent.length > 0,
                groupSent,
                dmSentCount: dmSent.length,
                dmFailedCount: dmFailed.length,
                message: [
                    groupSent ? 'Đã gửi phiếu đặt hàng vào nhóm' : null,
                    dmSent.length > 0 ? `Đã gửi cảnh báo riêng cho ${dmSent.length} cá nhân` : null,
                    dmFailed.length > 0 ? `${dmFailed.length} người chưa mở chat với Bot nên chưa nhận được tin riêng` : null
                ].filter(Boolean).join('. ') || 'Không gửi được thông báo, vui lòng kiểm tra quyền Bot.'
            });
        } catch (err) {
            console.error('[Warehouse Reorder Alert Error]:', err);
            return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi gửi yêu cầu đặt hàng.' });
        }
    });
}
