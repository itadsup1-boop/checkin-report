/**
 * Cấu trúc mặc định của FORM BÁO CÁO XÉT DUYỆT (áp dụng từ ngày 6/12).
 * Mỗi nhóm Telegram có thể thêm / sửa / xóa / sắp xếp lại danh sách trường này trên Web Admin.
 */

export const DEFAULT_FORM_NAME = 'FORM BÁO CÁO XÉT DUYỆT';
export const DEFAULT_EFFECTIVE_NOTE = 'áp dụng từ ngày 6/12';

export const DEFAULT_APPROVAL_FORM_FIELDS = [
    { key: 'customer_type', label: 'Loại khách (Mới / Cũ)', icon: '☘️', type: 'select', section: 'info', required: true, visible: true, options: ['Khách mới', 'Khách cũ'] },
    { key: 'customer_name', label: 'Tên khách hàng', icon: '☘️', type: 'text', section: 'info', required: true, visible: true, placeholder: 'VD: Lương Thị Lan' },
    { key: 'phone', label: 'Số ĐT', icon: '☘️', type: 'text', section: 'info', required: true, visible: true, placeholder: 'Số điện thoại khách' },
    { key: 'service', label: 'Dịch vụ', icon: '☘️', type: 'text', section: 'info', required: true, visible: true, placeholder: 'Dịch vụ khách làm' },
    { key: 'funnel', label: 'Phễu', icon: '☘️', type: 'text', section: 'info', required: false, visible: true, placeholder: 'Nguồn / phễu khách' },
    { key: 'doctor_name', label: 'Bs thực hiện', icon: '☘️', type: 'text', section: 'info', required: false, visible: true, placeholder: 'VD: BS Tuệ Linh' },
    { key: 'nurse_ktv', label: 'KTV thực hiện', icon: '☘️', type: 'text', section: 'info', required: false, visible: true, placeholder: 'VD: Hoa KTV' },
    { key: 'commitment', label: 'Cam kết', icon: '☘️', type: 'text', section: 'info', required: false, visible: true, placeholder: 'Cam kết với khách (nếu có)' },
    { key: 'warranty', label: 'Bảo hành', icon: '☘️', type: 'text', section: 'info', required: false, visible: true, placeholder: 'Thời hạn bảo hành' },
    { key: 'taxi_fee', label: 'Tiền xe đi- về', icon: '🍀', type: 'currency', section: 'info', required: false, visible: true, placeholder: '0' },
    { key: 'gift', label: 'Tặng', icon: '☘️', type: 'text', section: 'info', required: false, visible: true, placeholder: 'Quà tặng kèm (nếu có)' },
    { key: 'bill_amount', label: 'Tổng bill', icon: '☘️', type: 'currency', section: 'payment', required: true, visible: true, placeholder: 'VD: 4tr' },
    { key: 'paid_amount', label: 'Thực thu', icon: '☘️', type: 'currency', section: 'payment', required: true, visible: true, placeholder: 'VD: 4tr' },
    { key: 'debt_due_date', label: 'Hạn thanh toán nợ', icon: '☘️', type: 'text', section: 'payment', required: false, visible: true, placeholder: 'VD: 15/12/2026 (nếu có nợ)' },
    { key: 'pay_cash', label: 'Tiền mặt', icon: '☘️', type: 'currency', section: 'payment', required: false, visible: true, placeholder: 'VD: 4tr' },
    { key: 'pay_card', label: 'Quẹt', icon: '☘️', type: 'currency', section: 'payment', required: false, visible: true, placeholder: '0' },
    { key: 'pay_transfer_company', label: 'CKCT', icon: '☘️', type: 'currency', section: 'payment', required: false, visible: true, placeholder: '0' },
    { key: 'pay_transfer_personal', label: 'CK CN', icon: '☘️', type: 'currency', section: 'payment', required: false, visible: true, placeholder: '0' },
    { key: 'revenue_splits', label: 'Chia doanh thu', icon: '☘️', type: 'splits', section: 'split', required: false, visible: true },
    { key: 'sales_note', label: 'Ghi chú', icon: '☘️', type: 'text', section: 'split', required: false, visible: true, placeholder: 'Ghi chú bổ sung' }
];
