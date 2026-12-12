/**
 * Cấu hình mặc định cho domain Báo Cáo Cơ Sở (bot_role = 'branch_report').
 * Admin có thể thêm, bớt, ẩn, sửa tên và sắp xếp lại trên Web Admin.
 */

export const VALID_FIELD_TYPES = ['integer', 'currency', 'text', 'select'];

export const DEFAULT_STAFF_FIELDS = [
    { key: 'don_moi', label: 'Đón mới', type: 'integer', required: true, visible: true, order: 1 },
    { key: 'don_cu', label: 'Đón cũ', type: 'integer', required: true, visible: true, order: 2 },
    { key: 'ds_moi', label: 'DS mới', type: 'currency', required: true, visible: true, order: 3 },
    { key: 'ds_cu', label: 'DS cũ', type: 'currency', required: true, visible: true, order: 4 },
    { key: 'ds_khach_1_lan', label: 'DS khách 1 lần', type: 'currency', required: true, visible: true, order: 5 },
    { key: 'ds_khach_lieu_trinh', label: 'DS khách liệu trình', type: 'currency', required: true, visible: true, order: 6 }
];

// Mặc định trống theo xác nhận của Admin — Admin tự thêm/bớt trên trang quản trị.
export const DEFAULT_SUPPLEMENT_FIELDS = [];

export const DEFAULT_POSITIONS = [
    'Tư vấn',
    'Kỹ thuật viên',
    'Lễ tân',
    'CSKH',
    'Quản lý'
];

export const DEFAULT_FEATURES = {
    deadline_time: '19:00',
    reminder_time: '18:00',
    summary_send_time: '19:00',
    auto_reminder_enabled: true,
    auto_summary_enabled: true,
    cross_check_mode: 'OFF', // 'OFF' | 'WARN' | 'BLOCK'
    auto_sync_timekeep_off: true
};
