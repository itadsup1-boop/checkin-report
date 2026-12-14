/**
 * Truy vấn PostgreSQL cho module Lead Routing (`crm_leads` & `crm_lead_routing_rules`).
 */
import { generateLeadCode, LEAD_STATUS, normalizePhoneDigits } from '../../domain/lead-rules.js';

export function createLeadRepository({ pool }) {
    async function getRuleByBranch(branchCode) {
        const res = await pool.query(
            'SELECT * FROM public.crm_lead_routing_rules WHERE branch_code = $1 LIMIT 1',
            [String(branchCode || 'US').toUpperCase()]
        );
        return res.rows[0] || null;
    }

    async function listRules() {
        const res = await pool.query('SELECT * FROM public.crm_lead_routing_rules ORDER BY branch_code ASC');
        return res.rows;
    }

    async function updateRule(branchCode, patch = {}) {
        const res = await pool.query(
            `UPDATE public.crm_lead_routing_rules
             SET mode = COALESCE($2, mode),
                 sla_remind_minutes = COALESCE($3, sla_remind_minutes),
                 sla_reassign_minutes = COALESCE($4, sla_reassign_minutes),
                 page_group_id = COALESCE($5, page_group_id),
                 tele_group_id = COALESCE($6, tele_group_id),
                 appointment_group_id = COALESCE($7, appointment_group_id),
                 reception_group_id = COALESCE($8, reception_group_id),
                 enabled = COALESCE($9, enabled),
                 source_sheet_id = CASE WHEN $10::boolean THEN $11 ELSE source_sheet_id END,
                 source_sheet_tab = CASE WHEN $12::boolean THEN $13 ELSE source_sheet_tab END,
                 updated_at = NOW()
             WHERE branch_code = $1
             RETURNING *`,
            [
                String(branchCode || 'US').toUpperCase(),
                patch.mode ?? null,
                patch.sla_remind_minutes ?? null,
                patch.sla_reassign_minutes ?? null,
                patch.page_group_id ?? null,
                patch.tele_group_id ?? null,
                patch.appointment_group_id ?? null,
                patch.reception_group_id ?? null,
                patch.enabled ?? null,
                Object.prototype.hasOwnProperty.call(patch, 'source_sheet_id'),
                patch.source_sheet_id || null,
                Object.prototype.hasOwnProperty.call(patch, 'source_sheet_tab'),
                patch.source_sheet_tab || null
            ]
        );
        return res.rows[0] || null;
    }

    async function setLastAssignedTele(branchCode, teleTelegramId) {
        await pool.query(
            `UPDATE public.crm_lead_routing_rules SET last_assigned_tele_id = $2, updated_at = NOW() WHERE branch_code = $1`,
            [String(branchCode || 'US').toUpperCase(), teleTelegramId ? String(teleTelegramId) : null]
        );
    }

    /** Kiểm tra trùng số trong 7 ngày gần nhất đang có Tele chăm, và lịch sử khách cũ 365 ngày. */
    async function lookupPhoneHistory(phoneDigits) {
        const tail = normalizePhoneDigits(phoneDigits).slice(-8);
        if (tail.length < 7) return { activeLead: null, previousCustomer: null };

        const [leadRes, custRes] = await Promise.all([
            pool.query(
                `SELECT id, lead_code, status, assigned_tele_id, assigned_tele_name, branch_code, created_at
                 FROM public.crm_leads
                 WHERE right(phone_digits, 8) = $1
                   AND created_at >= NOW() - INTERVAL '7 days'
                   AND status NOT IN ('JUNK')
                 ORDER BY created_at DESC LIMIT 1`,
                [tail]
            ),
            pool.query(
                `SELECT customer_name, service, consultant, record_date::text AS record_date
                 FROM public.customer_records
                 WHERE right(regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g'), 8) = $1
                   AND workflow_stage IS DISTINCT FROM 'DELETED'
                 ORDER BY record_date DESC, created_at DESC LIMIT 1`,
                [tail]
            )
        ]);
        return {
            activeLead: leadRes.rows[0] || null,
            previousCustomer: custRes.rows[0] || null
        };
    }

    /**
     * Lấy danh sách Tele đủ điều kiện chia số:
     * Ưu tiên Tele đã check-in hôm nay trong `tk_check_ins`; nếu chưa có ai check-in thì fallback danh sách Tele đang active của nhóm `tele_group_id`.
     */
    async function findEligibleTeleCandidates(teleGroupId, todayVN) {
        if (!teleGroupId) return [];
        const checkedIn = await pool.query(
            `SELECT DISTINCT e.telegram_id::text AS telegram_id, COALESCE(NULLIF(e.full_name, ''), e.telegram_username, e.telegram_id::text) AS name
             FROM public.employees e
             JOIN public.tk_check_ins ci ON ci.user_id = e.id AND ci.date = $2::date AND ci.status <> 'REJECTED'
             WHERE COALESCE(e.is_active, true) = true
               AND e.telegram_id IS NOT NULL
               AND (
                 e.telegram_group_id = $1
                 OR e.group_id = (SELECT id FROM public.telegram_groups WHERE telegram_group_id = $1 LIMIT 1)
                 OR EXISTS (
                   SELECT 1 FROM public.employee_group_memberships m
                   WHERE m.employee_id = e.id AND m.telegram_group_id = $1 AND m.status = 'ACTIVE'
                 )
               )
             ORDER BY name ASC`,
            [String(teleGroupId), todayVN]
        );
        if (checkedIn.rows.length > 0) return checkedIn.rows;

        const fallback = await pool.query(
            `SELECT DISTINCT e.telegram_id::text AS telegram_id, COALESCE(NULLIF(e.full_name, ''), e.telegram_username, e.telegram_id::text) AS name
             FROM public.employees e
             WHERE COALESCE(e.is_active, true) = true
               AND e.telegram_id IS NOT NULL
               AND (
                 e.telegram_group_id = $1
                 OR e.group_id = (SELECT id FROM public.telegram_groups WHERE telegram_group_id = $1 LIMIT 1)
                 OR EXISTS (
                   SELECT 1 FROM public.employee_group_memberships m
                   WHERE m.employee_id = e.id AND m.telegram_group_id = $1 AND m.status = 'ACTIVE'
                 )
               )
             ORDER BY name ASC`,
            [String(teleGroupId)]
        );
        return fallback.rows;
    }

    async function createLead(data, todayVN) {
        const seqRes = await pool.query(
            `SELECT COUNT(*)::int + 1 AS next_seq FROM public.crm_leads WHERE (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = $1::date`,
            [todayVN]
        );
        const leadCode = generateLeadCode(todayVN, seqRes.rows[0]?.next_seq || 1);
        const res = await pool.query(
            `INSERT INTO public.crm_leads
             (lead_code, branch_code, customer_name, phone, phone_digits, source_page, service_interest, notes,
              is_returning_customer, previous_visit_summary, status, created_by_tg_id, created_by_name,
              assigned_tele_id, assigned_tele_name, assigned_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
             RETURNING *`,
            [
                leadCode,
                data.branchCode || 'US',
                data.customerName,
                data.phone,
                data.phoneDigits,
                data.sourcePage || null,
                data.serviceInterest || null,
                data.notes || null,
                Boolean(data.isReturningCustomer),
                data.previousVisitSummary || null,
                data.assignedTeleId ? LEAD_STATUS.ASSIGNED : LEAD_STATUS.NEW,
                data.createdByTgId ? String(data.createdByTgId) : null,
                data.createdByName || null,
                data.assignedTeleId ? String(data.assignedTeleId) : null,
                data.assignedTeleName || null,
                data.assignedTeleId ? new Date() : null
            ]
        );
        return res.rows[0];
    }

    async function findById(id) {
        const res = await pool.query('SELECT * FROM public.crm_leads WHERE id = $1 LIMIT 1', [id]);
        return res.rows[0] || null;
    }

    async function updateLeadStatus(id, fields = {}) {
        const res = await pool.query(
            `UPDATE public.crm_leads
             SET status = COALESCE($2, status),
                 claimed_at = COALESCE($3, claimed_at),
                 called_at = COALESCE($4, called_at),
                 booked_at = COALESCE($5, booked_at),
                 appointment_date = COALESCE($6::date, appointment_date),
                 appointment_time = COALESCE($7, appointment_time),
                 appointment_id = COALESCE($8, appointment_id),
                 tele_message_id = COALESCE($9, tele_message_id),
                 notes = COALESCE($10, notes),
                 updated_at = NOW()
             WHERE id = $1
             RETURNING *`,
            [
                id,
                fields.status ?? null,
                fields.claimedAt ?? null,
                fields.calledAt ?? null,
                fields.bookedAt ?? null,
                fields.appointmentDate ?? null,
                fields.appointmentTime ?? null,
                fields.appointmentId ?? null,
                fields.teleMessageId ?? null,
                fields.notes ?? null
            ]
        );
        return res.rows[0] || null;
    }

    async function markSlaReminded(id) {
        await pool.query('UPDATE public.crm_leads SET sla_reminded_at = NOW(), updated_at = NOW() WHERE id = $1', [id]);
    }

    async function reassignLead(id, nextTele) {
        const res = await pool.query(
            `UPDATE public.crm_leads
             SET assigned_tele_id = $2,
                 assigned_tele_name = $3,
                 assigned_at = NOW(),
                 sla_reminded_at = NULL,
                 reassign_count = reassign_count + 1,
                 updated_at = NOW()
             WHERE id = $1
             RETURNING *`,
            [id, String(nextTele.telegram_id), nextTele.name]
        );
        return res.rows[0] || null;
    }

    async function findOpenAssignedLeads() {
        const res = await pool.query(
            `SELECT * FROM public.crm_leads
             WHERE status = 'ASSIGNED' AND assigned_at IS NOT NULL
             ORDER BY assigned_at ASC
             LIMIT 100`
        );
        return res.rows;
    }

    async function linkArrivalByPhone(phoneDigits, customerRecordId) {
        const tail = normalizePhoneDigits(phoneDigits).slice(-7);
        if (tail.length < 4) return null;
        const res = await pool.query(
            `UPDATE public.crm_leads
             SET status = CASE WHEN status IN ('CONVERTED') THEN status ELSE 'ARRIVED' END,
                 arrived_at = COALESCE(arrived_at, NOW()),
                 customer_record_id = COALESCE(customer_record_id, $2),
                 updated_at = NOW()
             WHERE id = (
                 SELECT id FROM public.crm_leads
                 WHERE right(phone_digits, $3) = $1
                   AND created_at >= NOW() - INTERVAL '30 days'
                   AND status NOT IN ('JUNK')
                 ORDER BY created_at DESC LIMIT 1
             )
             RETURNING *`,
            [tail, customerRecordId, tail.length]
        );
        return res.rows[0] || null;
    }

    async function markOutcomeByCustomerRecord(customerRecordId, status) {
        if (!customerRecordId) return null;
        const res = await pool.query(
            `UPDATE public.crm_leads
             SET status = $2,
                 converted_at = CASE WHEN $2 = 'CONVERTED' THEN COALESCE(converted_at, NOW()) ELSE converted_at END,
                 updated_at = NOW()
             WHERE customer_record_id = $1
             RETURNING *`,
            [customerRecordId, status]
        );
        return res.rows[0] || null;
    }

    async function getFunnelSummary({ branchCode = null, month = null } = {}) {
        const params = [];
        let where = 'WHERE 1=1';
        if (branchCode && branchCode !== 'ALL') {
            params.push(String(branchCode).toUpperCase());
            where += ` AND branch_code = $${params.length}`;
        }
        if (month) {
            params.push(`${month}-01`);
            where += ` AND (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date >= $${params.length}::date
                       AND (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date < ($${params.length}::date + INTERVAL '1 month')`;
        }
        const res = await pool.query(
            `SELECT
                COUNT(*)::int AS total_leads,
                COUNT(*) FILTER (WHERE status NOT IN ('JUNK'))::int AS valid_leads,
                COUNT(*) FILTER (WHERE claimed_at IS NOT NULL OR called_at IS NOT NULL)::int AS contacted,
                COUNT(*) FILTER (WHERE booked_at IS NOT NULL OR status IN ('BOOKED','ARRIVED','CONVERTED','BONG'))::int AS booked,
                COUNT(*) FILTER (WHERE arrived_at IS NOT NULL OR status IN ('ARRIVED','CONVERTED','BONG'))::int AS arrived,
                COUNT(*) FILTER (WHERE status = 'CONVERTED')::int AS converted,
                COUNT(*) FILTER (WHERE status = 'BONG')::int AS bong,
                COUNT(*) FILTER (WHERE status = 'JUNK')::int AS junk,
                COALESCE(SUM(reassign_count), 0)::int AS sla_reassignments
             FROM public.crm_leads
             ${where}`,
            params
        );
        return res.rows[0] || {};
    }

    async function listRecentLeads({ branchCode = null, status = null, limit = 50 } = {}) {
        const params = [];
        let where = 'WHERE 1=1';
        if (branchCode && branchCode !== 'ALL') {
            params.push(String(branchCode).toUpperCase());
            where += ` AND branch_code = $${params.length}`;
        }
        if (status && status !== 'ALL') {
            params.push(status);
            where += ` AND status = $${params.length}`;
        }
        params.push(Math.min(200, Math.max(1, Number(limit) || 50)));
        const res = await pool.query(
            `SELECT * FROM public.crm_leads ${where} ORDER BY created_at DESC LIMIT $${params.length}`,
            params
        );
        return res.rows;
    }

    return {
        getRuleByBranch,
        listRules,
        updateRule,
        setLastAssignedTele,
        lookupPhoneHistory,
        findEligibleTeleCandidates,
        createLead,
        findById,
        updateLeadStatus,
        markSlaReminded,
        reassignLead,
        findOpenAssignedLeads,
        linkArrivalByPhone,
        markOutcomeByCustomerRecord,
        getFunnelSummary,
        listRecentLeads
    };
}
