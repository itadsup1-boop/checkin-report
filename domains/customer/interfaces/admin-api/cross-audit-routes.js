/**
 * Trung tâm Kiểm soát chéo (Control Tower) — API tổng hợp kiểm soát chéo 4 khối:
 *   1. Chấm công ↔ Báo cáo công việc (ai đã check-in hôm nay nhưng chưa nộp báo cáo)
 *   2. Xét duyệt ↔ Đồng bộ Google Sheet Doanh số (đơn chờ duyệt, đơn chưa đồng bộ)
 *   3. Công nợ khách hàng & Hạn thanh toán nợ
 *   4. Kho vận (số phiếu nhập/xuất hôm nay, hàng đợi outbox lỗi/tồn)
 */

function getTodayVN() {
    return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

export async function queryDebtItems(pool, { groupId = null, limit = 15 } = {}) {
    const params = [];
    let where = `COALESCE(cr.debt_amount, 0) > 0 AND COALESCE(cr.approval_status, 'PENDING') <> 'REJECTED'`;
    if (groupId) {
        params.push(groupId);
        where += ` AND cr.group_id = $${params.length}`;
    }
    params.push(limit);
    const res = await pool.query(
        `SELECT cr.id, cr.record_date, cr.customer_name, cr.phone, cr.service, cr.consultant,
                cr.bill_amount, cr.paid_amount, cr.debt_amount, cr.debt_due_date, tg.group_name
         FROM public.customer_records cr
         JOIN public.telegram_groups tg ON tg.id = cr.group_id
         WHERE ${where}
         ORDER BY (CASE WHEN NULLIF(TRIM(COALESCE(cr.debt_due_date, '')), '') IS NOT NULL THEN 0 ELSE 1 END),
                  cr.record_date DESC
         LIMIT $${params.length}`,
        params
    );
    return res.rows;
}

export async function queryCheckedInMissingReport(pool, { dateStr, groupId = null } = {}) {
    const day = dateStr || getTodayVN();
    const params = [day];
    let groupFilter = '';
    if (groupId) {
        params.push(groupId);
        groupFilter = ` AND c.group_id = $${params.length}`;
    }
    const res = await pool.query(
        `SELECT DISTINCT e.id, e.full_name, e.telegram_id, e.role, tg.group_name,
                to_char(c.check_in_time AT TIME ZONE 'Asia/Ho_Chi_Minh', 'HH24:MI') AS checkin_time
         FROM public.tk_check_ins c
         JOIN public.employees e ON e.id = c.user_id
         JOIN public.telegram_groups tg ON tg.id = c.group_id
         WHERE c.date = $1::date
           AND e.is_active = TRUE
           ${groupFilter}
           AND NOT EXISTS (
               SELECT 1 FROM public.customer_records cr
               WHERE cr.record_date = $1::date AND cr.creator_employee_id = e.id
           )
           AND NOT EXISTS (
               SELECT 1 FROM public.daily_reports dr
               WHERE dr.report_date = $1::date AND dr.employee_id = e.id
           )
         ORDER BY tg.group_name ASC, e.full_name ASC
         LIMIT 50`,
        params
    );
    return res.rows;
}

export function registerCrossAuditRoutes({ app, pool }) {
    app.get('/api/admin/cross-audit/overview', async (req, res) => {
        try {
            const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date || ''))
                ? String(req.query.date)
                : getTodayVN();
            const monthStart = `${dateStr.slice(0, 7)}-01`;

            const [checkedInRes, missingReport, salesRes, debtSummaryRes, debtList, whRes] = await Promise.all([
                pool.query('SELECT COUNT(DISTINCT user_id)::int AS cnt FROM public.tk_check_ins WHERE date = $1::date', [dateStr])
                    .catch(() => ({ rows: [{ cnt: 0 }] })),
                queryCheckedInMissingReport(pool, { dateStr }).catch(() => []),
                pool.query(
                    `SELECT COUNT(*)::int AS total_records,
                            COUNT(*) FILTER (WHERE COALESCE(approval_status, 'PENDING') = 'PENDING')::int AS pending_count,
                            COUNT(*) FILTER (WHERE approval_status = 'APPROVED')::int AS approved_count,
                            COUNT(*) FILTER (WHERE sales_sheet_row_number IS NOT NULL)::int AS synced_count,
                            COUNT(*) FILTER (WHERE sales_sheet_row_number IS NULL AND COALESCE(approval_status, 'PENDING') <> 'REJECTED' AND tg.sales_sheet_id IS NOT NULL)::int AS unsynced_count,
                            COALESCE(SUM(paid_amount) FILTER (WHERE COALESCE(approval_status, 'PENDING') <> 'REJECTED'), 0)::bigint AS total_paid
                     FROM public.customer_records cr
                     JOIN public.telegram_groups tg ON tg.id = cr.group_id
                     WHERE cr.record_date >= $1::date`,
                    [monthStart]
                ).catch(() => ({ rows: [{}] })),
                pool.query(
                    `SELECT COUNT(*)::int AS debtor_count,
                            COALESCE(SUM(debt_amount), 0)::bigint AS total_debt
                     FROM public.customer_records
                     WHERE COALESCE(debt_amount, 0) > 0
                       AND COALESCE(approval_status, 'PENDING') <> 'REJECTED'
                       AND record_date >= $1::date`,
                    [monthStart]
                ).catch(() => ({ rows: [{ debtor_count: 0, total_debt: 0 }] })),
                queryDebtItems(pool, { limit: 15 }).catch(() => []),
                pool.query(
                    `SELECT COUNT(*)::int AS today_tx,
                            (SELECT COUNT(*)::int FROM public.tk_warehouse_outbox WHERE status IN ('PENDING', 'FAILED')) AS pending_outbox
                     FROM public.tk_warehouse_transactions
                     WHERE (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = $1::date`,
                    [dateStr]
                ).catch(() => ({ rows: [{ today_tx: 0, pending_outbox: 0 }] }))
            ]);

            res.json({
                success: true,
                date: dateStr,
                month: dateStr.slice(0, 7),
                attendanceVsReport: {
                    checkedInCount: Number(checkedInRes.rows[0]?.cnt || 0),
                    missingReportCount: missingReport.length,
                    missingEmployees: missingReport
                },
                salesSync: {
                    totalRecords: Number(salesRes.rows[0]?.total_records || 0),
                    pendingCount: Number(salesRes.rows[0]?.pending_count || 0),
                    approvedCount: Number(salesRes.rows[0]?.approved_count || 0),
                    syncedCount: Number(salesRes.rows[0]?.synced_count || 0),
                    unsyncedCount: Number(salesRes.rows[0]?.unsynced_count || 0),
                    totalPaid: Number(salesRes.rows[0]?.total_paid || 0)
                },
                debts: {
                    debtorCount: Number(debtSummaryRes.rows[0]?.debtor_count || 0),
                    totalDebt: Number(debtSummaryRes.rows[0]?.total_debt || 0),
                    items: debtList
                },
                warehouse: {
                    todayTransactions: Number(whRes.rows[0]?.today_tx || 0),
                    pendingOutbox: Number(whRes.rows[0]?.pending_outbox || 0)
                }
            });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });
}
