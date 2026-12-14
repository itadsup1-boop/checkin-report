/**
 * Google Drive cho hồ sơ khách hàng.
 *
 * Thư mục được đặt theo SỐ ĐIỆN THOẠI đã làm sạch, nên cùng một khách quay lại
 * nhiều lần vẫn dồn ảnh về một chỗ.
 */

import { cleanPhoneForFolder } from '../../domain/record-rules.js';

/** Thư mục gốc dùng khi nhóm chưa cấu hình và cũng chưa đặt biến môi trường. */
const FALLBACK_PARENT_FOLDER_ID = '1efnVoB6tQXrHKAeTcm3lcqzJqBoGg3QF';

export function createCustomerDrive({ getOrCreateCustomerFolder, uploadToDrive, defaultParentFolderId }) {
    /** Ưu tiên thư mục riêng của nhóm; sau đó tới biến môi trường; cuối cùng là mặc định. */
    const resolveParent = groupFolderId =>
        groupFolderId || defaultParentFolderId || FALLBACK_PARENT_FOLDER_ID;

    function inferBranchLabel(groupName = '') {
        const up = String(groupName || '').toUpperCase();
        if (/\bUK\b/.test(up)) return 'UK';
        if (/MEDITECH|\bMEDI\b|\bMDT\b|\bUS\b/.test(up)) return 'MEDITECH';
        return '';
    }

    /**
     * Tự động phân cấp thư mục Drive sạch sẽ:
     *   Root -> [Cơ sở: MEDITECH / UK] -> [YYYY-MM] -> [SĐT_đã_làm_sạch]
     * Tương thích ngược nếu gọi với (groupFolderId, phone).
     */
    async function folderForCustomer(groupFolderId, phone, options = {}) {
        let parentId = resolveParent(groupFolderId);
        const branch = options.branchName || inferBranchLabel(options.groupName);
        if (branch) {
            const branchFolder = await getOrCreateCustomerFolder(parentId, branch);
            if (branchFolder?.id) parentId = branchFolder.id;
            const period = options.period || new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7);
            const monthFolder = await getOrCreateCustomerFolder(parentId, period);
            if (monthFolder?.id) parentId = monthFolder.id;
        }
        return getOrCreateCustomerFolder(parentId, cleanPhoneForFolder(phone));
    }

    async function upload(buffer, fileName, mimeType, folderId) {
        return uploadToDrive(buffer, fileName, mimeType, folderId);
    }

    return { folderForCustomer, upload, inferBranchLabel };
}
