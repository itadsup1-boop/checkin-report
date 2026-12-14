/**
 * SQL quản trị Form báo cáo theo nhóm Telegram & CRUD hồ sơ xét duyệt doanh số trên Web Admin.
 */

export function createCustomerFormRepository({ pool }) {
    /* ---------- Nhóm Telegram ---------- */

    async function listTelegramGroups() {
        const res = await pool.query(
            `SELECT id, telegram_group_id, group_name, bot_role, is_active, sales_sheet_id, sync_routing
             FROM public.telegram_groups
             WHERE COALESCE(is_deleted, false) = false
             ORDER BY group_name ASC`
        );
        return res.rows;
    }

    async function updateGroupSyncRoutingById(groupId, syncRouting) {
        const res = await pool.query(
            `UPDATE public.telegram_groups
             SET sync_routing = $2::jsonb
             WHERE id = $1
             RETURNING id, telegram_group_id, group_name, sync_routing`,
            [groupId, JSON.stringify(syncRouting || {})]
        );
        return res.rows[0] || null;
    }

    async function updateGroupSalesSheetById(groupId, salesSheetId) {
        const res = await pool.query(
            `UPDATE public.telegram_groups
             SET sales_sheet_id = $2
             WHERE id = $1
             RETURNING id, telegram_group_id, group_name, sales_sheet_id`,
            [groupId, salesSheetId || null]
        );
        return res.rows[0] || null;
    }

    /* ---------- Form báo cáo theo từng nhóm ---------- */

    async function listForms({ groupId } = {}) {
        const params = [];
        let where = 'WHERE 1=1';
        if (groupId) {
            params.push(groupId);
            where += ` AND f.group_id = $${params.length}`;
        }
        const res = await pool.query(
            `SELECT f.*, tg.group_name, tg.telegram_group_id, tg.bot_role, tg.sales_sheet_id
             FROM public.group_report_forms f
             JOIN public.telegram_groups tg ON tg.id = f.group_id
             ${where}
             ORDER BY f.updated_at DESC, f.created_at DESC`,
            params
        );
        return res.rows;
    }

    async function createForm({ groupId, formName, effectiveNote, requireInvoiceMedia, fields }) {
        const res = await pool.query(
            `INSERT INTO public.group_report_forms
             (group_id, form_name, effective_note, require_invoice_media, fields)
             VALUES ($1, $2, $3, $4, $5::jsonb)
             RETURNING *`,
            [groupId, formName, effectiveNote || '', Boolean(requireInvoiceMedia), JSON.stringify(fields || [])]
        );
        return res.rows[0];
    }

    async function updateForm(formId, { formName, effectiveNote, requireInvoiceMedia, fields, isActive }) {
        const res = await pool.query(
            `UPDATE public.group_report_forms
             SET form_name = COALESCE($2, form_name),
                 effective_note = COALESCE($3, effective_note),
                 require_invoice_media = COALESCE($4, require_invoice_media),
                 fields = COALESCE($5::jsonb, fields),
                 is_active = COALESCE($6, is_active),
                 updated_at = NOW()
             WHERE id = $1
             RETURNING *`,
            [
                formId,
                formName ?? null,
                effectiveNote ?? null,
                requireInvoiceMedia ?? null,
                fields ? JSON.stringify(fields) : null,
                isActive ?? null
            ]
        );
        return res.rows[0] || null;
    }

    async function deleteForm(formId) {
        const res = await pool.query(
            'DELETE FROM public.group_report_forms WHERE id = $1 RETURNING id',
            [formId]
        );
        return res.rows[0] || null;
    }

    /* ---------- CRUD hồ sơ xét duyệt doanh số trên Web Admin ---------- */

    async function listSalesRecords({ groupId, month, status } = {}) {
        const params = [];
        let where = 'WHERE 1=1';
        if (groupId) {
            params.push(groupId);
            where += ` AND r.group_id = $${params.length}`;
        }
        if (month && /^\d{4}-\d{2}$/.test(month)) {
            params.push(`${month}-01`);
            where += ` AND r.record_date >= $${params.length}::date AND r.record_date < ($${params.length}::date + INTERVAL '1 month')`;
        }
        if (status && status !== 'ALL') {
            params.push(status);
            where += ` AND COALESCE(r.approval_status, 'PENDING') = $${params.length}`;
        }
        const res = await pool.query(
            `SELECT r.*, tg.group_name, tg.telegram_group_id, tg.sales_sheet_id,
                    e.full_name AS creator_name
             FROM public.customer_records r
             JOIN public.telegram_groups tg ON tg.id = r.group_id
             LEFT JOIN public.employees e ON e.id = r.creator_employee_id
             ${where}
             ORDER BY r.record_date DESC, r.created_at DESC
             LIMIT 300`,
            params
        );
        return res.rows;
    }

    async function createSalesRecord(data) {
        const res = await pool.query(
            `INSERT INTO public.customer_records
             (group_id, record_date, consultant, customer_type, customer_name, address, phone,
              service, gift, bill_amount, paid_amount, debt_amount, operator, warranty,
              invoice_code, tour_type, doctor_name, nurse_ktv, tele_name, course_detail,
              funnel, commitment, debt_due_date, payment_breakdown, revenue_splits,
              sales_note, custom_fields, approval_status)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
                     $15, $16, $17, $18, $19, $20, $21, $22, $23, $24::jsonb, $25::jsonb,
                     $26, $27::jsonb, 'PENDING')
             RETURNING *`,
            [
                data.groupId, data.recordDate, data.consultant || '', data.customerType || 'NEW',
                data.customerName, data.address || null, data.phone || '', data.service || '',
                data.gift || null, data.billAmount, data.paidAmount, data.debtAmount,
                data.operator || data.nurseKtv || '', data.warranty || null,
                data.invoiceCode || null, data.tourType || 'KM', data.doctorName || null,
                data.nurseKtv || null, data.teleName || null, data.courseDetail || null,
                data.funnel || null, data.commitment || null, data.debtDueDate || null,
                JSON.stringify(data.paymentBreakdown || {}), JSON.stringify(data.revenueSplits || []),
                data.salesNote || null, JSON.stringify(data.customFields || {})
            ]
        );
        return res.rows[0];
    }

    async function updateSalesRecord(recordId, data) {
        const res = await pool.query(
            `UPDATE public.customer_records
             SET record_date = COALESCE($2, record_date),
                 consultant = COALESCE($3, consultant),
                 customer_type = COALESCE($4, customer_type),
                 customer_name = COALESCE($5, customer_name),
                 phone = COALESCE($6, phone),
                 service = COALESCE($7, service),
                 gift = $8,
                 bill_amount = $9,
                 paid_amount = $10,
                 debt_amount = $11,
                 operator = COALESCE($12, operator),
                 warranty = $13,
                 tour_type = COALESCE($14, tour_type),
                 doctor_name = $15,
                 nurse_ktv = $16,
                 funnel = $17,
                 commitment = $18,
                 debt_due_date = $19,
                 payment_breakdown = $20::jsonb,
                 revenue_splits = $21::jsonb,
                 sales_note = $22,
                 custom_fields = $23::jsonb
             WHERE id = $1
             RETURNING *`,
            [
                recordId, data.recordDate || null, data.consultant, data.customerType,
                data.customerName, data.phone, data.service, data.gift || null,
                data.billAmount, data.paidAmount, data.debtAmount,
                data.operator || data.nurseKtv || '', data.warranty || null,
                data.tourType, data.doctorName || null, data.nurseKtv || null,
                data.funnel || null, data.commitment || null, data.debtDueDate || null,
                JSON.stringify(data.paymentBreakdown || {}), JSON.stringify(data.revenueSplits || []),
                data.salesNote || null, JSON.stringify(data.customFields || {})
            ]
        );
        return res.rows[0] || null;
    }

    async function deleteSalesRecord(recordId) {
        const cur = await pool.query(
            `SELECT r.id, r.sales_sheet_row_number, r.customer_name, r.phone, tg.sales_sheet_id
             FROM public.customer_records r
             LEFT JOIN public.telegram_groups tg ON tg.id = r.group_id
             WHERE r.id = $1 LIMIT 1`,
            [recordId]
        );
        if (!cur.rows[0]) return null;
        await pool.query('DELETE FROM public.customer_records WHERE id = $1', [recordId]);
        return cur.rows[0];
    }

    return {
        listTelegramGroups,
        updateGroupSalesSheetById,
        updateGroupSyncRoutingById,
        listForms,
        createForm,
        updateForm,
        deleteForm,
        listSalesRecords,
        createSalesRecord,
        updateSalesRecord,
        deleteSalesRecord
    };
}
