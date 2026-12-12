/**
 * Kho lưu trữ PostgreSQL cho yêu cầu phê duyệt Sửa Công Tour (tour_edit_requests).
 * Tầng infrastructure/postgres — chỉ chứa truy vấn SQL.
 */

export function createTourEditApprovalRepository({ pool }) {
    return {
        async isManagerOrAdminInDb(telegramId, chatId) {
            if (!pool || !telegramId) return false;
            const uid = String(telegramId).trim();
            const emp = await pool.query(
                `SELECT 1 FROM public.employees
                 WHERE telegram_id = $1 AND COALESCE(is_active, true) = true
                   AND (role IN ('Admin', 'Quản lý', 'Kế toán') OR position IN ('Quản lý', 'Admin', 'Kế toán'))
                 LIMIT 1`,
                [uid]
            );
            if (emp.rowCount > 0) return true;
            if (chatId) {
                const roleRes = await pool.query(
                    `SELECT 1 FROM public.group_sales_member_roles
                     WHERE telegram_group_id = $1 AND telegram_id = $2 AND role = 'APPROVER'
                     LIMIT 1`,
                    [String(chatId), uid]
                );
                if (roleRes.rowCount > 0) return true;
            }
            return false;
        },

        async createEditRequest({ tourId, groupId, requestedByTelegramId, requestedByName, oldData, newPayload }) {
            const ins = await pool.query(
                `INSERT INTO public.tour_edit_requests
                 (tour_id, group_id, requested_by_telegram_id, requested_by_name, old_data, new_payload, status)
                 VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, 'PENDING')
                 RETURNING id`,
                [
                    String(tourId),
                    String(groupId),
                    requestedByTelegramId ? String(requestedByTelegramId) : null,
                    String(requestedByName || 'KTV'),
                    JSON.stringify(oldData || {}),
                    JSON.stringify(newPayload || {})
                ]
            );
            return ins.rows[0]?.id || null;
        },

        async decideEditRequest(reqId, { status, reviewedByTelegramId, reviewedByName }) {
            const upd = await pool.query(
                `UPDATE public.tour_edit_requests
                 SET status = $2,
                     reviewed_by_telegram_id = $3,
                     reviewed_by_name = $4,
                     reviewed_at = NOW()
                 WHERE id = $1 AND status = 'PENDING'
                 RETURNING *`,
                [reqId, status, String(reviewedByTelegramId || ''), String(reviewedByName || '')]
            );
            return upd.rows[0] || null;
        },

        async revertEditRequestToPending(reqId) {
            await pool.query(
                `UPDATE public.tour_edit_requests
                 SET status = 'PENDING', reviewed_at = NULL
                 WHERE id = $1`,
                [reqId]
            );
        }
    };
}
