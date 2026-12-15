/**
 * Repository PostgreSQL cho Báo Cáo Cơ Sở (bot_role = 'branch_report').
 *
 * NGUYÊN TẮC AN TOÀN:
 * - CHỈ ĐỌC (SELECT) từ các bảng của timekeep (`tk_schedules`, `tk_leave_requests`,
 *   `company_holidays`, `employees`) để đồng bộ lịch nghỉ 1 chiều.
 * - TUYỆT ĐỐI KHÔNG ghi/sửa/xóa lên bất kỳ bảng `tk_*` hay `employees.is_active` nào.
 */

import { normalizeConfig, branchPhoneCounts } from '../../domain/branch-report-rules.js';
import { sameTelegramEmployeeSql } from '../../../timekeep/infrastructure/postgres/sibling-employee-sql.js';
import { maskCustomerPhone } from '../../../../packages/shared/mask-phone.js';

export async function getBranchPhoneCounts(pool, telegramGroupId, start, end) {
    const { rows } = await pool.query(`
        WITH linked AS (
            SELECT id FROM public.telegram_groups
            WHERE sync_routing->>'sales_group_id' = $1 AND is_active AND NOT COALESCE(is_deleted, false)
        )
        SELECT to_char(r.record_date, 'YYYY-MM-DD') AS day, r.phone, r.customer_type, r.tour_type
        FROM linked g LEFT JOIN public.customer_records r ON r.group_id = g.id
          AND r.record_date <= $2::date AND r.approval_status IS DISTINCT FROM 'REJECTED'
          AND coalesce(r.workflow_stage,'') NOT IN ('DELETED','BONG')`, [String(telegramGroupId), end]);
    if (!rows.length) return null;
    const records = rows.filter(r => r.day);
    const monthStart = end.slice(0, 7) + '-01';
    return {
        range: branchPhoneCounts(records, start, end),
        month: branchPhoneCounts(records, monthStart, end)
    };
}

export function createBranchReportRepository({ pool }) {
    async function findActiveBranchReportGroups() {
        const res = await pool.query(
            `SELECT id, telegram_group_id, group_name, bot_role, is_active, customer_sheet_id
             FROM telegram_groups
             WHERE bot_role = 'branch_report'
               AND is_active = TRUE
               AND COALESCE(is_deleted, FALSE) = FALSE
             ORDER BY group_name ASC`
        );
        return res.rows;
    }

    async function findGroupByTelegramId(telegramGroupId) {
        const res = await pool.query(
            `SELECT id, telegram_group_id, group_name, bot_role, is_active, customer_sheet_id
             FROM telegram_groups
             WHERE telegram_group_id = $1
               AND COALESCE(is_deleted, FALSE) = FALSE
             LIMIT 1`,
            [String(telegramGroupId)]
        );
        return res.rows[0] || null;
    }

    async function getConfig(telegramGroupId) {
        const res = await pool.query(
            `SELECT telegram_group_id, staff_fields, supplement_fields, positions, features,
                    schema_version, updated_by, updated_at
             FROM branch_report_configs
             WHERE telegram_group_id = $1`,
            [String(telegramGroupId)]
        );
        return normalizeConfig(res.rows[0] || null);
    }

    async function saveConfig({ telegramGroupId, staffFields, supplementFields, positions, features, updatedBy = null }) {
        const normalized = normalizeConfig({
            staff_fields: staffFields,
            supplement_fields: supplementFields,
            positions,
            features
        });

        const res = await pool.query(
            `INSERT INTO branch_report_configs
                (telegram_group_id, staff_fields, supplement_fields, positions, features, schema_version, updated_by, updated_at)
             VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, $5::jsonb, 1, $6, NOW())
             ON CONFLICT (telegram_group_id) DO UPDATE SET
                staff_fields = EXCLUDED.staff_fields,
                supplement_fields = EXCLUDED.supplement_fields,
                positions = EXCLUDED.positions,
                features = EXCLUDED.features,
                schema_version = branch_report_configs.schema_version + 1,
                updated_by = EXCLUDED.updated_by,
                updated_at = NOW()
             RETURNING telegram_group_id, staff_fields, supplement_fields, positions, features, schema_version, updated_by, updated_at`,
            [
                String(telegramGroupId),
                JSON.stringify(normalized.staff_fields),
                JSON.stringify(normalized.supplement_fields),
                JSON.stringify(normalized.positions),
                JSON.stringify(normalized.features),
                updatedBy
            ]
        );
        return normalizeConfig(res.rows[0]);
    }

    async function findEmployeeByTelegramIdInGroup(telegramGroupId, telegramUserId) {
        const tgStr = String(telegramUserId);
        const grpStr = String(telegramGroupId);
        // Ưu tiên hồ sơ thuộc đúng nhóm này, sau đó fallback hồ sơ active có cùng telegram_id
        const res = await pool.query(
            `SELECT e.id, e.full_name, e.telegram_id, e.role, e.position, e.is_active,
                    e.telegram_group_id, gm.status AS membership_status
             FROM employees e
             LEFT JOIN telegram_groups g ON g.id = e.group_id
             LEFT JOIN employee_group_memberships gm
               ON gm.employee_id = e.id AND gm.telegram_group_id = $1
             WHERE (
                 e.telegram_id = $2
                 OR $2 = ANY(array_remove(string_to_array(replace(COALESCE(e.telegram_id, ''), ' ', ''), ','), ''))
             )
               AND COALESCE(e.is_active, TRUE) = TRUE
             ORDER BY
               CASE WHEN e.telegram_group_id = $1 OR g.telegram_group_id = $1 OR gm.telegram_group_id = $1 THEN 0 ELSE 1 END ASC,
               e.created_at DESC
             LIMIT 1`,
            [grpStr, tgStr]
        );
        return res.rows[0] || null;
    }

    async function getMemberRoleStatus(telegramGroupId, telegramUserId) {
        const grpStr = String(telegramGroupId);
        const tgStr = String(telegramUserId);
        const countRes = await pool.query(
            `SELECT COUNT(*)::int AS cnt
             FROM group_sales_member_roles
             WHERE telegram_group_id = $1`,
            [grpStr]
        );
        const hasConfiguredRoles = Number(countRes.rows[0]?.cnt || 0) > 0;
        const roleRes = await pool.query(
            `SELECT telegram_group_id, telegram_id, username, full_name, display_name, position, role
             FROM group_sales_member_roles
             WHERE telegram_group_id = $1 AND telegram_id = $2
             LIMIT 1`,
            [grpStr, tgStr]
        );
        return {
            hasConfiguredRoles,
            memberRoleRow: roleRes.rows[0] || null
        };
    }

    /**
     * Lấy danh sách nhân sự thuộc nhóm báo cáo cơ sở (đang hoạt động, không PAUSED).
     * Hỗ trợ cả nhân sự đăng ký trực tiếp vào nhóm (employees.telegram_group_id)
     * lẫn nhân sự có membership ACTIVE trong employee_group_memberships.
     */
    async function findActiveGroupMembers(telegramGroupId) {
        const grpStr = String(telegramGroupId);
        const res = await pool.query(
            `WITH raw_members AS (
                 SELECT e.id, e.full_name, e.telegram_id, e.role, e.position,
                        COALESCE(gm.status, 'ACTIVE') AS gm_status, 1 AS prio
                 FROM employees e
                 LEFT JOIN telegram_groups g ON g.id = e.group_id
                 LEFT JOIN employee_group_memberships gm
                   ON gm.employee_id = e.id AND gm.telegram_group_id = $1
                 WHERE COALESCE(e.is_active, TRUE) = TRUE
                   AND (
                       e.telegram_group_id = $1
                       OR g.telegram_group_id = $1
                       OR gm.telegram_group_id = $1
                   )
                   AND COALESCE(gm.status, 'ACTIVE') <> 'PAUSED'
                 UNION ALL
                 SELECT COALESCE(e.id, gen_random_uuid()) AS id,
                        COALESCE(NULLIF(e.full_name, ''), NULLIF(sr.full_name, ''), NULLIF(sr.display_name, '')) AS full_name,
                        sr.telegram_id,
                        COALESCE(e.role, 'Nhân viên') AS role,
                        COALESCE(e.position, sr.position, 'Nhân viên') AS position,
                        'ACTIVE' AS gm_status,
                        2 AS prio
                 FROM group_sales_member_roles sr
                 LEFT JOIN employees e
                   ON COALESCE(e.is_active, TRUE) = TRUE
                  AND sr.telegram_id IS NOT NULL
                  AND TRIM(sr.telegram_id) <> ''
                  AND (
                      e.telegram_id = sr.telegram_id
                      OR sr.telegram_id = ANY(array_remove(string_to_array(replace(COALESCE(e.telegram_id, ''), ' ', ''), ','), ''))
                  )
                 WHERE sr.telegram_group_id = $1
                   AND UPPER(COALESCE(sr.role, '')) IN ('REPORTER', 'APPROVER')
                   AND UPPER(COALESCE(sr.role, '')) NOT IN ('BLOCKED', 'REMOVED', 'PAUSED', 'VIEWER')
                 UNION ALL
                 SELECT COALESCE(e.id, r.employee_id, gen_random_uuid()) AS id,
                        COALESCE(NULLIF(e.full_name, ''), NULLIF(r.staff_name, '')) AS full_name,
                        r.telegram_id,
                        COALESCE(e.role, 'Nhân viên') AS role,
                        COALESCE(e.position, r.position, 'Nhân viên') AS position,
                        'ACTIVE' AS gm_status,
                        3 AS prio
                 FROM branch_daily_reports r
                 LEFT JOIN employees e
                   ON (e.id = r.employee_id OR (r.telegram_id IS NOT NULL AND e.telegram_id = r.telegram_id))
                  AND COALESCE(e.is_active, TRUE) = TRUE
                 WHERE r.telegram_group_id = $1
                   AND r.report_date >= date_trunc('month', (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh'))::date
             ),
             cleaned AS (
                 SELECT *
                 FROM raw_members
                 WHERE COALESCE(TRIM(full_name), '') <> ''
                   AND full_name NOT LIKE '/%'
                   AND LOWER(TRIM(full_name)) NOT IN ('.', 'boss', 'test', 'tester', 'bot test')
             )
             SELECT DISTINCT ON (COALESCE(NULLIF(TRIM(telegram_id), ''), LOWER(TRIM(full_name))))
                    id, full_name, telegram_id, role, position
             FROM cleaned
             ORDER BY COALESCE(NULLIF(TRIM(telegram_id), ''), LOWER(TRIM(full_name))), prio ASC, full_name ASC`,
            [grpStr]
        );
        return res.rows;
    }

    /**
     * ĐỌC 1 CHIỀU từ timekeep (tk_schedules, tk_leave_requests, company_holidays)
     * và ghép với bảng miễn báo cáo riêng (branch_report_exemptions).
     */
    async function findExemptStatusForGroup({ telegramGroupId, reportDate, autoSyncTimekeepOff = true }) {
        const grpStr = String(telegramGroupId);

        // 1. Kiểm tra ngày nghỉ lễ toàn công ty (chỉ đọc)
        let isCompanyHoliday = false;
        let holidayName = null;
        if (autoSyncTimekeepOff) {
            const holRes = await pool.query(
                `SELECT name
                 FROM company_holidays
                 WHERE status = 'SCHEDULED'
                   AND $1::date BETWEEN start_date AND end_date
                 LIMIT 1`,
                [reportDate]
            );
            if (holRes.rows.length > 0) {
                isCompanyHoliday = true;
                holidayName = holRes.rows[0].name;
            }
        }

        // 2. Danh sách nhân sự nhóm báo cáo cơ sở
        const members = await findActiveGroupMembers(grpStr);

        // 3. Danh sách quản lý đã duyệt miễn báo cáo riêng (branch_report_exemptions)
        const exRes = await pool.query(
            `SELECT id, employee_id, telegram_id, staff_name, report_date::text AS report_date,
                    reason, status, approved_by, updated_at
             FROM branch_report_exemptions
             WHERE telegram_group_id = $1
               AND report_date = $2::date
               AND UPPER(status) = 'APPROVED'`,
            [grpStr, reportDate]
        );
        const manualExemptByTg = new Map();
        for (const row of exRes.rows) {
            manualExemptByTg.set(String(row.telegram_id), row);
        }

        // 4. Kiểm tra lịch nghỉ OFF & đơn nghỉ phép cả ngày APPROVED từ timekeep (CHỈ ĐỌC)
        const timekeepOffSet = new Set();
        const timekeepLeaveSet = new Set();

        if (autoSyncTimekeepOff && members.length > 0) {
            const memberByTg = new Map();
            for (const m of members) {
                const tokens = String(m.telegram_id || '').replace(/\s+/g, '').split(',').filter(Boolean);
                for (const t of tokens) memberByTg.set(t, m.id);
            }
            const allTgTokens = Array.from(memberByTg.keys());
            if (allTgTokens.length > 0) {
                const offRes = await pool.query(
                    `SELECT DISTINCT tk_tok AS tg_id
                     FROM tk_schedules s
                     JOIN employees e_tk ON s.user_id = e_tk.id
                     CROSS JOIN LATERAL unnest(array_remove(string_to_array(replace(COALESCE(e_tk.telegram_id, ''), ' ', ''), ','), '')) AS tk_tok
                     WHERE COALESCE(e_tk.is_active, TRUE) = TRUE
                       AND s.date = $2::date
                       AND UPPER(s.shift_type) = 'OFF'
                       AND tk_tok = ANY($1::text[])`,
                    [allTgTokens, reportDate]
                );
                for (const r of offRes.rows) {
                    const mId = memberByTg.get(String(r.tg_id));
                    if (mId) timekeepOffSet.add(mId);
                }

                const leaveRes = await pool.query(
                    `SELECT DISTINCT tk_tok AS tg_id
                     FROM tk_leave_requests lr
                     JOIN employees e_tk ON lr.user_id = e_tk.id
                     CROSS JOIN LATERAL unnest(array_remove(string_to_array(replace(COALESCE(e_tk.telegram_id, ''), ' ', ''), ','), '')) AS tk_tok
                     WHERE COALESCE(e_tk.is_active, TRUE) = TRUE
                       AND lr.date = $2::date
                       AND UPPER(lr.status) = 'APPROVED'
                       AND UPPER(lr.request_type) IN ('FULL_DAY', 'ABSENCE', 'OFF', 'SUDDEN_LEAVE')
                       AND tk_tok = ANY($1::text[])`,
                    [allTgTokens, reportDate]
                );
                for (const r of leaveRes.rows) {
                    const mId = memberByTg.get(String(r.tg_id));
                    if (mId) timekeepLeaveSet.add(mId);
                }
            }
        }

        const workingMembers = [];
        const exemptedMembers = [];

        for (const member of members) {
            const tgTokens = String(member.telegram_id || '')
                .replace(/\s+/g, '')
                .split(',')
                .filter(Boolean);
            const manualRow = tgTokens.map(t => manualExemptByTg.get(t)).find(Boolean) || null;

            if (isCompanyHoliday) {
                exemptedMembers.push({ ...member, exempt_source: `Nghỉ lễ: ${holidayName || 'Công ty'}` });
            } else if (manualRow) {
                exemptedMembers.push({
                    ...member,
                    exempt_source: manualRow.reason ? `QL duyệt: ${manualRow.reason}` : 'QL duyệt nghỉ',
                    exemption_id: manualRow.id
                });
            } else if (timekeepOffSet.has(member.id)) {
                exemptedMembers.push({ ...member, exempt_source: 'Lịch OFF (Check-in)' });
            } else if (timekeepLeaveSet.has(member.id)) {
                exemptedMembers.push({ ...member, exempt_source: 'Nghỉ phép đã duyệt' });
            } else {
                workingMembers.push(member);
            }
        }

        return {
            isCompanyHoliday,
            holidayName,
            allMembers: members,
            workingMembers,
            exemptedMembers,
            manualExemptions: exRes.rows
        };
    }

    async function upsertDailyReport({
        telegramGroupId,
        employeeId = null,
        telegramId,
        reportDate,
        staffName,
        position = '',
        formValues,
        computedValues,
        fieldsSnapshot,
        schemaVersion = 1,
        submittedBy = null,
        source = 'MINIAPP'
    }) {
        const res = await pool.query(
            `INSERT INTO branch_daily_reports
                (telegram_group_id, employee_id, telegram_id, report_date, staff_name, position,
                 form_values, computed_values, fields_snapshot, schema_version, edit_count, submitted_by, source, updated_at)
             VALUES ($1, $2, $3, $4::date, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb, $10, 0, $11, $12, NOW())
             ON CONFLICT (telegram_group_id, telegram_id, report_date) DO UPDATE SET
                employee_id = COALESCE(EXCLUDED.employee_id, branch_daily_reports.employee_id),
                staff_name = EXCLUDED.staff_name,
                position = EXCLUDED.position,
                form_values = EXCLUDED.form_values,
                computed_values = EXCLUDED.computed_values,
                fields_snapshot = EXCLUDED.fields_snapshot,
                schema_version = EXCLUDED.schema_version,
                edit_count = branch_daily_reports.edit_count + 1,
                submitted_by = EXCLUDED.submitted_by,
                source = EXCLUDED.source,
                updated_at = NOW()
             RETURNING id, telegram_group_id, employee_id, telegram_id, report_date::text AS report_date,
                       staff_name, position, form_values, computed_values, fields_snapshot,
                       schema_version, edit_count, source, telegram_message_id, created_at, updated_at`,
            [
                String(telegramGroupId),
                employeeId || null,
                String(telegramId),
                reportDate,
                staffName,
                position,
                JSON.stringify(formValues || {}),
                JSON.stringify(computedValues || {}),
                JSON.stringify(fieldsSnapshot || []),
                schemaVersion,
                submittedBy,
                String(source || 'MINIAPP')
            ]
        );
        return res.rows[0];
    }

    async function findReportByUserAndDate(telegramGroupId, telegramId, reportDate) {
        const res = await pool.query(
            `SELECT id, telegram_group_id, employee_id, telegram_id, report_date::text AS report_date,
                    staff_name, position, form_values, computed_values, fields_snapshot,
                    schema_version, edit_count, COALESCE(source, 'MINIAPP') AS source,
                    telegram_message_id, created_at, updated_at
             FROM branch_daily_reports
             WHERE telegram_group_id = $1 AND telegram_id = $2 AND report_date = $3::date
             LIMIT 1`,
            [String(telegramGroupId), String(telegramId), reportDate]
        );
        return res.rows[0] || null;
    }

    async function updateReportMessageId(reportId, telegramMessageId) {
        if (!reportId || !telegramMessageId) return null;
        const res = await pool.query(
            `UPDATE branch_daily_reports
             SET telegram_message_id = $2
             WHERE id = $1
             RETURNING id, telegram_message_id`,
            [reportId, String(telegramMessageId)]
        );
        return res.rows[0] || null;
    }

    async function getDailySummaryMessageId(telegramGroupId, reportDate) {
        const res = await pool.query(
            `SELECT telegram_message_id
             FROM public.branch_daily_summary_messages
             WHERE telegram_group_id = $1 AND report_date = $2::date
             LIMIT 1`,
            [String(telegramGroupId), reportDate]
        );
        return res.rows[0]?.telegram_message_id || null;
    }

    async function upsertDailySummaryMessageId(telegramGroupId, reportDate, telegramMessageId) {
        if (!telegramGroupId || !reportDate || !telegramMessageId) return null;
        const res = await pool.query(
            `INSERT INTO public.branch_daily_summary_messages
                (telegram_group_id, report_date, telegram_message_id, created_at, updated_at)
             VALUES ($1, $2::date, $3, NOW(), NOW())
             ON CONFLICT (telegram_group_id, report_date) DO UPDATE SET
                telegram_message_id = EXCLUDED.telegram_message_id,
                updated_at = NOW()
             RETURNING telegram_group_id, report_date::text AS report_date, telegram_message_id`,
            [String(telegramGroupId), reportDate, String(telegramMessageId)]
        );
        return res.rows[0] || null;
    }

    async function findReportsByGroupAndRange({ telegramGroupId, startDate, endDate }) {
        const res = await pool.query(
            `SELECT id, telegram_group_id, employee_id, telegram_id, report_date::text AS report_date,
                    staff_name, position, form_values, computed_values, fields_snapshot,
                    schema_version, edit_count, COALESCE(source, 'MINIAPP') AS source, created_at, updated_at
             FROM branch_daily_reports
             WHERE telegram_group_id = $1
               AND report_date >= $2::date
               AND report_date <= $3::date
             ORDER BY report_date DESC, staff_name ASC`,
            [String(telegramGroupId), startDate, endDate]
        );
        return res.rows;
    }

    async function findReportsByGroupAndDates({ telegramGroupId, dates = [] }) {
        const cleanDates = Array.from(new Set((dates || []).map(d => String(d || '').slice(0, 10)).filter(Boolean)));
        if (cleanDates.length === 0) return [];
        const res = await pool.query(
            `SELECT id, telegram_group_id, employee_id, telegram_id, report_date::text AS report_date,
                    staff_name, position, form_values, computed_values,
                    COALESCE(source, 'MINIAPP') AS source, updated_at
             FROM branch_daily_reports
             WHERE telegram_group_id = $1
               AND report_date = ANY($2::date[])`,
            [String(telegramGroupId), cleanDates]
        );
        return res.rows;
    }

    async function findReportById(id) {
        const res = await pool.query(
            `SELECT id, telegram_group_id, employee_id, telegram_id, report_date::text AS report_date,
                    staff_name, position, form_values, computed_values, fields_snapshot,
                    schema_version, edit_count, created_at, updated_at
             FROM branch_daily_reports
             WHERE id = $1
             LIMIT 1`,
            [id]
        );
        return res.rows[0] || null;
    }

    async function updateReportById({ id, staffName, position, formValues, computedValues, fieldsSnapshot, submittedBy }) {
        const res = await pool.query(
            `UPDATE branch_daily_reports
             SET staff_name = $2,
                 position = $3,
                 form_values = $4::jsonb,
                 computed_values = $5::jsonb,
                 fields_snapshot = $6::jsonb,
                 edit_count = edit_count + 1,
                 submitted_by = $7,
                 updated_at = NOW()
             WHERE id = $1
             RETURNING id, telegram_group_id, employee_id, telegram_id, report_date::text AS report_date,
                       staff_name, position, form_values, computed_values, fields_snapshot,
                       schema_version, edit_count, created_at, updated_at`,
            [
                id,
                staffName,
                position,
                JSON.stringify(formValues || {}),
                JSON.stringify(computedValues || {}),
                JSON.stringify(fieldsSnapshot || []),
                submittedBy
            ]
        );
        return res.rows[0] || null;
    }

    async function deleteReportById(id) {
        const res = await pool.query(
            `DELETE FROM branch_daily_reports WHERE id = $1 RETURNING id, telegram_group_id`,
            [id]
        );
        return res.rows[0] || null;
    }

    async function getSupplement(telegramGroupId, reportDate) {
        const res = await pool.query(
            `SELECT id, telegram_group_id, report_date::text AS report_date,
                    supplement_values, fields_snapshot, admin_note, updated_by, updated_at
             FROM branch_team_supplements
             WHERE telegram_group_id = $1 AND report_date = $2::date
             LIMIT 1`,
            [String(telegramGroupId), reportDate]
        );
        return res.rows[0] || null;
    }

    async function upsertSupplement({ telegramGroupId, reportDate, supplementValues, fieldsSnapshot, adminNote = '', updatedBy = null }) {
        const res = await pool.query(
            `INSERT INTO branch_team_supplements
                (telegram_group_id, report_date, supplement_values, fields_snapshot, admin_note, updated_by, updated_at)
             VALUES ($1, $2::date, $3::jsonb, $4::jsonb, $5, $6, NOW())
             ON CONFLICT (telegram_group_id, report_date) DO UPDATE SET
                supplement_values = EXCLUDED.supplement_values,
                fields_snapshot = EXCLUDED.fields_snapshot,
                admin_note = EXCLUDED.admin_note,
                updated_by = EXCLUDED.updated_by,
                updated_at = NOW()
             RETURNING id, telegram_group_id, report_date::text AS report_date,
                       supplement_values, fields_snapshot, admin_note, updated_by, updated_at`,
            [
                String(telegramGroupId),
                reportDate,
                JSON.stringify(supplementValues || {}),
                JSON.stringify(fieldsSnapshot || []),
                String(adminNote || '').trim(),
                updatedBy
            ]
        );
        return res.rows[0];
    }


    async function listExemptions({ telegramGroupId, reportDate }) {
        const res = await pool.query(
            `SELECT id, telegram_group_id, employee_id, telegram_id, staff_name,
                    report_date::text AS report_date, reason, status, approved_by, created_at, updated_at
             FROM branch_report_exemptions
             WHERE telegram_group_id = $1 AND report_date = $2::date
             ORDER BY staff_name ASC`,
            [String(telegramGroupId), reportDate]
        );
        return res.rows;
    }

    async function upsertExemption({ telegramGroupId, employeeId = null, telegramId, staffName = '', reportDate, reason = '', approvedBy = null }) {
        const res = await pool.query(
            `INSERT INTO branch_report_exemptions
                (telegram_group_id, employee_id, telegram_id, staff_name, report_date, reason, status, approved_by, updated_at)
             VALUES ($1, $2, $3, $4, $5::date, $6, 'APPROVED', $7, NOW())
             ON CONFLICT (telegram_group_id, telegram_id, report_date) DO UPDATE SET
                employee_id = COALESCE(EXCLUDED.employee_id, branch_report_exemptions.employee_id),
                staff_name = COALESCE(NULLIF(EXCLUDED.staff_name, ''), branch_report_exemptions.staff_name),
                reason = EXCLUDED.reason,
                status = 'APPROVED',
                approved_by = EXCLUDED.approved_by,
                updated_at = NOW()
             RETURNING id, telegram_group_id, employee_id, telegram_id, staff_name,
                       report_date::text AS report_date, reason, status, approved_by, updated_at`,
            [
                String(telegramGroupId),
                employeeId || null,
                String(telegramId),
                String(staffName || '').trim(),
                reportDate,
                String(reason || '').trim(),
                approvedBy
            ]
        );
        return res.rows[0];
    }


    async function deleteExemptionById(id) {
        const res = await pool.query(
            `DELETE FROM branch_report_exemptions WHERE id = $1 RETURNING id, telegram_group_id`,
            [id]
        );
        return res.rows[0] || null;
    }

    async function findExemptionById(id) {
        const res = await pool.query(
            `SELECT id, telegram_group_id FROM branch_report_exemptions WHERE id = $1 LIMIT 1`,
            [id]
        );
        return res.rows[0] || null;
    }

    async function findMonthReportsForUser({ telegramGroupId, telegramId, monthStart, endDate, excludeDate = null }) {
        const res = await pool.query(
            `SELECT id, staff_name, position, report_date::text AS report_date,
                    form_values, computed_values, COALESCE(source, 'MINIAPP') AS source
             FROM branch_daily_reports
             WHERE telegram_group_id = $1
               AND telegram_id = $2
               AND report_date >= $3::date
               AND report_date <= $4::date
               AND ($5::date IS NULL OR report_date <> $5::date)
             ORDER BY report_date ASC`,
            [String(telegramGroupId), String(telegramId), monthStart, endDate, excludeDate || null]
        );
        return res.rows;
    }

    async function findMonthReportsForGroup({ telegramGroupId, monthStart, endDate }) {
        const res = await pool.query(
            `SELECT id, telegram_id, staff_name, position, report_date::text AS report_date, form_values, computed_values
             FROM branch_daily_reports
             WHERE telegram_group_id = $1
               AND report_date >= $2::date
               AND report_date <= $3::date
             ORDER BY report_date ASC`,
            [String(telegramGroupId), monthStart, endDate]
        );
        return res.rows;
    }

    async function listEmployeeKpis({ telegramGroupId, monthKey }) {
        const res = await pool.query(
            `SELECT id, telegram_group_id, telegram_id, staff_name, month_key,
                    monthly_kpi_target,
                    COALESCE(new_customer_tbb_target, 0) AS new_customer_tbb_target,
                    COALESCE(new_customer_visit_target, 0) AS new_customer_visit_target,
                    COALESCE(new_customer_ds_target, 0) AS new_customer_ds_target,
                    COALESCE(old_customer_ds_target, 0) AS old_customer_ds_target,
                    COALESCE(require_new_kpi, FALSE) AS require_new_kpi,
                    COALESCE(require_old_kpi, FALSE) AS require_old_kpi,
                    updated_by, updated_at
             FROM branch_employee_kpis
             WHERE telegram_group_id = $1 AND month_key = $2
             ORDER BY staff_name ASC`,
            [String(telegramGroupId), String(monthKey)]
        );
        return res.rows;
    }

    async function getEmployeeKpi({ telegramGroupId, telegramId, monthKey }) {
        const res = await pool.query(
            `SELECT id, telegram_group_id, telegram_id, staff_name, month_key,
                    monthly_kpi_target,
                    COALESCE(new_customer_tbb_target, 0) AS new_customer_tbb_target,
                    COALESCE(new_customer_visit_target, 0) AS new_customer_visit_target,
                    COALESCE(new_customer_ds_target, 0) AS new_customer_ds_target,
                    COALESCE(old_customer_ds_target, 0) AS old_customer_ds_target,
                    COALESCE(require_new_kpi, FALSE) AS require_new_kpi,
                    COALESCE(require_old_kpi, FALSE) AS require_old_kpi,
                    updated_by, updated_at
             FROM branch_employee_kpis
             WHERE telegram_group_id = $1 AND telegram_id = $2 AND month_key = $3
             LIMIT 1`,
            [String(telegramGroupId), String(telegramId), String(monthKey)]
        );
        return res.rows[0] || null;
    }

    async function upsertEmployeeKpi({
        telegramGroupId,
        telegramId,
        staffName = '',
        monthKey,
        monthlyKpiTarget = 0,
        newCustomerTbbTarget = 0,
        newCustomerVisitTarget = 0,
        newCustomerDsTarget = 0,
        oldCustomerDsTarget = 0,
        requireNewKpi = false,
        requireOldKpi = false,
        updatedBy = null
    }) {
        const cleanTbb = Math.max(0, Math.round(Number(newCustomerTbbTarget) || 0));
        const cleanVisits = Math.max(0, Math.round((Number(newCustomerVisitTarget) || 0) * 100) / 100);
        const cleanNewDs = cleanTbb > 0 && cleanVisits > 0
            ? Math.round(cleanTbb * cleanVisits)
            : Math.max(0, Math.round(Number(newCustomerDsTarget) || 0));
        const cleanOldDs = Math.max(0, Math.round(Number(oldCustomerDsTarget) || 0));
        const totalTarget = (cleanNewDs + cleanOldDs) > 0
            ? (cleanNewDs + cleanOldDs)
            : Math.max(0, Math.round(Number(monthlyKpiTarget) || 0));

        const res = await pool.query(
            `INSERT INTO branch_employee_kpis
                (telegram_group_id, telegram_id, staff_name, month_key, monthly_kpi_target,
                 new_customer_tbb_target, new_customer_visit_target, new_customer_ds_target,
                 old_customer_ds_target, require_new_kpi, require_old_kpi, updated_by, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW())
             ON CONFLICT (telegram_group_id, telegram_id, month_key) DO UPDATE SET
                staff_name = COALESCE(NULLIF(EXCLUDED.staff_name, ''), branch_employee_kpis.staff_name),
                monthly_kpi_target = EXCLUDED.monthly_kpi_target,
                new_customer_tbb_target = EXCLUDED.new_customer_tbb_target,
                new_customer_visit_target = EXCLUDED.new_customer_visit_target,
                new_customer_ds_target = EXCLUDED.new_customer_ds_target,
                old_customer_ds_target = EXCLUDED.old_customer_ds_target,
                require_new_kpi = EXCLUDED.require_new_kpi,
                require_old_kpi = EXCLUDED.require_old_kpi,
                updated_by = EXCLUDED.updated_by,
                updated_at = NOW()
             RETURNING id, telegram_group_id, telegram_id, staff_name, month_key,
                       monthly_kpi_target, new_customer_tbb_target, new_customer_visit_target,
                       new_customer_ds_target, old_customer_ds_target, require_new_kpi, require_old_kpi,
                       updated_by, updated_at`,
            [
                String(telegramGroupId),
                String(telegramId),
                String(staffName || '').trim(),
                String(monthKey),
                totalTarget,
                cleanTbb,
                cleanVisits,
                cleanNewDs,
                cleanOldDs,
                Boolean(requireNewKpi),
                Boolean(requireOldKpi),
                updatedBy
            ]
        );
        return res.rows[0];
    }


    async function deleteEmployeeKpi({ telegramGroupId, telegramId, monthKey }) {
        const res = await pool.query(
            `DELETE FROM branch_employee_kpis
             WHERE telegram_group_id = $1 AND telegram_id = $2 AND month_key = $3
             RETURNING id`,
            [String(telegramGroupId), String(telegramId), String(monthKey)]
        );
        return res.rows[0] || null;
    }

    async function tryClaimCronRun({ telegramGroupId, jobType, reportDate }) {
        const res = await pool.query(
            `INSERT INTO branch_report_cron_dedup (telegram_group_id, job_type, report_date)
             VALUES ($1, $2, $3::date)
             ON CONFLICT (telegram_group_id, job_type, report_date) DO NOTHING
             RETURNING telegram_group_id`,
            [String(telegramGroupId), String(jobType), reportDate]
        );
        return res.rows.length > 0;
    }

    /**
     * Lấy danh sách khách hàng phát sinh trong N ngày gần nhất (mặc định 3 ngày)
     * từ tất cả nhóm Lễ tân / Bàn giao / Hồ sơ KH / Xét duyệt nối sang nhóm BCDS này.
     * Khi có `search` (tìm theo tên hoặc SĐT), mở rộng phạm vi tìm lên 30 ngày.
     */
    async function findRecentCustomersForBranch({ telegramGroupId, days = 3, search = '' }) {
        const tgId = String(telegramGroupId || '').trim();
        if (!tgId) return [];
        const q = String(search || '').trim();
        const digits = q.replace(/\D/g, '');
        const lookbackDays = q ? 30 : Math.max(1, Number(days) || 3);

        const linkedRes = await pool.query(
            `SELECT id FROM public.telegram_groups
             WHERE telegram_group_id = $1
                OR sync_routing->>'sales_group_id' = $1`,
            [tgId]
        );
        const groupIds = linkedRes.rows.map(r => r.id);
        if (groupIds.length === 0) return [];

        const params = [groupIds, lookbackDays];
        let searchClause = '';
        if (q) {
            params.push(`%${q}%`);
            const pIdx = params.length;
            if (digits.length >= 3) {
                params.push(`%${digits}%`);
                const dIdx = params.length;
                searchClause = `AND (
                    cr.customer_name ILIKE $${pIdx}
                    OR COALESCE(cr.consultant, '') ILIKE $${pIdx}
                    OR COALESCE(cr.service, '') ILIKE $${pIdx}
                    OR regexp_replace(COALESCE(cr.phone, ''), '[^0-9]', '', 'g') LIKE $${dIdx}
                )`;
            } else {
                searchClause = `AND (
                    cr.customer_name ILIKE $${pIdx}
                    OR COALESCE(cr.consultant, '') ILIKE $${pIdx}
                    OR COALESCE(cr.service, '') ILIKE $${pIdx}
                    OR COALESCE(cr.phone, '') ILIKE $${pIdx}
                )`;
            }
        }

        const res = await pool.query(
            `SELECT cr.id,
                    cr.record_date::text AS record_date,
                    cr.customer_name,
                    COALESCE(cr.phone, '') AS phone,
                    COALESCE(cr.customer_type, 'NEW') AS customer_type,
                    COALESCE(cr.consultant, '') AS consultant,
                    COALESCE(cr.service, '') AS service,
                    COALESCE(cr.bill_amount, 0)::numeric AS bill_amount,
                    COALESCE(cr.paid_amount, 0)::numeric AS paid_amount,
                    COALESCE(cr.debt_amount, 0)::numeric AS debt_amount,
                    cr.revenue_splits,
                    COALESCE(cr.approval_status, 'PENDING') AS approval_status,
                    COALESCE(cr.workflow_stage, '') AS workflow_stage
             FROM public.customer_records cr
             WHERE cr.group_id = ANY($1::uuid[])
               AND COALESCE(cr.approval_status, 'PENDING') <> 'REJECTED'
               AND cr.record_date >= ((NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date - ($2::int || ' days')::interval)::date
               ${searchClause}
             ORDER BY cr.record_date DESC, cr.created_at DESC
             LIMIT 100`,
            params
        );
        return res.rows.map(r => ({ ...r, phone: maskCustomerPhone(r.phone) }));
    }

    /**
     * Tự động tổng hợp số liệu đón khách & doanh số đã duyệt từ cụm Xét duyệt/Lễ tân/Bàn giao
     * nối sang nhóm BCDS này trong 1 ngày (dùng cho đối soát & tự động đổ số liệu sang BCDS).
     */
    async function aggregateApprovedSalesForBranch({ telegramGroupId, reportDate }) {
        const tgId = String(telegramGroupId || '').trim();
        if (!tgId || !reportDate) return { totals: { don_moi: 0, don_cu: 0, khach_bong: 0, ds_moi: 0, ds_cu: 0, ds_tong: 0, bill_tong: 0, debt_tong: 0 }, by_staff: [] };
        const linkedRes = await pool.query(
            `SELECT id FROM public.telegram_groups
             WHERE (telegram_group_id = $1 OR sync_routing->>'sales_group_id' = $1)
               AND is_active AND NOT COALESCE(is_deleted, false)`,
            [tgId]
        );
        const groupIds = linkedRes.rows.map(r => r.id);
        if (groupIds.length === 0) {
            return { totals: { don_moi: 0, don_cu: 0, khach_bong: 0, ds_moi: 0, ds_cu: 0, ds_tong: 0, bill_tong: 0, debt_tong: 0 }, by_staff: [] };
        }
        const [recRes, histRes] = await Promise.all([
            pool.query(
                `SELECT id, customer_name, COALESCE(phone, '') AS phone,
                        customer_type, tour_type, workflow_stage, approval_status,
                        COALESCE(bill_amount, 0)::numeric AS bill_amount,
                        COALESCE(paid_amount, 0)::numeric AS paid_amount,
                        COALESCE(debt_amount, 0)::numeric AS debt_amount,
                        payment_breakdown, consultant, revenue_splits
                 FROM public.customer_records
                 WHERE group_id = ANY($1::uuid[])
                   AND record_date = $2::date
                   AND workflow_stage IS DISTINCT FROM 'DELETED'`,
                [groupIds, reportDate]
            ),
            pool.query(
                `SELECT DISTINCT phone, right(regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g'), 5) AS phone_tail
                 FROM public.customer_records
                 WHERE group_id = ANY($1::uuid[])
                   AND record_date < $2::date
                   AND coalesce(workflow_stage,'') NOT IN ('DELETED','BONG')
                   AND approval_status IS DISTINCT FROM 'REJECTED'
                   AND length(regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g')) >= 4`,
                [groupIds, reportDate]
            )
        ]);
        const historicalPhones = new Set((histRes.rows || []).map(r => r.phone_tail).filter(Boolean));
        const totals = { tong_khach: 0, don_moi: 0, don_cu: 0, khach_bong: 0, ds_moi: 0, ds_cu: 0, ds_tong: 0, vat_tong: 0, ds_sau_vat: 0, bill_tong: 0, debt_tong: 0 };
        const staffMap = new Map();
        // Đếm đầu khách duy nhất theo 5 số cuối SĐT (fallback tên KH) — KHÔNG đếm theo số lượng nhân viên báo cáo
        const visitByKey = new Map();
        const getPhoneTail = (r) => {
            const digits = String(r.phone || '').replace(/\D/g, '');
            return digits.length >= 5 ? digits.slice(-5) : '';
        };
        const getVisitKey = (r) => {
            const tail = getPhoneTail(r);
            if (tail) return `p:${tail}`;
            const name = String(r.customer_name || '').toLowerCase().replace(/\s+/g, ' ').trim();
            return name ? `n:${name}` : `id:${r.id}`;
        };
        const addStaff = (rawName, isOld, amount) => {
            const name = String(rawName || '').trim();
            if (!name || amount <= 0) return;
            const key = name.toLowerCase();
            if (!staffMap.has(key)) staffMap.set(key, { name, ds_moi: 0, ds_cu: 0, ds_tong: 0, count: 0 });
            const row = staffMap.get(key);
            row.ds_tong += amount;
            if (isOld) row.ds_cu += amount;
            else row.ds_moi += amount;
            row.count += 1;
        };
        for (const r of recRes.rows) {
            const tail = getPhoneTail(r);
            const isReturningByPhone = Boolean(tail && historicalPhones.has(tail));
            const isOld = isReturningByPhone || r.customer_type === 'OLD' || r.tour_type === 'KC' || r.tour_type === 'TTCN';
            const vKey = getVisitKey(r);
            const isBong = r.workflow_stage === 'BONG';
            const isRejected = r.approval_status === 'REJECTED';
            if (!isRejected || isBong) {
                const prev = visitByKey.get(vKey);
                if (!prev) {
                    visitByKey.set(vKey, { isOld, isBong });
                } else {
                    if (!isBong) prev.isBong = false;
                    if (isOld) prev.isOld = true;
                }
            }
            if (isBong || isRejected) continue;
            if (r.approval_status !== 'APPROVED') continue;
            const paid = Number(r.paid_amount || 0);
            const bill = Number(r.bill_amount || 0);
            const debt = Number(r.debt_amount || 0);
            let pb = r.payment_breakdown;
            if (typeof pb === 'string') { try { pb = JSON.parse(pb); } catch { pb = {}; } }
            const vat = Math.max(0, Number(pb?.vat_amount || 0));
            const netPaid = Math.max(0, paid - vat);
            totals.bill_tong += bill;
            totals.ds_tong += paid;
            totals.vat_tong += vat;
            totals.ds_sau_vat += netPaid;
            totals.debt_tong += debt;
            if (isOld) totals.ds_cu += netPaid;
            else totals.ds_moi += netPaid;
            const splits = Array.isArray(r.revenue_splits) ? r.revenue_splits : [];
            if (splits.length > 0) {
                for (const s of splits) addStaff(s?.name, isOld, Number(s?.amount || 0));
            } else if (netPaid > 0) {
                addStaff(r.consultant, isOld, netPaid);
            }
        }
        for (const visit of visitByKey.values()) {
            if (visit.isBong) totals.khach_bong += 1;
        }
        const counts = branchPhoneCounts([
            ...histRes.rows.map(r => ({ day: '', phone: r.phone || r.phone_tail })),
            ...recRes.rows.map(r => ({ ...r, day: reportDate }))
        ], reportDate, reportDate);
        totals.don_moi = counts.newC;
        totals.don_cu = counts.oldC;
        totals.tong_khach = counts.totalC;
        return {
            totals,
            by_staff: [...staffMap.values()].sort((a, b) => b.ds_tong - a.ds_tong)
        };
    }

    return {
        findActiveBranchReportGroups,
        getBranchPhoneCounts: (id, start, end) => getBranchPhoneCounts(pool, id, start, end),
        findGroupByTelegramId,
        getConfig,
        saveConfig,
        findEmployeeByTelegramIdInGroup,
        getMemberRoleStatus,
        findActiveGroupMembers,
        findExemptStatusForGroup,
        upsertDailyReport,
        findReportByUserAndDate,
        updateReportMessageId,
        getDailySummaryMessageId,
        upsertDailySummaryMessageId,
        findReportsByGroupAndRange,
        findReportsByGroupAndDates,
        findReportById,
        updateReportById,
        deleteReportById,
        getSupplement,
        upsertSupplement,
        listExemptions,
        upsertExemption,
        deleteExemptionById,
        findExemptionById,
        findMonthReportsForUser,
        findMonthReportsForGroup,
        listEmployeeKpis,
        getEmployeeKpi,
        upsertEmployeeKpi,
        deleteEmployeeKpi,
        tryClaimCronRun,
        findRecentCustomersForBranch,
        aggregateApprovedSalesForBranch
    };
}
