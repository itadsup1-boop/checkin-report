import crypto from 'crypto';
import { isHandoverChat } from '../../../domains/customer/domain/handover-group.js';
import {
    buildGroupRegistrationAudit,
    handleMemberLeftGroup,
    isUserRegisteredInGroup,
    recordSeenGroupMember
} from './group-registration-audit.js';

export function registerStartCommands({ bot, pool, requireGroupRole, timekeepHelpHtml }) {
    // Ghi nhận thụ động thành viên tương tác trong nhóm để đếm chính xác ai chưa đăng ký
    bot.use(async (ctx, next) => {
        if ((ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup') && ctx.from && !ctx.from.is_bot) {
            recordSeenGroupMember(pool, ctx.chat.id, ctx.from).catch(() => {});
        }
        return next();
    });

    // Khi có thành viên mới vào nhóm -> chỉ ghi nhận thụ động, không tự gửi tin nhắn riêng qua bot
    bot.on('new_chat_members', async (ctx, next) => {
        try {
            const isGroup = ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup';
            const members = (ctx.message?.new_chat_members || []).filter(u => u && !u.is_bot);
            if (isGroup && members.length > 0) {
                const gId = ctx.chat.id.toString();
                for (const m of members) {
                    await recordSeenGroupMember(pool, gId, m);
                }
            }
        } catch (err) {
            console.warn('[RegistrationAudit] new_chat_members error:', err.message || err);
        }
        return next();
    });

    // Khi thành viên rời hoặc bị xóa khỏi nhóm -> tắt toàn bộ cảnh báo, xóa warning trong nhóm & gửi thông báo về trang quản trị
    bot.on('left_chat_member', async (ctx, next) => {
        try {
            const isGroup = ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup';
            const leftUser = ctx.message?.left_chat_member;
            if (isGroup && leftUser && !leftUser.is_bot) {
                await handleMemberLeftGroup({
                    pool,
                    groupId: ctx.chat.id.toString(),
                    groupName: ctx.chat.title || '',
                    user: leftUser
                });
            }
        } catch (err) {
            console.warn('[MemberLeft] left_chat_member error:', err.message || err);
        }
        return next();
    });

    // Bắt thêm sự kiện chat_member (khi bot có quyền admin nhận cập nhật kick/leave mà không có service message)
    bot.on('chat_member', async (ctx, next) => {
        try {
            const isGroup = ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup';
            const newMember = ctx.update?.chat_member?.new_chat_member;
            const status = newMember?.status;
            if (isGroup && newMember?.user && !newMember.user.is_bot && (status === 'left' || status === 'kicked')) {
                await handleMemberLeftGroup({
                    pool,
                    groupId: ctx.chat.id.toString(),
                    groupName: ctx.chat.title || '',
                    user: newMember.user
                });
            }
        } catch (err) {
            console.warn('[MemberLeft] chat_member error:', err.message || err);
        }
        return next();
    });

    // Lệnh cho Quản lý kiểm tra nhanh ai đã đăng ký / chưa đăng ký ngay trong nhóm (không gửi tin nhắn riêng qua bot)
    bot.command(['check_dangky', 'ds_dangky', 'kiemtra_dangky'], async (ctx) => {
        try {
            const isGroup = ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup';
            if (!isGroup) {
                await ctx.reply('ℹ️ Vui lòng gõ /check_dangky ngay trong nhóm cần kiểm tra.');
                return;
            }
            const gId = ctx.chat.id.toString();
            const gName = ctx.chat.title || 'Nhóm làm việc';
            const audit = await buildGroupRegistrationAudit({ bot, pool, groupId: gId, groupName: gName });
            await ctx.reply(audit.html, { parse_mode: 'HTML' });
        } catch (err) {
            console.error('[RegistrationAudit] /check_dangky error:', err.message || err);
        }
    });
    // ==========================================
    // 4. CẤU HÌNH BOT TELEGRAM
    // ==========================================
    async function startHandler(ctx) {
        try {
            const isGroup = ctx.chat.type === 'group' || ctx.chat.type === 'supergroup';
            const miniAppUrl = process.env.MINI_APP_URL || 'https://YOUR_TUNNEL.trycloudflare.com';

            if (isGroup) {
                const groupName = ctx.chat.title || 'Nhóm làm việc';
                const groupId = ctx.chat.id.toString();

                // Auto-update/insert group details
                const groupRes = await pool.query(
                    'INSERT INTO telegram_groups (telegram_group_id, group_name) VALUES ($1, $2) ON CONFLICT (telegram_group_id) DO UPDATE SET group_name = EXCLUDED.group_name RETURNING bot_role, sync_routing',
                    [groupId, groupName]
                );
                const botRole = groupRes.rows[0]?.bot_role;
                const syncRouting = groupRes.rows[0]?.sync_routing || {};
                const isReceptionGroup = String(syncRouting?.reception_group_id || '') === String(groupId);
                const profileId = String(syncRouting?.profile_group_id || (syncRouting?.uk_workflow ? '' : syncRouting?.handover_group_id) || '');
                const isProfileGroup = !isReceptionGroup
                    && profileId === String(groupId)
                    && String(syncRouting?.approval_group_id || '') !== String(groupId);
                const isHandoverGroup = !isReceptionGroup
                    && !isProfileGroup
                    && String(syncRouting?.handover_group_id || '') === String(groupId)
                    && String(syncRouting?.approval_group_id || '') !== String(groupId);
                const userRegistered = await isUserRegisteredInGroup(pool, groupId, ctx.from?.id);

                // Sinh Web App URL trực tiếp thay vì startapp
                const botUsername = ctx.botInfo?.username || process.env.BOT_USERNAME || 'bot';
                const appShortName = process.env.TELEGRAM_MINI_APP_SHORT_NAME || 'app';
                const token = process.env.TELEGRAM_BOT_TOKEN || '';
                const ts = Date.now();

                const createWebAppUrl = (action, targetPage) => {
                    const dataString = `${action}:${groupId}:${ts}`;
                    const sig = crypto.createHmac('sha256', token).update(dataString).digest('hex');
                    // Bắt buộc dùng deep link (url) vì Telegram chặn web_app trong group chat
                    return `https://t.me/${botUsername}/${appShortName}?startapp=${action}_${groupId}_${ts}_${sig}`;
                };

                const registerUrl = createWebAppUrl('register', 'register.html');
                const scheduleclientUrl = createWebAppUrl('scheduleclient', 'schedule_client.html');
                const scheduleUrl = createWebAppUrl('schedule', 'schedule.html');
                const leaveUrl = createWebAppUrl('leave', 'urgent_leave.html');
                const checkinUrl = createWebAppUrl('checkin', 'checkin_upload.html');
                const checkoutUrl = createWebAppUrl('checkout', 'checkin_upload.html');
                const statsUrl = createWebAppUrl('stats', 'stats.html');
                const baocaoUrl = createWebAppUrl('baocao', 'form.html');
                const reportPenaltyUrl = createWebAppUrl('reportpenalty', 'report_penalties.html');
                const customerUrl = createWebAppUrl('customer', 'customer_form.html');
                const telesaleUrl = createWebAppUrl('telesale', 'telesale.html');
                const branchReportUrl = createWebAppUrl('branchreport', 'branch_report.html');

                const schedclientSig = crypto.createHmac('sha256', token).update(`scheduleclient:${ctx.chat.id}:${ts}`).digest('hex');
                const scheduleclientUrl2 = `https://t.me/${botUsername}/${appShortName}?startapp=scheduleclient_${ctx.chat.id}_${ts}_${schedclientSig}`;

                const makeupclientSig = crypto.createHmac('sha256', token).update(`makeupclient:${ctx.chat.id}:${ts}`).digest('hex');
                const makeupclientUrl = `https://t.me/${botUsername}/${appShortName}?startapp=makeupclient_${ctx.chat.id}_${ts}_${makeupclientSig}`;

                const tourclientSig = crypto.createHmac('sha256', token).update(`tourclient:${ctx.chat.id}:${ts}`).digest('hex');
                const tourclientUrl = `https://t.me/${botUsername}/${appShortName}?startapp=tourclient_${ctx.chat.id}_${ts}_${tourclientSig}`;

                const toureditSig = crypto.createHmac('sha256', token).update(`touredit:${ctx.chat.id}:${ts}`).digest('hex');
                const toureditUrl = `https://t.me/${botUsername}/${appShortName}?startapp=touredit_${ctx.chat.id}_${ts}_${toureditSig}`;

                const tourcheckSig = crypto.createHmac('sha256', token).update(`tourcheck:${ctx.chat.id}:${ts}`).digest('hex');
                const tourcheckUrl = `https://t.me/${botUsername}/${appShortName}?startapp=tourcheck_${ctx.chat.id}_${ts}_${tourcheckSig}`;

                // Generate dmUrl (Direct Message URL) for Report Form
                const dmUrl = `https://t.me/${botUsername}`; // Used for 'Điền Form Báo Cáo' which typically opens PM

                if (!botRole) {
                    await ctx.reply(
                        `⚠️ Nhóm chưa được phân quyền. Vui lòng liên hệ Admin để set quyền cho Bot trong nhóm này.`,
                        { parse_mode: 'HTML' }
                    );
                } else if (botRole === 'page_intake') {
                    await ctx.reply(
                        `📥 <b>TEAM PAGE — ĐẨY SỐ TỰ ĐỘNG SANG TELE</b>\n\n` +
                        `• Đẩy số mới (tự chống trùng + chia xoay vòng cho Tele ON ca + SLA 10p nhắc / 20p thu hồi):\n` +
                        `  <code>/lead 0912345678 | Tên khách | US hoặc UK | Nguồn Page | Dịch vụ</code>\n` +
                        `• Xem tỷ lệ chuyển đổi phễu tháng (Page → Hẹn → Đến → Chốt):\n` +
                        `  <code>/pheu</code>`,
                        { parse_mode: 'HTML' }
                    );
                } else if (botRole === 'timekeep') {
                    await ctx.reply(
                        `Vui lòng chọn chức năng:`,
                        {
                            parse_mode: 'HTML',
                            reply_markup: {
                                inline_keyboard: [
                                    ...(!userRegistered ? [[{ text: '👤 Đăng ký tài khoản', url: registerUrl }]] : []),
                                    [
                                        { text: '📸 Check-in', url: checkinUrl },
                                        { text: '📸 Check-out', url: checkoutUrl }
                                    ],
                                    [
                                        { text: '📅 Đăng ký lịch tuần', url: scheduleUrl },
                                        { text: '🚨 Xin nghỉ đột xuất / Đi muộn', url: leaveUrl }
                                    ],
                                    [
                                        { text: '📊 Lịch & Đi muộn tháng này', url: statsUrl }
                                    ]
                                ]
                            }
                        }
                    );
                } else if (botRole === 'warehouse') {
                    const whImportUrl = createWebAppUrl('whimport', 'warehouse_import.html');
                    const whExportUrl = createWebAppUrl('whexport', 'warehouse_export.html');
                    const whInventoryUrl = createWebAppUrl('whinventory', 'warehouse_inventory.html');

                    await ctx.reply(
                        `Vui lòng chọn chức năng:`,
                        {
                            parse_mode: 'HTML',
                            reply_markup: {
                                inline_keyboard: [
                                    ...(!userRegistered ? [[{ text: '👤 Đăng ký tài khoản', url: registerUrl }]] : []),
                                    [
                                        { text: '📥 Nhập kho', url: whImportUrl },
                                        { text: '📤 Xuất kho', url: whExportUrl }
                                    ],
                                    [
                                        { text: '📊 Xem tồn kho', url: whInventoryUrl }
                                    ]
                                ]
                            }
                        }
                    );
                } else if (botRole === 'report') {
                    const isScheduleOnly = Boolean(syncRouting?.schedule_only);
                    if (isScheduleOnly) {
                        await ctx.reply(
                            `<b>BÁO HẸN & LỊCH KHÁCH HÀNG</b>\nVui lòng chọn chức năng:`,
                            {
                                parse_mode: 'HTML',
                                reply_markup: {
                                    inline_keyboard: [
                                        ...(!userRegistered ? [[{ text: 'Đăng Ký Tài Khoản', url: registerUrl }]] : []),
                                        [
                                            { text: 'Đặt Lịch / Check Lịch & Kiểm tra thông tin KH', url: scheduleclientUrl2 }
                                        ]
                                    ]
                                }
                            }
                        );
                    } else {
                        await ctx.reply(
                            `Vui lòng chọn chức năng:`,
                            {
                                parse_mode: 'HTML',
                                reply_markup: {
                                    inline_keyboard: [
                                        ...(!userRegistered ? [[{ text: '👤 Đăng Ký Tài Khoản', url: registerUrl }]] : []),
                                        [
                                            { text: '📝 Điền Báo Cáo KPI (Form)', url: baocaoUrl }
                                        ],
                                        [
                                            { text: '🔄 Cập Nhật Báo Cáo', callback_data: 'CHECK_UPDATE_REPORT' },
                                            { text: '📅 Đặt Lịch / Check Lịch', url: scheduleclientUrl2 }
                                        ],
                                        [
                                            { text: '📋 DS Phạt', url: reportPenaltyUrl }
                                        ]
                                    ]
                                }
                            }
                        );
                    }
                } else if (botRole === 'report_tour') {
                    await ctx.reply(
                        `Vui lòng chọn chức năng:`,
                        {
                            parse_mode: 'HTML',
                            reply_markup: {
                                inline_keyboard: [
                                    ...(!userRegistered ? [[{ text: '👤 Đăng Ký Tài Khoản', url: registerUrl }]] : []),
                                    [
                                        { text: '💆‍♀️ Báo Tour', url: tourclientUrl }
                                    ],
                                    [
                                        { text: '✏️ Sửa Công Tour', url: toureditUrl },
                                        { text: '📊 Check Công Tour', url: tourcheckUrl }
                                    ],
                                    [
                                        { text: '📅 Tổng hợp báo tour tháng', url: createWebAppUrl('tourmonthly', 'schedule_client.html') }
                                    ]
                                ]
                            }
                        }
                    );
                } else if (botRole === 'customer' || botRole === 'customer_record') {
                    if (isReceptionGroup) {
                        const customerScanUrl = createWebAppUrl('customerscan', 'customer_form.html');
                        await ctx.reply(
                            `<b>TIẾP NHẬN THÔNG TIN KHÁCH HÀNG</b>\n` +
                            `Vui lòng chọn cách nhập:`,
                            {
                                parse_mode: 'HTML',
                                reply_markup: {
                                    inline_keyboard: [[
                                        { text: 'Nhập thông tin', url: customerUrl },
                                        { text: 'Quét phiếu giấy', url: customerScanUrl }
                                    ]]
                                }
                            }
                        );
                    } else if (isHandoverGroup) {
                        await ctx.reply(
                            `<b>BÀN GIAO KHÁCH NỘI KHOA (TƯ VẤN)</b>\n` +
                            `Tự động nhận hồ sơ từ Lễ tân — bổ sung thông tin bàn giao và đồng bộ sang Hồ sơ KH / Xét duyệt:`,
                            {
                                parse_mode: 'HTML',
                                reply_markup: {
                                    inline_keyboard: isHandoverChat(groupId, syncRouting) ? [
                                        [{ text: 'Bàn giao khách mới', url: customerUrl }],
                                        [{ text: 'Sửa / Xóa bàn giao', url: createWebAppUrl('customeredit', 'customer_form.html') }]
                                    ] : [[{ text: 'Bàn Giao Khách Nội Khoa (Form)', url: customerUrl }]]
                                }
                            }
                        );
                    } else if (isProfileGroup) {
                        await ctx.reply(
                            `<b>HỒ SƠ KHÁCH HÀNG</b>\n` +
                            `Bổ sung ảnh/video khách hàng, Bác sĩ/KTV thực hiện và chế độ bảo hành:`,
                            {
                                parse_mode: 'HTML',
                                reply_markup: {
                                    inline_keyboard: [[
                                        { text: 'Bổ sung Hồ Sơ Khách Hàng (Ảnh / BS / Bảo hành)', url: customerUrl }
                                    ]]
                                }
                            }
                        );
                    } else {
                        const customerEditUrl = createWebAppUrl('customeredit', 'customer_form.html');
                        await ctx.reply(
                            `<b>BÁO CÁO XÉT DUYỆT DOANH SỐ</b>\nVui lòng chọn chức năng:`,
                            {
                                parse_mode: 'HTML',
                                reply_markup: {
                                    inline_keyboard: [
                                        [
                                            { text: 'Xét duyệt', url: customerUrl }
                                        ],
                                        [
                                            { text: 'Sửa xét duyệt', url: customerEditUrl }
                                        ],
                                        ...(String(syncRouting.approval_group_id || '') === String(groupId)
                                            ? [[{ text: '📋 Khách còn nợ · Nhắc tư vấn viên', callback_data: 'cust_debt:now:all:0' }]]
                                            : [])
                                    ]
                                }
                            }
                        );
                    }
                } else if (botRole === 'retail_checkin') {
                    const retailCheckinUrl = createWebAppUrl('retailcheckin', 'retail_checkin.html');
                    const retailHistoryUrl = createWebAppUrl('retailhistory', 'retail_checkin.html');
                    await ctx.reply(
                        `📍 <b>HỆ THỐNG CHECK-IN ĐIỂM BÁN THỊ TRƯỜNG</b>\n\n` +
                        `🎯 <b>Chỉ tiêu:</b> Tối thiểu 15 điểm bán / ngày.\n` +
                        `⏰ <b>Giờ làm việc:</b> 08:30 – 18:00 (Nghỉ trưa: 12:00 – 13:30).\n\n` +
                        `📸 <b>Cách thức check-in:</b>\n` +
                        `• <b>Cách 1 (Khuyên dùng):</b> Bấm nút <b>📸 Check-in Điểm Bán</b> bên dưới để chụp ảnh & theo dõi tiến độ KPI trực tiếp.\n` +
                        `• <b>Cách 2:</b> Gửi trực tiếp <b>2 ảnh</b> vào nhóm kèm cú pháp:\n` +
                        `   <code>[Tên điểm bán] - [Địa chỉ chi tiết]</code>\n\n` +
                        `🔍 <b>Kiểm tra:</b> Bấm nút <b>📋 Lịch Sử</b> để xem số lượng và danh sách các điểm đã check-in theo từng ngày.\n\n` +
                        `👇 <i>Chọn chức năng bên dưới:</i>`,
                        {
                            parse_mode: 'HTML',
                            reply_markup: {
                                inline_keyboard: [
                                    [
                                        { text: '📸 Check-in Điểm Bán', url: retailCheckinUrl }
                                    ],
                                    [
                                        { text: '📋 Lịch Sử', url: retailHistoryUrl }
                                    ],
                                    ...(!userRegistered ? [[{ text: '👤 Đăng Ký Tài Khoản', url: registerUrl }]] : [])
                                ]
                            }
                        }
                    );
                } else if (botRole === 'telesale') {
                    await ctx.reply(
                        `📊 <b>HỆ THỐNG BÁO CÁO</b>`,
                        {
                            parse_mode: 'HTML',
                            reply_markup: {
                                inline_keyboard: [
                                    [
                                        { text: '📝 Điền Báo Cáo', url: telesaleUrl }
                                    ],
                                    [
                                        { text: '📊 Thống Kê BC Tổng', callback_data: `telesale_stats_menu:${groupId}` }
                                    ],
                                    ...(!userRegistered ? [[{ text: '👤 Đăng Ký Tài Khoản', url: registerUrl }]] : [])
                                ]
                            }
                        }
                    );
                } else if (botRole === 'branch_report') {
                    await ctx.reply(
                        `📋 <b>HỆ THỐNG BÁO CÁO CƠ SỞ</b>\n\n👇 Bấm nút bên dưới để nộp báo cáo hằng ngày, kiểm tra doanh số cá nhân hoặc đăng ký tài khoản:`,
                        {
                            parse_mode: 'HTML',
                            reply_markup: {
                                inline_keyboard: [
                                    [
                                        { text: '📝 Nộp Báo Cáo Cơ Sở', url: branchReportUrl }
                                    ],
                                    [
                                        { text: '📊 Kiểm tra doanh số cá nhân', callback_data: `br_my_sales:${ctx.chat.id}` }
                                    ],
                                    ...(!userRegistered ? [[{ text: '👤 Đăng Ký Tài Khoản', url: registerUrl }]] : [])
                                ]
                            }
                        }
                    );
                }
            } else {
                // Private Chat Flow
                const startPayload = ctx.startPayload;

                if (startPayload && startPayload.startsWith('reg_')) {
                    const groupId = startPayload.replace('reg_', '');
                    const registerUrl = `${miniAppUrl}/mini-app/register.html?chat_id=${groupId}`;

                    await ctx.reply(
                        `👋 Xin chào <b>${ctx.from.first_name}</b>!\n\n` +
                        `Vui lòng nhấn nút <b>Đăng ký ngay</b> dưới đây để hoàn tất thông tin cá nhân:`,
                        {
                            parse_mode: 'HTML',
                            reply_markup: {
                                inline_keyboard: [
                                    [
                                        { text: '👤 Đăng ký ngay', web_app: { url: registerUrl } }
                                    ]
                                ]
                            }
                        }
                    );
                } else if (startPayload && startPayload.startsWith('sched_')) {
                    const groupId = startPayload.replace('sched_', '');
                    const scheduleUrl = `${miniAppUrl}/mini-app/schedule.html?chat_id=${groupId}`;

                    await ctx.reply(
                        `👋 Xin chào <b>${ctx.from.first_name}</b>!\n\n` +
                        `Vui lòng nhấn nút <b>Đăng ký lịch</b> dưới đây để xếp ca làm việc tuần tiếp theo:`,
                        {
                            parse_mode: 'HTML',
                            reply_markup: {
                                inline_keyboard: [
                                    [
                                        { text: '📅 Đăng ký lịch tuần', web_app: { url: scheduleUrl } }
                                    ]
                                ]
                            }
                        }
                    );
                } else if (startPayload && startPayload.startsWith('leave_')) {
                    const groupId = startPayload.replace('leave_', '');
                    const leaveUrl = `${miniAppUrl}/mini-app/urgent_leave.html?chat_id=${groupId}`;

                    await ctx.reply(
                        `👋 Xin chào <b>${ctx.from.first_name}</b>!\n\n` +
                        `Vui lòng nhấn nút <b>Báo nghỉ đột xuất</b> dưới đây để gửi yêu cầu nghỉ hoặc đi muộn:`,
                        {
                            parse_mode: 'HTML',
                            reply_markup: {
                                inline_keyboard: [
                                    [
                                        { text: '🚨 Xin nghỉ / Đi muộn', web_app: { url: leaveUrl } }
                                    ]
                                ]
                            }
                        }
                    );
                } else if (startPayload && (startPayload.startsWith('checkin_') || startPayload.startsWith('checkout_'))) {
                    const isCheckoutStart = startPayload.startsWith('checkout_');
                    const groupId = startPayload.replace(/^(checkin|checkout)_/, '');
                    const checkinUrl = `${miniAppUrl}/mini-app/checkin_upload.html?chat_id=${groupId}&action=checkin`;
                    const checkoutUrl = `${miniAppUrl}/mini-app/checkin_upload.html?chat_id=${groupId}&action=checkout`;

                    await ctx.reply(
                        `👋 Xin chào <b>${ctx.from.first_name}</b>!\n\n` +
                        `Vui lòng chọn chức năng <b>Check-in</b> hoặc <b>Check-out</b> dưới đây (2 nút hoạt động độc lập):`,
                        {
                            parse_mode: 'HTML',
                            reply_markup: {
                                inline_keyboard: [
                                    [
                                        { text: '📸 Check-in', web_app: { url: checkinUrl } },
                                        { text: '📸 Check-out', web_app: { url: checkoutUrl } }
                                    ]
                                ]
                            }
                        }
                    );
                } else if (startPayload && startPayload.startsWith('stats_')) {
                    const groupId = startPayload.replace('stats_', '');
                    const statsUrl = `${miniAppUrl}/mini-app/stats.html?chat_id=${groupId}`;

                    await ctx.reply(
                        `👋 Xin chào <b>${ctx.from.first_name}</b>!\n\n` +
                        `Vui lòng nhấn nút <b>Xem thống kê của tôi</b> dưới đây để theo dõi lịch tuần này, tuần sau và lịch sử đi muộn/tiền phạt tháng này:`,
                        {
                            parse_mode: 'HTML',
                            reply_markup: {
                                inline_keyboard: [
                                    [
                                        { text: '📊 Xem thống kê của tôi', web_app: { url: statsUrl } }
                                    ]
                                ]
                            }
                        }
                    );
                } else if (startPayload && startPayload.startsWith('customer_')) {
                    const payloadParts = startPayload.split('_');
                    const groupId = payloadParts[1] || startPayload.replace('customer_', '');
                    const formUrl = `${miniAppUrl}/mini-app/customer_form.html?chat_id=${groupId}`;

                    await ctx.reply(
                        `👋 Xin chào <b>${ctx.from.first_name}</b>!\n\n` +
                        `Vui lòng nhấn nút <b>Điền thông tin khách hàng</b> dưới đây để bắt đầu nhập thông tin:`,
                        {
                            parse_mode: 'HTML',
                            reply_markup: {
                                inline_keyboard: [
                                    [
                                        { text: '☘️ Điền Thông Tin Khách Hàng', web_app: { url: formUrl } }
                                    ]
                                ]
                            }
                        }
                    );
                } else if (startPayload && startPayload.startsWith('whimport_')) {
                    const payloadParts = startPayload.split('_');
                    const groupId = payloadParts[1];
                    const ts = payloadParts[2];
                    const sig = payloadParts[3];
                    const formUrl = `${miniAppUrl}/mini-app/warehouse_import.html?chat_id=${groupId}&ts=${ts}&sig=${sig}&action=whimport`;

                    await ctx.reply(
                        `👋 Xin chào <b>${ctx.from.first_name}</b>!\n\n` +
                        `Vui lòng nhấn nút <b>Nhập Kho</b> dưới đây để bắt đầu nhập sản phẩm:`,
                        {
                            parse_mode: 'HTML',
                            reply_markup: {
                                inline_keyboard: [
                                    [
                                        { text: '📥 Nhập Kho', web_app: { url: formUrl } }
                                    ]
                                ]
                            }
                        }
                    );
                } else if (startPayload && startPayload.startsWith('whexport_')) {
                    const payloadParts = startPayload.split('_');
                    const groupId = payloadParts[1];
                    const ts = payloadParts[2];
                    const sig = payloadParts[3];
                    // Mini App xuất kho tự đọc cờ warehouse_service_order_enabled qua
                    // /api/warehouse/service-order/bootstrap rồi bật hoặc khóa luồng đơn
                    // theo dịch vụ ngay trong màn hình chọn loại đơn. Bot không cần truy
                    // vấn cờ để chọn trang nữa nên bỏ được một query mỗi lần mở link.
                    const formUrl = `${miniAppUrl}/mini-app/warehouse_export.html?chat_id=${groupId}&ts=${ts}&sig=${sig}&action=whexport`;

                    await ctx.reply(
                        `👋 Xin chào <b>${ctx.from.first_name}</b>!\n\n` +
                        `Vui lòng nhấn nút <b>Xuất Kho</b> dưới đây để gửi yêu cầu xuất sản phẩm:`,
                        {
                            parse_mode: 'HTML',
                            reply_markup: {
                                inline_keyboard: [
                                    [
                                        { text: '📤 Xuất Kho', web_app: { url: formUrl } }
                                    ]
                                ]
                            }
                        }
                    );
                } else if (startPayload && startPayload.startsWith('whinventory_')) {
                    const payloadParts = startPayload.split('_');
                    const groupId = payloadParts[1];
                    const ts = payloadParts[2];
                    const sig = payloadParts[3];
                    const formUrl = `${miniAppUrl}/mini-app/warehouse_inventory.html?chat_id=${groupId}&ts=${ts}&sig=${sig}&action=whinventory`;

                    await ctx.reply(
                        `👋 Xin chào <b>${ctx.from.first_name}</b>!\n\n` +
                        `Vui lòng nhấn nút <b>Xem Tồn Kho</b> dưới đây để kiểm tra số lượng hàng trong kho:`,
                        {
                            parse_mode: 'HTML',
                            reply_markup: {
                                inline_keyboard: [
                                    [
                                        { text: '📊 Xem Tồn Kho', web_app: { url: formUrl } }
                                    ]
                                ]
                            }
                        }
                    );
                } else if (startPayload && (startPayload.startsWith('retailcheckin_') || startPayload.startsWith('retailhistory_'))) {
                    const isHistory = startPayload.startsWith('retailhistory_');
                    const payloadParts = startPayload.split('_');
                    const groupId = payloadParts[1];
                    const ts = payloadParts[2];
                    const sig = payloadParts[3];
                    const formUrl = `${miniAppUrl}/mini-app/retail_checkin.html?chat_id=${groupId}&ts=${ts}&sig=${sig}&action=${isHistory ? 'retailhistory' : 'retailcheckin'}${isHistory ? '&tab=history' : ''}`;

                    await ctx.reply(
                        isHistory
                            ? `👋 Xin chào <b>${ctx.from.first_name}</b>!\n\n` +
                            `Vui lòng nhấn nút <b>📋 Lịch Sử</b> dưới đây để kiểm tra số lượng và danh sách các điểm bán đã gửi:`
                            : `👋 Xin chào <b>${ctx.from.first_name}</b>!\n\n` +
                            `Vui lòng nhấn nút <b>📸 Check-in Điểm Bán</b> dưới đây để mở form chụp ảnh và cập nhật tiến độ KPI:`,
                        {
                            parse_mode: 'HTML',
                            reply_markup: {
                                inline_keyboard: [
                                    [
                                        {
                                            text: isHistory ? '📋 Lịch Sử' : '📸 Check-in Điểm Bán',
                                            web_app: { url: formUrl }
                                        }
                                    ]
                                ]
                            }
                        }
                    );
                } else if (startPayload && startPayload.startsWith('telesale_')) {
                    const payloadParts = startPayload.split('_');
                    const groupId = payloadParts[1];
                    const ts = payloadParts[2];
                    const sig = payloadParts[3];
                    const formUrl = `${miniAppUrl}/mini-app/telesale.html?chat_id=${groupId}&ts=${ts}&sig=${sig}&action=telesale`;

                    await ctx.reply(
                        `👋 Xin chào <b>${ctx.from.first_name}</b>!\n\n` +
                        `Vui lòng nhấn nút <b>Điền Báo Cáo</b> dưới đây để mở form báo cáo:`,
                        {
                            parse_mode: 'HTML',
                            reply_markup: {
                                inline_keyboard: [
                                    [
                                        { text: '📊 Điền Báo Cáo', web_app: { url: formUrl } }
                                    ]
                                ]
                            }
                        }
                    );
                } else {
                    // Kiểm tra xem tài khoản này có đang đăng ký nhận báo cáo tự động trong Trợ Lí Cá Nhân không
                    try {
                        const dmRuleCheck = await pool.query(
                            `SELECT COUNT(*)::int AS cnt FROM personal_dm_report_rules WHERE recipient_telegram_id = $1 AND is_active = TRUE`,
                            [String(ctx.from.id)]
                        );
                        if (Number(dmRuleCheck.rows[0]?.cnt || 0) > 0) {
                            await ctx.reply(
                                `👋 Xin chào <b>${ctx.from.first_name}</b>!\n\n` +
                                `Bấm nút <b>🔄 Cập nhật toàn bộ báo cáo hệ thống</b> bên dưới bất cứ lúc nào để hệ thống quét lại toàn bộ dữ liệu mới nhất của tất cả các nhóm bạn đang theo dõi:`,
                                {
                                    parse_mode: 'HTML',
                                    reply_markup: {
                                        keyboard: [
                                            [{ text: '🔄 Cập nhật toàn bộ báo cáo hệ thống' }],
                                            [{ text: '🛠️ Quét bù sự cố / Mất điện' }]
                                        ],
                                        resize_keyboard: true,
                                        is_persistent: true
                                    }
                                }
                            );
                            return;
                        }
                    } catch (_) { }

                    // Kiểm tra xem nhân sự có thuộc role Telesale không để tiện mở form trực tiếp
                    let isTelesaleEmp = false;
                    try {
                        const empCheck = await pool.query(
                            `SELECT role FROM employees WHERE (telegram_id = $1 OR pending_telegram_id = $1) AND is_active = TRUE LIMIT 1`,
                            [String(ctx.from.id)]
                        );
                        if (empCheck.rows[0]?.role === 'Telesale') {
                            isTelesaleEmp = true;
                        }
                    } catch (e) { }

                    if (isTelesaleEmp) {
                        const directFormUrl = `${miniAppUrl}/mini-app/telesale.html?user_id=${ctx.from.id}`;
                        await ctx.reply(
                            `👋 Xin chào <b>${ctx.from.first_name}</b>!\n\n` +
                            `Vui lòng nhấn nút <b>Điền Báo Cáo</b> dưới đây để mở form báo cáo:`,
                            {
                                parse_mode: 'HTML',
                                reply_markup: {
                                    inline_keyboard: [
                                        [
                                            { text: '📊 Điền Báo Cáo', web_app: { url: directFormUrl } }
                                        ]
                                    ]
                                }
                            }
                        );
                        return;
                    }

                    const botInfo = await ctx.telegram.getMe();
                    const addToGroupUrl = `https://t.me/${botInfo.username}?startgroup=true`;

                    await ctx.reply(
                        `👋 Xin chào <b>${ctx.from.first_name}</b>!\n\n` +
                        `Để đăng ký tài khoản hoặc lịch làm việc, vui lòng nhấn các nút trong nhóm làm việc của bạn.\n\n` +
                        `👉 Nếu Bot chưa được đưa vào nhóm làm việc, nhấn nút dưới đây để thêm:`,
                        {
                            parse_mode: 'HTML',
                            reply_markup: {
                                inline_keyboard: [
                                    [
                                        { text: '➕ Thêm Bot vào nhóm', url: addToGroupUrl }
                                    ],
                                    [
                                        { text: '🛠️ Quét bù sự cố / Mất điện (Admin)', callback_data: 'sys_recovery_menu' }
                                    ]
                                ]
                            }
                        }
                    );
                }
            }
        } catch (e) {
            console.error('Lỗi startHandler:', e?.stack || e);
        }
    }

    bot.start(startHandler);
    bot.command(['app', 'menu', 'setup', 'chamcong', 'form', 'lamviec', 'tienich'], startHandler);
    bot.command(['help', 'huongdan'], async (ctx) => {
        if (!(await requireGroupRole(ctx, 'timekeep'))) return;
        return ctx.replyWithHTML(timekeepHelpHtml);
    });
}
