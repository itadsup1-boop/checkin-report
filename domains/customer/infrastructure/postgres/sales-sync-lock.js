// Cùng một file có thể nhận lệnh từ API, bot và cron đồng thời.
export async function withSalesSyncLock(pool, sheetId, input, write) {
    if (!input.id) throw new Error('Thiếu mã phiếu doanh thu');
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [sheetId]);
        const { rows: [row] } = await client.query(
            `SELECT r.*, g.group_name, g.sales_sheet_id, a.sales_sheet_id AS approval_sheet
             FROM public.customer_records r JOIN public.telegram_groups g ON g.id = r.group_id
             LEFT JOIN public.telegram_groups a ON a.telegram_group_id = g.sync_routing->>'approval_group_id'
             WHERE r.id = $1 FOR UPDATE OF r`, [input.id]);
        if (!row || row.approval_status === 'REJECTED' || row.workflow_stage === 'DELETED' ||
            ![row.sales_sheet_id, row.approval_sheet].includes(sheetId)) {
            await client.query('ROLLBACK');
            return { synced: false, reason: 'INVALID_RECORD_OR_SHEET' };
        }
        const result = await write(row);
        if (result.synced) {
            await client.query(`UPDATE public.customer_records SET sales_sheet_row_number=$2,
                sales_sheet_synced_at=NOW() WHERE id=$1`, [row.id, result.rowNumber]);
        }
        await client.query('COMMIT');
        return result;
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}
