import {
    evaluateMarketingCheckin, isMarketingPolicy,
    formatMarketingCheckinReply, formatMarketingCheckoutReply,
    resolveMarketingCheckinDeadlines, formatMonthlyStatsBlock,
    isMarketingCheckoutEligible
} from '../domain/marketing-attendance-rules.js';
import { resolveCheckinShiftContext } from '../domain/checkin-role-display.js';
import { parseGpsCoordinates, formatLocationLineHtml } from '../domain/location-rules.js';

export function createSaveCheckin({
    checkinRepository, scheduleRepository, findEmployeeContext, isSystemAdmin,
    moment, fs, path, exec, bot, sendVideoToRoleGroup, sendPhotoToRoleGroup, uploadDir, syncSheets
}) {
    function decodeMediaFile(req) {
        if (req.file) {
            const originalUploadPath = req.file.path;
            const filename = req.file.filename;
            const ext = path.extname(filename).toLowerCase();
            const isImage = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.heic'].includes(ext);
            const isMp4 = ['.mp4', '.mov', '.m4v'].includes(ext);
            return {
                mediaUrl: `/mini-app/uploads/checkins/${filename}`,
                originalUploadPath,
                finalMp4Path: isMp4 || isImage ? originalUploadPath : originalUploadPath.replace(ext, '.mp4'),
                isMp4,
                isImage
            };
        }
        const { video_base64: mediaBase64, mime_type: mimeType = '', telegram_id: telegramId } = req.body;
        if (!mediaBase64?.includes(';base64,')) return null;

        const buffer = Buffer.from(mediaBase64.split(';base64,')[1], 'base64');
        const mimeLower = mimeType.toLowerCase();
        const isImage = mimeLower.startsWith('image/') || !mimeLower.includes('video');
        const isMp4 = !isImage && (mimeLower.includes('mp4') || mimeLower.includes('quicktime') || mimeLower.includes('mov'));
        const ext = isImage ? (mimeLower.includes('png') ? 'png' : 'jpg') : (isMp4 ? 'mp4' : 'webm');

        const filename = `checkin_${telegramId}_${Date.now()}.${ext}`;
        const originalUploadPath = path.join(uploadDir, filename);
        fs.mkdirSync(uploadDir, { recursive: true });
        fs.writeFileSync(originalUploadPath, buffer);

        return {
            mediaUrl: `/mini-app/uploads/checkins/${filename}`,
            originalUploadPath,
            finalMp4Path: isMp4 || isImage ? originalUploadPath : originalUploadPath.replace(`.${ext}`, '.mp4'),
            isMp4,
            isImage
        };
    }

    async function convertAndSendMedia({
        originalUploadPath, finalMp4Path, isMp4, isImage, telegramGroupId, user,
        isCheckout = false, isMarketing = false, evaluation = null, monthlyStats = null, monthStr = '', location = null
    }) {
        if (!telegramGroupId || !originalUploadPath) return;

        const timestampStr = moment().utcOffset(7).format('HH:mm - DD/MM/YYYY');
        const mediaLabel = isImage ? 'ảnh' : 'video';
        const statsBlock = monthlyStats ? formatMonthlyStatsBlock(monthlyStats, monthStr) : '';
        const locLine = formatLocationLineHtml(location);
        const caption = isCheckout
            ? (isMarketing ? formatMarketingCheckoutReply({ fullName: user.full_name, role: user.role, timeStr: timestampStr, location })
                : `<b>BÁO CÁO CHECK-OUT</b>\n<b>Nhân viên:</b> ${user.full_name} (${user.role || 'Nhân viên'})\n<b>Giờ ra:</b> ${timestampStr}\n<b>Loại:</b> ${mediaLabel}${locLine}`)
            : (isMarketing && evaluation ? formatMarketingCheckinReply({ fullName: user.full_name, role: user.role, timeStr: timestampStr, evaluation, monthlyStats, monthStr, location })
                : `<b>BÁO CÁO ĐIỂM DANH</b>\n<b>Nhân viên:</b> ${user.full_name} (${user.role || 'Nhân viên'})\n<b>Giờ vào:</b> ${timestampStr}${locLine}${statsBlock}`);

        try {
            if (isImage) {
                if (typeof sendPhotoToRoleGroup === 'function') {
                    await sendPhotoToRoleGroup(bot, telegramGroupId, 'timekeep', { source: originalUploadPath }, { caption, parse_mode: 'HTML' }, isCheckout ? 'checkout_photo' : 'checkin_photo');
                } else if (bot?.telegram?.sendPhoto) {
                    await bot.telegram.sendPhoto(telegramGroupId, { source: originalUploadPath }, { caption, parse_mode: 'HTML' });
                }
                return;
            }

            if (!isMp4) {
                await new Promise((resolve, reject) => {
                    exec(`ffmpeg -y -i "${originalUploadPath}" -c:v libx264 -preset fast -crf 28 "${finalMp4Path}"`, error => {
                        if (error) reject(error); else resolve();
                    });
                });
            }
            if (typeof sendVideoToRoleGroup === 'function') {
                await sendVideoToRoleGroup(bot, telegramGroupId, 'timekeep', { source: finalMp4Path }, { caption, parse_mode: 'HTML' }, isCheckout ? 'checkout_video' : 'checkin_video');
            } else if (bot?.telegram?.sendVideo) {
                await bot.telegram.sendVideo(telegramGroupId, { source: finalMp4Path }, { caption, parse_mode: 'HTML' });
            }
        } catch (err) {
            console.error('[Send Checkin/Checkout Media Error]:', err);
        }
    }

    async function saveCheckin(req) {
        const { chat_id: chatId } = req.body;
        const telegramId = req.verifiedTelegramId || req.body.telegram_id;
        if (!telegramId) {
            return { ok: false, status: 400, message: 'Thiếu thông tin Telegram ID!' };
        }

        const user = await findEmployeeContext(telegramId, chatId);
        if (!user) {
            return { ok: false, status: 404, message: 'Nhân sự chưa đăng ký tài khoản! Vui lòng đăng ký trước.' };
        }

        const isAdmin = isSystemAdmin(telegramId) || user.role === 'admin';

        let groupId = user.group_id;
        let telegramGroupId = chatId;
        if (chatId) {
            const group = await scheduleRepository.findGroupByTelegramGroupId(chatId);
            if (group) {
                if (group.bot_role && group.bot_role !== 'timekeep' && !isAdmin) {
                    return { ok: false, status: 403, message: 'Nhóm này không được cấu hình chức năng chấm công!' };
                }
                groupId = group.id;
            } else if (!isAdmin) {
                return { ok: false, status: 404, message: 'Nhóm Telegram này chưa được đăng ký trong hệ thống!' };
            }
        } else {
            telegramGroupId = await scheduleRepository.findTelegramGroupId(groupId);
        }

        const media = decodeMediaFile(req);
        if (!media) return { ok: false, status: 400, message: 'Thiếu dữ liệu ảnh hoặc video tải lên!' };
        const gps = parseGpsCoordinates(req.body?.latitude, req.body?.longitude, req.body?.location_accuracy);
        if (!gps.valid) return { ok: false, status: 400, message: 'Bắt buộc bật định vị GPS (Google Maps) để Check-in / Check-out!' };

        const currentDate = moment().utcOffset(7).format('YYYY-MM-DD');
        const nowFormatted = moment().utcOffset(7).format('YYYY-MM-DD HH:mm:ss');
        const currentTimeStr = moment().utcOffset(7).format('HH:mm:ss');

        let existingCheckin = null;
        if (typeof checkinRepository.findCheckInOfDay === 'function') {
            existingCheckin = await checkinRepository.findCheckInOfDay({ userId: user.id, date: currentDate });
        }

        let policyInfo = null;
        if (typeof checkinRepository.findGroupPolicy === 'function' && (telegramGroupId || groupId)) {
            policyInfo = await checkinRepository.findGroupPolicy(telegramGroupId || groupId);
        }
        const isMarketing = policyInfo && isMarketingPolicy(policyInfo.attendance_policy);
        const effectiveDate = policyInfo?.effective_start_date || '2026-09-25';

        const userSchedule = typeof checkinRepository.findUserScheduleOfDay === 'function'
            ? await checkinRepository.findUserScheduleOfDay(user.id, currentDate)
            : (await scheduleRepository?.findSchedulesInRange?.(user.id, currentDate, currentDate))?.[0] || null;
        let approvedLateLeave = null;
        if (typeof checkinRepository.findApprovedLateLeaveRequest === 'function') {
            approvedLateLeave = await checkinRepository.findApprovedLateLeaveRequest(user.id, currentDate);
        }
        const { isHalfDayAm, isHalfDayPm, isCa2, isCa917, approvedMinutes, roleDisplay } = resolveCheckinShiftContext({
            user, userSchedule, currentTimeStr, isSunday: moment().utcOffset(7).day() === 0, defaultRole: 'Nhân viên', approvedLateLeave
        });

        const explicitMode = String(req.body?.mode || req.body?.action || '').trim().toLowerCase();
        const shouldHandleCheckout = explicitMode === 'checkout'
            || (explicitMode !== 'checkin' && Boolean(existingCheckin && existingCheckin.check_in_time));

        // Luồng CHECK-OUT độc lập (hỗ trợ cả trường hợp chưa check-in trước đó)
        if (shouldHandleCheckout) {
            const checkinUserId = existingCheckin?.user_id || user.id;
            const checkoutMin = isHalfDayAm
                ? '12:00:00'
                : (isCa917 ? '17:00:00' : (policyInfo?.checkout_min_time || '18:30:00'));
            const checkoutMinDisplay = checkoutMin.slice(0, 5);

            if (isMarketing && !isMarketingCheckoutEligible(currentTimeStr, checkoutMin)) {
                const checkedInPrefix = existingCheckin?.check_in_time
                    ? `Bạn đã điểm danh vào ca lúc ${moment(existingCheckin.check_in_time).utcOffset(7).format('HH:mm')}. `
                    : '';
                return {
                    ok: false,
                    status: 400,
                    message: `${checkedInPrefix}Chưa đến giờ kết thúc ca làm việc (sau ${checkoutMinDisplay})! Vui lòng thực hiện check-out sau ${checkoutMinDisplay}.`
                };
            }

            if (typeof checkinRepository.recordCheckOut === 'function') {
                await checkinRepository.recordCheckOut({
                    groupId: existingCheckin?.group_id || groupId,
                    userId: checkinUserId, date: currentDate, checkoutTime: nowFormatted,
                    mediaFileId: media.mediaUrl, checkoutStatus: 'HOAN_THANH', penaltyAmount: 0,
                    latitude: gps.latitude, longitude: gps.longitude, googleMapsUrl: gps.googleMapsUrl
                });
            }
            if (typeof checkinRepository.clearCheckoutPenalty === 'function') {
                await checkinRepository.clearCheckoutPenalty({ userId: checkinUserId, date: currentDate });
            }
            if (typeof syncSheets === 'function') {
                syncSheets().catch(e => console.error('Sheet sync error in checkout:', e));
            }

            return {
                ok: true, isCheckout: true, message: 'Check-out thành công!', googleMapsUrl: gps.googleMapsUrl,
                runBackgroundTask: () => convertAndSendMedia({
                    ...media, telegramGroupId, user: { ...user, role: roleDisplay }, isCheckout: true, isMarketing, location: gps
                })
            };
        }

        // Lần đầu trong ngày => Ghi nhận CHECK-IN (Bắt buộc gửi video, không nhận ảnh)
        if (media.isImage) {
            return {
                ok: false, status: 400,
                message: 'Điểm danh Check-in bắt buộc phải gửi video, không nhận ảnh! Vui lòng quay video để thực hiện check-in.'
            };
        }

        let workCredit = 1.0;
        let penaltyAmount = 0;
        let evalRes = null;

        if (isMarketing) {
            const isSunday = moment().utcOffset(7).day() === 0;
            const { deadline, lateCutoff, shiftStartTime, defaultWorkCredit } = resolveMarketingCheckinDeadlines({
                policyInfo, telegramGroupId, isSunday, isCa2, isCa917, isHalfDayPm, shiftType: userSchedule?.shift_type, approvedLateLeave, approvedMinutes
            });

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

            workCredit = evalRes.workCredit;
            penaltyAmount = evalRes.penalty;

            await checkinRepository.insertCheckIn({
                groupId, userId: user.id, date: currentDate, checkInTime: nowFormatted,
                videoUrl: media.mediaUrl, workCredit, checkinPenaltyAmount: penaltyAmount,
                latitude: gps.latitude, longitude: gps.longitude, googleMapsUrl: gps.googleMapsUrl
            });

            if (penaltyAmount > 0 && typeof checkinRepository.insertLatePenalty === 'function') {
                const shiftStartMoment = moment(`${currentDate} ${shiftStartTime}`, 'YYYY-MM-DD HH:mm:ss');
                const lateMinutes = Math.max(0, moment().utcOffset(7).diff(shiftStartMoment, 'minutes'));
                await checkinRepository.insertLatePenalty({ groupId, userId: user.id, date: currentDate, lateMinutes, amount: penaltyAmount, reason: evalRes.reason });
            }
        } else {
            await checkinRepository.insertCheckIn({
                groupId, userId: user.id, date: currentDate, checkInTime: nowFormatted, videoUrl: media.mediaUrl,
                workCredit: 1.0, checkinPenaltyAmount: 0, latitude: gps.latitude, longitude: gps.longitude, googleMapsUrl: gps.googleMapsUrl
            });
        }
        if (typeof syncSheets === 'function') syncSheets().catch(e => console.error('Sheet sync error in checkin:', e));
        let monthlyStats = null;
        if (typeof checkinRepository.getMonthlyAttendancePenaltyStats === 'function') {
            try { monthlyStats = await checkinRepository.getMonthlyAttendancePenaltyStats({ userId: user.id, groupId, date: currentDate }); } catch (err) { console.error('[Monthly Stats Error]:', err?.message || err); }
        }
        const responseMessage = (isMarketing && evalRes)
            ? (evalRes.isLate ? `Ghi nhận Check-in: Đi muộn (${evalRes.reason})` : 'Điểm danh (Check-in) đúng giờ thành công!')
            : 'Điểm danh (Check-in) thành công!';
        const monthStr = moment(currentDate).format('MM/YYYY');
        return {
            ok: true, isCheckout: false, message: responseMessage, googleMapsUrl: gps.googleMapsUrl,
            runBackgroundTask: () => convertAndSendMedia({ ...media, telegramGroupId, user: { ...user, role: roleDisplay }, isCheckout: false, isMarketing, evaluation: evalRes, monthlyStats, monthStr, location: gps })
        };
    }

    return { saveCheckin };
}
