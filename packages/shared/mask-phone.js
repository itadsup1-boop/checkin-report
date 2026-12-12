/**
 * Bảo mật số điện thoại khách hàng toàn hệ thống:
 * - Khi nhập mới: bắt buộc nhập đủ 9–11 chữ số để lưu gốc vào DB.
 * - Khi hiển thị trên Telegram / Mini App / Web Admin (chưa có quyền View All):
 *   chỉ hiển thị 5 số cuối dạng `*****12345`.
 * - Chỉ Super Admin hoặc tài khoản được cấp quyền `customer-phone-view-all`
 *   mới xem được toàn bộ SĐT và xuất file Excel full thông tin khách hàng.
 */

export function maskCustomerPhone(phone) {
    const raw = String(phone ?? '').trim();
    if (!raw) return '—';
    if (raw.includes('*')) return raw;
    const digits = raw.replace(/\D/g, '');
    if (!digits) return raw;
    if (digits.length <= 5) return digits;
    return `*****${digits.slice(-5)}`;
}

export function isMaskedPhone(phone) {
    return String(phone ?? '').includes('*');
}

export function canViewFullCustomerPhone(admin) {
    if (!admin) return false;
    if (admin.isSuperAdmin || admin.role === 'SUPER_ADMIN') return true;
    const tabs = admin.allowedTabs || admin.allowed_tabs;
    return Array.isArray(tabs) && tabs.includes('customer-phone-view-all');
}
