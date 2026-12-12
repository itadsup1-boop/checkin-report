/**
 * Xác định thông tin ca làm việc (nửa ngày, Ca 2, Ca 9-17) và nhãn vai trò hiển
 * thị khi phản hồi check-in / check-out.
 */
export function resolveCheckinShiftContext({
    user,
    userSchedule,
    currentTimeStr,
    isSunday = false,
    defaultRole = 'Nhân viên',
    approvedLateLeave = null
}) {
    const shiftType = userSchedule?.shift_type;
    const isHalfDayAm = shiftType === 'HALF_DAY_AM_WORK';
    const isHalfDayPm = shiftType === 'HALF_DAY_PM_WORK' || (shiftType === 'CA_CHIEU' && currentTimeStr >= '12:00:00');
    const isCa2 = (shiftType === 'CA_2' || shiftType === 'CA_CHIEU') && !isHalfDayPm;
    const isCa917 = shiftType === 'CA_9_17' || (user?.id === 'dc286880-c850-4740-8db0-ee700db216e8' && !isSunday);

    const approvedMinutes = Number(approvedLateLeave?.late_minutes) || 0;
    const lateLeaveTag = approvedLateLeave ? (approvedMinutes > 0 ? ` (Xin muộn +${approvedMinutes}p)` : ' (Có đơn xin muộn)') : '';
    const baseRole = user?.role || defaultRole;
    let roleDisplay = `${baseRole}${lateLeaveTag}`;
    if (isHalfDayAm) roleDisplay = `${baseRole} (Nửa ngày sáng)${lateLeaveTag}`;
    else if (isHalfDayPm) roleDisplay = `${baseRole} (Ca chiều - 13:30)${lateLeaveTag}`;
    else if (isCa917) roleDisplay = `${user?.role || 'Telesale'} (Ca 09:00 - 17:00)${lateLeaveTag}`;
    else if (isCa2) roleDisplay = `${baseRole} (Ca 2 - 09:30)${lateLeaveTag}`;

    return { isHalfDayAm, isHalfDayPm, isCa2, isCa917, approvedMinutes, roleDisplay };
}

