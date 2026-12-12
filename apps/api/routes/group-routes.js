const RESERVED_ROLE_NAMES = ['admin', 'super admin', 'super_admin', 'superadmin', 'quản trị viên'];

function isReservedRoleName(name) {
    return RESERVED_ROLE_NAMES.includes(String(name || '').trim().toLocaleLowerCase('vi'));
}

export function registerGroupRoutes({ app, pool }) {
    // Group & Settings Endpoints
    function extractSheetId(input) {
        if (!input) return null;
        const match = input.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
        if (match) return match[1];
        return input.trim();
    }
    
    function canManageAdminGroup(req, telegramGroupId) {
        return req.admin.isSuperAdmin || req.admin.allowedGroupIds.includes(String(telegramGroupId));
    }
    
    app.get('/api/groups', async (req, res) => {
        try {
            const params = [];
            let query = `
                SELECT tkg.telegram_group_id, tkg.group_name, tkg.bot_role, tkg.schedule_registration_open,
                       tkg.kpi_sheet_id, tkg.customer_sheet_id, tkg.pricing_sheet_id,
                       tkg.customer_drive_folder_id, tkg.warehouse_drive_folder_id,
                       COALESCE(tkg.warehouse_service_order_enabled, FALSE) AS warehouse_service_order_enabled,
                       COALESCE(tkg.approval_settings, '{"leave_late":"AUTO","leave_absence":"AUTO","staff_registration":"AUTO","warehouse_order":"AUTO","tour_report":"AUTO","schedule_change":"AUTO","sales_approval":"AUTO"}'::jsonb) AS approval_settings,
                       gs.remind_time_1, gs.auto_reminder_enabled, gs.photo_deadline_minutes,
                       gs.penalty_missing_kpi, gs.penalty_per_photo, gs.penalty_missing_report,
                       gs.shift_1_time, gs.shift_2_time,
                       COALESCE(gs.attendance_policy, 'CLINIC') AS attendance_policy,
                       COALESCE(gs.checkout_min_time::text, '18:30:00') AS checkout_min_time,
                       COALESCE(gs.checkout_deadline::text, '23:59:00') AS checkout_deadline,
                       COALESCE(gs.marketing_checkin_deadline::text, '08:30:00') AS marketing_checkin_deadline,
                       COALESCE(gs.marketing_late_cutoff::text, '09:30:00') AS marketing_late_cutoff,
                       COALESCE(gs.marketing_checkin_penalty, 50000) AS marketing_checkin_penalty,
                       COALESCE(gs.marketing_checkout_penalty, 20000) AS marketing_checkout_penalty,
                       rc.shift_start_time AS retail_shift_start,
                       rc.shift_end_time   AS retail_shift_end,
                       rc.daily_kpi_target AS retail_kpi_target,
                       gs.updated_at
                FROM telegram_groups tkg
                LEFT JOIN group_settings gs ON tkg.telegram_group_id = gs.telegram_group_id
                LEFT JOIN retail_checkin_config rc ON tkg.telegram_group_id = rc.telegram_group_id
                WHERE (tkg.is_deleted = false OR tkg.is_deleted IS NULL)
            `;
            if (!req.admin.isSuperAdmin) {
                params.push(req.admin.allowedGroupIds);
                query += ' AND tkg.telegram_group_id = ANY($1::varchar[])';
            }
            query += ' ORDER BY tkg.created_at DESC';
            const result = await pool.query(query, params);
            res.json(result.rows);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    app.put('/api/groups/:telegram_group_id/approval-settings', async (req, res) => {
        try {
            const { telegram_group_id } = req.params;
            if (!canManageAdminGroup(req, telegram_group_id)) {
                return res.status(403).json({ error: 'Bạn không có quyền sửa cấu hình nhóm này.' });
            }
            const { approval_settings } = req.body;
            if (!approval_settings || typeof approval_settings !== 'object') {
                return res.status(400).json({ error: 'Cấu hình phê duyệt không hợp lệ.' });
            }
            const currentRes = await pool.query('SELECT approval_settings FROM telegram_groups WHERE telegram_group_id = $1', [telegram_group_id]);
            const current = currentRes.rows[0]?.approval_settings || {
                leave_late: 'AUTO',
                leave_absence: 'AUTO',
                staff_registration: 'AUTO',
                warehouse_order: 'AUTO',
                tour_report: 'AUTO',
                schedule_change: 'AUTO',
                sales_approval: 'AUTO'
            };
            const merged = { ...current, ...approval_settings };
            await pool.query(
                'UPDATE telegram_groups SET approval_settings = $1 WHERE telegram_group_id = $2',
                [JSON.stringify(merged), telegram_group_id]
            );
            res.json({ success: true, approval_settings: merged });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });
    
    app.delete('/api/groups/:telegram_group_id', async (req, res) => {
        try {
            if (!canManageAdminGroup(req, req.params.telegram_group_id)) {
                return res.status(403).json({ error: 'Bạn không có quyền xóa nhóm này.' });
            }
            await pool.query('UPDATE telegram_groups SET is_deleted = true WHERE telegram_group_id = $1', [req.params.telegram_group_id]);
            res.json({ success: true });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });
    
    app.put('/api/groups/:telegram_group_id/settings', async (req, res) => {
        try {
            const { telegram_group_id } = req.params;
            if (!canManageAdminGroup(req, telegram_group_id)) {
                return res.status(403).json({ error: 'Bạn không có quyền sửa cấu hình nhóm này.' });
            }
            const {
                penalty_under_15,
                penalty_under_90,
                penalty_over_90,
                shift_1_time,
                shift_2_time,
                auto_reminder_enabled = true,
                bot_role,
                schedule_registration_open,
                remind_time_1,
                photo_deadline_minutes,
                penalty_missing_kpi,
                penalty_per_photo,
                penalty_missing_report,
                kpi_sheet_id,
                customer_sheet_id,
                retail_shift_start,
                retail_shift_end,
                retail_kpi_target,
                attendance_policy,
                checkout_min_time,
                checkout_deadline,
                marketing_checkin_deadline,
                marketing_late_cutoff,
                marketing_checkin_penalty,
                marketing_checkout_penalty,
                approval_settings
            } = req.body;
    
            const cleanKpiSheetId = extractSheetId(kpi_sheet_id);
            const cleanCustomerSheetId = extractSheetId(customer_sheet_id);
            const approvalJson = approval_settings && typeof approval_settings === 'object' ? JSON.stringify(approval_settings) : null;
    
            // Upsert into telegram_groups
            await pool.query(
                `INSERT INTO telegram_groups (telegram_group_id, group_name, bot_role, schedule_registration_open, kpi_sheet_id, customer_sheet_id, approval_settings) 
                 VALUES ($1, $2, $3, COALESCE($4, true), $5, $6, COALESCE($7::jsonb, '{"leave_late":"AUTO","leave_absence":"AUTO","staff_registration":"AUTO","warehouse_order":"AUTO","tour_report":"AUTO","schedule_change":"AUTO","sales_approval":"AUTO"}'::jsonb))
                 ON CONFLICT (telegram_group_id) DO UPDATE SET 
                     bot_role = COALESCE(EXCLUDED.bot_role, telegram_groups.bot_role), 
                     schedule_registration_open = COALESCE(EXCLUDED.schedule_registration_open, telegram_groups.schedule_registration_open),
                     kpi_sheet_id = COALESCE(EXCLUDED.kpi_sheet_id, telegram_groups.kpi_sheet_id),
                     customer_sheet_id = COALESCE(EXCLUDED.customer_sheet_id, telegram_groups.customer_sheet_id),
                     approval_settings = COALESCE($7::jsonb, telegram_groups.approval_settings)`,
                [telegram_group_id, `Group ${telegram_group_id}`, bot_role || null, schedule_registration_open, cleanKpiSheetId, cleanCustomerSheetId, approvalJson]
            );
    
            // Upsert into group_settings
            const checkRes = await pool.query('SELECT id FROM group_settings WHERE telegram_group_id = $1', [telegram_group_id]);
    
            if (checkRes.rows.length > 0) {
                await pool.query(
                    `UPDATE group_settings 
                     SET penalty_under_15 = COALESCE($1, penalty_under_15),
                         penalty_under_90 = COALESCE($2, penalty_under_90),
                         penalty_over_90 = COALESCE($3, penalty_over_90),
                         shift_1_time = COALESCE($4, shift_1_time),
                         shift_2_time = COALESCE($5, shift_2_time),
                         auto_reminder_enabled = COALESCE($6, auto_reminder_enabled),
                         remind_time_1 = COALESCE($7, remind_time_1),
                         photo_deadline_minutes = COALESCE($8, photo_deadline_minutes),
                         penalty_missing_kpi = COALESCE($9, penalty_missing_kpi),
                         penalty_per_photo = COALESCE($10, penalty_per_photo),
                         penalty_missing_report = COALESCE($11, penalty_missing_report),
                         attendance_policy = COALESCE($13, attendance_policy),
                         checkout_min_time = COALESCE($14, checkout_min_time),
                         checkout_deadline = COALESCE($15, checkout_deadline),
                         marketing_checkin_deadline = COALESCE($16, marketing_checkin_deadline),
                         marketing_late_cutoff = COALESCE($17, marketing_late_cutoff),
                         marketing_checkin_penalty = COALESCE($18, marketing_checkin_penalty),
                         marketing_checkout_penalty = COALESCE($19, marketing_checkout_penalty),
                         updated_at = NOW()
                     WHERE telegram_group_id = $12`,
                    [
                        penalty_under_15, penalty_under_90, penalty_over_90,
                        shift_1_time, shift_2_time, auto_reminder_enabled,
                        remind_time_1, photo_deadline_minutes, penalty_missing_kpi,
                        penalty_per_photo, penalty_missing_report, telegram_group_id,
                        attendance_policy || null,
                        checkout_min_time || null,
                        checkout_deadline || null,
                        marketing_checkin_deadline || null,
                        marketing_late_cutoff || null,
                        marketing_checkin_penalty || null,
                        marketing_checkout_penalty || null
                    ]
                );
            } else {
                await pool.query(
                    `INSERT INTO group_settings 
                     (telegram_group_id, penalty_under_15, penalty_under_90, penalty_over_90, shift_1_time, shift_2_time, auto_reminder_enabled, remind_time_1, photo_deadline_minutes, penalty_missing_kpi, penalty_per_photo, penalty_missing_report, attendance_policy, checkout_min_time, checkout_deadline, marketing_checkin_deadline, marketing_late_cutoff, marketing_checkin_penalty, marketing_checkout_penalty) 
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
                    [
                        telegram_group_id, penalty_under_15 || 20000, penalty_under_90 || 2000, penalty_over_90 || 200000,
                        shift_1_time || '08:00:00', shift_2_time || '13:30:00', auto_reminder_enabled,
                        remind_time_1, photo_deadline_minutes, penalty_missing_kpi, penalty_per_photo, penalty_missing_report,
                        attendance_policy || 'CLINIC',
                        checkout_min_time || '18:30:00',
                        checkout_deadline || '23:59:00',
                        marketing_checkin_deadline || '08:30:00',
                        marketing_late_cutoff || '09:30:00',
                        marketing_checkin_penalty || 50000,
                        marketing_checkout_penalty || 20000
                    ]
                );
            }
            // Upsert retail_checkin_config nếu nhóm có role retail_checkin
            if (bot_role === 'retail_checkin' && (retail_shift_start || retail_shift_end || retail_kpi_target)) {
                await pool.query(
                    `INSERT INTO retail_checkin_config (telegram_group_id, shift_start_time, shift_end_time, daily_kpi_target)
                     VALUES ($1, $2, $3, $4)
                     ON CONFLICT (telegram_group_id) DO UPDATE SET
                         shift_start_time = COALESCE(EXCLUDED.shift_start_time, retail_checkin_config.shift_start_time),
                         shift_end_time   = COALESCE(EXCLUDED.shift_end_time,   retail_checkin_config.shift_end_time),
                         daily_kpi_target = COALESCE(EXCLUDED.daily_kpi_target, retail_checkin_config.daily_kpi_target),
                         updated_at = NOW()`,
                    [
                        telegram_group_id,
                        retail_shift_start || null,
                        retail_shift_end   || null,
                        retail_kpi_target  ? Number(retail_kpi_target) : null
                    ]
                );
            }

            res.json({ success: true });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    // Danh mục chức vụ tự đăng ký toàn hệ thống (hiển thị trong register.html)
    app.get('/api/admin/employee-roles', async (req, res) => {
        try {
            const result = await pool.query(
                `SELECT id, name, sort_order, is_active, is_system, created_at, updated_at
                 FROM employee_roles
                 ORDER BY sort_order ASC, id ASC`
            );
            res.json({ success: true, roles: result.rows });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    app.post('/api/admin/employee-roles', async (req, res) => {
        try {
            const name = String(req.body?.name || '').trim();
            if (!name) {
                return res.status(400).json({ error: 'Vui lòng nhập tên chức vụ.' });
            }
            if (name.length > 80) {
                return res.status(400).json({ error: 'Tên chức vụ tối đa 80 ký tự.' });
            }
            if (isReservedRoleName(name)) {
                return res.status(400).json({ error: 'Không thể thêm vai trò quản trị hệ thống vào danh sách tự đăng ký.' });
            }

            const dup = await pool.query(
                'SELECT id FROM employee_roles WHERE LOWER(TRIM(name)) = LOWER($1) LIMIT 1',
                [name]
            );
            if (dup.rows.length > 0) {
                return res.status(409).json({ error: `Chức vụ "${name}" đã tồn tại.` });
            }

            const maxOrderRes = await pool.query('SELECT COALESCE(MAX(sort_order), 0)::int AS max_order FROM employee_roles');
            const nextOrder = (maxOrderRes.rows[0]?.max_order || 0) + 1;

            const inserted = await pool.query(
                `INSERT INTO employee_roles (name, sort_order, is_active, is_system)
                 VALUES ($1, $2, TRUE, FALSE)
                 RETURNING id, name, sort_order, is_active, is_system, created_at, updated_at`,
                [name, nextOrder]
            );
            res.status(201).json({ success: true, role: inserted.rows[0] });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    app.put('/api/admin/employee-roles/:id', async (req, res) => {
        try {
            const roleId = Number(req.params.id);
            if (!Number.isInteger(roleId) || roleId <= 0) {
                return res.status(400).json({ error: 'ID chức vụ không hợp lệ.' });
            }

            const existingRes = await pool.query('SELECT * FROM employee_roles WHERE id = $1', [roleId]);
            const existing = existingRes.rows[0];
            if (!existing) {
                return res.status(404).json({ error: 'Không tìm thấy chức vụ.' });
            }

            let nextName = existing.name;
            if (req.body?.name !== undefined) {
                const trimmed = String(req.body.name || '').trim();
                if (!trimmed) {
                    return res.status(400).json({ error: 'Tên chức vụ không được để trống.' });
                }
                if (trimmed.length > 80) {
                    return res.status(400).json({ error: 'Tên chức vụ tối đa 80 ký tự.' });
                }
                if (isReservedRoleName(trimmed)) {
                    return res.status(400).json({ error: 'Không thể đặt tên trùng vai trò quản trị hệ thống.' });
                }
                const dup = await pool.query(
                    'SELECT id FROM employee_roles WHERE LOWER(TRIM(name)) = LOWER($1) AND id <> $2 LIMIT 1',
                    [trimmed, roleId]
                );
                if (dup.rows.length > 0) {
                    return res.status(409).json({ error: `Chức vụ "${trimmed}" đã tồn tại.` });
                }
                nextName = trimmed;
            }

            const nextActive = req.body?.is_active !== undefined ? Boolean(req.body.is_active) : existing.is_active;
            if (!nextActive && existing.is_active) {
                const activeCountRes = await pool.query('SELECT COUNT(*)::int AS cnt FROM employee_roles WHERE is_active = TRUE AND id <> $1', [roleId]);
                if ((activeCountRes.rows[0]?.cnt || 0) === 0) {
                    return res.status(400).json({ error: 'Phải giữ lại ít nhất 1 chức vụ đang bật cho form đăng ký.' });
                }
            }

            const nextOrder = req.body?.sort_order !== undefined && Number.isFinite(Number(req.body.sort_order))
                ? Number(req.body.sort_order)
                : existing.sort_order;

            const updated = await pool.query(
                `UPDATE employee_roles
                 SET name = $1, is_active = $2, sort_order = $3, updated_at = NOW()
                 WHERE id = $4
                 RETURNING id, name, sort_order, is_active, is_system, created_at, updated_at`,
                [nextName, nextActive, nextOrder, roleId]
            );
            res.json({ success: true, role: updated.rows[0] });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    app.delete('/api/admin/employee-roles/:id', async (req, res) => {
        try {
            const roleId = Number(req.params.id);
            if (!Number.isInteger(roleId) || roleId <= 0) {
                return res.status(400).json({ error: 'ID chức vụ không hợp lệ.' });
            }

            const existingRes = await pool.query('SELECT * FROM employee_roles WHERE id = $1', [roleId]);
            const existing = existingRes.rows[0];
            if (!existing) {
                return res.status(404).json({ error: 'Không tìm thấy chức vụ.' });
            }

            if (existing.is_active) {
                const activeCountRes = await pool.query('SELECT COUNT(*)::int AS cnt FROM employee_roles WHERE is_active = TRUE AND id <> $1', [roleId]);
                if ((activeCountRes.rows[0]?.cnt || 0) === 0) {
                    return res.status(400).json({ error: 'Phải giữ lại ít nhất 1 chức vụ đang bật cho form đăng ký.' });
                }
            }

            await pool.query('DELETE FROM employee_roles WHERE id = $1', [roleId]);
            res.json({ success: true });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    // Đếm thành viên đã đăng ký / chưa đăng ký trong toàn bộ nhóm Telegram
    app.get('/api/admin/groups/registration-audit', async (req, res) => {
        try {
            const { group_id } = req.query;
            const groupParams = [];
            let groupWhere = 'WHERE COALESCE(is_deleted, false) = false';

            if (group_id && group_id !== 'ALL') {
                if (!canManageAdminGroup(req, group_id)) {
                    return res.status(403).json({ error: 'Bạn không có quyền xem nhóm này.' });
                }
                groupParams.push(String(group_id));
                groupWhere += ` AND (telegram_group_id = $${groupParams.length} OR id::text = $${groupParams.length})`;
            } else if (!req.admin.isSuperAdmin) {
                groupParams.push(req.admin.allowedGroupIds);
                groupWhere += ` AND telegram_group_id = ANY($${groupParams.length}::varchar[])`;
            }

            const [groupsRes, empRes, seenRes] = await Promise.all([
                pool.query(
                    `SELECT id, telegram_group_id, group_name, bot_role
                     FROM telegram_groups
                     ${groupWhere}
                     ORDER BY group_name ASC`,
                    groupParams
                ),
                pool.query(
                    `SELECT DISTINCT e.id, e.full_name, e.telegram_id, e.role,
                            COALESCE(m.telegram_group_id, e.telegram_group_id) AS tg_group_id
                     FROM employees e
                     LEFT JOIN employee_group_memberships m
                       ON m.employee_id = e.id AND m.status = 'ACTIVE'
                     WHERE COALESCE(e.is_active, true) = true
                       AND e.telegram_id IS NOT NULL
                       AND TRIM(e.telegram_id) <> ''`
                ),
                pool.query(
                    `SELECT telegram_group_id, telegram_id, username, full_name, last_seen_at
                     FROM telegram_group_seen_members
                     ORDER BY full_name ASC`
                ).catch(() => ({ rows: [] }))
            ]);

            const botToken = process.env.TELEGRAM_BOT_TOKEN;
            const fetchTgCount = async (tgGroupId) => {
                if (!botToken || !tgGroupId) return null;
                const controller = new AbortController();
                const timer = setTimeout(() => controller.abort(), 2200);
                try {
                    const resp = await fetch(
                        `https://api.telegram.org/bot${botToken}/getChatMemberCount?chat_id=${encodeURIComponent(tgGroupId)}`,
                        { signal: controller.signal }
                    );
                    const json = await resp.json();
                    if (json?.ok && Number.isFinite(Number(json.result))) {
                        return Math.max(0, Number(json.result) - 1); // trừ bot chính
                    }
                    return null;
                } catch {
                    return null;
                } finally {
                    clearTimeout(timer);
                }
            };

            const regByGroup = new Map();
            for (const emp of empRes.rows) {
                const gId = String(emp.tg_group_id || '').trim();
                if (!gId) continue;
                if (!regByGroup.has(gId)) regByGroup.set(gId, []);
                regByGroup.get(gId).push(emp);
            }

            const seenByGroup = new Map();
            for (const s of seenRes.rows) {
                const gId = String(s.telegram_group_id || '').trim();
                if (!gId) continue;
                if (!seenByGroup.has(gId)) seenByGroup.set(gId, []);
                seenByGroup.get(gId).push(s);
            }

            const auditGroups = await Promise.all(
                groupsRes.rows.map(async (g) => {
                    const gId = String(g.telegram_group_id || '').trim();
                    const regRows = regByGroup.get(gId) || [];
                    const regTgSet = new Set();
                    for (const r of regRows) {
                        const tokens = String(r.telegram_id || '').replace(/\s+/g, '').split(',').filter(Boolean);
                        for (const t of tokens) regTgSet.add(t);
                    }

                    const seenRows = seenByGroup.get(gId) || [];
                    const unregisteredKnown = seenRows.filter(
                        (s) => !regTgSet.has(String(s.telegram_id || '').trim())
                    );

                    const liveHumanCount = await fetchTgCount(gId);
                    const registeredCount = regRows.length;
                    const estimatedHumanTotal = liveHumanCount !== null
                        ? Math.max(liveHumanCount, registeredCount + unregisteredKnown.length)
                        : registeredCount + unregisteredKnown.length;
                    const unregisteredCount = Math.max(
                        unregisteredKnown.length,
                        estimatedHumanTotal - registeredCount
                    );
                    const silentUnregisteredCount = Math.max(0, unregisteredCount - unregisteredKnown.length);

                    return {
                        group_id: g.id,
                        telegram_group_id: gId,
                        group_name: g.group_name,
                        bot_role: g.bot_role || 'timekeep',
                        total_human_members: estimatedHumanTotal,
                        registered_count: registeredCount,
                        unregistered_count: unregisteredCount,
                        silent_unregistered_count: silentUnregisteredCount,
                        unregistered_known: unregisteredKnown.map((u) => ({
                            telegram_id: u.telegram_id,
                            username: u.username || '',
                            full_name: u.full_name || `User ${u.telegram_id}`,
                            last_seen_at: u.last_seen_at
                        }))
                    };
                })
            );

            // Sắp xếp nhóm có nhiều người chưa đăng ký lên trên cùng
            auditGroups.sort((a, b) => b.unregistered_count - a.unregistered_count || a.group_name.localeCompare(b.group_name, 'vi'));

            const summary = {
                total_groups: auditGroups.length,
                total_human_members: auditGroups.reduce((s, g) => s + g.total_human_members, 0),
                total_registered: auditGroups.reduce((s, g) => s + g.registered_count, 0),
                total_unregistered: auditGroups.reduce((s, g) => s + g.unregistered_count, 0),
                groups_with_unregistered: auditGroups.filter((g) => g.unregistered_count > 0).length
            };

            res.json({ success: true, summary, groups: auditGroups });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    // Thông báo quản trị khi thành viên rời / bị xóa khỏi nhóm Telegram
    app.get('/api/admin/member-events', async (req, res) => {
        try {
            const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 40, 1), 100);
            const params = [];
            let whereClause = 'WHERE 1=1';

            if (!req.admin.isSuperAdmin) {
                params.push(req.admin.allowedGroupIds);
                whereClause += ` AND telegram_group_id = ANY($${params.length}::varchar[])`;
            }

            params.push(limit);
            const [eventsRes, unreadRes] = await Promise.all([
                pool.query(
                    `SELECT id, event_type, telegram_group_id, group_name, telegram_id,
                            employee_id, full_name, username, role,
                            cleared_warnings_count, cleared_schedules_count,
                            is_read, message, created_at
                     FROM admin_member_events
                     ${whereClause}
                     ORDER BY created_at DESC
                     LIMIT $${params.length}`,
                    params
                ),
                pool.query(
                    `SELECT COUNT(*)::int AS cnt
                     FROM admin_member_events
                     ${whereClause} AND is_read = FALSE`,
                    params.slice(0, -1)
                )
            ]);

            res.json({
                success: true,
                unread_count: unreadRes.rows[0]?.cnt || 0,
                events: eventsRes.rows
            });
        } catch (error) {
            if (error?.code === '42P01') {
                return res.json({ success: true, unread_count: 0, events: [] });
            }
            res.status(500).json({ error: error.message });
        }
    });

    app.post('/api/admin/member-events/mark-read', async (req, res) => {
        try {
            const { id } = req.body || {};
            if (id && id !== 'ALL') {
                await pool.query('UPDATE admin_member_events SET is_read = TRUE WHERE id = $1', [Number(id)]);
            } else if (req.admin.isSuperAdmin) {
                await pool.query('UPDATE admin_member_events SET is_read = TRUE WHERE is_read = FALSE');
            } else {
                await pool.query(
                    'UPDATE admin_member_events SET is_read = TRUE WHERE is_read = FALSE AND telegram_group_id = ANY($1::varchar[])',
                    [req.admin.allowedGroupIds]
                );
            }
            res.json({ success: true });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });
}
