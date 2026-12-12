/**
 * Quy tắc của hồ sơ khách hàng — thuần, không pg/express/telegraf/Google.
 */

/** Hai role được dùng chức năng hồ sơ khách hàng. */
export const CUSTOMER_REPLY_ROLES = ['customer', 'customer_record'];

/** Bot Telegram không tải nổi file lớn hơn mức này — giới hạn của Bot API. */
export const TELEGRAM_BOT_DOWNLOAD_LIMIT = 20 * 1024 * 1024;

/** Số ảnh/video tối đa nhận trong một lần gửi từ Mini App. */
export const MAX_MEDIA_FILES = 20;

/** Giãn cách thử lại khi tải file lên Drive hỏng (phút), theo số lần đã thử. */
export const RETRY_MINUTES = [1, 5, 15, 30];

export class CustomerError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.name = 'CustomerError';
        this.status = status;
    }
}

/**
 * Nội dung tin nhắn đăng vào nhóm khi ghi nhận một hồ sơ.
 *
 * Ở chế độ reply, tin này còn là ĐÍCH để nhân viên reply ảnh vào, nên phải kèm
 * mã hồ sơ dạng `CR:<uuid>` — đó là thứ duy nhất giúp bot biết ảnh thuộc hồ sơ nào.
 *
 * @param {Function} escapeHtml bọc dữ liệu người dùng, truyền từ ngoài vào để
 *   tầng này không phải biết cách bot escape
 */
function fmtCompactBill(val) {
    const n = Math.round(Number(val) || 0);
    if (n === 0) return '0';
    if (n >= 1_000_000) {
        const m = Math.round((n / 1_000_000) * 100) / 100;
        return `${String(m).replace('.', ',')}tr`;
    }
    if (n >= 1_000) {
        const k = Math.round((n / 1_000) * 10) / 10;
        return `${String(k).replace('.', ',')}k`;
    }
    return `${n}đ`;
}

export function buildRecordNotification(data, recordId, { replyMode = false, escapeHtml, displayDate }) {
    const customerTypeDisplay = data.customerType === 'NEW' ? 'KM' : 'KC';
    const rawPhone = String(data.phone ?? '').trim();
    const digits = rawPhone.replace(/\D/g, '');
    const maskedPhone = rawPhone.includes('*') ? rawPhone : (digits.length > 5 ? `*****${digits.slice(-5)}` : (digits || '—'));
    const lines = [
        `<b>HỒ SƠ KHÁCH HÀNG (${displayDate})</b>`,
        `<b>KH:</b> ${escapeHtml(data.customerName)} (${customerTypeDisplay}) | <b>SĐT:</b> ${escapeHtml(maskedPhone)}`,
        ...(data.address ? [`<b>Đ/c:</b> ${escapeHtml(data.address)}`] : []),
        `<b>Dịch vụ:</b> ${escapeHtml(data.service || '—')}`,
        `<b>TV:</b> ${escapeHtml(data.consultant || '—')} | <b>Thực hiện:</b> ${escapeHtml(data.operator || '—')}`,
        `<b>Bill:</b> ${fmtCompactBill(data.billAmount)} | <b>Thực thu:</b> ${fmtCompactBill(data.paidAmount)} | <b>Nợ:</b> ${fmtCompactBill(data.debtAmount)}`,
        ...((data.warranty || data.gift) ? [
            [data.warranty ? `<b>BH:</b> ${escapeHtml(data.warranty)}` : '', data.gift ? `<b>Tặng:</b> ${escapeHtml(data.gift)}` : ''].filter(Boolean).join(' | ')
        ] : []),
        `<i>Người báo cáo: ${escapeHtml(data.employeeName)}</i>`
    ];

    if (replyMode) {
        lines.push('', `<i>Reply ảnh/video trực tiếp vào tin nhắn này để lưu Drive.</i>`, `<b>Mã:</b> <code>CR:${recordId}</code>`);
    }
    return lines.join('\n');
}

/** Đọc mã hồ sơ `CR:<uuid>` từ tin nhắn mà nhân viên đang reply vào. */
export function extractRecordId(message) {
    const match = String(message || '')
        .match(/CR:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    return match ? match[1] : null;
}

/** Đuôi file suy ra từ mime; Telegram không phải lúc nào cũng gửi kèm tên file. */
export function inferMediaExtension(mimeType, mediaType) {
    const known = {
        'image/jpeg': '.jpg',
        'image/png': '.png',
        'image/webp': '.webp',
        'video/mp4': '.mp4',
        'video/quicktime': '.mov'
    };
    return known[mimeType] || (mediaType === 'video' ? '.mp4' : '.jpg');
}

/** Nhóm phải đang bật và đúng role hồ sơ khách hàng. */
export function isUsableCustomerGroup(group) {
    return Boolean(group)
        && CUSTOMER_REPLY_ROLES.includes(group.bot_role)
        && group.is_active === true
        && group.is_deleted !== true;
}

export const cleanPhoneForFolder = phone => String(phone || '').replace(/[^0-9+]/g, '');

export const retryDelayMinutes = attempts =>
    RETRY_MINUTES[Math.min(Math.max(attempts - 1, 0), RETRY_MINUTES.length - 1)];
