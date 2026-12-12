import {
    evaluateMarketingCheckin, isCheckoutTrigger,
    isMarketingPolicy, formatMarketingCheckinReply,
    resolveMarketingCheckinDeadlines
} from '../../domain/marketing-attendance-rules.js';
import { resolveCheckinShiftContext } from '../../domain/checkin-role-display.js';
import { parseGpsCoordinates, formatLocationLineHtml } from '../../domain/location-rules.js';
import { tryHandleMarketingCheckout } from './marketing-video-checkout.js';

export function registerVideoCheckinHandler({ bot, checkinRepository, findEmployeeContext, syncSheets, moment }) {
    const recentUserVideos = new Map();
    const recentUserTexts = new Map();
    const recentUserMedia = new Map();
    const recentUserLocations = new Map();
    const VIDEO_CACHE_TTL = 10 * 60 * 1000;
    const getVideo = m => m?.video || m?.video_note || m?.animation || (m?.document && (m.document.mime_type?.startsWith('video/') || /\.(mp4|mov|avi|mkv|webm|3gp)$/i.test(m.document.file_name || '')) ? m.document : null);

    bot.on(['video', 'video_note', 'animation', 'photo', 'document', 'text', 'edited_message', 'location'], async (ctx, next) => {
        try {
            if (!ctx.chat || !['group', 'supergroup'].includes(ctx.chat.type)) return next();
            const msg = ctx.message || ctx.editedMessage;
            if (!msg || !msg.from) return next();

            const telegramId = msg.from.id.toString();
            const telegramGroupId = ctx.chat.id.toString();
            const textOrCaption = (msg.caption || msg.text || '').trim();
            const isCheckoutRequest = isCheckoutTrigger(textOrCaption);

            let policyInfo = null;
            if (typeof checkinRepository.findGroupPolicy === 'function') {
                policyInfo = await checkinRepository.findGroupPolicy(telegramGroupId);
            }
            if (policyInfo?.bot_role && policyInfo.bot_role !== 'timekeep') return next();

            let videoObj = getVideo(msg);
            const photoObj = msg.photo ? msg.photo.slice(-1)[0] : null;
            const currentMedia = videoObj || photoObj;

            if (currentMedia) {
                recentUserMedia.set(telegramId, {
                    fileId: currentMedia.file_id, mediaObj: currentMedia,
                    type: videoObj ? 'video' : 'photo', timestamp: Date.now(), messageId: msg.message_id
                });
            }

            const locKey = `${telegramGroupId}:${telegramId}`;
            if (msg.location) {
                const parsedLoc = parseGpsCoordinates(msg.location.latitude, msg.location.longitude, msg.location.horizontal_accuracy);
                if (parsedLoc.valid) recentUserLocations.set(locKey, { ...parsedLoc, timestamp: Date.now() });
                if (!videoObj && !photoObj && !textOrCaption) {
                    await ctx.reply('Đã nhận vị trí Google Maps — hãy gửi kèm ảnh/video hoặc gõ /start để Check-in / Check-out.', { reply_to_message_id: msg.message_id }).catch(() => {});
                    return next();
                }
            }
            const cachedLoc = recentUserLocations.get(locKey);
            const resolvedLoc = msg.location ? parseGpsCoordinates(msg.location.latitude, msg.location.longitude, msg.location.horizontal_accuracy)
                : (msg.reply_to_message?.location ? parseGpsCoordinates(msg.reply_to_message.location.latitude, msg.reply_to_message.location.longitude, msg.reply_to_message.location.horizontal_accuracy)
                    : (cachedLoc && (Date.now() - cachedLoc.timestamp) <= VIDEO_CACHE_TTL ? cachedLoc : { valid: false }));

            const isMarketing = policyInfo && isMarketingPolicy(policyInfo.attendance_policy);
            const effectiveDate = policyInfo?.effective_start_date || '2026-09-25';
            const targetGroupId = policyInfo?.group_id || null;

            // Xử lý check-out dành riêng cho Marketing
            if (isMarketing) {
                const checkoutOutcome = await tryHandleMarketingCheckout({
                    ctx, msg, telegramId, telegramGroupId, currentMedia, videoObj, isCheckoutRequest,
                    policyInfo, effectiveDate, recentUserMedia, recentUserVideos, recentUserTexts,
                    mediaCacheTtlMs: VIDEO_CACHE_TTL, getVideo, checkinRepository, findEmployeeContext, syncSheets, moment,
                    location: resolvedLoc.valid ? resolvedLoc : null
                });
                if (checkoutOutcome.handled) {
                    recentUserLocations.delete(locKey);
                    return next();
                }
            }

            // ==========================================
            // XỬ LÝ CHECK-IN (VIDEO)
            // ==========================================
            let isReplyCheck = false, isCachedCheck = false, isCachedTextCheck = false;
            const isEditedCheck = !!ctx.editedMessage;

            if (videoObj) {
                recentUserVideos.set(telegramId, { videoObj, timestamp: Date.now(), msgDate: msg.date });
            }

            const hasCheckinKeyword = str => /check|chekin|cekin|chek|chếch|chech|điểm danh|diem danh/i.test(String(str || ''));
            if (hasCheckinKeyword(textOrCaption)) {
                recentUserTexts.set(telegramId, { text: textOrCaption, timestamp: Date.now(), msgDate: msg.date });
            }

            if (!videoObj && msg.reply_to_message) {
                const repliedMsg = msg.reply_to_message;
                if (repliedMsg.from && repliedMsg.from.id.toString() === telegramId) {
                    videoObj = getVideo(repliedMsg);
                    if (videoObj) isReplyCheck = true;
                }
            }

            if (!videoObj) {
                const cached = recentUserVideos.get(telegramId);
                if (cached && (Date.now() - cached.timestamp) <= VIDEO_CACHE_TTL) {
                    videoObj = cached.videoObj;
                    isCachedCheck = true;
                }
            }
            let hasCheck = hasCheckinKeyword(textOrCaption);
            if (!hasCheck) {
                const cachedText = recentUserTexts.get(telegramId);
                if (cachedText && (Date.now() - cachedText.timestamp) <= VIDEO_CACHE_TTL) {
                    hasCheck = true;
                    isCachedTextCheck = true;
                }
            }

            if (!videoObj) {
                const isPhotoCheckin = Boolean(
                    (photoObj && hasCheck) ||
                    (msg.reply_to_message?.photo && hasCheck)
                );
                if (isPhotoCheckin && !isCheckoutRequest) {
                    await ctx.reply(
                        `⚠️ <b>${msg.from.first_name || 'Bạn'}</b> ơi, điểm danh check-in bắt buộc phải quay video (không nhận ảnh)!\nVui lòng gửi video để được ghi nhận.`,
                        { parse_mode: 'HTML', reply_to_message_id: msg.message_id }
                    );
                }
                return next();
            }

            if (!hasCheck) return next();

            if (!resolvedLoc.valid) {
                await ctx.reply(
                    `<b>${msg.from.first_name || 'Bạn'}</b> ơi, Check-in bắt buộc phải gắn <b>vị trí Google Maps</b>!\n` +
                    `• Gõ <code>/start</code> rồi bấm nút <b>Check-in</b> (tự động lấy GPS), hoặc gửi <b>Vị trí (Location)</b> trước khi gửi video.`,
                    { parse_mode: 'HTML', reply_to_message_id: msg.message_id }
                );
                return next();
            }

            const user = await findEmployeeContext(telegramId, telegramGroupId);
            if (!user) {
                await ctx.reply(
                    `⚠️ <b>${msg.from.first_name || 'Bạn'}</b> ơi, bạn chưa đăng ký tài khoản nhân sự trong hệ thống!\nVui lòng đăng ký tài khoản trước khi thực hiện check-in.`,
                    { parse_mode: 'HTML', reply_to_message_id: msg.message_id }
                );
                return next();
            }

            let msgDate = msg.date;
            if (isReplyCheck && msg.reply_to_message) {
                msgDate = msg.reply_to_message.date;
            } else if (isCachedCheck) {
                const cached = recentUserVideos.get(telegramId);
                if (cached) msgDate = Math.floor(cached.timestamp / 1000);
            } else if (isCachedTextCheck) {
                msgDate = msg.date || Math.floor(Date.now() / 1000);
            }

            const msgMoment = moment.unix(msgDate).utcOffset(7);
            const currentDate = msgMoment.format('YYYY-MM-DD');
            const checkInTime = msgMoment.format('YYYY-MM-DD HH:mm:ss');
            const timestampStr = msgMoment.format('HH:mm:ss - DD/MM/YYYY');

            if (isMarketing) {
                if (typeof checkinRepository.findCheckInOfDay === 'function') {
                    const existingCheckin = await checkinRepository.findCheckInOfDay({ userId: user.id, date: currentDate });
                    if (existingCheckin) {
                        await ctx.reply(
                            `<b>${user.full_name}</b> ơi, hôm nay bạn đã check-in rồi (${existingCheckin.check_in_time}).`,
                            { parse_mode: 'HTML', reply_to_message_id: msg.message_id }
                        );
                        return next();
                    }
                }

                let userSchedule = null;
                if (typeof checkinRepository.findUserScheduleOfDay === 'function') {
                    userSchedule = await checkinRepository.findUserScheduleOfDay(user.id, currentDate);
                }
                const currentTimeStr = msgMoment.format('HH:mm:ss');
                let approvedLateLeave = null;
                if (typeof checkinRepository.findApprovedLateLeaveRequest === 'function') {
                    approvedLateLeave = await checkinRepository.findApprovedLateLeaveRequest(user.id, currentDate);
                }
                const { isHalfDayAm, isHalfDayPm, isCa2, isCa917, approvedMinutes, roleDisplay } = resolveCheckinShiftContext({
                    user, userSchedule, currentTimeStr, isSunday: msgMoment.day() === 0, defaultRole: 'Marketing', approvedLateLeave
                });

                const isSunday = msgMoment.day() === 0;
                const { deadline, lateCutoff, shiftStartTime, defaultWorkCredit } = resolveMarketingCheckinDeadlines({
                    policyInfo, telegramGroupId, isSunday, isCa2, isCa917, isHalfDayPm, shiftType: userSchedule?.shift_type, approvedLateLeave, approvedMinutes
                });

                let evalRes;
                if (currentDate < effectiveDate) {
                    evalRes = { isLate: false, penalty: 0, workCredit: defaultWorkCredit, status: 'DUNG_GIO', reason: `Hướng dẫn / chạy thử (chưa áp dụng phạt trước ${effectiveDate})` };
                } else {
                    evalRes = evaluateMarketingCheckin(currentTimeStr, {
                        deadline, lateCutoff, defaultWorkCredit, isHalfDayPm, isHalfDayAm,
                        penalty: policyInfo?.marketing_checkin_penalty !== undefined ? Number(policyInfo.marketing_checkin_penalty) : 50000
                    });
                }

                if (approvedLateLeave) {
                    evalRes.reason = !evalRes.isLate
                        ? `Check-in hợp lệ (Đã duyệt đơn xin đi muộn${approvedMinutes > 0 ? ` +${approvedMinutes} phút` : ''})`
                        : `Quá thời gian xin đi muộn (hạn sau ${deadline.slice(0, 5)}) - Phạt ${evalRes.penalty.toLocaleString('vi-VN')}đ`;
                }

                await checkinRepository.insertCheckIn({
                    groupId: targetGroupId || user.group_id, userId: user.id, date: currentDate, checkInTime,
                    videoUrl: videoObj.file_id, workCredit: evalRes.workCredit, checkinPenaltyAmount: evalRes.penalty,
                    latitude: resolvedLoc.latitude, longitude: resolvedLoc.longitude, googleMapsUrl: resolvedLoc.googleMapsUrl
                });

                if (evalRes.penalty > 0 && typeof checkinRepository.insertLatePenalty === 'function') {
                    const shiftStartMoment = moment(`${currentDate} ${shiftStartTime}`, 'YYYY-MM-DD HH:mm:ss');
                    const lateMinutes = Math.max(0, msgMoment.diff(shiftStartMoment, 'minutes'));
                    await checkinRepository.insertLatePenalty({
                        groupId: targetGroupId || user.group_id, userId: user.id, date: currentDate, lateMinutes,
                        amount: evalRes.penalty, reason: evalRes.reason
                    });
                }

                if (typeof syncSheets === 'function') syncSheets().catch(e => console.error('[Sheet sync error in checkin]:', e));
                recentUserVideos.delete(telegramId);
                recentUserTexts.delete(telegramId);
                recentUserLocations.delete(locKey);

                await ctx.reply(
                    formatMarketingCheckinReply({ fullName: user.full_name, role: roleDisplay, timeStr: timestampStr, evaluation: evalRes, location: resolvedLoc }),
                    { parse_mode: 'HTML', reply_to_message_id: msg.message_id }
                );
                return next();
            }

            // NẾU LÀ CLINIC: tránh tạo lượt thứ 2 nếu cùng Telegram ID đã check-in ở hồ sơ khác
            if (typeof checkinRepository.findCheckInOfDay === 'function') {
                const existingCheckin = await checkinRepository.findCheckInOfDay({ userId: user.id, date: currentDate });
                if (existingCheckin && existingCheckin.user_id && existingCheckin.user_id !== user.id) {
                    await ctx.reply(
                        `<b>${user.full_name}</b> ơi, hôm nay bạn đã check-in rồi (${existingCheckin.check_in_time}).`,
                        { parse_mode: 'HTML', reply_to_message_id: msg.message_id }
                    );
                    return next();
                }
            }
            await checkinRepository.insertCheckIn({
                groupId: targetGroupId || user.group_id, userId: user.id, date: currentDate, checkInTime, videoUrl: videoObj.file_id,
                latitude: resolvedLoc.latitude, longitude: resolvedLoc.longitude, googleMapsUrl: resolvedLoc.googleMapsUrl
            });
            if (typeof syncSheets === 'function') syncSheets().catch(e => console.error('Sheet sync error:', e));
            recentUserVideos.delete(telegramId);
            recentUserTexts.delete(telegramId);
            recentUserLocations.delete(locKey);

            let replyNote = '';
            if (isReplyCheck) replyNote = ' (Xác nhận từ video được trả lời)';
            else if (isCachedCheck) replyNote = ' (Xác nhận từ video gửi trước đó)';
            else if (isCachedTextCheck) replyNote = ' (Xác nhận từ tin nhắn check-in gửi trước đó)';
            else if (isEditedCheck) replyNote = ' (Xác nhận qua chỉnh sửa caption)';

            await ctx.reply(
                `<b>ĐÃ GHI NHẬN CHECK-IN VIDEO THÀNH CÔNG</b>\n` +
                `<b>Nhân viên:</b> ${user.full_name} (${user.role || 'Nhân viên'})\n` +
                `<b>Giờ vào:</b> ${timestampStr}${replyNote}${formatLocationLineHtml(resolvedLoc)}`,
                { parse_mode: 'HTML', reply_to_message_id: msg.message_id }
            );
        } catch (err) {
            console.error('[Video Checkin Message Handler Error]', err?.stack || err?.message || err);
        }
        return next();
    });
}
