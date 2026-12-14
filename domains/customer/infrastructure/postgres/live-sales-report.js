// Đọc tất cả file tài chính (sales_sheet_id) đang hoạt động trên mọi cơ sở (Meditech, UK, ...).
export async function listActiveSalesSheetIds(pool) {
    const { rows } = await pool.query(`
        SELECT DISTINCT nullif(trim(sales_sheet_id), '') AS sales_sheet_id
        FROM public.telegram_groups
        WHERE is_active AND NOT is_deleted
          AND nullif(trim(sales_sheet_id), '') IS NOT NULL
        ORDER BY 1
    `);
    return rows.map(r => r.sales_sheet_id).filter(Boolean);
}

// Đọc phiếu đã duyệt theo từng file tài chính (mặc định giữ tương thích ngược với Meditech).
export async function readApprovedSales(pool, period, targetSheetId = null) {
    if (targetSheetId) {
        const { rows } = await pool.query(`
            SELECT $2::text AS sales_sheet_id, r.id, extract(day from r.record_date)::int AS day,
                   r.sales_sheet_row_number, r.customer_name, r.phone, r.revenue_splits, r.consultant, r.service,
                   r.tour_type, r.customer_type, r.bill_amount, r.paid_amount, r.debt_amount, r.payment_breakdown,
                   EXISTS (
                       SELECT 1 FROM public.customer_records prev
                       WHERE prev.record_date < r.record_date
                         AND prev.workflow_stage IS DISTINCT FROM 'DELETED'
                         AND length(regexp_replace(COALESCE(r.phone, ''), '[^0-9]', '', 'g')) >= 5
                         AND right(regexp_replace(COALESCE(prev.phone, ''), '[^0-9]', '', 'g'), 5) = right(regexp_replace(COALESCE(r.phone, ''), '[^0-9]', '', 'g'), 5)
                   ) AS is_returning_by_phone
            FROM public.customer_records r
            JOIN public.telegram_groups g ON g.id = r.group_id
            WHERE nullif(trim(g.sales_sheet_id), '') = $2
              AND g.is_active AND NOT g.is_deleted
              AND r.record_date >= $1::date AND r.record_date < $1::date + interval '1 month'
              AND r.approval_status = 'APPROVED'
              AND r.workflow_stage IS DISTINCT FROM 'DELETED'
              AND NOT (COALESCE(r.workflow_stage, '') = 'RECEPTION' AND COALESCE(r.bill_amount, 0) = 0 AND COALESCE(r.paid_amount, 0) = 0)
            ORDER BY r.record_date, r.id`, [period + '-01', targetSheetId]);
        return { id: targetSheetId, records: rows };
    }
    const { rows } = await pool.query(`
        SELECT g.sales_sheet_id, r.id, extract(day from r.record_date)::int AS day,
               r.sales_sheet_row_number, r.customer_name, r.phone, r.revenue_splits, r.consultant, r.service,
               r.tour_type, r.customer_type, r.bill_amount, r.paid_amount, r.debt_amount, r.payment_breakdown
        FROM public.telegram_groups g
        LEFT JOIN public.customer_records r ON r.group_id IN (
            SELECT id FROM public.telegram_groups WHERE sales_sheet_id = g.sales_sheet_id
        ) AND r.record_date >= $1::date AND r.record_date < $1::date + interval '1 month'
          AND r.approval_status='APPROVED' AND r.workflow_stage IS DISTINCT FROM 'DELETED'
          AND NOT (COALESCE(r.workflow_stage, '') = 'RECEPTION' AND COALESCE(r.bill_amount, 0) = 0 AND COALESCE(r.paid_amount, 0) = 0)
        WHERE g.telegram_group_id='-1002204365419' AND g.is_active AND NOT g.is_deleted
          AND nullif(g.sales_sheet_id,'') IS NOT NULL ORDER BY r.record_date, r.id`, [period + '-01']);
    return { id: rows[0]?.sales_sheet_id, records: rows.filter(r => r.id) };
}

export async function withReportLock(pool, id, period, work) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [id]);
        const latest = await readApprovedSales(client, period, id);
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
