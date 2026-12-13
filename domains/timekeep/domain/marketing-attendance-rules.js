/**
 * Quy tắc chấm công riêng cho Team Marketing (áp dụng từ 24/09/2026).
 * Thuần - không express, pg, telegraf.
 */
import { isCa917Shift } from './employee-special-policies.js';
import { formatLocationLineHtml } from './location-rules.js';

export const MARKETING_CHECKIN_DEADLINE = '08:30:00';
export const MARKETING_CHECKIN_GRACE_MINUTES = 5;
export const MARKETING_LATE_HALF_DAY_DEADLINE = '09:30:00';
export const MARKETING_SUNDAY_CHECKIN_DEADLINE = '09:00:00';
export const MARKETING_SUNDAY_LATE_HALF_DAY_DEADLINE = '10:00:00';
export const MARKETING_CHECKOUT_MIN_TIME = '18:30:00';

export const MARKETING_PENALTIES = Object.freeze({
    CHECKIN_VIOLATION: 50000,
    MISSED_CHECKOUT: 20000
});

export const ATTENDANCE_POLICIES = Object.freeze({
    CLINIC: 'CLINIC',
    MARKETING: 'MARKETING'
});

export function isMarketingPolicy(policy) {
    return String(policy || '').toUpperCase() === ATTENDANCE_POLICIES.MARKETING;
}

/**
 * Đánh giá lượt check-in của nhân viên Marketing dựa trên giờ gửi video (HH:mm:ss).
 *
 * 1. Trước hoặc đúng deadline (mặc định 08:30) -> Đúng giờ, công 1.0, phạt 0đ.
 * 2. Từ deadline đến lateCutoff (mặc định 09:30) -> Muộn, phạt 50.000đ (hoặc cấu hình), công 1.0.
 * 3. Sau lateCutoff (muộn > 60 phút) -> Muộn, phạt tiền & trừ 1/2 ngày công (công 0.5).
 */
export function evaluateMarketingCheckin(timeStr, options = {}) {
    const penaltyAmount = options.penalty !== undefined ? Number(options.penalty) : MARKETING_PENALTIES.CHECKIN_VIOLATION;
    const deadline = options.deadline ? (options.deadline.length === 5 ? `${options.deadline}:00` : options.deadline) : MARKETING_CHECKIN_DEADLINE;
    const lateCutoff = options.lateCutoff ? (options.lateCutoff.length === 5 ? `${options.lateCutoff}:00` : options.lateCutoff) : MARKETING_LATE_HALF_DAY_DEADLINE;
    const defaultWorkCredit = options.defaultWorkCredit !== undefined ? Number(options.defaultWorkCredit) : 1.0;
    const isHalfDayPm = Boolean(options.isHalfDayPm);
    const isHalfDayAm = Boolean(options.isHalfDayAm);
    const isHalfDay = isHalfDayPm || isHalfDayAm || Boolean(options.isHalfDay);

    if (!timeStr) {
        return {
            isLate: true,
            penalty: penaltyAmount,
            workCredit: 0.0,
            status: 'KHONG_CHECKIN',
            reason: `Không check-in (Phạt ${penaltyAmount.toLocaleString('vi-VN')}đ)`
        };
    }

    const cleanTime = String(timeStr).trim().slice(0, 8);

    if (cleanTime <= deadline) {
        return {
            isLate: false,
            penalty: 0,
            workCredit: defaultWorkCredit,
            isHalfDay,
            isHalfDayPm,
            isHalfDayAm,
            status: 'DUNG_GIO',
            reason: 'Check-in đúng giờ'
        };
    }

    if (cleanTime <= lateCutoff) {
        return {
            isLate: true,
            penalty: penaltyAmount,
            workCredit: defaultWorkCredit,
            isHalfDay,
            isHalfDayPm,
            isHalfDayAm,
            status: 'MUON_DUOI_60P',
            reason: `Check-in sau ${deadline.slice(0, 5)} (Phạt ${penaltyAmount.toLocaleString('vi-VN')}đ)`
        };
    }

    return {
        isLate: true,
        penalty: penaltyAmount,
        workCredit: Math.max(0, defaultWorkCredit - 0.5),
        isHalfDay,
        isHalfDayPm,
        isHalfDayAm,
        status: 'MUON_TREN_60P',
        reason: `Đi muộn quá 60 phút - sau ${lateCutoff.slice(0, 5)} (Phạt ${penaltyAmount.toLocaleString('vi-VN')}đ & Trừ 1/2 ngày công)`
    };
}

/**
 * Kiểm tra xem thời điểm gửi có đủ điều kiện check-out (sau checkout_min_time, mặc định 18:30).
 */
export function isMarketingCheckoutEligible(timeStr, minTime = MARKETING_CHECKOUT_MIN_TIME) {
    if (!timeStr) return false;
    const cleanTime = String(timeStr).trim().slice(0, 8);
    const cleanMin = String(minTime).trim().slice(0, 8);
    return cleanTime >= cleanMin;
}

/**
 * Nhận diện từ khoá / tín hiệu check-out trong tin nhắn hoặc caption.
 */
export function isCheckoutTrigger(text) {
    if (!text || typeof text !== 'string') return false;
    const lower = text.toLowerCase();
    return lower.includes('#checkout') ||
        lower.includes('/checkout') ||
        /(?:^|\s)check[ -]*out(?=$|[\s.,!;:])/i.test(lower) &&
        !/(?:\?|bao nhiêu|mấy giây|tại sao|vì sao|sao lại|thế nào|ở đâu|được chưa|được không)/iu.test(lower);
}

/**
 * Định dạng khối thông tin thống kê số lần đi muộn và số lần phạt trong tháng.
 */
export function formatMonthlyStatsBlock(stats, monthStr = '') {
    if (!stats) return '';
    const lateCount = Number(stats.lateCount || 0);
    const penaltyCount = Number(stats.penaltyCount || 0);
    const totalPenalty = Number(stats.totalPenaltyAmount || 0);
    const totalPenaltyFormatted = totalPenalty.toLocaleString('vi-VN');
    const title = monthStr ? `<b>Thống kê tháng ${monthStr}:</b>` : `<b>Thống kê trong tháng:</b>`;
    return (
        `\n\n${title}\n` +
        `• Số lần đi muộn: <b>${lateCount} lần</b> | Số lần bị phạt: <b>${penaltyCount} lần</b> (Tổng phạt: ${totalPenaltyFormatted}đ)`
    );
}

/**
 * Soạn tin nhắn Telegram phản hồi check-in cho Marketing.
 */
export function formatMarketingCheckinReply({ fullName, role, timeStr, evaluation, monthlyStats = null, monthStr = '', location = null }) {
    const statsBlock = monthlyStats ? formatMonthlyStatsBlock(monthlyStats, monthStr) : '';
    const locationLine = formatLocationLineHtml(location);

    if (!evaluation.isLate) {
        const creditDisplay = evaluation.workCredit !== undefined && Number(evaluation.workCredit) === 0.5 ? 'Công 0.5' : 'Công 1.0';
        const statusText = evaluation.reason && (evaluation.reason.includes('đơn xin') || evaluation.reason.includes('xin đi muộn'))
            ? `Đúng giờ (Có đơn xin đi muộn hợp lệ, ${creditDisplay})`
            : `Đúng giờ (${creditDisplay})`;
        return (
            `<b>CHECK-IN HỢP LỆ – MARKETING</b>\n` +
            `<b>Nhân viên:</b> ${fullName} (${role || 'Marketing'})\n` +
            `<b>Giờ vào:</b> ${timeStr}\n` +
            `<b>Trạng thái:</b> ${statusText}${locationLine}${statsBlock}`
        );
    }

    const penaltyFormatted = Number(evaluation.penalty || 0).toLocaleString('vi-VN');
    let creditText;
    if (evaluation.workCredit === 0 || evaluation.workCredit === 0.0) {
        creditText = 'Trừ 1/2 ngày công (còn 0 công)';
    } else if (evaluation.workCredit === 0.5) {
        creditText = (evaluation.isHalfDay || evaluation.isHalfDayPm || evaluation.isHalfDayAm) ? 'Tính đủ 0.5 công' : 'Trừ 1/2 ngày công (còn 0.5 công)';
    } else {
        creditText = 'Tính đủ 1.0 công';
    }

    return (
        `<b>GHI NHẬN ĐI MUỘN – MARKETING</b>\n` +
        `<b>Nhân viên:</b> ${fullName} (${role || 'Marketing'})\n` +
        `<b>Giờ vào:</b> ${timeStr}\n` +
        `<b>Chi tiết:</b> ${evaluation.reason}\n` +
        `<b>Phạt:</b> <b>${penaltyFormatted}đ</b> | <b>Công:</b> ${creditText}${locationLine}${statsBlock}`
    );
}

/**
 * Soạn tin nhắn Telegram phản hồi check-out thành công cho Marketing.
 */
export function formatMarketingCheckoutReply({ fullName, role, timeStr, location = null }) {
    const locationLine = formatLocationLineHtml(location);
    return (
        `<b>CHECK-OUT THÀNH CÔNG – MARKETING</b>\n` +
        `<b>Nhân viên:</b> ${fullName} (${role || 'Marketing'})\n` +
        `<b>Giờ ra:</b> ${timeStr}\n` +
        `<b>Trạng thái:</b> Đã hoàn thành${locationLine}`
    );
}

/**
 * Soạn tin nhắn thông báo phạt những nhân sự quên check-out cuối ngày.
 */
export function formatMissedCheckoutNotification({ dateFormatted, employees, penaltyPerEmployee = MARKETING_PENALTIES.MISSED_CHECKOUT }) {
    const penaltyFormatted = Number(penaltyPerEmployee).toLocaleString('vi-VN');
    const names = employees.map(e => `• ${e.fullName} — phạt ${penaltyFormatted}đ (Quên check-out)`).join('\n');
    const total = employees.length * penaltyPerEmployee;
    return (
        `<b>THÔNG BÁO QUÊN CHECK-OUT – MARKETING</b>\n\n` +
        `Ngày <b>${dateFormatted}</b>, các nhân sự sau có check-in nhưng chưa check-out:\n\n` +
        `${names}\n\n` +
        `Tổng tiền phạt: <b>${total.toLocaleString('vi-VN')}đ</b>\n` +
        `<i>Quy định: Quên check-out phạt ${penaltyFormatted}đ/lần.</i>`
    );
}

function timeToMinutes(timeStr) {
    if (!timeStr) return 0;
    const parts = timeStr.split(':');
    return parseInt(parts[0], 10) * 60 + parseInt(parts[1] || '0', 10);
}

function minutesToTime(totalMinutes) {
    const h = Math.floor(totalMinutes / 60) % 24;
    const m = totalMinutes % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`;
}

/**
 * Tính toán mốc deadline, lateCutoff và shiftStartTime cho Marketing check-in:
 * - Có đơn xin đi muộn (approvedLateLeave): chỉ cộng approvedMinutes, không cộng thêm 5 phút ân hạn.
 * - Không có đơn xin đi muộn: cộng thêm 5 phút ân hạn vào deadline (8h30 -> 8h35),
 *   nhưng shiftStartTime giữ nguyên mốc ca (8h30) để tính phạt nếu check-in muộn quá 8h35.
 */
export function resolveMarketingCheckinDeadlines({
    policyInfo,
    telegramGroupId,
    isSunday = false,
    isCa2 = false,
    isCa917 = false,
    isHalfDayPm = false,
    shiftType = null,
    approvedLateLeave = null,
    approvedMinutes = 0
}) {
    const isSpecialHalfDayPm = isHalfDayPm || shiftType === 'HALF_DAY_PM_WORK';
    const isSpecialHalfDayAm = shiftType === 'HALF_DAY_AM_WORK';
    const hasSundaySpecial = isSunday && (Boolean(policyInfo?.marketing_sunday_checkin_deadline) || String(telegramGroupId) === '-5470063387');
    let baseDeadline;
    let lateCutoff;
    let defaultWorkCredit = 1.0;
    const isSpecialCa917 = isCa917 || isCa917Shift(shiftType);
    if (isSpecialHalfDayPm) {
        baseDeadline = '13:30:00';
        lateCutoff = '14:30:00';
        defaultWorkCredit = 0.5;
    } else if (isSpecialHalfDayAm) {
        baseDeadline = hasSundaySpecial
            ? (policyInfo?.marketing_sunday_checkin_deadline || '09:00:00')
            : (policyInfo?.marketing_checkin_deadline || '08:30:00');
        lateCutoff = hasSundaySpecial
            ? (policyInfo?.marketing_sunday_late_cutoff || '10:00:00')
            : (policyInfo?.marketing_late_cutoff || '09:30:00');
        defaultWorkCredit = 0.5;
    } else if (isSpecialCa917) {
        baseDeadline = '09:00:00';
        lateCutoff = '10:00:00';
    } else if (isCa2) {
        baseDeadline = '09:30:00';
        lateCutoff = '10:30:00';
    } else {
        baseDeadline = hasSundaySpecial
            ? (policyInfo?.marketing_sunday_checkin_deadline || '09:00:00')
            : (policyInfo?.marketing_checkin_deadline || '08:30:00');
        lateCutoff = hasSundaySpecial
            ? (policyInfo?.marketing_sunday_late_cutoff || '10:00:00')
            : (policyInfo?.marketing_late_cutoff || '09:30:00');
    }

    const graceMinutes = policyInfo?.marketing_checkin_grace_minutes !== undefined
        ? Number(policyInfo.marketing_checkin_grace_minutes)
        : MARKETING_CHECKIN_GRACE_MINUTES;

    let deadline = baseDeadline;
    let shiftStartTime = baseDeadline;

    if (approvedLateLeave) {
        if (approvedMinutes > 0) {
            const baseMin = timeToMinutes(baseDeadline);
            shiftStartTime = minutesToTime(baseMin + approvedMinutes);
            deadline = shiftStartTime;
            lateCutoff = minutesToTime(baseMin + approvedMinutes + 60);
        }
    } else if (graceMinutes > 0) {
        const baseMin = timeToMinutes(baseDeadline);
        deadline = minutesToTime(baseMin + graceMinutes);
    }

    return {
        deadline, lateCutoff, shiftStartTime, baseDeadline, defaultWorkCredit,
        isHalfDayPm: isSpecialHalfDayPm, isHalfDayAm: isSpecialHalfDayAm,
        isHalfDay: isSpecialHalfDayPm || isSpecialHalfDayAm
    };
}

export { isCa917Shift } from './employee-special-policies.js';
