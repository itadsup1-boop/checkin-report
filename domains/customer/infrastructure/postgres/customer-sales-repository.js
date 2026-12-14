/**
 * SQL cho luồng xét duyệt & đồng bộ bảng Doanh số (`sales_sheet_id`).
 * Tách riêng khỏi customer-repository.js để giữ mỗi file gọn dưới 300 dòng.
 */

export function createCustomerSalesRepository({ pool }) {
    async function findRecordForApproval(recordId) {
        const result = await pool.query(
            `SELECT r.*, tg.telegram_group_id, tg.group_name, tg.sales_sheet_id, tg.bot_role,
                    e.full_name AS creator_name
             FROM public.customer_records r
             JOIN public.telegram_groups tg ON tg.id = r.group_id
             LEFT JOIN public.employees e ON e.id = r.creator_employee_id
             WHERE r.id = $1
             LIMIT 1`,
            [recordId]
        );
        return result.rows[0] || null;
    }

    /** Duyệt nguyên tử: chỉ chuyển PENDING -> APPROVED đúng 1 lần (chống bấm đúp). */
    async function markApproved(recordId, { approverTelegramId, approverName }) {
        const result = await pool.query(
            `UPDATE public.customer_records
             SET approval_status = 'APPROVED',
                 approved_by_telegram_id = $2,
                 approved_by_name = $3,
                 approved_at = NOW(),
                 rejection_reason = NULL
             WHERE id = $1
               AND COALESCE(approval_status, 'PENDING') = 'PENDING'
             RETURNING *`,
            [recordId, String(approverTelegramId || ''), approverName || 'Admin']
        );
        return result.rows[0] || null;
    }

    async function markSalesSheetSynced(recordId, rowNumber) {
        await pool.query(
            `UPDATE public.customer_records
             SET sales_sheet_synced_at = NOW(),
                 sales_sheet_row_number = $2
             WHERE id = $1 AND approval_status IS DISTINCT FROM 'REJECTED'
               AND sales_sheet_row_number IS NULL`,
            [recordId, rowNumber || null]
        );
    }

    /** Hoàn trạng thái về PENDING nếu đồng bộ Sheet gặp lỗi kỹ thuật để Admin bấm lại được. */
    async function revertToPending(recordId) {
        await pool.query(
            `UPDATE public.customer_records
             SET approval_status = 'PENDING',
                 approved_by_telegram_id = NULL,
                 approved_by_name = NULL,
                 approved_at = NULL
             WHERE id = $1`,
            [recordId]
        );
    }

    async function markRejected(recordId, { approverTelegramId, approverName, reason = '' }) {
        const result = await pool.query(
            `UPDATE public.customer_records
             SET approval_status = 'REJECTED',
                 approved_by_telegram_id = $2,
                 approved_by_name = $3,
                 approved_at = NOW(),
                 rejection_reason = $4
             WHERE id = $1
               AND COALESCE(approval_status, 'PENDING') = 'PENDING'
             RETURNING *`,
            [recordId, String(approverTelegramId || ''), approverName || 'Admin', reason || null]
        );
        return result.rows[0] || null;
    }

    async function findGroupByTelegramId(telegramGroupId) {
        const result = await pool.query(
            `SELECT id, telegram_group_id, group_name, bot_role, sales_sheet_id, approval_settings, sync_routing
             FROM public.telegram_groups
             WHERE telegram_group_id = $1
             LIMIT 1`,
            [String(telegramGroupId)]
        );
        return result.rows[0] || null;
    }

    async function updateGroupSalesSheet(telegramGroupId, salesSheetId) {
        const result = await pool.query(
            `UPDATE public.telegram_groups
             SET sales_sheet_id = $2
             WHERE telegram_group_id = $1
             RETURNING id, telegram_group_id, group_name, sales_sheet_id`,
            [String(telegramGroupId), salesSheetId || null]
        );
        return result.rows[0] || null;
    }

    async function savePendingEdit(recordId, { payload, editorName }) {
        const res = await pool.query(
            `UPDATE public.customer_records
             SET pending_edit_payload = $2::jsonb,
                 pending_edit_by = $3,
                 pending_edit_at = NOW()
             WHERE id = $1
             RETURNING *`,
            [recordId, JSON.stringify(payload || {}), editorName || 'Nhân viên']
        );
        return res.rows[0] || null;
    }

    async function applyPendingEdit(recordId, { approverTelegramId, approverName }) {
        const cur = await findRecordForApproval(recordId);
        if (!cur || !cur.pending_edit_payload || cur.pending_edit_payload.handoverKey) return null;
        const p = cur.pending_edit_payload;
        const bill = Number(p.bill_amount ?? cur.bill_amount) || 0;
        const paid = Number(p.paid_amount ?? cur.paid_amount) || 0;
        const debt = p.debt_amount !== undefined ? Math.max(0, Number(p.debt_amount) || 0) : Math.max(0, bill - paid);
        const res = await pool.query(
            `UPDATE public.customer_records
             SET customer_type = COALESCE($2, customer_type),
                 tour_type = COALESCE($3, tour_type),
                 customer_name = COALESCE($4, customer_name),
                 phone = COALESCE($5, phone),
                 service = COALESCE($6, service),
                 funnel = COALESCE($7, funnel),
                 doctor_name = COALESCE($8, doctor_name),
                 nurse_ktv = COALESCE($9, nurse_ktv),
                 operator = COALESCE($9, operator),
                 commitment = COALESCE($10, commitment),
                 warranty = COALESCE($11, warranty),
                 gift = COALESCE($12, gift),
                 bill_amount = $13,
                 paid_amount = $14,
                 debt_amount = $15,
                 debt_due_date = COALESCE($16, debt_due_date),
                 payment_breakdown = COALESCE($17::jsonb, payment_breakdown),
                 revenue_splits = COALESCE($18::jsonb, revenue_splits),
                 sales_note = COALESCE($19, sales_note),
                 consultant = COALESCE(NULLIF($22, ''), consultant),
                 approval_status = 'APPROVED',
                 approved_by_telegram_id = $20,
                 approved_by_name = $21,
                 approved_at = NOW(),
                 pending_edit_payload = NULL,
                 pending_edit_by = NULL,
                 pending_edit_at = NULL
             WHERE id = $1 AND pending_edit_payload->>'handoverKey' IS NULL
             RETURNING *`,
            [
                recordId, p.customer_type || null, p.tour_type || null, p.customer_name || null,
                p.phone || null, p.service || null, p.funnel ?? null, p.doctor_name ?? null,
                p.nurse_ktv ?? p.operator ?? null, p.commitment ?? null, p.warranty ?? null,
                p.gift ?? null, bill, paid, debt, p.debt_due_date ?? null,
                p.payment_breakdown ? JSON.stringify(p.payment_breakdown) : null,
                p.revenue_splits ? JSON.stringify(p.revenue_splits) : null,
                p.sales_note ?? null, String(approverTelegramId || ''), approverName || 'Admin',
                p.consultant ? String(p.consultant).trim() : null
            ]
        );
        return res.rows[0] ? { ...cur, ...res.rows[0] } : null;
    }

    async function clearPendingEdit(recordId) {
        await pool.query(
            "UPDATE public.customer_records SET pending_edit_payload = NULL, pending_edit_by = NULL, pending_edit_at = NULL WHERE id = $1 AND pending_edit_payload->>'handoverKey' IS NULL",
            [recordId]
        );
    }

    async function clearSalesSheetRow(recordId) {
        await pool.query(
            'UPDATE public.customer_records SET sales_sheet_row_number = NULL, sales_sheet_synced_at = NULL WHERE id = $1',
            [recordId]
        );
    }

    /** Quét các hồ sơ PHÁT SINH DOANH SỐ (bill > 0 hoặc thực thu > 0) trong tháng hiện tại chưa đồng bộ lên Google Sheet Doanh số. */
    async function findUnsyncedSalesRecords(limit = 5) {
        const res = await pool.query(
            `SELECT r.*, tg.telegram_group_id, tg.group_name, tg.sales_sheet_id, tg.bot_role
             FROM public.customer_records r
             JOIN public.telegram_groups tg ON tg.id = r.group_id
             WHERE tg.sales_sheet_id IS NOT NULL
               AND tg.sales_sheet_id <> ''
               AND r.sales_sheet_row_number IS NULL
               AND COALESCE(r.approval_status, 'PENDING') <> 'REJECTED'
               AND (COALESCE(r.bill_amount, 0) > 0 OR COALESCE(r.paid_amount, 0) > 0)
               AND r.record_date >= date_trunc('month', (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh'))::date
             ORDER BY r.record_date ASC, r.created_at ASC
             LIMIT $1`,
            [limit]
        );
        return res.rows;
    }

    return {
        findRecordForApproval,
        markApproved,
        markSalesSheetSynced,
        clearSalesSheetRow,
        findUnsyncedSalesRecords,
        revertToPending,
        markRejected,
        findGroupByTelegramId,
        updateGroupSalesSheet,
        savePendingEdit,
        applyPendingEdit,
        clearPendingEdit
    };
}
