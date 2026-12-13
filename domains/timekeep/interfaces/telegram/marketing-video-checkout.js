/**
 * Xử lý luồng check-out dành riêng cho nhóm chính sách Marketing khi nhân viên
 * gửi video buổi chiều hoặc nhắn từ khóa `#checkout` kèm ảnh/video.
 */
import { isMarketingCheckoutEligible, formatMarketingCheckoutReply } from '../../domain/marketing-attendance-rules.js';

export function resolveCheckoutMedia({ msg, currentMedia, telegramId, telegramGroupId, recentUserMedia, mediaCacheTtlMs, getVideo }) {
    if (currentMedia) return currentMedia;
    if (msg.reply_to_message) {
        const rep = msg.reply_to_message;
        if (rep.from?.is_bot || String(rep.from?.id) !== String(telegramId)) return null;
        const repMedia = getVideo(rep) || (rep?.photo ? rep.photo.slice(-1)[0] : null);
        if (repMedia) return repMedia;
    }
    const cached = recentUserMedia.get(`${telegramGroupId}:${telegramId}`);
    if (cached && (Date.now() - cached.timestamp <= mediaCacheTtlMs)) {
        return cached.mediaObj || { file_id: cached.fileId };
    }
    return null;
}

export async function tryHandleMarketingCheckout({
    ctx, msg, telegramId, telegramGroupId, currentMedia, videoObj, isCheckoutRequest,
    policyInfo, effectiveDate, recentUserMedia, recentUserVideos, recentUserTexts,
    mediaCacheTtlMs, getVideo, checkinRepository, findEmployeeContext, syncSheets, moment,
    location = null, lookupAttendanceArea
}) {
    const msgMoment = moment.unix(msg.date || Math.floor(Date.now() / 1000)).utcOffset(7);
    const currentTimeStr = msgMoment.format('HH:mm:ss');
    const currentDate = msgMoment.format('YYYY-MM-DD');
    const timestampStr = msgMoment.format('HH:mm:ss - DD/MM/YYYY');

    const user = await findEmployeeContext(telegramId, telegramGroupId);
    let userSchedule = null;
    if (user && typeof checkinRepository.findUserScheduleOfDay === 'function') {
        userSchedule = await checkinRepository.findUserScheduleOfDay(user.id, currentDate);
    }

    const isHalfDayAm = userSchedule?.shift_type === 'HALF_DAY_AM_WORK';
    const isCa917 = userSchedule?.shift_type === 'CA_9_17'
        || (user?.id === 'dc286880-c850-4740-8db0-ee700db216e8' && msgMoment.day() !== 0);

    const checkoutMin = isHalfDayAm
        ? '12:00:00'
        : (isCa917 || telegramId === '8973621367' ? '17:00:00' : (policyInfo?.checkout_min_time || '18:30:00'));
    const checkoutMinDisplay = checkoutMin.slice(0, 5);

    const checkoutMedia = resolveCheckoutMedia({
        msg, currentMedia, telegramId, telegramGroupId, recentUserMedia, mediaCacheTtlMs, getVideo
    });

    const isEveningVideo = Boolean(videoObj && isMarketingCheckoutEligible(currentTimeStr, checkoutMin));
    const isExplicitCheckoutWithMedia = Boolean(isCheckoutRequest && checkoutMedia);
    if (!isEveningVideo && !isExplicitCheckoutWithMedia) {
        return { handled: false, user, userSchedule };
    }

    if (currentDate < effectiveDate) {
        return { handled: true, user, userSchedule };
    }

    if (!isMarketingCheckoutEligible(currentTimeStr, checkoutMin)) {
        await ctx.reply(
            `<b>${msg.from.first_name || 'Bạn'}</b> ơi, chưa đến giờ kết thúc ca làm việc (sau ${checkoutMinDisplay}).`,
            { parse_mode: 'HTML', reply_to_message_id: msg.message_id }
        );
        return { handled: true, user, userSchedule };
    }

    if (!user) {
        await ctx.reply(
            `<b>${msg.from.first_name || 'Bạn'}</b> chưa đăng ký tài khoản nhân sự trên hệ thống.`,
            { parse_mode: 'HTML', reply_to_message_id: msg.message_id }
        );
        return { handled: true, user, userSchedule };
    }

    if (!location?.valid) {
        await ctx.reply(
            `Chưa nhận được vị trí cho lượt này. Mở /menu → <b>Check-out</b> và cho phép định vị. Ứng dụng tự gắn Google Maps, không cần gửi link.\n` +
            `Nếu chấm công trực tiếp trong chat, gửi <b>Vị trí</b> trước ảnh hoặc video.`,
            { parse_mode: 'HTML', reply_to_message_id: msg.message_id }
        );
        return { handled: true, user, userSchedule };
    }

    let existingCheckin = null;
    if (typeof checkinRepository.findCheckInOfDay === 'function') {
        existingCheckin = await checkinRepository.findCheckInOfDay({ userId: user.id, date: currentDate });
    }

    if (typeof checkinRepository.recordCheckOut === 'function') {
        await checkinRepository.recordCheckOut({
            groupId: existingCheckin?.group_id || user.group_id || null,
            userId: existingCheckin?.user_id || user.id,
            date: currentDate,
            checkoutTime: msgMoment.format('YYYY-MM-DD HH:mm:ss'),
            mediaFileId: checkoutMedia?.file_id || null,
            checkoutStatus: 'HOAN_THANH',
            latitude: location.latitude,
            longitude: location.longitude,
            googleMapsUrl: location.googleMapsUrl
        });
    }

    if (typeof syncSheets === 'function') {
        syncSheets().catch(e => console.error('[Sheet sync error in checkout]:', e));
    }

    const key = `${telegramGroupId}:${telegramId}`;
    recentUserVideos.delete(key);
    recentUserTexts.delete(key);
    recentUserMedia.delete(key);

    await ctx.reply(
        formatMarketingCheckoutReply({ fullName: user.full_name, role: user.role, timeStr: timestampStr, location: { ...location, area: await lookupAttendanceArea?.(location) } }),
        { parse_mode: 'HTML', reply_to_message_id: msg.message_id }
    );
    return { handled: true, user, userSchedule };
}

