import { notifyTeamPageLate } from '../../../domains/timekeep/application/leave-request-service.js';

export function registerLeaveRoutes({
    app,
    pool,
    getAdminAuthContext,
    syncAllTimekeepSheets,
    applyApprovedLeavePenalties,
    rejectAutoAcceptedLeaveRequest,
    writeLog
}) {
    // =====================================
    // SPRINT 4: Leave Requests & Balance APIs
    // =====================================
    
    // Lấy danh sách đơn xin nghỉ phép
    app.get('/api/admin/leave-requests', async (req, res) => {
        try {
            const { isSuperAdmin, allowedGroupIds } = await getAdminAuthContext(req);
            const { group_id } = req.query;
    
            let query = `
                SELECT r.*, u.full_name, u.role, u.telegram_id, g.group_name, g.telegram_group_id
                FROM tk_leave_requests r
                LEFT JOIN employees u ON r.user_id = u.id
                LEFT JOIN telegram_groups g ON r.group_id = g.id
                WHERE 1=1
            `;
            const params = [];
    
            if (group_id && group_id !== 'ALL') {
                if (!isSuperAdmin && !allowedGroupIds.includes(group_id)) {
                    return res.status(403).json({ error: 'Bạn không có quyền xem đơn xin nghỉ nhóm này' });
                }
                params.push(group_id);
                query += ` AND (g.telegram_group_id = $${params.length} OR g.id::text = $${params.length})`;
            } else if (!isSuperAdmin) {
                params.push(allowedGroupIds);
                query += ` AND (g.telegram_group_id = ANY($${params.length}) OR g.id::text = ANY($${params.length}))`;
            }
    
            query += ` ORDER BY r.created_at DESC`;
            const result = await pool.query(query, params);
            res.json(result.rows);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });
    
    // Lịch nghỉ phép & lịch OFF đồng bộ theo tháng (dùng cho Thời khóa biểu trực quan)
    app.get('/api/admin/leave-calendar', async (req, res) => {
        try {
            const { isSuperAdmin, allowedGroupIds } = await getAdminAuthContext(req);
            const { group_id } = req.query;
            const monthParam = String(req.query.month || '').trim();
            const now = new Date();
            const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
            const month = /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : defaultMonth;
            const [yearNum, monthNum] = month.split('-').map(Number);
            const startDate = `${yearNum}-${String(monthNum).padStart(2, '0')}-01`;
            const lastDay = new Date(yearNum, monthNum, 0).getDate();
            const endDate = `${yearNum}-${String(monthNum).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;

            const leaveParams = [startDate, endDate];
            let leaveGroupClause = '';
            const schedParams = [startDate, endDate];
            let schedGroupClause = '';

            if (group_id && group_id !== 'ALL') {
                if (!isSuperAdmin && !allowedGroupIds.includes(group_id)) {
                    return res.status(403).json({ error: 'Bạn không có quyền xem lịch nhóm này' });
                }
                leaveParams.push(group_id);
                leaveGroupClause = ` AND (g.telegram_group_id = $${leaveParams.length} OR g.id::text = $${leaveParams.length})`;
                schedParams.push(group_id);
                schedGroupClause = ` AND (g.telegram_group_id = $${schedParams.length} OR g.id::text = $${schedParams.length})`;
            } else if (!isSuperAdmin) {
                leaveParams.push(allowedGroupIds);
                leaveGroupClause = ` AND (g.telegram_group_id = ANY($${leaveParams.length}) OR g.id::text = ANY($${leaveParams.length}))`;
                schedParams.push(allowedGroupIds);
                schedGroupClause = ` AND (g.telegram_group_id = ANY($${schedParams.length}) OR g.id::text = ANY($${schedParams.length}))`;
            }

            const empParams = [];
            let empGroupClause = '';
            if (group_id && group_id !== 'ALL') {
                empParams.push(group_id);
                empGroupClause = ` AND (g.telegram_group_id = $${empParams.length} OR g.id::text = $${empParams.length})`;
            } else if (!isSuperAdmin) {
                empParams.push(allowedGroupIds);
                empGroupClause = ` AND (g.telegram_group_id = ANY($${empParams.length}) OR g.id::text = ANY($${empParams.length}))`;
            }

            const [leavesRes, schedulesRes, groupsRes, employeesRes] = await Promise.all([
                pool.query(
                    `SELECT r.id, r.user_id, r.group_id, r.date::text AS date, r.request_type,
                            r.late_minutes, r.reason, r.proof_url, r.status, r.approved_by, r.created_at,
                            u.full_name, u.role, u.telegram_id,
                            g.group_name, g.telegram_group_id
                     FROM tk_leave_requests r
                     LEFT JOIN employees u ON r.user_id = u.id
                     LEFT JOIN telegram_groups g ON r.group_id = g.id
                     WHERE r.date >= $1 AND r.date <= $2
                       AND r.status IN ('PENDING', 'APPROVED', 'REJECTED')
                       AND r.request_type IN ('FULL_DAY', 'HALF_DAY_AM', 'HALF_DAY_PM', 'LATE')
                       ${leaveGroupClause}
                     ORDER BY r.date ASC, u.role ASC, u.full_name ASC`,
                    leaveParams
                ),
                pool.query(
                    `SELECT s.id, s.user_id, s.group_id, s.date::text AS date, s.shift_type, s.updated_by,
                            u.full_name, u.role, u.telegram_id,
                            g.group_name, g.telegram_group_id
                     FROM tk_schedules s
                     LEFT JOIN employees u ON s.user_id = u.id
                     LEFT JOIN telegram_groups g ON s.group_id = g.id
                     WHERE s.date >= $1 AND s.date <= $2
                       ${schedGroupClause}
                     ORDER BY s.date ASC, u.role ASC, u.full_name ASC`,
                    schedParams
                ),
                isSuperAdmin
                    ? pool.query(`SELECT id, group_name, telegram_group_id FROM telegram_groups WHERE COALESCE(bot_role, 'timekeep') = 'timekeep' OR bot_role IS NULL ORDER BY group_name ASC`)
                    : pool.query(`SELECT id, group_name, telegram_group_id FROM telegram_groups WHERE telegram_group_id = ANY($1) OR id::text = ANY($1) ORDER BY group_name ASC`, [allowedGroupIds]),
                pool.query(
                    `SELECT u.id AS user_id, u.full_name, COALESCE(NULLIF(TRIM(u.role), ''), 'Khác') AS role,
                            u.telegram_id, g.id AS group_id,
                            COALESCE(g.group_name, 'Chưa gắn cơ sở') AS group_name,
                            COALESCE(g.telegram_group_id, '') AS telegram_group_id
                     FROM employees u
                     LEFT JOIN telegram_groups g ON u.group_id = g.id
                     WHERE COALESCE(u.is_active, true) = true
                       AND (g.id IS NULL OR COALESCE(g.bot_role, 'timekeep') = 'timekeep')
                       ${empGroupClause}
                     ORDER BY g.group_name ASC, u.role ASC, u.full_name ASC`,
                    empParams
                )
            ]);

            // Merge: tách rõ lịch OFF/Nghỉ phép (entries) và lịch ON/Đi làm (work_entries)
            const entries = [];
            const workEntries = [];
            const coveredOffKeys = new Set();

            for (const row of leavesRes.rows) {
                if (row.status !== 'REJECTED') {
                    coveredOffKeys.add(`${row.user_id}_${row.date}`);
                }
                entries.push({
                    entry_key: `leave_${row.id}`,
                    source: 'leave_request',
                    leave_id: row.id,
                    user_id: row.user_id,
                    full_name: row.full_name || 'N/A',
                    role: row.role || 'Khác',
                    group_id: row.group_id,
                    group_name: row.group_name || 'Chưa gắn cơ sở',
                    telegram_group_id: row.telegram_group_id || '',
                    date: row.date,
                    request_type: row.request_type,
                    late_minutes: row.late_minutes || 0,
                    reason: row.reason || '',
                    proof_url: row.proof_url || null,
                    status: row.status,
                    approved_by: row.approved_by || null
                });
            }

            for (const row of schedulesRes.rows) {
                const key = `${row.user_id}_${row.date}`;
                const isOff = row.shift_type === 'OFF';
                const isHalfWork = row.shift_type === 'HALF_DAY_AM_WORK' || row.shift_type === 'HALF_DAY_PM_WORK';

                if (isOff || isHalfWork) {
                    if (!coveredOffKeys.has(key)) {
                        const mappedType = isOff
                            ? 'SCHEDULE_OFF'
                            : (row.shift_type === 'HALF_DAY_PM_WORK' ? 'HALF_DAY_AM' : 'HALF_DAY_PM');
                        entries.push({
                            entry_key: `sched_${row.id}`,
                            source: 'schedule',
                            schedule_id: row.id,
                            user_id: row.user_id,
                            full_name: row.full_name || 'N/A',
                            role: row.role || 'Khác',
                            group_id: row.group_id,
                            group_name: row.group_name || 'Chưa gắn cơ sở',
                            telegram_group_id: row.telegram_group_id || '',
                            date: row.date,
                            request_type: mappedType,
                            late_minutes: 0,
                            reason: isOff ? 'Đăng ký nghỉ theo lịch tuần' : 'Đăng ký làm nửa ngày theo lịch tuần',
                            proof_url: null,
                            status: 'SCHEDULE_OFF',
                            approved_by: row.updated_by || 'Lịch tuần'
                        });
                    }
                }

                if (!isOff) {
                    workEntries.push({
                        entry_key: `work_${row.id}`,
                        source: 'schedule_on',
                        schedule_id: row.id,
                        user_id: row.user_id,
                        full_name: row.full_name || 'N/A',
                        role: row.role || 'Khác',
                        group_id: row.group_id,
                        group_name: row.group_name || 'Chưa gắn cơ sở',
                        telegram_group_id: row.telegram_group_id || '',
                        date: row.date,
                        shift_type: row.shift_type,
                        updated_by: row.updated_by || null
                    });
                }
            }

            const departmentSet = new Set([
                ...entries.map(e => e.role).filter(Boolean),
                ...workEntries.map(e => e.role).filter(Boolean),
                ...employeesRes.rows.map(e => e.role).filter(Boolean)
            ]);
            res.json({
                month,
                startDate,
                endDate,
                entries,
                work_entries: workEntries,
                active_employees: employeesRes.rows,
                groups: groupsRes.rows,
                departments: Array.from(departmentSet).sort((a, b) => a.localeCompare(b, 'vi'))
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });

    // Phê duyệt hoặc từ chối đơn xin nghỉ phép từ Dashboard
    app.put('/api/admin/leave-requests/:id', async (req, res) => {
        try {
            const { status, approved_by, reject_reason, force } = req.body; // status: 'APPROVED' or 'REJECTED'
            const { id } = req.params;
    
            // 1. Get current request details
            const reqRes = await pool.query(
                `SELECT r.*, u.role AS employee_role, u.full_name AS employee_name
                 FROM tk_leave_requests r
                 LEFT JOIN employees u ON r.user_id = u.id
                 WHERE r.id = $1`,
                [id]
            );
            if (reqRes.rows.length === 0) {
                return res.status(404).json({ success: false, message: 'Yêu cầu không tồn tại' });
            }
            const request = reqRes.rows[0];

            // 1b. Kiểm tra trùng lịch nghỉ trong cùng bộ phận khi Admin duyệt đơn nghỉ
            if (status === 'APPROVED' && !force && ['FULL_DAY', 'HALF_DAY_AM', 'HALF_DAY_PM'].includes(request.request_type) && request.employee_role) {
                const formattedDate = new Date(request.date).toISOString().split('T')[0];
                const conflictRes = await pool.query(
                    `SELECT u.full_name, 'Đơn nghỉ đã duyệt' AS source_label
                     FROM tk_leave_requests r
                     JOIN employees u ON r.user_id = u.id
                     WHERE r.group_id = $1 AND r.date = $2
                       AND r.status = 'APPROVED'
                       AND r.request_type IN ('FULL_DAY', 'HALF_DAY_AM', 'HALF_DAY_PM')
                       AND LOWER(TRIM(COALESCE(u.role, ''))) = LOWER(TRIM($3))
                       AND r.user_id != $4 AND r.id != $5
                     UNION ALL
                     SELECT u.full_name, 'Lịch tuần OFF' AS source_label
                     FROM tk_schedules s
                     JOIN employees u ON s.user_id = u.id
                     WHERE s.group_id = $1 AND s.date = $2
                       AND s.shift_type = 'OFF'
                       AND LOWER(TRIM(COALESCE(u.role, ''))) = LOWER(TRIM($3))
                       AND s.user_id != $4
                     LIMIT 1`,
                    [request.group_id, formattedDate, request.employee_role, request.user_id, request.id]
                );
                if (conflictRes.rows.length > 0) {
                    const c = conflictRes.rows[0];
                    return res.status(409).json({
                        success: false,
                        code: 'DEPT_LEAVE_CONFLICT',
                        message: `Không thể duyệt: Ngày ${formattedDate} bộ phận "${request.employee_role}" đã có "${c.full_name}" nghỉ (${c.source_label}). Mỗi bộ phận chỉ được tối đa 1 người nghỉ cùng ngày!`
                    });
                }
            }
    
            // 2. Đơn tự chấp nhận phải được thu hồi bằng service để khôi phục đúng
            // lịch cũ và tính lại phạt. Các đơn PENDING cũ vẫn dùng luồng tương thích.
            const isAutoReject = request.auto_accepted === true
                && request.status === 'APPROVED'
                && status === 'REJECTED';
    
            if (isAutoReject) {
                const outcome = await rejectAutoAcceptedLeaveRequest({
                    pool,
                    requestId: id,
                    rejectedBy: approved_by || 'Admin (Dashboard)'
                });
                if (outcome.result !== 'REJECTED') {
                    return res.status(409).json({ success: false, message: 'Đơn không còn ở trạng thái có thể từ chối' });
                }
            } else {
                await pool.query(
                    `UPDATE tk_leave_requests SET status = $1, approved_by = $2 WHERE id = $3`,
                    [status, approved_by || 'Admin', id]
                );
            }
    
            // 3. Special logic if APPROVED for FULL/HALF days
            if (!isAutoReject && status === 'APPROVED' && ['FULL_DAY', 'HALF_DAY_AM', 'HALF_DAY_PM'].includes(request.request_type)) {
                const formattedDate = new Date(request.date).toISOString().split('T')[0];
                let newShift = 'OFF';
                if (request.request_type === 'HALF_DAY_AM') newShift = 'HALF_DAY_PM_WORK';
                if (request.request_type === 'HALF_DAY_PM') newShift = 'CA_SANG';
    
                await pool.query(
                    `INSERT INTO tk_schedules (group_id, user_id, date, shift_type, is_locked)
                     VALUES ($1, $2, $3, $4, true)
                     ON CONFLICT (user_id, date) 
                     DO UPDATE SET shift_type = $4, is_locked = true`,
                    [request.group_id, request.user_id, formattedDate, newShift]
                );
    
                await applyApprovedLeavePenalties({
                    pool,
                    request: { ...request, date: formattedDate }
                });
                syncAllTimekeepSheets().catch(e => console.error('Sheet sync error:', e));
            } else if (!isAutoReject && status === 'APPROVED' && request.request_type === 'LATE') {
                const formattedDate = new Date(request.date).toISOString().split('T')[0];
                const existingPenaltyRes = await pool.query(
                    `SELECT id, amount, reason FROM tk_penalties WHERE user_id = $1 AND date = $2 AND penalty_type = 'LATE' LIMIT 1`,
                    [request.user_id, formattedDate]
                );
                if (existingPenaltyRes.rows.length > 0) {
                    const existingPenalty = existingPenaltyRes.rows[0];
                    await pool.query(
                        `UPDATE tk_penalties SET amount = 0, reason = reason || ' (Đã được Admin duyệt đơn đi muộn - miễn phạt)' WHERE id = $1`,
                        [existingPenalty.id]
                    );
                }
                syncAllTimekeepSheets().catch(e => console.error('Sheet sync error:', e));
            } else if (!isAutoReject && status === 'APPROVED' && request.request_type === 'SCHEDULE_CHANGE') {
                try {
                    const daysToSave = JSON.parse(request.reason);
                    for (const day of daysToSave) {
                        const dateStr = day.date.includes('T') ? day.date.split('T')[0] : day.date;
                        const currentProofUrl = (day.shift_type === 'OFF' && request.proof_url) ? request.proof_url : null;
                        await pool.query(
                            `INSERT INTO tk_schedules (group_id, user_id, date, shift_type, is_locked, proof_url, updated_by, updated_at)
                             VALUES ($1, $2, $3, $4, true, $5, $6, NOW())
                             ON CONFLICT (user_id, date) 
                             DO UPDATE SET shift_type = $4, is_locked = true, proof_url = COALESCE($5, tk_schedules.proof_url), updated_by = $6, updated_at = NOW()`,
                            [request.group_id, request.user_id, dateStr, day.shift_type, currentProofUrl, approved_by || 'Admin (Dashboard)']
                        );
                    }
                    syncAllTimekeepSheets().catch(e => console.error('Sheet sync error:', e));
                } catch (err) {
                    console.error('[Approve Schedule Change Error] Failed to parse days:', err);
                }
            } else if (!isAutoReject && request.status === 'APPROVED' && status !== 'APPROVED' && ['FULL_DAY', 'HALF_DAY_AM', 'HALF_DAY_PM'].includes(request.request_type)) {
                // Revert schedule if the request was previously approved but now rejected/reset
                const formattedDate = new Date(request.date).toISOString().split('T')[0];
                await pool.query(
                    `DELETE FROM tk_schedules 
                     WHERE user_id = $1 AND date = $2 AND shift_type IN ('OFF', 'CA_CHIEU', 'CA_SANG', 'HALF_DAY_AM_WORK', 'HALF_DAY_PM_WORK')`,
                    [request.user_id, formattedDate]
                );
            } else if (!isAutoReject && request.status === 'APPROVED' && status !== 'APPROVED' && request.request_type === 'SCHEDULE_CHANGE') {
                try {
                    const daysToSave = JSON.parse(request.reason);
                    const dates = daysToSave.map(d => d.date.includes('T') ? d.date.split('T')[0] : d.date);
                    await pool.query(
                        `DELETE FROM tk_schedules WHERE user_id = $1 AND date = ANY($2::date[])`,
                        [request.user_id, dates]
                    );
                    syncAllTimekeepSheets().catch(e => console.error('Sheet sync error:', e));
                } catch (err) {
                    console.error('[Revert Schedule Change Error]:', err);
                }
            }
    
            if (isAutoReject) {
                syncAllTimekeepSheets().catch(e => console.error('Sheet sync error:', e));
            }
    
            if (request.request_type === 'LATE' && request.status !== status) {
                await notifyTeamPageLate(pool, id);
            }
            // 4. Notify employee via Telegram Bot
            const userRes = await pool.query('SELECT telegram_id FROM employees WHERE id = $1', [request.user_id]);
            if (userRes.rows.length > 0 && userRes.rows[0].telegram_id) {
                const telegramId = userRes.rows[0].telegram_id;
                const botToken = process.env.TELEGRAM_BOT_TOKEN;
                if (botToken) {
                    const displayDate = new Date(request.date).toLocaleDateString('vi-VN');
                    const requestTypeName = request.request_type === 'FULL_DAY' ? 'Nghỉ cả ngày 🟥' :
                        (request.request_type === 'HALF_DAY_AM' ? 'Nghỉ nửa ngày (Sáng) 🌅' :
                            (request.request_type === 'HALF_DAY_PM' ? 'Nghỉ nửa ngày (Chiều) 🌇' :
                                (request.request_type === 'SCHEDULE_CHANGE' ? 'Đăng ký lịch tuần 📅' :
                                    `Xin đi muộn (${request.late_minutes} phút) 🟩`)));

                    const statusText = status === 'APPROVED' ? 'Đã được DUYỆT ✅' : (status === 'REJECTED' ? 'Bị TỪ CHỐI ❌' : 'Chuyển về CHỜ DUYỆT ⏳');
                    const adminName = approved_by || 'Admin';

                    const headerText = request.request_type === 'SCHEDULE_CHANGE'
                        ? `🔔 <b>Cập nhật duyệt đăng ký lịch tuần:</b>`
                        : `🔔 <b>Cập nhật duyệt đơn xin nghỉ/đi muộn ngày ${displayDate}:</b>`;

                    const cleanRejectReason = String(reject_reason || '').trim();
                    const reasonLine = request.reason && request.request_type !== 'SCHEDULE_CHANGE'
                        ? `\n💬 <b>Lý do đơn:</b> ${request.reason}`
                        : '';
                    const rejectReasonLine = status === 'REJECTED' && cleanRejectReason
                        ? `\n📌 <b>Lý do từ chối:</b> ${cleanRejectReason}`
                        : '';

                    const message = `${headerText}\n\n` +
                        `📝 <b>Loại:</b> ${requestTypeName}${reasonLine}\n` +
                        `📊 <b>Kết quả mới:</b> ${statusText}${rejectReasonLine}\n` +
                        `👤 <b>Người duyệt:</b> Admin ${adminName} (từ Dashboard)`;
    
                    try {
                        const fetch = (await import('node-fetch')).default || globalThis.fetch;
                        await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                chat_id: telegramId,
                                text: message,
                                parse_mode: 'HTML'
                            })
                        });
                    } catch (e) {
                        writeLog('error', `Failed to notify user via Telegram API: ${e.message}`);
                    }
                }
            }
    
            res.json({ success: true });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });
    
    // Lấy danh sách quỹ phép / số phép đã dùng của từng nhân viên
    app.get('/api/admin/leave-balances', async (req, res) => {
        try {
            const year = parseInt(req.query.year) || new Date().getFullYear();
            const result = await pool.query(`
                SELECT 
                    u.id as user_id,
                    u.full_name,
                    u.role,
                    u.leave_quota,
                    u.telegram_id,
                    g.group_name,
                    COALESCE(SUM(
                        CASE 
                            WHEN r.request_type = 'FULL_DAY' THEN 1.0
                            WHEN r.request_type IN ('HALF_DAY_AM', 'HALF_DAY_PM') THEN 0.5
                            ELSE 0.0
                        END
                    ), 0) as used_days
                FROM employees u
                LEFT JOIN telegram_groups g ON u.telegram_group_id = g.telegram_group_id
                LEFT JOIN tk_leave_requests r ON u.id = r.user_id 
                    AND r.status = 'APPROVED' 
                    AND EXTRACT(YEAR FROM r.date) = $1
                GROUP BY u.id, g.group_name, u.full_name, u.role, u.leave_quota, u.telegram_id
                ORDER BY u.full_name ASC
            `, [year]);
            res.json(result.rows);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    });
}
