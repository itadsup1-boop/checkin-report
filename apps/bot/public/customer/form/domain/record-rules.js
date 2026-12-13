/**
 * Quy tắc của hồ sơ khách hàng — hàm thuần, không DOM, không mạng.
 *
 * Phần đáng chú ý nhất là cách đọc số tiền: nhân viên gõ "30tr" hoặc "500k" chứ
 * không gõ đủ số 0. Đọc sai một bậc là sai doanh thu, nên logic này tách riêng
 * để đọc và kiểm được.
 */

/** Hai cách nộp ảnh/video minh chứng. */
export const MEDIA_MODES = {
    MINI_APP: 'mini_app',
    TELEGRAM_REPLY: 'telegram_reply'
};

/**
 * Đọc số tiền người dùng gõ tự do.
 *
 *   "30tr" · "30 triệu" · "30m" · "30 củ"   -> 30 000 000
 *   "500k" · "500 nghìn" · "500 lít"        -> 500 000
 *   "1.500.000" · "1,500,000"               -> 1 500 000
 *
 * Bỏ dấu chấm và dấu phẩy TRƯỚC khi lấy số: người Việt dùng dấu chấm làm phân
 * cách nghìn, không phải phân cách thập phân.
 */
export function parseMoney(value) {
    if (!value) return 0;

    const clean = String(value).toLowerCase().replace(/,/g, '').replace(/\./g, '').trim();
    const match = clean.match(/[\d]+/);
    if (!match) return 0;

    let amount = parseInt(match[0], 10);
    if (['tr', 'triệu', 'm', 'củ'].some(unit => clean.includes(unit))) {
        amount *= 1000000;
    } else if (['k', 'nghìn', 'ngàn', 'lít'].some(unit => clean.includes(unit))) {
        amount *= 1000;
    }
    return amount;
}

/** Còn nợ = hóa đơn − đã trả, không bao giờ âm (trả dư vẫn tính là hết nợ). */
export function computeDebt(billText, paidText) {
    return Math.max(0, parseMoney(billText) - parseMoney(paidText));
}

export const formatMoney = amount => Number(amount).toLocaleString('vi-VN');

/**
 * Số điện thoại: cho phép dấu cách, chấm, gạch và dấu cộng vì nhân viên hay
 * chép từ Zalo. Chỉ chặn trường hợp gõ chữ hoặc quá dài.
 */
export const PHONE_PATTERN = /^[0-9+.\s-]{4,15}$/;
export const MASKED_PHONE_PATTERN = /^\*{3,}\d{4,11}$/;

export function isValidPhone(phone) {
    const raw = String(phone || '').trim();
    if (MASKED_PHONE_PATTERN.test(raw)) return true;
    const digits = raw.replace(/\D/g, '');
    return digits.length >= 4 && digits.length <= 11;
}

/**
 * Kiểm tra trước khi gửi.
 * @returns {{ok:true} | {ok:false, message:string}}
 */
export function checkRecord({ phone, mediaMode, fileCount, allowEmptyMedia = false }) {
    // Chế độ tải trong Mini App chỉ bắt buộc ảnh khi form yêu cầu;
    // FORM BÁO CÁO XÉT DUYỆT cho phép đính kèm hóa đơn không bắt buộc.
    if (!allowEmptyMedia && mediaMode === MEDIA_MODES.MINI_APP && fileCount === 0) {
        return {
            ok: false,
            message: '⚠️ Bạn bắt buộc phải chọn tải lên ít nhất một ảnh hoặc video minh chứng!'
        };
    }
    if (!isValidPhone(phone)) {
        return { ok: false, message: '⚠️ Số điện thoại không hợp lệ, vui lòng kiểm tra lại!' };
    }
    return { ok: true };
}

/** Cùng tên và cùng dung lượng thì coi là đã chọn rồi, tránh gửi trùng ảnh. */
export function isDuplicateFile(files, candidate) {
    return files.some(file => file.name === candidate.name && file.size === candidate.size);
}

export const todayLabel = (date = new Date()) => {
    const pad = number => String(number).padStart(2, '0');
    return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
};

export const CUSTOMER_TYPES = [
    { value: 'NEW', label: 'Khách mới' },
    { value: 'OLD', label: 'Khách cũ' }
];

export const TOUR_TYPES = [
    { value: 'KM', label: 'KM — Khách mới' },
    { value: 'KC', label: 'KC — Khách cũ' },
    { value: 'FAIL', label: 'FAIL — Khách fail' }
];

/** Lọc và quy đổi danh sách chia doanh số nhiều nhân sự [{ name, amountText }] -> [{ name, amount }]. */
export function normalizeRevenueSplits(rows) {
    if (!Array.isArray(rows)) return [];
    const out = [];
    for (const row of rows) {
        const name = String(row?.name || '').trim();
        const amount = parseMoney(row?.amountText ?? row?.amount ?? '');
        if (name && amount > 0) {
            const service = String(row?.service || '').trim();
            out.push({ name, amount, ...(service ? { service } : {}) });
        }
    }
    return out;
}
