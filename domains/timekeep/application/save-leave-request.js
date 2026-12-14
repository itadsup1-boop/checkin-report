/**
 * Đơn nghỉ đột xuất/đi muộn từ Mini App — có hiệu lực ngay, Quản lý chỉ có thể
 * từ chối sau đó (xem `application/leave-request-service.js`).
 */

import { IMMEDIATE_LEAVE_TYPES, createAutoAcceptedLeaveRequest, notifyTeamPageLate } from './leave-request-service.js';
import { createLeaveRequestRepository } from '../infrastructure/postgres/leave-request-repository.js';
import { getMonthDateRange, checkLateRequestMonthlyQuota, MAX_MONTHLY_LATE_REQUESTS } from '../domain/leave-request-rules.js';

const leaveRepo = createLeaveRequestRepository();

function decodeProofImage(proofImageDataUrl, telegramId, fs, path, uploadDir) {
    if (!proofImageDataUrl) return null;
    const matches = proofImageDataUrl.match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
    if (!matches || matches.length !== 3) return null;

    const buffer = Buffer.from(matches[2], 'base64');
    const ext = matches[1].split('/')[1] || 'png';
    const filename = `urgent_proof_${telegramId}_${Date.now()}.${ext}`;

    fs.mkdirSync(uploadDir, { recursive: true });
    fs.writeFileSync(path.join(uploadDir, filename), buffer);
    return `/mini-app/uploads/proofs/${filename}`;
}

function requestTypeName(requestType, lateMinutes, targetTime) {
    if (requestType === 'HALF_DAY_AM') return 'Nghỉ nửa ngày (Sáng) 🌅';
    if (requestType === 'HALF_DAY_PM') return 'Nghỉ nửa ngày (Chiều) 🌇';
    if (requestType === 'LATE') {
        if (targetTime) return `Xin đi muộn đến ${targetTime} (${lateMinutes} phút) 🟩`;
        return `Xin đi muộn (${lateMinutes} phút) 🟩`;
    }
    return 'Nghỉ cả ngày 🟥';
}

async function findSubscribedLeaveAlertRecipients({ pool, telegramGroupId, requesterTelegramId = '' }) {
    if (!pool || !telegramGroupId) return [];
    try {
        const res = await pool.query(
            `SELECT DISTINCT TRIM(recipient_telegram_id) AS recipient_telegram_id
             FROM personal_dm_report_rules
             WHERE is_active = TRUE
               AND source_group_id = $1
               AND TRIM(recipient_telegram_id) ~ '^[0-9]+$'
               AND COALESCE((content_options->>'include_leave_alerts')::boolean, TRUE) = TRUE`,
            [String(telegramGroupId)]
        );
        const requesterStr = String(requesterTelegramId || '').trim();
        return res.rows
            .map(r => String(r.recipient_telegram_id || '').trim())
            .filter(id => id && id !== requesterStr);
    } catch (err) {
        console.error('[Leave Find Subscribed DM Recipients Error]:', err.message || err);
        return [];
    }
}

async function sendPrivateLeaveNotifications({
    bot,
    pool,
    telegramGroupId,
    groupName,
    user,
    requesterTelegramId,
    displayDate,
    typeLabel,
    reason,
    proofUrl,
    publicBaseUrl,
    statusMode, // 'PENDING' | 'AUTO_APPROVED' | 'AUTO_REJECTED'
    statusNote,
    requestId
}) {
    if (!bot?.telegram?.sendMessage) return;

    const webAdminUrl = `${String(publicBaseUrl || 'https://manager.adsup.vn').replace(/\/$/, '')}/nghi-phep`;
    const branchLabel = groupName || 'Cơ sở / Văn phòng';
    const deptLabel = user.role || 'Nhân viên';

    // 1. Gửi tin nhắn cá nhân cho nhân sự vừa đăng ký
    if (requesterTelegramId) {
        const statusTitle = statusMode === 'PENDING'
            ? '⏳ <b>ĐƠN XIN NGHỈ ĐÃ GỬI — ĐANG CHỜ DUYỆT</b>'
            : (statusMode === 'AUTO_REJECTED'
                ? '❌ <b>ĐƠN XIN ĐI MUỘN BỊ TỪ CHỐI TỰ ĐỘNG</b>'
                : '✅ <b>ĐƠN XIN NGHỈ / ĐI MUỘN ĐÃ ĐƯỢC GHI NHẬN</b>');

        let empMsg = `${statusTitle}\n\n` +
            `🏢 <b>Cơ sở / Nhóm:</b> ${branchLabel}\n` +
            `💼 <b>Bộ phận:</b> ${deptLabel}\n` +
            `📅 <b>Ngày áp dụng:</b> ${displayDate}\n` +
            `📝 <b>Loại đơn:</b> ${typeLabel}\n` +
            `💬 <b>Lý do:</b> ${reason}\n` +
            `📊 <b>Trạng thái:</b> ${statusNote}`;

        try {
            await bot.telegram.sendMessage(String(requesterTelegramId), empMsg, { parse_mode: 'HTML' });
        } catch (err) {
            console.error('[Leave DM Employee Error]:', err.message);
        }
    }

    // 2. Chỉ gửi thông báo đơn nghỉ/đi muộn cho đúng các nick đã cấu hình theo dõi nhóm này trong "8. Báo cáo & Thông báo tự động"
    if (statusMode === 'AUTO_REJECTED') return;

    const recipientIds = await findSubscribedLeaveAlertRecipients({
        pool,
        telegramGroupId,
        requesterTelegramId
    });
    if (recipientIds.length === 0) return;

    const header = statusMode === 'PENDING'
        ? '🔔 <b>CÓ ĐƠN XIN NGHỈ MỚI CẦN DUYỆT</b>'
        : '📢 <b>THÔNG BÁO ĐƠN NGHỈ ĐỘT XUẤT / ĐI MUỘN MỚI</b>';

    let adminMsg = `${header}\n\n` +
        `👤 <b>Nhân sự:</b> ${user.full_name}\n` +
        `💼 <b>Bộ phận:</b> ${deptLabel}\n` +
        `🏢 <b>Cơ sở / Nhóm:</b> ${branchLabel}\n` +
        `📅 <b>Ngày áp dụng:</b> ${displayDate}\n` +
        `📝 <b>Loại đơn:</b> ${typeLabel}\n` +
        `💬 <b>Lý do:</b> ${reason}\n` +
        `📊 <b>Trạng thái:</b> ${statusNote}\n`;

    if (proofUrl) {
        adminMsg += `📸 <b>Minh chứng:</b> <a href="${publicBaseUrl}${proofUrl}">Xem ảnh đính kèm</a>\n`;
    }
    adminMsg += `\n👉 <a href="${webAdminUrl}">Mở Web Admin để xem & duyệt lịch nghỉ</a>`;

    const inlineKeyboard = [];
    if (requestId && (statusMode === 'PENDING' || statusMode === 'AUTO_APPROVED')) {
        inlineKeyboard.push([
            { text: '✅ Phê duyệt', callback_data: `dm_approve_leave_${requestId}` },
            { text: '❌ Từ chối', callback_data: `reject_leave_${requestId}` }
        ]);
        inlineKeyboard.push([
            { text: '📋 Xem trên Web Admin', url: webAdminUrl }
        ]);
    } else if (statusMode === 'PENDING') {
        inlineKeyboard.push([
            { text: '📋 Mở Web Admin duyệt đơn', url: webAdminUrl }
        ]);
    }

    const sendOpts = {
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        ...(inlineKeyboard.length > 0 ? { reply_markup: { inline_keyboard: inlineKeyboard } } : {})
    };

    for (const recipientId of recipientIds) {
        try {
            await bot.telegram.sendMessage(recipientId, adminMsg, sendOpts);
        } catch (err) {
            console.error(`[Leave DM Admin ${recipientId} Error]:`, err.message);
        }
    }
}

export function createSaveLeaveRequest({
    pool, repository, findEmployeeContext, isSystemAdmin, syncSheets,
    fs, path, moment, uploadDir, bot, sendMessageToRoleGroup, publicBaseUrl
}) {
    async function saveLeaveRequest({ telegramId, chatId, requestType, lateMinutes, date, reason, proofImage, targetTime }) {
        const cleanReason = String(reason || '').trim();
        if (!telegramId || !requestType || !date || cleanReason.length < 3) {
            return { ok: false, status: 400, message: 'Vui lòng chọn/nhập đầy đủ lý do xin nghỉ (tối thiểu 3 ký tự)!' };
        }
        if (!IMMEDIATE_LEAVE_TYPES.includes(requestType)) {
            return { ok: false, status: 400, message: 'Loại đơn này không thuộc luồng nghỉ đột xuất hoặc đi muộn.' };
        }

        const user = await findEmployeeContext(telegramId, chatId);
        if (!user) {
            return { ok: false, status: 404, message: 'Nhân sự chưa đăng ký tài khoản! Vui lòng đăng ký trước.' };
        }

        const isAdmin = isSystemAdmin(telegramId) || user.role === 'admin';

        let groupId = user.resolved_group_id || user.group_id;
        let telegramGroupId = chatId;
        let group = null;
        if (chatId) {
            group = await repository.findGroupByTelegramGroupId(chatId);
            if (group) {
                const belongsToGroup = user.group_id === group.id || user.resolved_group_id === group.id;
                if (!isAdmin && !belongsToGroup) {
                    return { ok: false, status: 404, message: 'Nhân sự chưa đăng ký tài khoản trong nhóm này!' };
                }
                groupId = group.id;
            } else if (!isAdmin) {
                return { ok: false, status: 404, message: 'Nhóm Telegram này chưa được đăng ký trong hệ thống!' };
            }
        } else {
            telegramGroupId = await repository.findTelegramGroupId(groupId);
            if (telegramGroupId) {
                group = await repository.findGroupByTelegramGroupId(telegramGroupId);
            }
        }

        const isLate = requestType === 'LATE';
        const displayDate = moment(date).format('DD/MM/YYYY');
        const typeLabel = requestTypeName(requestType, lateMinutes, targetTime);

        // Chặn nghỉ trùng trong cùng bộ phận/vai trò cùng ngày (mỗi bộ phận chỉ tối đa 1 người nghỉ)
        if (!isLate && typeof repository?.findOffOverlap === 'function' && user.role) {
            const overlap = await repository.findOffOverlap(groupId, date, user.role, user.id);
            if (overlap) {
                const sourceNote = overlap.source_label ? ` (${overlap.source_label})` : '';
                return {
                    ok: false,
                    status: 409,
                    message: `Ngày ${displayDate} bộ phận "${user.role}" đã có "${overlap.full_name}" đăng ký nghỉ${sourceNote}. Mỗi bộ phận chỉ được tối đa 1 người nghỉ trong cùng ngày!`
                };
            }
        }

        const proofUrl = decodeProofImage(proofImage, telegramId, fs, path, uploadDir);

        const approvalSettings = group?.approval_settings || {};

        if (isLate) {
            const { startOfMonth, endOfMonth, monthStr } = getMonthDateRange(date);
            const approvedCount = await leaveRepo.countApprovedLateRequestsInMonth(pool, {
                userId: user.id, startDate: startOfMonth, endDate: endOfMonth
            });
            const quota = checkLateRequestMonthlyQuota({ approvedCount, maxQuota: MAX_MONTHLY_LATE_REQUESTS });
            if (quota.isExceeded) {
                const rejectReason = `Hệ thống (Quá hạn mức 3 lần/tháng ${monthStr})`;
                await leaveRepo.insertAutoRejectedLateRequest(pool, {
                    groupId, userId: user.id, lateMinutes: Number(lateMinutes) || 0,
                    date, reason: cleanReason, proofUrl, rejectedReason: rejectReason
                });

                if (telegramGroupId) {
                    let msg = `❌ <b>ĐÃ TỰ ĐỘNG TỪ CHỐI YÊU CẦU ĐI MUỘN</b>\n\n` +
                        `👤 <b>Nhân viên:</b> ${user.full_name}\n` +
                        `💼 <b>Vị trí:</b> ${user.role || 'Nhân viên'}\n` +
                        `📅 <b>Ngày xin phép:</b> ${displayDate}\n` +
                        `📝 <b>Loại yêu cầu:</b> ${typeLabel}\n` +
                        `💬 <b>Lý do:</b> ${cleanReason}\n` +
                        `⚠️ <b>Trạng thái:</b> 🔴 Từ chối bởi Hệ thống\n` +
                        `📌 <i>Lý do: Đã sử dụng hết hạn mức 3 lần xin đi muộn trong tháng ${monthStr} (${approvedCount}/3 lần).</i>\n`;

                    msg += proofUrl
                        ? `📸 <b>Minh chứng:</b> <a href="${publicBaseUrl}${proofUrl}">Xem ảnh đính kèm</a>\n`
                        : `📸 <b>Minh chứng:</b> Không có\n`;

                    await sendMessageToRoleGroup(bot, telegramGroupId, 'timekeep', msg, {
                        parse_mode: 'HTML'
                    }, 'leave_request_notice');
                }

                await sendPrivateLeaveNotifications({
                    bot, pool, telegramGroupId, groupName: group?.group_name,
                    user, requesterTelegramId: telegramId, displayDate, typeLabel,
                    reason: cleanReason, proofUrl, publicBaseUrl,
                    statusMode: 'AUTO_REJECTED',
                    statusNote: `Bị từ chối tự động — đã hết hạn mức 3 lần xin đi muộn tháng ${monthStr} (${approvedCount}/3 lần).`
                });

                return {
                    ok: false,
                    status: 400,
                    message: `Bạn đã sử dụng hết hạn mức xin đi muộn trong tháng ${monthStr} (${approvedCount}/3 lần). Đơn đã bị từ chối tự động!`
                };
            }
        }

        const approvalMode = isLate
            ? 'AUTO'
            : (approvalSettings.leave_absence || 'AUTO');

        if (approvalMode === 'MANUAL') {
            const pendingReq = await repository.insertPendingLeaveRequest({
                groupId, userId: user.id, requestType, lateMinutes, date, reason: cleanReason, proofUrl
            });
            const requestId = pendingReq?.id;

            if (telegramGroupId) {
                let msg = `⏳ <b>ĐƠN XIN ĐANG CHỜ DUYỆT TRÊN WEB ADMIN</b>\n\n` +
                    `👤 <b>Nhân viên:</b> ${user.full_name}\n` +
                    `💼 <b>Vị trí:</b> ${user.role}\n` +
                    `📅 <b>Ngày xin phép:</b> ${displayDate}\n` +
                    `📝 <b>Loại yêu cầu:</b> ${typeLabel}\n` +
                    `💬 <b>Lý do:</b> ${cleanReason}\n` +
                    `📌 <b>Trạng thái:</b> Chờ Quản lý/Admin duyệt trên Web Admin\n`;

                msg += proofUrl
                    ? `📸 <b>Minh chứng:</b> <a href="${publicBaseUrl}${proofUrl}">Xem ảnh đính kèm</a>\n`
                    : `📸 <b>Minh chứng:</b> Không có\n`;

                await sendMessageToRoleGroup(bot, telegramGroupId, 'timekeep', msg, {
                    parse_mode: 'HTML'
                }, 'leave_request_notice');
            }

            await sendPrivateLeaveNotifications({
                bot, pool, telegramGroupId, groupName: group?.group_name,
                user, requesterTelegramId: telegramId, displayDate, typeLabel,
                reason: cleanReason, proofUrl, publicBaseUrl,
                statusMode: 'PENDING',
                statusNote: '⏳ Đang chờ Owner / Quản lý duyệt (sẽ gửi thông báo ngay khi có kết quả).',
                requestId
            });

            return { ok: true, message: 'Đơn đã được gửi và đang chờ Quản lý/Admin duyệt trên Web Admin.' };
        }

        // Đơn nghỉ đột xuất/đi muộn có hiệu lực ngay khi chế độ là AUTO. Lịch cũ được chụp lại trong
        // cùng transaction để có thể khôi phục chính xác nếu quản lý từ chối.
        const autoAccepted = await createAutoAcceptedLeaveRequest({
            pool, groupId, userId: user.id, requestType, lateMinutes, date, reason: cleanReason, proofUrl
        });
        const requestId = autoAccepted.request.id;
        if (isLate) {
            await notifyTeamPageLate(pool, requestId, targetTime);
        } else if (autoAccepted.previousLateId) {
            await notifyTeamPageLate(pool, autoAccepted.previousLateId);
        }

        if (telegramGroupId) {
            let msg = `✅ <b>ĐƠN ĐÃ ĐƯỢC TỰ ĐỘNG CHẤP NHẬN</b>\n\n` +
                `👤 <b>Nhân viên:</b> ${user.full_name}\n` +
                `💼 <b>Vị trí:</b> ${user.role}\n` +
                `📅 <b>Ngày xin phép:</b> ${displayDate}\n` +
                `📝 <b>Loại yêu cầu:</b> ${typeLabel}\n` +
                `💬 <b>Lý do:</b> ${cleanReason}\n` +
                `📌 <b>Trạng thái:</b> Có hiệu lực ngay\n`;

            msg += proofUrl
                ? `📸 <b>Minh chứng:</b> <a href="${publicBaseUrl}${proofUrl}">Xem ảnh đính kèm</a>\n`
                : `📸 <b>Minh chứng:</b> Không có\n`;
            msg += `\n------------------------------------------\n<i>Quản lý/Admin chỉ bấm “Từ chối” nếu không chấp nhận đơn này.</i>`;

            const actionRows = [[{ text: 'Từ chối ❌', callback_data: `reject_leave_${requestId}` }]];
            if (autoAccepted.leavePenalties.consecutivePenaltyId) {
                actionRows.push([{
                    text: '✅ Miễn phạt nghỉ liên tiếp',
                    callback_data: `excuse_penalty_${autoAccepted.leavePenalties.consecutivePenaltyId}`
                }]);
            }

            await sendMessageToRoleGroup(bot, telegramGroupId, 'timekeep', msg, {
                parse_mode: 'HTML',
                reply_markup: { inline_keyboard: actionRows }
            }, 'leave_request_notice');
        }

        await sendPrivateLeaveNotifications({
            bot, pool, telegramGroupId, groupName: group?.group_name,
            user, requesterTelegramId: telegramId, displayDate, typeLabel,
            reason: cleanReason, proofUrl, publicBaseUrl,
            statusMode: 'AUTO_APPROVED',
            statusNote: '✅ Đã ghi nhận tự động & đồng bộ lịch làm việc (Quản lý có thể xem xét lại nếu lý do không hợp lệ).',
            requestId
        });

        syncSheets().catch(e => console.error('Sync sheet error:', e));
        return { ok: true, message: 'Đơn đã được chấp nhận và có hiệu lực ngay. Đã gửi thông báo Telegram cá nhân.' };
    }

    return { saveLeaveRequest };
}
