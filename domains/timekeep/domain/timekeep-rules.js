/**
 * Quy tắc của chấm công — thuần, không pg/express/telegraf.
 */

/** Bốn ca trực cơ bản và ca trực nửa ngày. Giá trị này đi thẳng vào cột tk_schedules.shift_type. */
export const SHIFT_TYPES = ['CA_SANG', 'CA_CHIEU', 'FULL_DAY', 'HALF_DAY_AM_WORK', 'HALF_DAY_PM_WORK', 'OFF'];

export const isValidShift = shiftType => SHIFT_TYPES.includes(shiftType);

/** Chỉ Quản lý (hoặc Admin hệ thống) được mở/đóng đăng ký lịch tuần. */
export const SCHEDULE_TOGGLE_ROLES = ['Quản lý', 'Quản lý kho'];

/**
 * Chức vụ được phép TỰ chọn khi đăng ký tài khoản qua Mini App — khớp đúng
 * danh sách hiển thị trong register.html. "Admin" và "Kế toán" CỐ Ý không có
 * mặt ở đây: hai nhãn này mở khóa quyền thật (vd MANAGE_PRICING qua
 * hasPricingAccess) nên chỉ được gán tay trong Web Admin, không bao giờ qua
 * đường tự đăng ký — nếu không sẽ bị vượt phân quyền chỉ bằng một request
 * giả mạo trực tiếp tới API (dropdown trên form chỉ chặn được ở giao diện,
 * không chặn được ai đó tự gửi request tay).
 */
export const SELF_REGISTER_ROLES = [
    'Quản lý',
    'Quản lý kho',
    'Kế toán',
    'Telesale',
    'Sales',
    'Nhân viên thị trường',
    'Kỹ thuật viên',
    'Chăm sóc khách hàng',
    'Marketing',
    'Bộ phận khác'
];

/** Các tên vai trò quản trị hệ thống bị chặn tuyệt đối khỏi danh sách tự đăng ký. */
export const RESERVED_SELF_REGISTER_ROLES = [
    'admin',
    'super admin',
    'super_admin',
    'superadmin',
    'quản trị viên'
];

export function isReservedSelfRegisterRole(name) {
    const normalized = String(name || '').trim().toLocaleLowerCase('vi');
    return RESERVED_SELF_REGISTER_ROLES.includes(normalized);
}

export class TimekeepError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.name = 'TimekeepError';
        this.status = status;
    }
}

/**
 * Mã nhân viên tự sinh khi Admin chưa tạo sẵn hồ sơ.
 * Lấy 4 chữ số cuối của mốc thời gian để hai người đăng ký cùng lúc không trùng mã.
 */
export function buildEmployeeCode(telegramId, now = Date.now()) {
    return `EMP-${telegramId}-${String(now).slice(-4)}`;
}

/** Ba trường bắt buộc khi đăng ký; thiếu nhóm thì không biết xếp vào đâu. */
export function checkRegistrationInput({ telegramId, fullName, role, telegramGroupId, allowedRoles = SELF_REGISTER_ROLES }) {
    if (!telegramId || !fullName || !role) {
        return { ok: false, message: 'Thiếu thông tin đăng ký bắt buộc!' };
    }
    const validRoles = Array.isArray(allowedRoles) && allowedRoles.length > 0 ? allowedRoles : SELF_REGISTER_ROLES;
    if (isReservedSelfRegisterRole(role) || !validRoles.includes(role)) {
        return { ok: false, message: 'Chức vụ không hợp lệ. Vui lòng chọn lại từ danh sách.' };
    }
    if (!telegramGroupId) {
        return {
            ok: false,
            message: 'Vui lòng mở Mini App từ liên kết Đăng ký trong nhóm làm việc của bạn để xác định nhóm trực thuộc!'
        };
    }
    return { ok: true };
}

/**
 * Admin dán cả đường dẫn Google Sheet thay vì mã. Cắt lấy mã trong đường dẫn;
 * không phải đường dẫn thì coi như người ta đã dán đúng mã.
 */
export function extractSheetId(input) {
    if (!input) return null;
    const match = String(input).match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    return match ? match[1] : String(input).trim();
}

/**
 * Trạng thái chấm công của một nhân sự trong ngày.
 * Thứ tự xét là cố ý: chưa có lịch → nghỉ → chưa check-in → đi muộn → đúng giờ.
 */
export function attendanceStatus({ hasSchedule, shiftType, hasCheckIn, lateMinutes }) {
    if (!hasSchedule) return 'NO_SCHEDULE';
    if (shiftType === 'OFF') return 'OFF';
    if (!hasCheckIn) return 'NOT_CHECKED_IN';
    return lateMinutes > 0 ? 'LATE' : 'ON_TIME';
}

/** Giờ check-in hiển thị dạng HH:mm theo giờ Việt Nam. */
export function formatCheckInTime(value) {
    if (!value) return null;
    return new Date(new Date(value).getTime() + 7 * 60 * 60 * 1000).toISOString().slice(11, 16);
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
    const title = monthStr ? `📊 <b>Thống kê tháng ${monthStr}:</b>` : `📊 <b>Thống kê trong tháng:</b>`;
    return (
        `\n\n${title}\n` +
        `• Số lần đi muộn: <b>${lateCount} lần</b>\n` +
        `• Số lần bị phạt: <b>${penaltyCount} lần</b> <i>(Tổng phạt: ${totalPenaltyFormatted}đ)</i>`
    );
}
