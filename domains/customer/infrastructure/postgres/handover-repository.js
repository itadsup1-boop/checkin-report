import { isHandoverChat } from '../../domain/handover-group.js';

export async function checkHandoverChat(pool, id) {
    if (isHandoverChat(id)) return true;
    const result = await pool.query(
        'SELECT sync_routing FROM public.telegram_groups WHERE telegram_group_id = $1 AND is_active AND NOT is_deleted',
        [String(id)]
    );
    return isHandoverChat(id, result.rows[0]?.sync_routing);
}

// Phiếu bàn giao có thể vẫn thuộc nhóm lễ tân đã tạo phiếu.
const scope = `cr.workflow_stage = 'HANDOVER' AND cr.approval_status IS DISTINCT FROM 'REJECTED'
    AND (tg.telegram_group_id = $1 OR (
        tg.sync_routing->>'handover_group_id' = $1
        AND tg.sync_routing->>'enabled' = 'true'
        AND tg.telegram_group_id = tg.sync_routing->>'reception_group_id'
    ))`;

export const handoverFields = [
    'customer_name', 'phone', 'customer_type', 'address', 'consultant', 'service', 'gift',
    'tour_type', 'funnel', 'doctor_name', 'nurse_ktv', 'operator', 'warranty', 'commitment',
    'bill_amount', 'paid_amount', 'debt_amount', 'debt_due_date', 'sales_note',
    'payment_breakdown', 'revenue_splits', 'custom_fields'
];
const columns = handoverFields.map(key => 'cr.' + key).join(', ');
const version = `md5(jsonb_build_array(${columns}, cr.approval_status)::text)`;
const fromRecords = `FROM public.customer_records cr JOIN public.telegram_groups tg ON tg.id = cr.group_id`;

export function createHandoverRepository(pool, chatId) {
    async function list(query) {
        const result = await pool.query(
            `SELECT cr.id, cr.record_date::text, ${columns}, ${version} AS revision,
                    cr.pending_edit_payload IS NOT NULL AS pending
             ${fromRecords}
             WHERE ${scope} AND (cr.customer_name ILIKE $2 OR cr.phone ILIKE $2)
             ORDER BY cr.record_date DESC, cr.created_at DESC LIMIT 60`,
            [chatId, '%' + query + '%']
        );
        return result.rows;
    }

    async function find(id, client = pool, lock = false) {
        const result = await client.query(
            `SELECT cr.*, ${version} AS revision, tg.group_name,
                COALESCE(NULLIF(ag.sales_sheet_id, ''), tg.sales_sheet_id) AS target_sheet
             ${fromRecords}
             LEFT JOIN public.telegram_groups ag ON ag.telegram_group_id = tg.sync_routing->>'approval_group_id'
             WHERE ${scope} AND cr.id = $2 ${lock ? 'FOR UPDATE OF cr' : ''}`,
            [chatId, id]
        );
        return result.rows[0];
    }

    async function reserve(id, request) {
        const result = await pool.query(
            `UPDATE public.customer_records cr
             SET pending_edit_payload = $2::jsonb, pending_edit_by = $3, pending_edit_at = NOW()
             WHERE id = $1 AND workflow_stage = 'HANDOVER' AND pending_edit_payload IS NULL
                AND ${version} = $4`,
            [id, JSON.stringify(request), request.name, request.revision]
        );
        return result.rowCount === 1;
    }

    async function cancel(id, key, client = pool) {
        await client.query(
            `UPDATE public.customer_records SET pending_edit_payload = NULL, pending_edit_by = NULL, pending_edit_at = NULL
             WHERE id = $1 AND pending_edit_payload->>'handoverKey' = $2`, [id, key]
        );
    }

    async function decide(id, key, approve, actor, directEdit = null) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const cur = await find(id, client, true);
            const request = directEdit || cur?.pending_edit_payload;
            if (!cur || !request || request.handoverKey !== key || request.chatId !== chatId ||
                (directEdit && (cur.pending_edit_payload || directEdit.kind !== 'edit'))) {
                await client.query('ROLLBACK');
                return null;
            }
            const stale = cur.revision !== request.revision;
            const deleting = request.kind === 'delete';
            let record;
            if (approve && !stale) {
                const values = [id];
                let assignments;
                if (deleting) {
                    assignments = "workflow_stage = 'DELETED', approval_status = 'REJECTED', rejection_reason = $2, sales_sheet_row_number = NULL";
                    values.push(request.reason || 'Đã duyệt xóa bàn giao');
                } else {
                    assignments = handoverFields.map(field => {
                        const value = request.fields[field];
                        values.push(value && typeof value === 'object' ? JSON.stringify(value) : value);
                        return field + ' = $' + values.length;
                    }).join(', ');
                    if (directEdit) {
                        values.push('Tự động duyệt');
                        assignments += ", approval_status = 'APPROVED', approved_at = NOW(), approved_by_telegram_id = NULL, approved_by_name = $" + values.length;
                    }
                }
                const result = await client.query(
                    `UPDATE public.customer_records SET ${assignments},
                     pending_edit_payload = NULL, pending_edit_by = NULL, pending_edit_at = NULL
                     WHERE id = $1 RETURNING *`, values
                );
                record = result.rows[0];
                const snapshot = row => Object.fromEntries(handoverFields.map(k => [k, row[k]]));
                await client.query(
                    `INSERT INTO public.customer_record_edit_logs
                     (record_id, telegram_group_id, editor_telegram_id, editor_name, changes, before_snapshot, after_snapshot)
                     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
                    [id, chatId, actor.id, (directEdit ? request.name : request.name + ' (duyệt: ' + actor.name + ')').slice(0, 255),
                        JSON.stringify(request.changes), JSON.stringify(snapshot(cur)),
                        JSON.stringify({ ...snapshot(record), deleted: deleting, requestedBy: request.uid })]
                );
            } else {
                await cancel(id, key, client);
            }
            await client.query('COMMIT');
            return { record, deleting, stale, sheet: cur.target_sheet, row: cur.sales_sheet_row_number };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }
    return { list, find, reserve, cancel, decide };
}
