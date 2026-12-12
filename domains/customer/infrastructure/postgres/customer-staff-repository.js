/**
 * SQL quản trị đăng ký nhân sự hộ theo từng nhóm Telegram trên Web Admin.
 */

export function createCustomerStaffRepository({ pool }) {
    async function listEmployees({ groupId } = {}) {
        const params = [];
        let where = 'WHERE COALESCE(e.is_active, true) = true';
        if (groupId) {
            params.push(groupId);
            where += ` AND (e.group_id = $${params.length} OR e.telegram_group_id = (SELECT telegram_group_id FROM public.telegram_groups WHERE id = $${params.length} LIMIT 1))`;
        }
        const res = await pool.query(
            `SELECT e.id, e.employee_code, e.full_name, e.telegram_id, e.telegram_username,
                    e.telegram_group_id, e.group_id, e.department, e.position, e.is_active,
                    tg.group_name
             FROM public.employees e
             LEFT JOIN public.telegram_groups tg
               ON tg.id = e.group_id OR tg.telegram_group_id = e.telegram_group_id
             ${where}
             ORDER BY e.created_at DESC
             LIMIT 200`,
            params
        );
        return res.rows;
    }

    async function createEmployee({ groupId, fullName, telegramId, employeeCode, department, position }) {
        const grp = groupId
            ? (await pool.query('SELECT id, telegram_group_id FROM public.telegram_groups WHERE id = $1 LIMIT 1', [groupId])).rows[0]
            : null;
        const code = String(employeeCode || '').trim() || `NV_${Date.now().toString(36).toUpperCase()}`;
        const cleanTgId = String(telegramId || '').trim() || null;

        if (cleanTgId) {
            const existing = await pool.query('SELECT id FROM public.employees WHERE telegram_id = $1 LIMIT 1', [cleanTgId]);
            if (existing.rows[0]) {
                const upd = await pool.query(
                    `UPDATE public.employees
                     SET full_name = $2,
                         employee_code = COALESCE(NULLIF($3, ''), employee_code),
                         department = COALESCE(NULLIF($4, ''), department),
                         position = COALESCE(NULLIF($5, ''), position),
                         group_id = COALESCE($6, group_id),
                         telegram_group_id = COALESCE($7, telegram_group_id),
                         is_active = true
                     WHERE id = $1
                     RETURNING *`,
                    [existing.rows[0].id, fullName, employeeCode || '', department || '', position || '', grp?.id || null, grp?.telegram_group_id || null]
                );
                return upd.rows[0];
            }
        }

        const res = await pool.query(
            `INSERT INTO public.employees
             (employee_code, full_name, telegram_id, telegram_group_id, group_id,
              department, position, is_active, need_report, pending_is_new_profile)
             VALUES ($1, $2, $3, $4, $5, $6, $7, true, true, false)
             RETURNING *`,
            [
                code,
                fullName,
                cleanTgId,
                grp?.telegram_group_id || null,
                grp?.id || null,
                String(department || 'Cơ sở').trim(),
                String(position || 'Nhân viên').trim()
            ]
        );
        return res.rows[0];
    }

    async function updateEmployee(id, { fullName, telegramId, employeeCode, department, position, groupId }) {
        const grp = groupId
            ? (await pool.query('SELECT id, telegram_group_id FROM public.telegram_groups WHERE id = $1 LIMIT 1', [groupId])).rows[0]
            : null;
        const res = await pool.query(
            `UPDATE public.employees
             SET full_name = COALESCE($2, full_name),
                 telegram_id = $3,
                 employee_code = COALESCE($4, employee_code),
                 department = COALESCE($5, department),
                 position = COALESCE($6, position),
                 group_id = COALESCE($7, group_id),
                 telegram_group_id = COALESCE($8, telegram_group_id)
             WHERE id = $1
             RETURNING *`,
            [
                id,
                fullName || null,
                String(telegramId || '').trim() || null,
                employeeCode || null,
                department || null,
                position || null,
                grp?.id || null,
                grp?.telegram_group_id || null
            ]
        );
        return res.rows[0] || null;
    }

    async function deactivateEmployee(id) {
        const res = await pool.query(
            'UPDATE public.employees SET is_active = false WHERE id = $1 RETURNING id',
            [id]
        );
        return res.rows[0] || null;
    }

    /* ---------- Tự động nhận diện & phân quyền theo nick trong nhóm Telegram ---------- */

    async function listGroupMembersWithRoles(groupId) {
        const grpRes = await pool.query(
            'SELECT id, telegram_group_id, group_name FROM public.telegram_groups WHERE id = $1 LIMIT 1',
            [groupId]
        );
        const grp = grpRes.rows[0];
        if (!grp) return [];

        const res = await pool.query(
            `WITH all_nicks AS (
                SELECT telegram_id, username, full_name, last_seen_at
                FROM public.telegram_group_seen_members
                WHERE telegram_group_id = $1
                UNION
                SELECT telegram_id, telegram_username AS username, full_name, created_at AS last_seen_at
                FROM public.employees
                WHERE (group_id = $2 OR telegram_group_id = $1)
                  AND telegram_id IS NOT NULL AND telegram_id <> ''
                  AND COALESCE(is_active, true) = true
                UNION
                SELECT telegram_id, username, full_name, updated_at AS last_seen_at
                FROM public.group_sales_member_roles
                WHERE telegram_group_id = $1
            ),
            dedup AS (
                SELECT DISTINCT ON (telegram_id)
                    telegram_id, username, full_name, last_seen_at
                FROM all_nicks
                WHERE telegram_id IS NOT NULL AND telegram_id <> ''
                ORDER BY telegram_id, last_seen_at DESC NULLS LAST
            )
            SELECT d.telegram_id,
                   COALESCE(NULLIF(r.username, ''), d.username, '') AS username,
                   COALESCE(NULLIF(r.full_name, ''), d.full_name, '') AS full_name,
                   COALESCE(NULLIF(r.display_name, ''), NULLIF(e.full_name, ''), d.full_name, '') AS display_name,
                   COALESCE(NULLIF(r.position, ''), NULLIF(e.position, ''), 'Nhân viên') AS position,
                   COALESCE(r.role, CASE WHEN e.id IS NOT NULL THEN 'REPORTER' ELSE 'PENDING' END) AS role,
                   e.id AS employee_id,
                   d.last_seen_at
            FROM dedup d
            LEFT JOIN public.group_sales_member_roles r
              ON r.telegram_group_id = $1 AND r.telegram_id = d.telegram_id
            LEFT JOIN LATERAL (
              SELECT id, full_name, position
              FROM public.employees emp
              WHERE emp.telegram_id = d.telegram_id AND COALESCE(emp.is_active, true) = true
              ORDER BY (emp.group_id = $2 OR emp.telegram_group_id = $1) DESC, emp.created_at DESC
              LIMIT 1
            ) e ON true
            ORDER BY CASE COALESCE(r.role, CASE WHEN e.id IS NOT NULL THEN 'REPORTER' ELSE 'PENDING' END)
                       WHEN 'PENDING' THEN 1
                       WHEN 'APPROVER' THEN 2
                       WHEN 'REPORTER' THEN 3
                       WHEN 'VIEWER' THEN 4
                       ELSE 5
                     END, d.last_seen_at DESC NULLS LAST`,
            [grp.telegram_group_id, grp.id]
        );
        return res.rows;
    }

    async function upsertMemberRole({ groupId, telegramGroupId, telegramId, username, fullName, displayName, position, role }) {
        const validRoles = ['PENDING', 'APPROVER', 'REPORTER', 'VIEWER', 'BLOCKED'];
        const cleanRole = validRoles.includes(String(role || '').toUpperCase())
            ? String(role).toUpperCase()
            : 'PENDING';

        let grp = null;
        if (groupId) {
            grp = (await pool.query('SELECT id, telegram_group_id FROM public.telegram_groups WHERE id = $1 LIMIT 1', [groupId])).rows[0] || null;
        } else if (telegramGroupId) {
            grp = (await pool.query('SELECT id, telegram_group_id FROM public.telegram_groups WHERE telegram_group_id = $1 LIMIT 1', [String(telegramGroupId)])).rows[0] || null;
        }
        const tgGroupId = grp?.telegram_group_id || (telegramGroupId ? String(telegramGroupId) : '');
        if (!tgGroupId || !telegramId) return null;

        const cleanDisplayName = String(displayName || fullName || '').trim();
        const cleanPosition = String(position || 'Nhân viên').trim() || 'Nhân viên';

        const res = await pool.query(
            `INSERT INTO public.group_sales_member_roles
             (telegram_group_id, telegram_id, username, full_name, display_name, position, role, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
             ON CONFLICT (telegram_group_id, telegram_id)
             DO UPDATE SET
                role = EXCLUDED.role,
                username = COALESCE(NULLIF(EXCLUDED.username, ''), group_sales_member_roles.username),
                full_name = COALESCE(NULLIF(EXCLUDED.full_name, ''), group_sales_member_roles.full_name),
                display_name = COALESCE(NULLIF(EXCLUDED.display_name, ''), group_sales_member_roles.display_name),
                position = COALESCE(NULLIF(EXCLUDED.position, ''), group_sales_member_roles.position),
                updated_at = NOW()
             RETURNING *`,
            [tgGroupId, String(telegramId), username || '', fullName || '', cleanDisplayName, cleanPosition, cleanRole]
        );

        // Khi Quản trị viên chủ động cấp quyền Báo cáo / Xét duyệt, đồng bộ luôn tên thật & vị trí sang bảng employees
        if (['REPORTER', 'APPROVER'].includes(cleanRole)) {
            await createEmployee({
                groupId: grp?.id || null,
                fullName: cleanDisplayName || res.rows[0].display_name || res.rows[0].full_name || `TV ${String(telegramId).slice(-4)}`,
                telegramId: String(telegramId),
                department: 'Cơ sở',
                position: cleanPosition
            }).catch(() => {});
        }

        return res.rows[0];
    }

    async function getMemberRole(telegramGroupId, telegramId) {
        if (!telegramGroupId || !telegramId) return null;
        const res = await pool.query(
            `SELECT role FROM public.group_sales_member_roles
             WHERE telegram_group_id = $1 AND telegram_id = $2
             LIMIT 1`,
            [String(telegramGroupId), String(telegramId)]
        );
        return res.rows[0]?.role || null;
    }

    async function removeGroupMember({ groupId, telegramId }) {
        const grp = (await pool.query('SELECT id, telegram_group_id FROM public.telegram_groups WHERE id = $1 LIMIT 1', [groupId])).rows[0];
        if (!grp || !telegramId) return false;
        const tgId = String(telegramId);
        await pool.query('DELETE FROM public.group_sales_member_roles WHERE telegram_group_id = $1 AND telegram_id = $2', [grp.telegram_group_id, tgId]);
        await pool.query('DELETE FROM public.telegram_group_seen_members WHERE telegram_group_id = $1 AND telegram_id = $2', [grp.telegram_group_id, tgId]);
        await pool.query(
            `UPDATE public.employees
             SET is_active = false, need_report = false
             WHERE telegram_id = $1 AND (group_id = $2 OR telegram_group_id = $3)`,
            [tgId, grp.id, grp.telegram_group_id]
        );
        await pool.query(
            `DELETE FROM public.employee_kpi_groups
             WHERE telegram_group_id = $1
               AND employee_id IN (SELECT id FROM public.employees WHERE telegram_id = $2)`,
            [grp.telegram_group_id, tgId]
        ).catch(() => {});
        return true;
    }

    /** Quét đối chiếu toàn bộ Telegram ID đã có trong hệ thống với nhóm qua Telegram Bot API getChatMember. */
    async function scanRealGroupMembers(groupId) {
        const grp = (await pool.query('SELECT id, telegram_group_id FROM public.telegram_groups WHERE id = $1 LIMIT 1', [groupId])).rows[0];
        const token = process.env.TELEGRAM_BOT_TOKEN;
        if (!grp || !token) return { scanned: 0, found: 0 };

        const idsRes = await pool.query(`
            SELECT DISTINCT telegram_id FROM (
                SELECT telegram_id FROM public.employees WHERE telegram_id ~ '^[0-9]+$'
                UNION
                SELECT telegram_id FROM public.telegram_group_seen_members WHERE telegram_id ~ '^[0-9]+$'
            ) t
        `);
        const allIds = idsRes.rows.map(r => r.telegram_id);
        let found = 0;
        let removed = 0;

        // Chạy song song theo batch 10 để quét nhanh (~2-3 giây)
        for (let i = 0; i < allIds.length; i += 10) {
            const batch = allIds.slice(i, i + 10);
            await Promise.all(batch.map(async (uid) => {
                try {
                    const res = await fetch(`https://api.telegram.org/bot${token}/getChatMember?chat_id=${grp.telegram_group_id}&user_id=${uid}`);
                    const data = await res.json();
                    if (data.ok && data.result) {
                        const st = data.result.status;
                        if (['creator', 'administrator', 'member', 'restricted'].includes(st)) {
                            const u = data.result.user;
                            if (u && !u.is_bot) {
                                const fullName = [u.first_name, u.last_name].filter(Boolean).join(' ').trim() || u.username || `TV ${uid.slice(-4)}`;
                                await pool.query(
                                    `INSERT INTO public.telegram_group_seen_members (telegram_group_id, telegram_id, username, full_name, first_seen_at, last_seen_at)
                                     VALUES ($1, $2, $3, $4, NOW(), NOW())
                                     ON CONFLICT (telegram_group_id, telegram_id)
                                     DO UPDATE SET username = EXCLUDED.username, full_name = EXCLUDED.full_name, last_seen_at = NOW()`,
                                    [grp.telegram_group_id, String(u.id), u.username || '', fullName]
                                );
                                await pool.query(
                                    `INSERT INTO public.group_sales_member_roles (telegram_group_id, telegram_id, username, full_name, display_name, position, role, updated_at)
                                     VALUES ($1, $2, $3, $4, $4, 'Nhân viên', $5, NOW())
                                     ON CONFLICT (telegram_group_id, telegram_id) DO NOTHING`,
                                    [grp.telegram_group_id, String(u.id), u.username || '', fullName, st === 'creator' ? 'APPROVER' : 'PENDING']
                                );
                                found += 1;
                            }
                        } else if (st === 'left' || st === 'kicked') {
                            // Thành viên đã rời / bị xóa khỏi nhóm Telegram -> tự động gỡ khỏi nhóm & tắt báo cáo
                            const wasInGroup = await pool.query(
                                `SELECT 1 FROM public.telegram_group_seen_members WHERE telegram_group_id = $1 AND telegram_id = $2
                                 UNION SELECT 1 FROM public.group_sales_member_roles WHERE telegram_group_id = $1 AND telegram_id = $2
                                 LIMIT 1`,
                                [grp.telegram_group_id, uid]
                            );
                            if (wasInGroup.rows.length > 0) {
                                await removeGroupMember({ groupId: grp.id, telegramId: uid });
                                removed += 1;
                            }
                        }
                    }
                } catch { /* ignore */ }
            }));
        }
        return { scanned: allIds.length, found, removed };
    }

    return {
        listEmployees,
        createEmployee,
        updateEmployee,
        deactivateEmployee,
        listGroupMembersWithRoles,
        upsertMemberRole,
        removeGroupMember,
        scanRealGroupMembers,
        getMemberRole
    };
}
