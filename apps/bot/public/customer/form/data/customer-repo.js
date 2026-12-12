/**
 * Gửi hồ sơ khách hàng lên máy chủ.
 *
 * Dùng XMLHttpRequest chứ không dùng fetch vì cần tiến độ tải lên: hồ sơ có thể
 * kèm tới 20 ảnh/video, qua 3G mất khá lâu. Không có thanh tiến độ thì nhân viên
 * tưởng treo và bấm gửi lại -> tạo hồ sơ trùng.
 *
 * Xác thực giống các Mini App khác của bot: chữ ký `chat_id` + `ts` + `sig` trong
 * form, và `initData` qua header `x-telegram-init-data`.
 */

import { getInitData, getLaunchParams } from '../../../shared-ui/core/telegram.js';

export const SAVE_ENDPOINT = '/api/customer/save';
export const MAX_MEDIA_FILES = 20;

/** Chữ ký do bot phát hành khi mở Mini App; hỗ trợ cả 4 dạng đường vào. */
export function getAuthParams() {
    const { chatId, ts, sig, action } = getLaunchParams({ defaultAction: 'customer' });
    return { chatId, ts, sig, action };
}

export function getTelegramUserId() {
    return globalThis.Telegram?.WebApp?.initDataUnsafe?.user?.id || '';
}

export function getTelegramUserName() {
    const u = globalThis.Telegram?.WebApp?.initDataUnsafe?.user;
    if (!u) return '';
    return [u.first_name, u.last_name].filter(Boolean).join(' ').trim() || u.username || '';
}

export async function fetchGroupFormConfig(chatId) {
    if (!chatId) return { form: null, members: [], isReceptionGroup: false, isHandoverGroup: false, isProfileGroup: false, groupMode: 'approval', salesAutoApprove: true };
    try {
        const res = await fetch(`/api/customer/form-config?chat_id=${encodeURIComponent(chatId)}`);
        if (!res.ok) return { form: null, members: [], isReceptionGroup: false, isHandoverGroup: false, isProfileGroup: false, groupMode: 'approval', salesAutoApprove: true };
        const data = await res.json();
        return data?.success
            ? {
                form: data.form || null,
                members: Array.isArray(data.members) ? data.members : [],
                isReceptionGroup: Boolean(data.is_reception_group),
                isHandoverGroup: Boolean(data.is_handover_group),
                handoverReview: Boolean(data.handover_review),
                isProfileGroup: Boolean(data.is_profile_group),
                groupMode: data.group_mode || (data.is_reception_group ? 'reception' : (data.is_profile_group ? 'profile' : 'approval')),
                salesAutoApprove: data.sales_auto_approve !== false
            }
            : { form: null, members: [], isReceptionGroup: false, isHandoverGroup: false, isProfileGroup: false, groupMode: 'approval', salesAutoApprove: true };
    } catch {
        return { form: null, members: [], isReceptionGroup: false, isHandoverGroup: false, isProfileGroup: false, groupMode: 'approval', salesAutoApprove: true };
    }
}

/**
 * @param {object} params
 * @param {object} params.fields các trường của biểu mẫu (đã chuẩn hoá số tiền)
 * @param {File[]} params.files ảnh/video khi chọn chế độ tải trong Mini App
 * @param {string} params.mediaMode
 * @param {(percent:number) => void} [params.onProgress]
 * @returns {Promise<{media_mode:string, message:string}>}
 */
export function saveCustomerRecord({ fields, files, mediaMode, onProgress }) {
    const { chatId, ts, sig } = getAuthParams();

    const formData = new FormData();
    formData.append('telegram_id', getTelegramUserId());
    formData.append('telegram_name', getTelegramUserName());
    formData.append('chat_id', chatId);
    formData.append('ts', ts);
    formData.append('sig', sig);
    formData.append('media_mode', mediaMode);

    for (const [name, value] of Object.entries(fields)) {
        formData.append(name, value);
    }
    for (const file of files) {
        formData.append('media_files', file);
    }

    return sendCustomerForm(SAVE_ENDPOINT, formData, onProgress, getInitData());
}

export function sendCustomerForm(endpoint, formData, onProgress, initData) {
    const scanning = endpoint === '/api/customer/ocr-paper-form';
    return new Promise((resolve, reject) => {
        const request = new XMLHttpRequest();
        let timer;
        let uploadComplete = false;

        function connectionError() {
            if (scanning) return new Error('Kết nối bị gián đoạn khi quét phiếu.', { cause: 'scan-connection' });
            return new Error(uploadComplete
                ? 'Máy chủ chưa xác nhận. Hãy kiểm tra hồ sơ đã được ghi nhận chưa trước khi gửi lại.'
                : 'Tải hồ sơ bị gián đoạn. Hãy kiểm tra kết nối rồi thử lại.');
        }

        function waitForActivity() {
            clearTimeout(timer);
            timer = setTimeout(() => {
                reject(connectionError());
                request.abort();
            }, scanning ? 45_000 : (uploadComplete ? 120_000 : 60_000));
        }

        request.upload.onprogress = event => {
            waitForActivity();
            if (!event.lengthComputable || !event.total) return;
            onProgress?.(Math.min(99, Math.floor((event.loaded / event.total) * 100)));
        };
        request.upload.onload = () => {
            uploadComplete = true;
            waitForActivity();
            onProgress?.(100);
        };

        request.onload = () => {
            let body = null;
            try {
                body = JSON.parse(request.responseText);
            } catch (_) {
                reject(new Error(request.status === 413
                    ? 'Tệp đính kèm vượt giới hạn tải lên. Hãy giảm dung lượng tệp rồi thử lại.'
                    : `Lỗi phản hồi từ máy chủ (${request.status}).`));
                return;
            }
            if (request.status >= 200 && request.status < 300 && body?.success) {
                resolve(body);
                return;
            }
            reject(new Error(body?.message || `Lỗi tải lên (${request.status})`));
        };

        request.onerror = request.onabort = () => reject(connectionError());
        request.onloadend = () => clearTimeout(timer);
        request.open('POST', endpoint, true);
        if (initData) request.setRequestHeader('x-telegram-init-data', initData);
        request.send(formData);
        waitForActivity();
    });
}
