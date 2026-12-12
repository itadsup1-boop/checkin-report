export async function readLiveSales(pool) {
    const result = await pool.query(`
        WITH current_period AS (
            SELECT date_trunc('month', now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS start_day
        ), records AS (
            SELECT g.sales_sheet_id, r.record_date, r.id, r.bill_amount, r.paid_amount, r.debt_amount,
                r.sales_sheet_row_number, r.payment_breakdown, p.start_day,
                sum(coalesce(nullif(r.payment_breakdown->>key,'')::numeric,0)
                    * CASE WHEN key = 'installment_fee' THEN -1 ELSE 1 END) AS payments
            FROM public.customer_records r JOIN public.telegram_groups g ON g.id = r.group_id
            CROSS JOIN current_period p
            CROSS JOIN unnest(ARRAY['cash','transfer_personal','transfer_company','card','installment','installment_fee']) AS key
            WHERE r.record_date >= p.start_day AND r.record_date < p.start_day + interval '1 month'
              AND r.approval_status = 'APPROVED' AND r.workflow_stage IS DISTINCT FROM 'DELETED'
              AND nullif(g.sales_sheet_id,'') IS NOT NULL
            GROUP BY g.sales_sheet_id,r.id,p.start_day
        )
        SELECT sales_sheet_id, to_char(start_day,'MM/YYYY') AS period,
            extract(day from record_date)::int AS day, count(*) AS total,
            sum(bill_amount) AS bill, sum(paid_amount) AS paid, sum(debt_amount) AS debt,
            count(*) FILTER (WHERE bill_amount <> paid_amount + debt_amount
                OR (payments <> paid_amount AND payment_breakdown IS NOT NULL AND payment_breakdown::text <> '{}')) AS mismatch,
            count(*) FILTER (WHERE sales_sheet_row_number IS NULL AND (paid_amount>0 OR bill_amount>0)) AS missing
        FROM records GROUP BY sales_sheet_id, start_day, record_date
        UNION ALL
        SELECT DISTINCT g.sales_sheet_id, to_char(p.start_day,'MM/YYYY'), 0, 0, 0, 0, 0, 0, 0
        FROM public.telegram_groups g CROSS JOIN current_period p
        WHERE g.is_active AND NOT g.is_deleted AND nullif(g.sales_sheet_id,'') IS NOT NULL
        ORDER BY 1,3`);
    return result.rows;
}
