import { resolveCheckinShiftContext } from '../domain/checkin-role-display.js';
import { isMarketingPolicy, resolveMarketingCheckinDeadlines } from '../domain/marketing-attendance-rules.js';

function minutes(time) {
    if (!/^\d\d:\d\d/.test(time)) return null;
    return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

export function describeTeamDay(row) {
    const { user_id, full_name, date, shift_type, arrival, departure } = row;
    const types = row.types || [];
    const rest = types.includes('FULL_DAY') ? 1 :
        (Number(types.includes('HALF_DAY_AM')) + Number(types.includes('HALF_DAY_PM'))) / 2;
    const day = { user_id, full_name, date, shift_type, arrival, departure, rest,
        leave: rest === 1 ? 'Cả ngày' : rest ? (types.includes('HALF_DAY_AM') ? 'Sáng' : 'Chiều') : '',
        requested: types.includes('LATE') ? Number(row.minutes || 0) : null,
        delta: null, earlyOut: 0 };
    if (!shift_type || shift_type === 'OFF' || rest === 1) return day;
    const isSunday = new Date(date).getUTCDay() === 0;
    const ctx = resolveCheckinShiftContext({ user: { id: user_id }, userSchedule: row,
        currentTimeStr: arrival ? arrival + ':00' : '', isSunday });
    const marketing = isMarketingPolicy(row.attendance_policy);
    const start = marketing ? resolveMarketingCheckinDeadlines({
        ...ctx, policyInfo: row, telegramGroupId: row.telegram_group_id, shiftType: shift_type, isSunday
    }).baseDeadline : ({
        CA_1: row.shift_1_time, CA_SANG: row.shift_1_time, FULL_DAY: row.shift_1_time,
        HALF_DAY_AM_WORK: row.shift_1_time, HALF_DAY_PM_WORK: '13:30', CA_9_17: '09:00',
        CA_2: row.shift_2_time, CA_CHIEU: row.shift_2_time
    })[shift_type];
    const end = ctx.isHalfDayAm ? '12:00' : ctx.isCa917 ? '17:00' :
        marketing ? row.checkout_min_time : start?.split('-')[1];
    if (arrival && minutes(start) !== null) day.delta = minutes(arrival) - minutes(start);
    if (departure && minutes(end) !== null) day.earlyOut = Math.max(0, minutes(end) - minutes(departure));
    return day;
}

/**
 * Số liệu cá nhân cho Mini App: lịch làm việc của cả nhóm 2 tuần (hiện tại +
 * kế tiếp), và số lượt đi muộn/tiền phạt của chính mình trong tháng.
 */
export function createGetPersonalStats({ attendanceRepository, scheduleRepository, findEmployeeContext, isSystemAdmin, moment }) {
    async function getPersonalStats({ telegramId, chatId, verified = false }) {
        if (!telegramId || !chatId) {
            return { ok: false, status: 400, message: 'Thiếu telegram_id hoặc chat_id' };
        }

        const group = await scheduleRepository.findGroupByTelegramGroupId(chatId);
        if (!group) {
            return { ok: false, status: 404, message: 'Không tìm thấy nhóm làm việc tương ứng' };
        }

        const user = await findEmployeeContext(telegramId, chatId);
        if (!user) {
            return { ok: false, status: 404, message: 'Tài khoản chưa được đăng ký trong hệ thống' };
        }

        const isAdmin = isSystemAdmin(telegramId) || user.role === 'admin';
        const belongsToGroup = user.group_id === group.id || user.resolved_group_id === group.id;
        if (!isAdmin && !belongsToGroup) {
            return { ok: false, status: 404, message: 'Tài khoản chưa được đăng ký trong nhóm này' };
        }

        // Tuần hiện tại + tuần kế tiếp theo giờ UTC+7.
        const now = new Date(Date.now() + 7 * 60 * 60 * 1000);
        const day = now.getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
        const diffToMonday = (day === 0) ? -6 : 1 - day;

        const currMonday = new Date(now);
        currMonday.setUTCDate(now.getUTCDate() + diffToMonday);
        const currSunday = new Date(currMonday);
        currSunday.setUTCDate(currMonday.getUTCDate() + 6);

        const nextMonday = new Date(currMonday);
        nextMonday.setUTCDate(currMonday.getUTCDate() + 7);
        const nextSunday = new Date(nextMonday);
        nextSunday.setUTCDate(nextMonday.getUTCDate() + 6);

        const currentWeekRange = { start: currMonday.toISOString().slice(0, 10), end: currSunday.toISOString().slice(0, 10) };
        const nextWeekRange = { start: nextMonday.toISOString().slice(0, 10), end: nextSunday.toISOString().slice(0, 10) };

        const schedules = await attendanceRepository.findGroupSchedulesForRange(group.id, currentWeekRange.start, nextWeekRange.end);

        const startOfMonthStr = moment().utcOffset(7).startOf('month').format('YYYY-MM-DD');
        const endOfMonthStr = moment().utcOffset(7).endOf('month').format('YYYY-MM-DD');
        const penalties = await attendanceRepository.findLatePenaltiesInRange(user.id, startOfMonthStr, endOfMonthStr);

        const canReview = verified && (isSystemAdmin(telegramId) ||
            (user.group_id === group.id && user.is_active !== false && ['admin', 'owner', 'Quản lý', 'Quản lý kho'].includes(user.role)));
        const teamWeek = canReview
            ? (await attendanceRepository.findTeamWeek(group.id, currentWeekRange.start, currentWeekRange.end)).map(describeTeamDay)
            : undefined;

        const totalLateCount = penalties.length;
        const totalPenaltyAmount = penalties.reduce((sum, p) => sum + parseInt(p.amount), 0);

        return {
            ok: true,
            data: {
                user, group_name: group.group_name,
                current_week: currentWeekRange, next_week: nextWeekRange,
                schedules, team_week: teamWeek,
                personal_stats: { total_late_count: totalLateCount, total_penalty_amount: totalPenaltyAmount, penalties }
            }
        };
    }

    return { getPersonalStats };
}
