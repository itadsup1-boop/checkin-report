/**
 * Dữ liệu cho Mini App "Đăng ký lịch tuần": lịch tuần này/tuần sau của nhân
 * viên, lịch cả nhóm để đối chiếu, và danh sách nhân sự (chỉ khi Admin xem hộ).
 */

import { getMonthDateRange, checkLateRequestMonthlyQuota } from '../domain/leave-request-rules.js';

export function createGetScheduleView({ repository, checkinRepository, findEmployeeContext, isSystemAdmin, moment }) {
    async function getScheduleView({ telegramId, chatId, targetUserId, action = '' }) {
        if (!telegramId) {
            return { ok: false, status: 400, message: 'Thiếu telegram_id!' };
        }

        const user = await findEmployeeContext(telegramId, chatId);
        if (!user) {
            return { ok: false, status: 404, message: 'Nhân sự chưa đăng ký tài khoản! Vui lòng đăng ký trước.' };
        }

        const isAdmin = isSystemAdmin(telegramId) || user.role === 'admin';
        user.is_admin = isAdmin;

        let scheduleRegistrationOpen = true;
        let matchedGroupId = user.resolved_group_id || user.group_id;
        if (chatId) {
            const group = await repository.findGroupByTelegramGroupId(chatId);
            if (group) {
                scheduleRegistrationOpen = group.schedule_registration_open;
                if (group.bot_role && group.bot_role !== 'timekeep' && !isAdmin) {
                    return { ok: false, status: 403, message: 'Nhóm này không được cấu hình chức năng chấm công!' };
                }
                const belongsToGroup = user.group_id === group.id || user.resolved_group_id === group.id;
                if (!isAdmin && action !== 'checkin' && !belongsToGroup) {
                    return { ok: false, status: 404, message: 'Nhân sự chưa đăng ký tài khoản trong nhóm này!' };
                }
                matchedGroupId = group.id;
            } else if (!isAdmin) {
                return { ok: false, status: 404, message: 'Nhóm Telegram này chưa được đăng ký trong hệ thống!' };
            }
        } else if (user.group_id) {
            scheduleRegistrationOpen = await repository.findGroupRegistrationFlag(user.group_id);
        }
        user.schedule_registration_open = scheduleRegistrationOpen;

        let targetUser = user;
        if (targetUserId && targetUserId !== String(user.id) && isAdmin) {
            const fetchedTarget = await repository.findEmployeeById(targetUserId);
            if (fetchedTarget) {
                if (fetchedTarget.group_id !== user.group_id && fetchedTarget.group_id !== matchedGroupId) {
                    return { ok: false, status: 403, message: 'Không thể xem lịch của nhân viên thuộc nhóm khác!' };
                }
                targetUser = fetchedTarget;
            }
        }

        const groupId = matchedGroupId;

        // Tuần ISO: Thứ 2 -> Chủ nhật. Khoá lúc 23:00 Chủ nhật của tuần trước.
        const startOfCurrentWeek = moment().startOf('isoWeek');
        const startOfNextWeek = moment().add(1, 'week').startOf('isoWeek');

        const currentWeekDays = Array.from({ length: 7 }, (_, i) => moment(startOfCurrentWeek).add(i, 'days').format('YYYY-MM-DD'));
        const nextWeekDays = Array.from({ length: 7 }, (_, i) => moment(startOfNextWeek).add(i, 'days').format('YYYY-MM-DD'));

        const currentWeekThreshold = moment(startOfCurrentWeek).subtract(1, 'days').hours(23).minutes(0).seconds(0);
        const nextWeekThreshold = moment(startOfNextWeek).subtract(1, 'days').hours(23).minutes(0).seconds(0);

        const isCurrentWeekLocked = !isAdmin && moment().isSameOrAfter(currentWeekThreshold) && (scheduleRegistrationOpen === false);
        const isNextWeekLocked = !isAdmin && moment().isSameOrAfter(nextWeekThreshold) && (scheduleRegistrationOpen === false);

        const mySchedules = await repository.findSchedulesInRange(targetUser.id, currentWeekDays[0], nextWeekDays[6]);
        const groupSchedules = await repository.findGroupSchedulesInRange(groupId, currentWeekDays[0], nextWeekDays[6]);
        const groupUsers = isAdmin ? await repository.findGroupEmployees(groupId) : [];

        const todayStr = moment().utcOffset(7).format('YYYY-MM-DD');
        const { startOfMonth, endOfMonth, monthStr } = getMonthDateRange(todayStr);
        let monthlyLateApprovedCount = 0;
        if (typeof repository.countApprovedLateRequestsInMonth === 'function') {
            monthlyLateApprovedCount = await repository.countApprovedLateRequestsInMonth(targetUser.id, startOfMonth, endOfMonth);
        }
        const monthlyLateQuota = checkLateRequestMonthlyQuota({ approvedCount: monthlyLateApprovedCount });
        monthlyLateQuota.month_str = monthStr;

        let hasCheckinToday = false;
        let existingCheckin = null;
        if (typeof checkinRepository?.findCheckInOfDay === 'function') {
            existingCheckin = await checkinRepository.findCheckInOfDay({ userId: targetUser.id, date: todayStr });
            hasCheckinToday = Boolean(existingCheckin && existingCheckin.check_in_time);
        }

        return {
            ok: true,
            data: {
                user, target_user: targetUser, is_admin: isAdmin,
                schedule_registration_open: scheduleRegistrationOpen,
                currentWeekDays, nextWeekDays,
                is_current_week_locked: isCurrentWeekLocked, is_next_week_locked: isNextWeekLocked,
                mySchedules, groupSchedules, groupUsers,
                monthly_late_quota: monthlyLateQuota,
                has_checkin_today: hasCheckinToday,
                existing_checkin: existingCheckin ? {
                    check_in_time: existingCheckin.check_in_time,
                    checkout_time: existingCheckin.checkout_time
                } : null
            }
        };
    }

    return { getScheduleView };
}
