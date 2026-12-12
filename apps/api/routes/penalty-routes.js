/**
 * REST API Web Admin cho tab Danh mục phạt (/api/admin/penalties/*).
 * Tổng hợp vi phạm & tiền phạt từ cả `tk_penalties` (chấm công, quy định công ty, telesale)
 * và `penalty_records` (báo cáo KPI) theo tháng, tuân thủ phân quyền `allowedGroupIds`.
 */

const GROUP_ROLE_LABELS = {
    timekeep: 'Chấm công',
    report: 'Báo cáo KPI',
    report_tour: 'Báo Tour',
    telesale: 'Báo cáo Telesale',
    branch_report: 'Báo cáo cơ sở',
    retail_checkin: 'Check-in thị trường',
    warehouse: 'Kho',
    customer: 'Khách hàng'
};

const VIOLATION_LABELS = {
    LATE: 'Đi muộn',
    UNAUTHORIZED_ABSENT: 'Vắng không phép',
    MISSING_CHECKOUT: 'Quên check-out',
    MISSED_CHECKOUT: 'Quên check-out',
    CONSECUTIVE_LEAVE: 'Nghỉ liên tiếp vượt quy định',
    MISSING_REPORT: 'Không nộp báo cáo',
    LATE_REPORT: 'Nộp báo cáo muộn',
    TELESALE_LATE: 'Báo cáo Telesale muộn',
    TELESALE_MISSING: 'Không nộp báo cáo Telesale',
    KPI_MISSING_REPORT: 'Không nộp báo cáo KPI',
    KPI_SHORTFALL: 'Thiếu KPI báo cáo'
};

function getCurrentMonthVN() {
    const nowVN = new Date(Date.now() + 7 * 3600 * 1000);
    return nowVN.toISOString().slice(0, 7);
}

function classifyKpiReason(reason) {
    const lower = String(reason || '').toLowerCase();
    if (lower.includes('không nộp')) return { code: 'KPI_MISSING_REPORT', label: VIOLATION_LABELS.KPI_MISSING_REPORT };
    if (lower.includes('muộn')) return { code: 'LATE_REPORT', label: VIOLATION_LABELS.LATE_REPORT };
    return { code: 'KPI_SHORTFALL', label: VIOLATION_LABELS.KPI_SHORTFALL };
}

export function registerPenaltyRoutes({ app, pool }) {
    app.get('/api/admin/penalties/overview', async (req, res) => {
        try {
            const rawMonth = String(req.query.month || getCurrentMonthVN()).trim();
            const month = /^\d{4}-\d{2}$/.test(rawMonth) ? rawMonth : getCurrentMonthVN();
            const [yearNum, monthNum] = month.split('-').map(Number);
            const defaultStart = `${month}-01`;
            const lastDay = new Date(Date.UTC(yearNum, monthNum, 0)).getUTCDate();
            const defaultEnd = `${month}-${String(lastDay).padStart(2, '0')}`;

            const rawStart = String(req.query.startDate || '').trim();
            const rawEnd = String(req.query.endDate || '').trim();
            const monthStart = /^\d{4}-\d{2}-\d{2}$/.test(rawStart) ? rawStart : defaultStart;
            const monthEnd = /^\d{4}-\d{2}-\d{2}$/.test(rawEnd) ? rawEnd : defaultEnd;
            const monthLabel = `${String(monthNum).padStart(2, '0')}/${yearNum}`;

            const isSuperAdmin = Boolean(req.admin?.isSuperAdmin);
            const allowedGroupIds = Array.isArray(req.admin?.allowedGroupIds)
                ? req.admin.allowedGroupIds.map(String)
                : [];

            // 1. Phạt từ tk_penalties (chấm công, quy định công ty, telesale...)
            const tkParams = [monthStart, monthEnd];
            let tkWhere = 'tp.date >= $1::date AND tp.date <= $2::date';
            if (!isSuperAdmin) {
                tkParams.push(allowedGroupIds);
                tkWhere += ' AND tg.telegram_group_id = ANY($3::varchar[])';
            }
            const tkRes = await pool.query(
                `SELECT tp.id, tp.date::text AS penalty_date, tp.violation_type, tp.late_minutes,
                        tp.amount, tp.reason, tp.is_paid, tp.created_at,
                        e.id AS employee_id, e.full_name, e.role, e.position,
                        tg.telegram_group_id, tg.group_name, tg.bot_role
                 FROM tk_penalties tp
                 LEFT JOIN employees e ON e.id = tp.user_id
                 LEFT JOIN telegram_groups tg ON tg.id = tp.group_id
                 WHERE ${tkWhere}
                 ORDER BY tp.date DESC, tp.created_at DESC`,
                tkParams
            );

            // 2. Phạt từ penalty_records (báo cáo KPI)
            const kpiParams = [monthStart, monthEnd];
            let kpiWhere = 'pr.report_date >= $1::date AND pr.report_date <= $2::date';
            if (!isSuperAdmin) {
                kpiParams.push(allowedGroupIds);
                kpiWhere += ' AND pr.telegram_group_id = ANY($3::varchar[])';
            }
            const kpiRes = await pool.query(
                `SELECT pr.id, pr.report_date::text AS penalty_date, pr.reason, pr.amount,
                        pr.status, pr.created_at,
                        e.id AS employee_id, e.full_name, e.role, e.position,
                        pr.telegram_group_id, tg.group_name, tg.bot_role
                 FROM penalty_records pr
                 LEFT JOIN employees e ON e.id = pr.employee_id
                 LEFT JOIN telegram_groups tg ON tg.telegram_group_id = pr.telegram_group_id
                 WHERE ${kpiWhere}
                 ORDER BY pr.report_date DESC, pr.created_at DESC`,
                kpiParams
            );

            const items = [];
            for (const row of tkRes.rows) {
                const code = row.violation_type || 'OTHER';
                const label = VIOLATION_LABELS[code] || code;
                const botRole = row.bot_role || 'timekeep';
                items.push({
                    id: row.id,
                    source: 'tk',
                    date: row.penalty_date,
                    employeeId: row.employee_id || '',
                    employeeName: row.full_name || 'Chưa rõ tên',
                    role: (row.role || row.position || 'Chưa phân loại').trim(),
                    groupId: row.telegram_group_id ? String(row.telegram_group_id) : '',
                    groupName: row.group_name || 'Chưa gắn cơ sở',
                    botRole,
                    botRoleLabel: GROUP_ROLE_LABELS[botRole] || botRole,
                    violationCode: code,
                    violationLabel: label,
                    reason: row.reason || label,
                    amount: Math.abs(Number(row.amount) || 0),
                    isPaid: Boolean(row.is_paid),
                    createdAt: row.created_at
                });
            }

            for (const row of kpiRes.rows) {
                const cls = classifyKpiReason(row.reason);
                const botRole = row.bot_role || 'report';
                items.push({
                    id: row.id,
                    source: 'kpi',
                    date: row.penalty_date,
                    employeeId: row.employee_id || '',
                    employeeName: row.full_name || 'Chưa rõ tên',
                    role: (row.role || row.position || 'Chưa phân loại').trim(),
                    groupId: row.telegram_group_id ? String(row.telegram_group_id) : '',
                    groupName: row.group_name || 'Chưa gắn cơ sở',
                    botRole,
                    botRoleLabel: GROUP_ROLE_LABELS[botRole] || botRole,
                    violationCode: cls.code,
                    violationLabel: cls.label,
                    reason: row.reason || cls.label,
                    amount: Math.abs(Number(row.amount) || 0),
                    isPaid: String(row.status || '').toUpperCase() === 'PAID',
                    createdAt: row.created_at
                });
            }

            // 3. Quét realtime các ngày KHÔNG nộp báo cáo KPI của tất cả nhóm role = 'report' trong khoảng [monthStart .. checkEnd]
            const nowVN = new Date(Date.now() + 7 * 3600 * 1000);
            const todayVN = nowVN.toISOString().slice(0, 10);
            const nowHHMM = `${String(nowVN.getUTCHours()).padStart(2, '0')}:${String(nowVN.getUTCMinutes()).padStart(2, '0')}`;

            const reportGroupsParams = [];
            let reportGroupsWhere = `tg.is_active = TRUE AND tg.bot_role = 'report' AND COALESCE(tg.is_deleted, FALSE) = FALSE`;
            if (!isSuperAdmin) {
                reportGroupsParams.push(allowedGroupIds);
                reportGroupsWhere += ' AND tg.telegram_group_id = ANY($1::varchar[])';
            }
            const reportGroupsRes = await pool.query(
                `SELECT tg.telegram_group_id, tg.group_name, gs.remind_time_1, gs.penalty_missing_report
                 FROM telegram_groups tg
                 LEFT JOIN group_settings gs ON tg.telegram_group_id = gs.telegram_group_id
                 WHERE ${reportGroupsWhere}`,
                reportGroupsParams
            );

            if (reportGroupsRes.rows.length > 0 && monthStart <= todayVN) {
                const scanEndMax = monthEnd < todayVN ? monthEnd : todayVN;
                const rgIds = reportGroupsRes.rows.map(g => String(g.telegram_group_id));

                const [membersRes, reportsRes, holidayRes] = await Promise.all([
                    pool.query(
                        `SELECT m.telegram_group_id, e.id AS employee_id, e.full_name, e.telegram_id,
                                e.role, e.position,
                                COALESCE(m.created_at, e.created_at)::date::text AS joined_date
                         FROM employee_group_memberships m
                         JOIN employees e ON e.id = m.employee_id
                         WHERE m.telegram_group_id = ANY($1::varchar[])
                           AND m.status = 'ACTIVE'
                           AND m.need_report = TRUE
                           AND COALESCE(m.current_kpi_target, 0) > 0
                           AND e.is_active = TRUE
                           AND e.telegram_id IS NOT NULL
                           AND LOWER(COALESCE(e.role, '')) NOT IN ('quản lý', 'quản lý kho', 'admin')`,
                        [rgIds]
                    ),
                    pool.query(
                        `SELECT telegram_group_id, employee_id, report_date::text AS d
                         FROM daily_reports
                         WHERE telegram_group_id = ANY($1::varchar[])
                           AND report_date >= $2::date AND report_date <= $3::date`,
                        [rgIds, monthStart, scanEndMax]
                    ),
                    pool.query(
                        `SELECT start_date::text AS start_date, end_date::text AS end_date
                         FROM company_holidays
                         WHERE start_date <= $2::date AND end_date >= $1::date
                           AND COALESCE(UPPER(status), 'ACTIVE') <> 'CANCELLED'`,
                        [monthStart, scanEndMax]
                    )
                ]);

                const holidaySet = new Set();
                for (const h of holidayRes.rows) {
                    const s = new Date(`${h.start_date}T00:00:00Z`);
                    const e = new Date(`${h.end_date}T00:00:00Z`);
                    for (let cur = new Date(s); cur <= e; cur.setUTCDate(cur.getUTCDate() + 1)) {
                        const ds = cur.toISOString().slice(0, 10);
                        if (ds >= monthStart && ds <= scanEndMax) holidaySet.add(ds);
                    }
                }

                const reportedSet = new Set(reportsRes.rows.map(r => `${r.telegram_group_id}::${r.employee_id}::${r.d}`));
                const recordedMissingSet = new Set(
                    items
                        .filter(i => i.source === 'kpi' && String(i.reason || '').toLowerCase().includes('không nộp'))
                        .map(i => `${i.groupId}::${i.employeeId}::${i.date}`)
                );

                // Lấy lịch OFF & đơn nghỉ phép cho các telegram_id liên quan
                const allTgIds = Array.from(new Set(membersRes.rows.map(m => String(m.telegram_id || '').split(',')[0].trim()).filter(Boolean)));
                const offByTg = new Map();
                const leaveByTg = new Map();
                if (allTgIds.length > 0) {
                    const [offRes, leaveRes] = await Promise.all([
                        pool.query(
                            `SELECT s.date::text AS d, e.telegram_id
                             FROM tk_schedules s
                             JOIN employees e ON e.id = s.user_id
                             WHERE e.telegram_id = ANY($1::varchar[])
                               AND s.date >= $2::date AND s.date <= $3::date
                               AND UPPER(s.shift_type) = 'OFF'`,
                            [allTgIds, monthStart, scanEndMax]
                        ),
                        pool.query(
                            `SELECT l.date::text AS d, e.telegram_id
                             FROM tk_leave_requests l
                             JOIN employees e ON e.id = l.user_id
                             WHERE e.telegram_id = ANY($1::varchar[])
                               AND l.date >= $2::date AND l.date <= $3::date
                               AND l.status IN ('approved', 'pending')`,
                            [allTgIds, monthStart, scanEndMax]
                        )
                    ]);
                    for (const r of offRes.rows) {
                        const tg = String(r.telegram_id || '').trim();
                        if (!offByTg.has(tg)) offByTg.set(tg, new Set());
                        offByTg.get(tg).add(r.d);
                    }
                    for (const r of leaveRes.rows) {
                        const tg = String(r.telegram_id || '').trim();
                        if (!leaveByTg.has(tg)) leaveByTg.set(tg, new Set());
                        leaveByTg.get(tg).add(r.d);
                    }
                }

                const groupInfoById = new Map(reportGroupsRes.rows.map(g => [String(g.telegram_group_id), g]));
                for (const m of membersRes.rows) {
                    const gId = String(m.telegram_group_id);
                    const gInfo = groupInfoById.get(gId);
                    if (!gInfo) continue;

                    const parsedAmt = parseFloat(gInfo.penalty_missing_report);
                    const missingAmt = Number.isFinite(parsedAmt) ? parsedAmt : 100000;
                    if (missingAmt <= 0) continue;

                    let cutoffHHMM = '20:00';
                    if (gInfo.remind_time_1) {
                        const [rh, rm] = String(gInfo.remind_time_1).split(':').map(Number);
                        if (Number.isFinite(rh) && Number.isFinite(rm)) {
                            const tot = rh * 60 + rm + 120;
                            cutoffHHMM = `${String(Math.floor(tot / 60) % 24).padStart(2, '0')}:${String(tot % 60).padStart(2, '0')}`;
                        }
                    }

                    const tg = String(m.telegram_id || '').split(',')[0].trim();
                    const offDates = offByTg.get(tg) || new Set();
                    const leaveDates = leaveByTg.get(tg) || new Set();

                    const startD = new Date(`${monthStart}T00:00:00Z`);
                    const endD = new Date(`${scanEndMax}T00:00:00Z`);
                    for (let cur = new Date(startD); cur <= endD; cur.setUTCDate(cur.getUTCDate() + 1)) {
                        const ds = cur.toISOString().slice(0, 10);
                        if (ds < (m.joined_date || monthStart)) continue;
                        if (ds === todayVN && nowHHMM < cutoffHHMM) continue;
                        if (holidaySet.has(ds) || offDates.has(ds) || leaveDates.has(ds)) continue;
                        const key = `${gId}::${m.employee_id}::${ds}`;
                        if (reportedSet.has(key) || recordedMissingSet.has(key)) continue;

                        items.push({
                            id: `auto_${gId}_${m.employee_id}_${ds}`,
                            source: 'auto_kpi',
                            date: ds,
                            employeeId: m.employee_id,
                            employeeName: m.full_name || 'Chưa rõ tên',
                            role: (m.role || m.position || 'Chưa phân loại').trim(),
                            groupId: gId,
                            groupName: gInfo.group_name || 'Nhóm báo cáo KPI',
                            botRole: 'report',
                            botRoleLabel: GROUP_ROLE_LABELS.report,
                            violationCode: 'KPI_MISSING_REPORT',
                            violationLabel: VIOLATION_LABELS.KPI_MISSING_REPORT,
                            reason: 'Không nộp báo cáo KPI đúng hạn (quét realtime)',
                            amount: missingAmt,
                            isPaid: false,
                            createdAt: null
                        });
                    }
                }
            }

            items.sort((a, b) => String(b.date).localeCompare(String(a.date)) || b.amount - a.amount);

            // Tổng hợp danh sách tùy chọn lọc (Loại nhóm, Cơ sở, Vị trí, Lỗi phạt)
            const groupTypeMap = new Map();
            const groupMap = new Map();
            const roleSet = new Set();
            const violationMap = new Map();

            for (const item of items) {
                if (item.botRole) groupTypeMap.set(item.botRole, item.botRoleLabel);
                if (item.groupId) groupMap.set(item.groupId, { id: item.groupId, name: item.groupName, botRole: item.botRole });
                if (item.role) roleSet.add(item.role);
                violationMap.set(item.violationCode, item.violationLabel);
            }

            res.json({
                success: true,
                month,
                monthLabel,
                items,
                filterOptions: {
                    groupTypes: Array.from(groupTypeMap.entries()).map(([code, label]) => ({ code, label })).sort((a, b) => a.label.localeCompare(b.label, 'vi')),
                    groups: Array.from(groupMap.values()).sort((a, b) => a.name.localeCompare(b.name, 'vi')),
                    roles: Array.from(roleSet).sort((a, b) => a.localeCompare(b, 'vi')),
                    violationTypes: Array.from(violationMap.entries()).map(([code, label]) => ({ code, label })).sort((a, b) => a.label.localeCompare(b.label, 'vi'))
                }
            });
        } catch (error) {
            console.error('[Admin Penalties Overview Error]:', error);
            res.status(500).json({ error: error.message });
        }
    });

    // Đánh dấu Đã đóng phạt / Chưa đóng phạt
    app.patch('/api/admin/penalties/:source/:id/paid', async (req, res) => {
        try {
            const { source, id } = req.params;
            const isPaid = Boolean(req.body?.is_paid);
            const isSuperAdmin = Boolean(req.admin?.isSuperAdmin);
            const allowedGroupIds = Array.isArray(req.admin?.allowedGroupIds)
                ? req.admin.allowedGroupIds.map(String)
                : [];

            if (source === 'tk') {
                const checkRes = await pool.query(
                    `SELECT tp.id, tg.telegram_group_id
                     FROM tk_penalties tp
                     LEFT JOIN telegram_groups tg ON tg.id = tp.group_id
                     WHERE tp.id = $1 LIMIT 1`,
                    [id]
                );
                if (checkRes.rows.length === 0) {
                    return res.status(404).json({ error: 'Không tìm thấy khoản phạt.' });
                }
                const gid = String(checkRes.rows[0].telegram_group_id || '');
                if (!isSuperAdmin && (!gid || !allowedGroupIds.includes(gid))) {
                    return res.status(403).json({ error: 'Bạn không có quyền cập nhật khoản phạt của nhóm này.' });
                }
                await pool.query('UPDATE tk_penalties SET is_paid = $1 WHERE id = $2', [isPaid, id]);
                return res.json({ success: true, is_paid: isPaid });
            }

            if (source === 'kpi') {
                const checkRes = await pool.query(
                    'SELECT id, telegram_group_id FROM penalty_records WHERE id = $1 LIMIT 1',
                    [id]
                );
                if (checkRes.rows.length === 0) {
                    return res.status(404).json({ error: 'Không tìm thấy khoản phạt.' });
                }
                const gid = String(checkRes.rows[0].telegram_group_id || '');
                if (!isSuperAdmin && (!gid || !allowedGroupIds.includes(gid))) {
                    return res.status(403).json({ error: 'Bạn không có quyền cập nhật khoản phạt của nhóm này.' });
                }
                await pool.query(
                    'UPDATE penalty_records SET status = $1 WHERE id = $2',
                    [isPaid ? 'PAID' : 'UNPAID', id]
                );
                return res.json({ success: true, is_paid: isPaid });
            }

            return res.status(400).json({ error: 'Nguồn dữ liệu phạt không hợp lệ.' });
        } catch (error) {
            console.error('[Admin Penalties Paid Toggle Error]:', error);
            res.status(500).json({ error: error.message });
        }
    });
}
