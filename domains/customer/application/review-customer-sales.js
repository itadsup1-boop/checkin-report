/**
 * Use case: xét duyệt hồ sơ khách hàng trên Telegram & đồng bộ lên bảng Doanh số.
 */

import {
    APPROVAL_STATUS,
    extractSpreadsheetId
} from '../domain/sales-rules.js';

export function createReviewCustomerSales({ salesRepository, salesSheet }) {
    async function approveRecord({ recordId, approverTelegramId, approverName }) {
        const existing = await salesRepository.findRecordForApproval(recordId);
        if (!existing) {
            return { ok: false, code: 'NOT_FOUND', message: 'Không tìm thấy hồ sơ khách hàng.' };
        }

        if (existing.approval_status === APPROVAL_STATUS.APPROVED) {
            return {
                ok: false,
                code: 'ALREADY_APPROVED',
                record: existing,
                message: `Hồ sơ đã được duyệt trước đó bởi ${existing.approved_by_name || 'Admin'}.`
            };
        }
        if (existing.approval_status === APPROVAL_STATUS.REJECTED) {
            return {
                ok: false,
                code: 'ALREADY_REJECTED',
                record: existing,
                message: 'Hồ sơ này đã bị từ chối trước đó.'
            };
        }

        const updated = await salesRepository.markApproved(recordId, { approverTelegramId, approverName });
        if (!updated) {
            return { ok: false, code: 'CONFLICT', message: 'Hồ sơ đang được người khác xử lý.' };
        }

        const mergedRecord = { ...existing, ...updated };
        let syncResult = { synced: false, reason: 'NO_SALES_SHEET' };

        if (existing.sales_sheet_id && salesSheet) {
            try {
                syncResult = await salesSheet.syncApprovedRecord(existing.sales_sheet_id, mergedRecord);
                if (syncResult.synced) {
                    await salesRepository.markSalesSheetSynced(recordId, syncResult.rowNumber);
                }
            } catch (error) {
                // Nếu đồng bộ Sheet lỗi (ví dụ chưa share quyền Editor), trả lại PENDING để Admin duyệt lại sau
                await salesRepository.revertToPending(recordId).catch(() => {});
                return {
                    ok: false,
                    code: 'SYNC_FAILED',
                    record: existing,
                    message: `Lỗi ghi Google Sheet Doanh số: ${error.message}`
                };
            }
        }

        return { ok: true, record: mergedRecord, syncResult };
    }

    async function rejectRecord({ recordId, approverTelegramId, approverName, reason = '' }) {
        const existing = await salesRepository.findRecordForApproval(recordId);
        if (!existing) {
            return { ok: false, code: 'NOT_FOUND', message: 'Không tìm thấy hồ sơ khách hàng.' };
        }
        if (existing.approval_status && existing.approval_status !== APPROVAL_STATUS.PENDING) {
            return { ok: false, code: 'ALREADY_PROCESSED', record: existing, message: 'Hồ sơ đã được xử lý trước đó.' };
        }

        const updated = await salesRepository.markRejected(recordId, { approverTelegramId, approverName, reason });
        if (!updated) {
            return { ok: false, code: 'CONFLICT', message: 'Hồ sơ đang được xử lý.' };
        }

        // Nếu đơn đã được đồng bộ realtime lên Sheet trước đó, tự động gỡ dòng đó khỏi bảng doanh số
        if (existing.sales_sheet_id && existing.sales_sheet_row_number && salesSheet?.clearSyncedRow) {
            try {
                await salesSheet.clearSyncedRow(existing.sales_sheet_id, existing.sales_sheet_row_number);
                if (salesRepository.clearSalesSheetRow) {
                    await salesRepository.clearSalesSheetRow(recordId);
                }
            } catch (clearErr) {
                console.error('[Reject Sales Sheet Clear Error]:', clearErr);
            }
        }

        return { ok: true, record: { ...existing, ...updated } };
    }

    async function configureGroupSalesSheet({ telegramGroupId, rawLinkOrId, initializeTemplate = false }) {
        const sheetId = extractSpreadsheetId(rawLinkOrId);
        if (!sheetId) {
            return { ok: false, message: 'Thiếu link hoặc ID Google Sheet.' };
        }

        const group = await salesRepository.findGroupByTelegramId(telegramGroupId);
        if (!group) {
            return { ok: false, message: 'Nhóm này chưa được đăng ký trong hệ thống.' };
        }

        let templateInfo = null;
        if (initializeTemplate && salesSheet) {
            templateInfo = await salesSheet.initTemplate(sheetId, {
                branchName: group.group_name || 'CƠ SỞ'
            });
        }

        const saved = await salesRepository.updateGroupSalesSheet(telegramGroupId, sheetId);
        return { ok: true, group: saved, sheetId, templateInfo };
    }

    async function approveEdit({ recordId, approverTelegramId, approverName }) {
        const updated = await salesRepository.applyPendingEdit(recordId, { approverTelegramId, approverName });
        if (!updated) {
            return { ok: false, message: 'Không tìm thấy yêu cầu sửa báo cáo đang chờ duyệt.' };
        }
        let syncResult = { synced: false, reason: 'NO_SALES_SHEET' };
        if (updated.sales_sheet_id && salesSheet) {
            syncResult = await salesSheet.syncApprovedRecord(updated.sales_sheet_id, updated);
            if (syncResult.synced) {
                await salesRepository.markSalesSheetSynced(recordId, syncResult.rowNumber);
            }
        }
        return { ok: true, record: updated, syncResult };
    }

    async function rejectEdit({ recordId }) {
        const existing = await salesRepository.findRecordForApproval(recordId);
        if (!existing || !existing.pending_edit_payload || existing.pending_edit_payload.handoverKey) {
            return { ok: false, message: 'Yêu cầu sửa đã được xử lý trước đó.' };
        }
        await salesRepository.clearPendingEdit(recordId);
        return { ok: true, record: existing };
    }

    return { approveRecord, rejectRecord, approveEdit, rejectEdit, configureGroupSalesSheet };
}
