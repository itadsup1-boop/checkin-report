// Chỉ đọc phiếu thuộc file tài chính đang liên kết với Meditech.
export async function readApprovedSales(pool, period) {
    const { rows } = await pool.query(`
        SELECT g.sales_sheet_id, r.id, extract(day from r.record_date)::int AS day,
               r.sales_sheet_row_number, r.customer_name, r.phone, r.revenue_splits, r.consultant, r.service,
               r.tour_type, r.customer_type, r.bill_amount, r.paid_amount, r.debt_amount, r.payment_breakdown
        FROM public.telegram_groups g
        LEFT JOIN public.customer_records r ON r.group_id IN (
            SELECT id FROM public.telegram_groups WHERE sales_sheet_id = g.sales_sheet_id
        ) AND r.record_date >= $1::date AND r.record_date < $1::date + interval '1 month'
          AND r.approval_status='APPROVED' AND r.workflow_stage IS DISTINCT FROM 'DELETED'
        WHERE g.telegram_group_id='-1002204365419' AND g.is_active AND NOT g.is_deleted
          AND nullif(g.sales_sheet_id,'') IS NOT NULL ORDER BY r.record_date, r.id`, [period + '-01']);
    return { id: rows[0]?.sales_sheet_id, records: rows.filter(r => r.id) };
}

export async function withReportLock(pool, id, period, work) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [id]);
        const latest = await readApprovedSales(client, period);
        if (latest.id !== id) throw Error('Liên kết doanh thu đã đổi');
        const result = await work(latest.records);
        await client.query('COMMIT');
        return result;
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
    } finally {
        client.release();
    }
}
