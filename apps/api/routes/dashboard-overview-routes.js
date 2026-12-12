/**
 * API Tổng quan theo đúng mục đích / vai trò (`bot_role`) của 100% nhóm Telegram.
 * - Không cắt dữ liệu bằng LIMIT nhỏ gây sai tổng số liệu.
 * - Trả đầy đủ `filterDefs` + `filters` trên từng bản ghi để UI lọc theo mọi danh mục con.
 * - Trả đầy đủ `metrics` số học trên từng bản ghi để 4 thẻ KPI luôn tính lại đồng bộ 100% theo bộ lọc.
 * - Luôn gắn `Cache-Control: no-store` để đồng bộ dữ liệu realtime.
 */

function getDateRangeVN(rawStart, rawEnd) {
    const nowVN = new Date(Date.now() + 7 * 3600 * 1000);
    const today = nowVN.toISOString().slice(0, 10);
    const month = today.slice(0, 7);
    const [y, m] = month.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const defaultStart = `${month}-01`;
    const defaultEnd = `${month}-${String(lastDay).padStart(2, '0')}`;

    const startDate = /^\d{4}-\d{2}-\d{2}$/.test(String(rawStart || '').trim())
        ? String(rawStart).trim()
        : defaultStart;
    const endDate = /^\d{4}-\d{2}-\d{2}$/.test(String(rawEnd || '').trim())
        ? String(rawEnd).trim()
        : defaultEnd;

    return {
        today,
        startDate,
        endDate,
        rangeLabel: `${startDate.split('-').reverse().join('/')} – ${endDate.split('-').reverse().join('/')}`
    };
}

function fmtMoney(v) {
    return `${Math.round(Number(v) || 0).toLocaleString('vi-VN')}đ`;
}

function fmtNum(v) {
    return (Math.round((Number(v) || 0) * 100) / 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
}

function fmtDate(iso) {
    if (!iso) return '—';
    const p = String(iso).slice(0, 10).split('-');
    return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : String(iso);
}

function normalizeStatusWarehouse(st) {
    const u = String(st || '').toUpperCase();
    if (u === 'APPROVED' || u === 'CONFIRMED' || u === 'COMPLETED') return { label: 'Đã duyệt', tone: 'emerald', isPending: false };
    if (u === 'PENDING' || u === 'PENDING_APPROVAL') return { label: 'Chờ duyệt', tone: 'amber', isPending: true };
    if (u === 'REVERSED' || u === 'CANCELLED') return { label: 'Đã hủy / Hoàn tác', tone: 'rose', isPending: false };
    if (u === 'REJECTED') return { label: 'Từ chối', tone: 'rose', isPending: false };
    if (u === 'NOTIFIED') return { label: 'Đã thông báo', tone: 'cyan', isPending: false };
    return { label: st || 'Khác', tone: 'cyan', isPending: false };
}

export function registerDashboardOverviewRoutes({ app, pool }) {
    app.get('/api/admin/dashboard/group-overview', async (req, res) => {
        res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        try {
            const groupId = String(req.query.groupId || 'ALL').trim();
            if (!groupId || groupId === 'ALL') {
                return res.json({ success: true, mode: 'timekeep' });
            }

            const isSuperAdmin = Boolean(req.admin?.isSuperAdmin);
            const allowedGroupIds = Array.isArray(req.admin?.allowedGroupIds)
                ? req.admin.allowedGroupIds.map(String)
                : [];
            if (!isSuperAdmin && !allowedGroupIds.includes(groupId)) {
                return res.status(403).json({ error: 'Bạn không có quyền xem tổng quan nhóm này.' });
            }

            const gRes = await pool.query(
                `SELECT id, telegram_group_id, group_name, bot_role
                 FROM telegram_groups
                 WHERE telegram_group_id = $1 AND COALESCE(is_deleted, FALSE) = FALSE
                 LIMIT 1`,
                [groupId]
            );
            const group = gRes.rows[0];
            if (!group || !group.bot_role || group.bot_role === 'timekeep') {
                return res.json({ success: true, mode: 'timekeep', group: group || null });
            }

            const { today, startDate, endDate, rangeLabel } = getDateRangeVN(req.query.startDate, req.query.endDate);
            const role = group.bot_role;

            // =========================================================
            // 1. NHÓM BÁO CÁO KPI HÀNG NGÀY (bot_role = 'report')
            // =========================================================
            if (role === 'report') {
                const [membersRes, todayRes, rangeRes, metaRes] = await Promise.all([
                    pool.query(
                        `SELECT e.id, e.full_name, e.role, m.current_kpi_target, m.need_report
                         FROM employee_group_memberships m
                         JOIN employees e ON e.id = m.employee_id
                         WHERE m.telegram_group_id = $1 AND m.status = 'ACTIVE' AND e.is_active = TRUE
                         ORDER BY e.full_name ASC`,
                        [groupId]
                    ),
                    pool.query(
                        `SELECT employee_id FROM daily_reports
                         WHERE telegram_group_id = $1 AND report_date = $2::date`,
                        [groupId, today]
                    ),
                    pool.query(
                        `SELECT dr.id, e.full_name, e.role, dr.report_date::text AS report_date,
                                dr.kpi_actual, dr.kpi_required, dr.completion_rate, dr.is_late, dr.raw_text
                         FROM daily_reports dr
                         JOIN employees e ON e.id = dr.employee_id
                         WHERE dr.telegram_group_id = $1
                           AND dr.report_date >= $2::date AND dr.report_date <= $3::date
                         ORDER BY dr.report_date DESC, dr.submitted_at DESC`,
                        [groupId, startDate, endDate]
                    ),
                    pool.query(
                        `SELECT COUNT(*)::int AS total_cnt, MAX(report_date)::text AS latest_date
                         FROM daily_reports WHERE telegram_group_id = $1`,
                        [groupId]
                    )
                ]);

                const needReportMembers = membersRes.rows.filter(
                    m => m.need_report && Number(m.current_kpi_target || 0) > 0
                        && !['quản lý', 'quản lý kho', 'admin'].includes(String(m.role || '').trim().toLowerCase())
                );
                const submittedTodayIds = new Set(todayRes.rows.map(r => r.employee_id));
                const missingToday = needReportMembers.filter(m => !submittedTodayIds.has(m.id));

                return res.json({
                    success: true,
                    mode: 'role_specific',
                    cardMode: 'report',
                    botRole: role,
                    roleLabel: 'Báo cáo KPI hàng ngày',
                    group,
                    startDate,
                    endDate,
                    rangeLabel,
                    totalAllTimeCount: metaRes.rows[0]?.total_cnt || 0,
                    latestDataDate: metaRes.rows[0]?.latest_date || null,
                    targetTab: 'penalties',
                    targetTabLabel: 'Xem Danh mục phạt',
                    metricIsCurrency: false,
                    filterDefs: [
                        { key: 'staff', label: 'Nhân sự' },
                        { key: 'role', label: 'Vị trí' },
                        { key: 'status', label: 'Tình trạng nộp', defaultOptions: ['Đúng giờ', 'Nộp muộn'] }
                    ],
                    recentTitle: `Báo cáo KPI (${rangeLabel})`,
                    recentItems: rangeRes.rows.map(r => ({
                        id: r.id,
                        date: r.report_date,
                        title: r.full_name,
                        subtitle: `${fmtDate(r.report_date)} · ${r.role || 'Nhân sự'} · ${String(r.raw_text || '').slice(0, 90)}`,
                        badge: r.is_late ? 'Nộp muộn' : 'Đúng giờ',
                        badgeTone: r.is_late ? 'amber' : 'emerald',
                        metric: Number(r.kpi_required) > 0 ? `KPI ${fmtNum(r.kpi_actual)}/${fmtNum(r.kpi_required)}` : 'Đã nộp',
                        numericValue: Number(r.kpi_actual || 0),
                        filters: {
                            staff: r.full_name || 'Chưa rõ',
                            role: r.role || 'Nhân sự',
                            status: r.is_late ? 'Nộp muộn' : 'Đúng giờ'
                        },
                        metrics: {
                            kpiActual: Number(r.kpi_actual || 0),
                            kpiRequired: Number(r.kpi_required || 0),
                            isLate: r.is_late ? 1 : 0
                        }
                    })),
                    sideTitle: `Chưa nộp báo cáo hôm nay (${missingToday.length})`,
                    sideEmptyText: 'Tất cả nhân sự đã nộp báo cáo hôm nay.',
                    sideItems: missingToday.map(m => ({
                        id: m.id,
                        title: m.full_name,
                        subtitle: `${m.role || 'Nhân sự'} · Chỉ tiêu ${m.current_kpi_target || 0}`,
                        badge: 'Chưa nộp',
                        badgeTone: 'rose'
                    }))
                });
            }

            // =========================================================
            // 2. NHÓM BÁO CÁO CƠ SỞ (bot_role = 'branch_report')
            // =========================================================
            if (role === 'branch_report') {
                const [membersRes, rangeRes, todayRes, metaRes] = await Promise.all([
                    pool.query(
                        `SELECT id, full_name, telegram_id, role, position
                         FROM employees
                         WHERE telegram_group_id = $1 AND is_active = TRUE
                         ORDER BY full_name ASC`,
                        [groupId]
                    ),
                    pool.query(
                        `SELECT id, report_date::text AS report_date, staff_name, position, source,
                                computed_values, form_values
                         FROM branch_daily_reports
                         WHERE telegram_group_id = $1
                           AND report_date >= $2::date AND report_date <= $3::date
                         ORDER BY report_date DESC, updated_at DESC`,
                        [groupId, startDate, endDate]
                    ),
                    pool.query(
                        `SELECT DISTINCT LOWER(TRIM(staff_name)) AS staff_key
                         FROM branch_daily_reports
                         WHERE telegram_group_id = $1 AND report_date = $2::date`,
                        [groupId, today]
                    ),
                    pool.query(
                        `SELECT COUNT(*)::int AS total_cnt, MAX(report_date)::text AS latest_date
                         FROM branch_daily_reports WHERE telegram_group_id = $1`,
                        [groupId]
                    )
                ]);

                const submittedNamesToday = new Set(todayRes.rows.map(r => r.staff_key));
                const missingToday = membersRes.rows.filter(
                    m => !submittedNamesToday.has(String(m.full_name || '').trim().toLowerCase())
                        && !['quản lý', 'admin'].includes(String(m.role || '').trim().toLowerCase())
                );

                return res.json({
                    success: true,
                    mode: 'role_specific',
                    cardMode: 'branch_report',
                    botRole: role,
                    roleLabel: 'Báo cáo cơ sở (Đón khách & Doanh số)',
                    group,
                    startDate,
                    endDate,
                    rangeLabel,
                    totalAllTimeCount: metaRes.rows[0]?.total_cnt || 0,
                    latestDataDate: metaRes.rows[0]?.latest_date || null,
                    targetTab: 'branch_reports',
                    targetTabLabel: 'Mở Báo cáo cơ sở',
                    metricIsCurrency: true,
                    filterDefs: [
                        { key: 'staff', label: 'Nhân sự' },
                        { key: 'position', label: 'Vị trí' },
                        { key: 'source', label: 'Nguồn báo cáo', defaultOptions: ['Mini App', 'Nhập Excel'] }
                    ],
                    recentTitle: `Báo cáo doanh số cơ sở (${rangeLabel})`,
                    recentItems: rangeRes.rows.map(r => {
                        const cv = r.computed_values || {};
                        const fv = r.form_values || {};
                        const rev = Number(cv.tong_ds || 0);
                        const newRev = Number(fv.ds_moi || 0);
                        const oldRev = Number(fv.ds_cu || 0);
                        const orders = Number(cv.tong_don || 0);
                        const newOrders = Number(fv.don_moi || 0);
                        const oldOrders = Number(fv.don_cu || 0);
                        const srcLabel = r.source === 'IMPORT' ? 'Nhập Excel' : 'Mini App';
                        return {
                            id: r.id,
                            date: r.report_date,
                            title: r.staff_name,
                            subtitle: `${fmtDate(r.report_date)} · ${r.position || 'Nhân viên'} · Khách mới: ${fmtNum(newOrders)} (${fmtMoney(newRev)}) · Cũ: ${fmtNum(oldOrders)} (${fmtMoney(oldRev)})`,
                            badge: srcLabel,
                            badgeTone: r.source === 'IMPORT' ? 'cyan' : 'emerald',
                            metric: fmtMoney(rev),
                            numericValue: rev,
                            filters: {
                                staff: r.staff_name || 'Chưa rõ',
                                position: r.position || 'Nhân viên',
                                source: srcLabel
                            },
                            metrics: {
                                totalRev: rev,
                                newRev,
                                oldRev,
                                orders,
                                newOrders,
                                oldOrders
                            }
                        };
                    }),
                    sideTitle: `Chưa nộp báo cáo hôm nay (${missingToday.length})`,
                    sideEmptyText: 'Nhân sự cơ sở đã nộp đủ báo cáo hôm nay.',
                    sideItems: missingToday.map(m => ({
                        id: m.id,
                        title: m.full_name,
                        subtitle: m.position || m.role || 'Nhân viên',
                        badge: 'Chưa nộp',
                        badgeTone: 'amber'
                    }))
                });
            }

            // =========================================================
            // 3. NHÓM TELESALE & BÁO CÁO CHI TIÊU ADS (bot_role = 'telesale')
            // =========================================================
            if (role === 'telesale') {
                const [cfgRes, rangeRes, metaRes] = await Promise.all([
                    pool.query(
                        `SELECT fields FROM telesale_form_configs WHERE telegram_group_id = $1 LIMIT 1`,
                        [groupId]
                    ),
                    pool.query(
                        `SELECT id, employee_name, report_date::text AS report_date, report_slot,
                                project_name, service_name, so_nhan, tong_toi_hnay,
                                tong_ds_hnay, tong_lich, report_values
                         FROM telesale_daily_reports
                         WHERE telegram_group_id = $1
                           AND report_date >= $2::date AND report_date <= $3::date
                         ORDER BY report_date DESC, updated_at DESC`,
                        [groupId, startDate, endDate]
                    ),
                    pool.query(
                        `SELECT COUNT(*)::int AS total_cnt, MAX(report_date)::text AS latest_date
                         FROM telesale_daily_reports WHERE telegram_group_id = $1`,
                        [groupId]
                    )
                ]);

                const fields = Array.isArray(cfgRes.rows[0]?.fields) ? cfgRes.rows[0].fields : [];
                const isAdsGroup = fields.some(f => f?.key === 'tong_chi_tieu')
                    || rangeRes.rows.some(r => r.report_values && Object.prototype.hasOwnProperty.call(r.report_values, 'tong_chi_tieu'));

                if (isAdsGroup) {
                    return res.json({
                        success: true,
                        mode: 'role_specific',
                        cardMode: 'telesale_ads',
                        botRole: role,
                        roleLabel: 'Báo cáo Chi tiêu Ads',
                        group,
                        startDate,
                        endDate,
                        rangeLabel,
                        totalAllTimeCount: metaRes.rows[0]?.total_cnt || 0,
                        latestDataDate: metaRes.rows[0]?.latest_date || null,
                        targetTab: 'telesale',
                        targetTabLabel: 'Mở Báo cáo Telesale / Ads',
                        metricIsCurrency: true,
                        filterDefs: [
                            { key: 'staff', label: 'Nhân sự' },
                            { key: 'project', label: 'Dự án' },
                            { key: 'service', label: 'Dịch vụ' },
                            { key: 'slot', label: 'Mốc báo cáo' }
                        ],
                        recentTitle: `Báo cáo Chi tiêu Ads (${rangeLabel})`,
                        recentItems: rangeRes.rows.map(r => {
                            const rv = r.report_values || {};
                            const spend = Number(rv.tong_chi_tieu || 0);
                            const rev = Number(rv.tong_ds || r.tong_ds_hnay || 0);
                            const mess = Number(rv.tong_mess || 0);
                            const leads = Number(rv.tong_so || 0);
                            const slotLabel = r.report_slot || 'DAILY';
                            return {
                                id: r.id,
                                date: r.report_date,
                                title: r.employee_name || 'Nhân sự Ads',
                                subtitle: `${fmtDate(r.report_date)} · Mốc ${slotLabel}${r.project_name ? ` · ${r.project_name}` : ''}${r.service_name ? ` / ${r.service_name}` : ''} · Mess: ${mess} · SĐT: ${leads}${rev > 0 ? ` · DS: ${fmtMoney(rev)}` : ''}`,
                                badge: slotLabel,
                                badgeTone: 'cyan',
                                metric: `Chi: ${fmtMoney(spend)}`,
                                numericValue: spend,
                                filters: {
                                    staff: r.employee_name || 'Chưa rõ',
                                    project: r.project_name || 'Chưa gắn dự án',
                                    service: r.service_name || 'Chưa gắn dịch vụ',
                                    slot: slotLabel
                                },
                                metrics: {
                                    spend,
                                    revenue: rev,
                                    mess,
                                    leads
                                }
                            };
                        }),
                        sideTitle: `Xếp hạng Chi tiêu Ads (${rangeLabel})`,
                        sideEmptyText: 'Chưa có dữ liệu chi tiêu Ads trong kỳ.',
                        sideItems: Object.values(
                            rangeRes.rows.reduce((acc, r) => {
                                const name = r.employee_name || 'Nhân sự Ads';
                                const rv = r.report_values || {};
                                if (!acc[name]) acc[name] = { name, spend: 0, rev: 0, mess: 0, count: 0 };
                                acc[name].spend += Number(rv.tong_chi_tieu || 0);
                                acc[name].rev += Number(rv.tong_ds || r.tong_ds_hnay || 0);
                                acc[name].mess += Number(rv.tong_mess || 0);
                                acc[name].count += 1;
                                return acc;
                            }, {})
                        )
                            .sort((a, b) => b.spend - a.spend)
                            .slice(0, 10)
                            .map((s, i) => ({
                                id: `ads-rank-${i}`,
                                title: `${i + 1}. ${s.name}`,
                                subtitle: `${s.count} lượt · Mess: ${s.mess} · DS: ${fmtMoney(s.rev)}`,
                                badge: fmtMoney(s.spend),
                                badgeTone: 'rose'
                            }))
                    });
                }

                return res.json({
                    success: true,
                    mode: 'role_specific',
                    cardMode: 'telesale',
                    botRole: role,
                    roleLabel: 'Báo cáo Telesale',
                    group,
                    startDate,
                    endDate,
                    rangeLabel,
                    totalAllTimeCount: metaRes.rows[0]?.total_cnt || 0,
                    latestDataDate: metaRes.rows[0]?.latest_date || null,
                    targetTab: 'telesale',
                    targetTabLabel: 'Mở Báo cáo Telesale',
                    metricIsCurrency: true,
                    filterDefs: [
                        { key: 'staff', label: 'Nhân sự' },
                        { key: 'project', label: 'Dự án' },
                        { key: 'service', label: 'Dịch vụ' },
                        { key: 'slot', label: 'Mốc báo cáo' }
                    ],
                    recentTitle: `Báo cáo Telesale (${rangeLabel})`,
                    recentItems: rangeRes.rows.map(r => {
                        const rv = r.report_values || {};
                        const rev = Number(r.tong_ds_hnay || rv.tong_ds_hnay || 0);
                        const appt = Number(r.tong_lich || rv.tong_lich || 0);
                        const leads = Number(r.so_nhan || rv.so_nhan || 0);
                        const arrived = Number(r.tong_toi_hnay || rv.tong_toi_hnay || 0);
                        const slotLabel = r.report_slot || 'DAILY';
                        return {
                            id: r.id,
                            date: r.report_date,
                            title: r.employee_name || 'Telesale',
                            subtitle: `${fmtDate(r.report_date)} · Mốc ${slotLabel}${r.project_name ? ` · ${r.project_name}` : ''}${r.service_name ? ` / ${r.service_name}` : ''} · Data: ${leads} · Lịch: ${appt} · Tới: ${arrived}`,
                            badge: slotLabel,
                            badgeTone: 'emerald',
                            metric: fmtMoney(rev),
                            numericValue: rev,
                            filters: {
                                staff: r.employee_name || 'Chưa rõ',
                                project: r.project_name || 'Chung',
                                service: r.service_name || 'Chung',
                                slot: slotLabel
                            },
                            metrics: {
                                revenue: rev,
                                appointments: appt,
                                leads,
                                arrived
                            }
                        };
                    }),
                    sideTitle: `Xếp hạng Doanh số Telesale (${rangeLabel})`,
                    sideEmptyText: 'Chưa có báo cáo Telesale nào trong kỳ.',
                    sideItems: Object.values(
                        rangeRes.rows.reduce((acc, r) => {
                            const name = r.employee_name || 'Telesale';
                            const rv = r.report_values || {};
                            if (!acc[name]) acc[name] = { name, rev: 0, appt: 0, leads: 0, count: 0 };
                            acc[name].rev += Number(r.tong_ds_hnay || rv.tong_ds_hnay || 0);
                            acc[name].appt += Number(r.tong_lich || rv.tong_lich || 0);
                            acc[name].leads += Number(r.so_nhan || rv.so_nhan || 0);
                            acc[name].count += 1;
                            return acc;
                        }, {})
                    )
                        .sort((a, b) => b.rev - a.rev)
                        .slice(0, 10)
                        .map((s, i) => ({
                            id: `ts-rank-${i}`,
                            title: `${i + 1}. ${s.name}`,
                            subtitle: `${s.count} báo cáo · Data: ${s.leads} · Lịch: ${s.appt}`,
                            badge: fmtMoney(s.rev),
                            badgeTone: 'emerald'
                        }))
                });
            }

            // =========================================================
            // 4. NHÓM CHECK-IN THỊ TRƯỜNG (bot_role = 'retail_checkin')
            // =========================================================
            if (role === 'retail_checkin') {
                const [membersRes, rangeRes, metaRes] = await Promise.all([
                    pool.query(
                        `SELECT id, full_name FROM employees
                         WHERE telegram_group_id = $1 AND is_active = TRUE
                         ORDER BY full_name ASC`,
                        [groupId]
                    ),
                    pool.query(
                        `SELECT rc.id, e.full_name, rc.store_name, rc.store_address,
                                rc.checkin_date::text AS checkin_date, rc.checkin_time,
                                COALESCE(rc.is_valid, TRUE) AS is_valid, rc.reject_reason
                         FROM retail_checkins rc
                         JOIN employees e ON e.id = rc.employee_id
                         WHERE rc.group_id = $1
                           AND rc.checkin_date >= $2::date AND rc.checkin_date <= $3::date
                         ORDER BY rc.checkin_time DESC`,
                        [group.id, startDate, endDate]
                    ),
                    pool.query(
                        `SELECT COUNT(*)::int AS total_cnt, MAX(checkin_date)::text AS latest_date
                         FROM retail_checkins WHERE group_id = $1`,
                        [group.id]
                    )
                ]);

                const todayCheckinCount = new Map();
                for (const r of rangeRes.rows) {
                    if (r.checkin_date === today) {
                        todayCheckinCount.set(r.full_name, (todayCheckinCount.get(r.full_name) || 0) + 1);
                    }
                }
                const notCheckedInToday = membersRes.rows.filter(m => !todayCheckinCount.has(m.full_name));

                return res.json({
                    success: true,
                    mode: 'role_specific',
                    cardMode: 'retail_checkin',
                    botRole: role,
                    roleLabel: 'Check-in Tuyến Thị Trường',
                    group,
                    startDate,
                    endDate,
                    rangeLabel,
                    totalAllTimeCount: metaRes.rows[0]?.total_cnt || 0,
                    latestDataDate: metaRes.rows[0]?.latest_date || null,
                    targetTab: 'retail_checkin',
                    targetTabLabel: 'Mở Check-in thị trường',
                    metricIsCurrency: false,
                    filterDefs: [
                        { key: 'staff', label: 'Nhân sự' },
                        { key: 'store', label: 'Điểm bán' },
                        { key: 'status', label: 'Trạng thái', defaultOptions: ['Hợp lệ', 'Từ chối'] }
                    ],
                    recentTitle: `Lượt check-in điểm bán (${rangeLabel})`,
                    recentItems: rangeRes.rows.map(r => {
                        const statusLabel = r.is_valid ? 'Hợp lệ' : 'Từ chối';
                        return {
                            id: r.id,
                            date: r.checkin_date,
                            title: r.full_name,
                            subtitle: `${fmtDate(r.checkin_date)} · ${r.store_name || 'Điểm bán'}${r.store_address ? ` · ${r.store_address}` : ''}`,
                            badge: statusLabel,
                            badgeTone: r.is_valid ? 'emerald' : 'rose',
                            metric: r.checkin_time
                                ? new Date(r.checkin_time).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' })
                                : '',
                            numericValue: 1,
                            filters: {
                                staff: r.full_name || 'Chưa rõ',
                                store: r.store_name || 'Điểm bán',
                                status: statusLabel
                            },
                            metrics: {
                                isValid: r.is_valid ? 1 : 0,
                                isRejected: r.is_valid ? 0 : 1
                            }
                        };
                    }),
                    sideTitle: `Chưa check-in hôm nay (${notCheckedInToday.length})`,
                    sideEmptyText: 'Tất cả nhân sự tuyến đã check-in hôm nay.',
                    sideItems: notCheckedInToday.map(m => ({
                        id: m.id,
                        title: m.full_name,
                        subtitle: 'Chưa gửi lượt check-in nào hôm nay',
                        badge: 'Chưa đi',
                        badgeTone: 'amber'
                    }))
                });
            }

            // =========================================================
            // 5. NHÓM QUẢN LÝ KHO (bot_role = 'warehouse')
            //    Dùng trực tiếp Sổ cái kho (`tk_warehouse_ledger`) + Tồn kho thực tế + Đơn chờ duyệt
            // =========================================================
            if (role === 'warehouse') {
                const branchHint = String(group.group_name || '').toUpperCase().includes('UK')
                    ? 'UK'
                    : (String(group.group_name || '').toUpperCase().includes('MEDITECH') || String(group.group_name || '').toUpperCase().includes('US'))
                        ? 'US'
                        : null;

                const eventLabelMap = {
                    PRODUCT_IMPORT: { label: 'Nhập kho', tone: 'emerald', dir: 'IN' },
                    TRANSFER_IN: { label: 'Nhận chuyển kho', tone: 'emerald', dir: 'IN' },
                    TRANSFER_IN_DIRECT_USE: { label: 'Nhận chuyển dùng ngay', tone: 'cyan', dir: 'IN' },
                    CUSTOMER_EXPORT: { label: 'Xuất cho khách', tone: 'amber', dir: 'OUT' },
                    TRANSFER_OUT: { label: 'Xuất chuyển kho', tone: 'amber', dir: 'OUT' },
                    ADJUSTMENT_INCREASE: { label: 'Điều chỉnh tăng', tone: 'cyan', dir: 'IN' },
                    ADJUSTMENT_DECREASE: { label: 'Điều chỉnh giảm', tone: 'rose', dir: 'OUT' },
                    REVERSAL: { label: 'Hoàn tác / Hủy', tone: 'rose', dir: 'REV' }
                };

                const [ledgerRes, stockRes, pendingOrdersRes, pendingTxRes, metaLedgerRes] = await Promise.all([
                    pool.query(
                        `SELECT l.id, l.event_type, l.branch, l.quantity_delta, l.balance_before, l.balance_after,
                                (l.created_at AT TIME ZONE 'Asia/Bangkok')::date::text AS doc_date,
                                l.created_at,
                                COALESCE(p.product_name, 'Sản phẩm kho') AS product_name,
                                COALESCE(p.base_unit, '') AS base_unit,
                                COALESCE(e.full_name, 'Nhân sự kho') AS staff_name,
                                o.order_code, o.customer_name, o.doctor_name, o.technician_name,
                                COALESCE(o.total_amount, 0) AS order_amount,
                                tr.transfer_code, tr.from_branch, tr.to_branch
                         FROM tk_warehouse_ledger l
                         LEFT JOIN tk_products p ON p.id = l.product_id
                         LEFT JOIN employees e ON e.id = l.actor_employee_id
                         LEFT JOIN tk_warehouse_orders o ON o.id = l.order_id
                         LEFT JOIN tk_warehouse_transfers tr ON tr.id = l.transfer_id
                         WHERE (($4::text IS NOT NULL AND l.branch = $4) OR l.group_id = $1)
                           AND (l.created_at AT TIME ZONE 'Asia/Bangkok')::date >= $2::date
                           AND (l.created_at AT TIME ZONE 'Asia/Bangkok')::date <= $3::date
                         ORDER BY l.created_at DESC`,
                        [group.id, startDate, endDate, branchHint]
                    ),
                    pool.query(
                        `SELECT p.id, p.product_name, COALESCE(p.base_unit, '') AS base_unit,
                                ROUND(SUM(l.quantity_delta)::numeric, 2) AS current_stock
                         FROM tk_warehouse_ledger l
                         JOIN tk_products p ON p.id = l.product_id
                         WHERE ($2::text IS NOT NULL AND l.branch = $2) OR l.group_id = $1
                         GROUP BY p.id, p.product_name, p.base_unit
                         ORDER BY current_stock ASC, p.product_name ASC`,
                        [group.id, branchHint]
                    ),
                    pool.query(
                        `SELECT o.id, o.order_code, o.customer_name, o.status,
                                (o.created_at AT TIME ZONE 'Asia/Bangkok')::date::text AS doc_date
                         FROM tk_warehouse_orders o
                         WHERE (o.group_id = $1 OR ($2::text IS NOT NULL AND o.branch = $2))
                           AND UPPER(COALESCE(o.status, '')) IN ('PENDING', 'PENDING_APPROVAL')
                         ORDER BY o.created_at DESC`,
                        [group.id, branchHint]
                    ),
                    pool.query(
                        `SELECT t.id, t.transaction_type, t.quantity,
                                COALESCE(p.product_name, 'Sản phẩm') AS product_name,
                                (t.created_at AT TIME ZONE 'Asia/Bangkok')::date::text AS doc_date
                         FROM tk_warehouse_transactions t
                         LEFT JOIN tk_products p ON p.id = t.product_id
                         WHERE (t.group_id = $1 OR ($2::text IS NOT NULL AND t.branch = $2))
                           AND UPPER(COALESCE(t.status, '')) IN ('PENDING', 'PENDING_APPROVAL')
                         ORDER BY t.created_at DESC`,
                        [group.id, branchHint]
                    ),
                    pool.query(
                        `SELECT COUNT(*)::int AS cnt,
                                MAX((created_at AT TIME ZONE 'Asia/Bangkok')::date)::text AS latest_date
                         FROM tk_warehouse_ledger
                         WHERE ($2::text IS NOT NULL AND branch = $2) OR group_id = $1`,
                        [group.id, branchHint]
                    )
                ]);

                const totalCurrentStock = stockRes.rows.reduce((s, r) => s + Math.max(0, Number(r.current_stock || 0)), 0);
                const positiveProducts = stockRes.rows.filter(r => Number(r.current_stock || 0) > 0).length;
                const lowStockProducts = stockRes.rows.filter(r => Number(r.current_stock || 0) <= 5);
                const pendingCount = pendingOrdersRes.rows.length + pendingTxRes.rows.length;

                const sideItems = [
                    ...pendingOrdersRes.rows.map(o => ({
                        id: `pend-ord-${o.id}`,
                        title: `Chờ duyệt: ${o.order_code || 'Đơn xuất'}`,
                        subtitle: `${fmtDate(o.doc_date)} · KH: ${o.customer_name || '—'}`,
                        badge: 'Chờ duyệt',
                        badgeTone: 'amber'
                    })),
                    ...pendingTxRes.rows.map(t => ({
                        id: `pend-tx-${t.id}`,
                        title: `Chờ duyệt: ${t.product_name}`,
                        subtitle: `${fmtDate(t.doc_date)} · ${t.transaction_type} · SL: ${fmtNum(t.quantity)}`,
                        badge: 'Chờ duyệt',
                        badgeTone: 'amber'
                    })),
                    ...lowStockProducts.slice(0, 12).map(p => ({
                        id: `stock-${p.id}`,
                        title: p.product_name,
                        subtitle: `Kho ${branchHint || 'chung'} · Đơn vị: ${p.base_unit || 'cái'}`,
                        badge: `Tồn: ${fmtNum(p.current_stock)}`,
                        badgeTone: Number(p.current_stock) <= 0 ? 'rose' : 'amber'
                    }))
                ];

                return res.json({
                    success: true,
                    mode: 'role_specific',
                    cardMode: 'warehouse',
                    botRole: role,
                    roleLabel: `Quản lý Xuất / Nhập Kho (${branchHint || 'Tổng'})`,
                    group,
                    startDate,
                    endDate,
                    rangeLabel,
                    totalAllTimeCount: metaLedgerRes.rows[0]?.cnt || 0,
                    latestDataDate: metaLedgerRes.rows[0]?.latest_date || null,
                    warehouseMeta: {
                        branch: branchHint || 'Chung',
                        totalCurrentStock,
                        positiveProducts,
                        lowStockCount: lowStockProducts.length,
                        pendingCount
                    },
                    targetTab: 'warehouse',
                    targetTabLabel: 'Mở Quản lý kho',
                    metricIsCurrency: false,
                    filterDefs: [
                        { key: 'product', label: 'Sản phẩm' },
                        {
                            key: 'eventType',
                            label: 'Loại biến động',
                            defaultOptions: [
                                'Nhập kho',
                                'Xuất cho khách',
                                'Nhận chuyển kho',
                                'Xuất chuyển kho',
                                'Nhận chuyển dùng ngay',
                                'Điều chỉnh tăng',
                                'Điều chỉnh giảm',
                                'Hoàn tác / Hủy'
                            ]
                        },
                        { key: 'staff', label: 'Nhân sự' },
                        { key: 'customer', label: 'Khách hàng / Phiếu' },
                        { key: 'branch', label: 'Cơ sở kho', defaultOptions: ['UK', 'US'] }
                    ],
                    recentTitle: `Sổ cái Xuất / Nhập / Chuyển kho (${rangeLabel})`,
                    recentItems: ledgerRes.rows.map(l => {
                        const ev = eventLabelMap[l.event_type] || { label: l.event_type || 'Biến động', tone: 'cyan', dir: 'OTHER' };
                        const delta = Number(l.quantity_delta || 0);
                        const absQty = Math.abs(delta);
                        const sign = delta > 0 ? '+' : (delta < 0 ? '-' : '');
                        const refText = l.order_code
                            ? `${l.order_code}${l.customer_name ? ` · KH: ${l.customer_name}` : ''}`
                            : l.transfer_code
                                ? `${l.transfer_code} (${l.from_branch || '?'} → ${l.to_branch || '?'})`
                                : (l.customer_name || 'Nhập / Điều chỉnh kho');
                        const customerFilter = l.customer_name || l.order_code || l.transfer_code || 'Nội bộ kho';
                        return {
                            id: `led-${l.id}`,
                            date: l.doc_date,
                            title: l.product_name,
                            subtitle: `${fmtDate(l.doc_date)} · ${l.staff_name} · ${refText} · Tồn sau: ${fmtNum(l.balance_after)}${l.base_unit ? ` ${l.base_unit}` : ''}`,
                            badge: ev.label,
                            badgeTone: ev.tone,
                            metric: `${sign}${fmtNum(absQty)}${l.base_unit ? ` ${l.base_unit}` : ''}`,
                            numericValue: absQty,
                            filters: {
                                product: l.product_name,
                                eventType: ev.label,
                                staff: l.staff_name,
                                customer: customerFilter,
                                branch: l.branch || branchHint || 'Chung'
                            },
                            metrics: {
                                inQty: delta > 0 ? delta : 0,
                                outQty: delta < 0 ? Math.abs(delta) : 0,
                                inCount: ev.dir === 'IN' ? 1 : 0,
                                outCount: ev.dir === 'OUT' ? 1 : 0
                            }
                        };
                    }),
                    sideTitle: pendingCount > 0
                        ? `Chờ duyệt (${pendingCount}) & Sắp hết hàng (${lowStockProducts.length})`
                        : `Cảnh báo tồn kho thấp ≤ 5 (${lowStockProducts.length} SP)`,
                    sideEmptyText: 'Tất cả sản phẩm trong kho đều còn tồn an toàn.',
                    sideItems
                });
            }

            // =========================================================
            // 6. NHÓM BÁO CÔNG TOUR KTV (bot_role = 'report_tour')
            // =========================================================
            if (role === 'report_tour') {
                const [rangeRes, metaRes] = await Promise.all([
                    pool.query(
                        `SELECT id, reported_by, report_date::text AS report_date, customer_name,
                                customer_type, doctor, service, ktv_names,
                                COALESCE(tour_credit, 0) AS tour_credit, status,
                                COALESCE(is_valid, TRUE) AS is_valid
                         FROM ktv_tour_reports
                         WHERE (group_id = $1 OR group_id = $4)
                           AND report_date >= $2::date AND report_date <= $3::date
                         ORDER BY report_date DESC, created_at DESC`,
                        [groupId, startDate, endDate, String(group.id)]
                    ),
                    pool.query(
                        `SELECT COUNT(*)::int AS total_cnt, MAX(report_date)::text AS latest_date
                         FROM ktv_tour_reports WHERE group_id = $1 OR group_id = $2`,
                        [groupId, String(group.id)]
                    )
                ]);

                const invalidList = rangeRes.rows.filter(r => !r.is_valid).slice(0, 10);

                return res.json({
                    success: true,
                    mode: 'role_specific',
                    cardMode: 'report_tour',
                    botRole: role,
                    roleLabel: 'Báo Công Tour KTV',
                    group,
                    startDate,
                    endDate,
                    rangeLabel,
                    totalAllTimeCount: metaRes.rows[0]?.total_cnt || 0,
                    latestDataDate: metaRes.rows[0]?.latest_date || null,
                    targetTab: 'employees',
                    targetTabLabel: 'Xem Nhân sự nhóm',
                    metricIsCurrency: false,
                    filterDefs: [
                        { key: 'staff', label: 'KTV / Người báo' },
                        { key: 'customerType', label: 'Loại khách' },
                        { key: 'service', label: 'Dịch vụ' },
                        { key: 'doctor', label: 'Bác sĩ' },
                        { key: 'status', label: 'Trạng thái' }
                    ],
                    recentTitle: `Lịch sử Báo Công Tour KTV (${rangeLabel})`,
                    recentItems: rangeRes.rows.map(r => {
                        const ktvs = Array.isArray(r.ktv_names) && r.ktv_names.length ? r.ktv_names.join(', ') : (r.reported_by || 'KTV');
                        const statusLabel = r.is_valid ? (r.status || 'Hợp lệ') : 'Cần kiểm tra';
                        return {
                            id: r.id,
                            date: r.report_date,
                            title: ktvs,
                            subtitle: `${fmtDate(r.report_date)} · KH: ${r.customer_name || '—'} (${r.customer_type || 'Chung'}) · ${r.service || 'Dịch vụ'}${r.doctor ? ` · BS: ${r.doctor}` : ''}`,
                            badge: statusLabel,
                            badgeTone: r.is_valid ? 'emerald' : 'amber',
                            metric: `${fmtNum(r.tour_credit)} công`,
                            numericValue: Number(r.tour_credit || 0),
                            filters: {
                                staff: ktvs,
                                customerType: r.customer_type || 'Khác',
                                service: r.service || 'Dịch vụ chung',
                                doctor: r.doctor || 'Không ghi BS',
                                status: statusLabel
                            },
                            metrics: {
                                tourCredit: Number(r.tour_credit || 0),
                                isValid: r.is_valid ? 1 : 0
                            }
                        };
                    }),
                    sideTitle: `Tour cần kiểm tra (${invalidList.length})`,
                    sideEmptyText: 'Tất cả lượt báo Tour trong kỳ đều hợp lệ.',
                    sideItems: invalidList.map(r => ({
                        id: r.id,
                        title: r.reported_by || 'KTV',
                        subtitle: `${fmtDate(r.report_date)} · ${r.customer_name || '—'} · ${r.service || ''}`,
                        badge: 'Kiểm tra',
                        badgeTone: 'amber'
                    }))
                });
            }

            // =========================================================
            // 7. NHÓM HỒ SƠ KHÁCH HÀNG (bot_role = 'customer' | 'customer_record')
            // =========================================================
            if (role === 'customer' || role === 'customer_record') {
                const [rangeRes, metaRes] = await Promise.all([
                    pool.query(
                        `SELECT id, record_date::text AS record_date, consultant, operator,
                                customer_type, customer_name, phone, service,
                                COALESCE(bill_amount, 0) AS bill_amount,
                                COALESCE(paid_amount, 0) AS paid_amount,
                                COALESCE(debt_amount, 0) AS debt_amount
                         FROM customer_records
                         WHERE group_id = $1
                           AND record_date >= $2::date AND record_date <= $3::date
                         ORDER BY record_date DESC, created_at DESC`,
                        [group.id, startDate, endDate]
                    ),
                    pool.query(
                        `SELECT COUNT(*)::int AS total_cnt, MAX(record_date)::text AS latest_date
                         FROM customer_records WHERE group_id = $1`,
                        [group.id]
                    )
                ]);

                const debtCustomers = rangeRes.rows.filter(r => Number(r.debt_amount || 0) > 0).slice(0, 10);

                return res.json({
                    success: true,
                    mode: 'role_specific',
                    cardMode: 'customer',
                    botRole: role,
                    roleLabel: 'Hồ sơ Khách hàng',
                    group,
                    startDate,
                    endDate,
                    rangeLabel,
                    totalAllTimeCount: metaRes.rows[0]?.total_cnt || 0,
                    latestDataDate: metaRes.rows[0]?.latest_date || null,
                    targetTab: 'employees',
                    targetTabLabel: 'Xem Nhân sự nhóm',
                    metricIsCurrency: true,
                    filterDefs: [
                        { key: 'staff', label: 'Tư vấn viên' },
                        { key: 'operator', label: 'Người làm / KTV' },
                        { key: 'customerType', label: 'Loại khách', defaultOptions: ['Mới', 'Cũ'] },
                        { key: 'service', label: 'Dịch vụ' },
                        { key: 'debtStatus', label: 'Công nợ', defaultOptions: ['Còn nợ', 'Đã thanh toán đủ'] }
                    ],
                    recentTitle: `Hồ sơ khách hàng (${rangeLabel})`,
                    recentItems: rangeRes.rows.map(r => {
                        const bill = Number(r.bill_amount || 0);
                        const paid = Number(r.paid_amount || 0);
                        const debt = Number(r.debt_amount || 0);
                        const debtLabel = debt > 0 ? 'Còn nợ' : 'Đã thanh toán đủ';
                        return {
                            id: r.id,
                            date: r.record_date,
                            title: r.customer_name || 'Khách hàng',
                            subtitle: `${fmtDate(r.record_date)} · TVV: ${r.consultant || '—'}${r.operator ? ` · KTV: ${r.operator}` : ''} · ${r.service || 'Dịch vụ'} · Đã thu: ${fmtMoney(paid)}`,
                            badge: debt > 0 ? `Nợ ${fmtMoney(debt)}` : 'Đủ thanh toán',
                            badgeTone: debt > 0 ? 'rose' : 'emerald',
                            metric: fmtMoney(bill),
                            numericValue: bill,
                            filters: {
                                staff: r.consultant || 'Chưa rõ TVV',
                                operator: r.operator || 'Chưa ghi KTV',
                                customerType: r.customer_type || 'Khác',
                                service: r.service || 'Dịch vụ chung',
                                debtStatus: debtLabel
                            },
                            metrics: {
                                bill,
                                paid,
                                debt
                            }
                        };
                    }),
                    sideTitle: `Khách hàng còn công nợ (${debtCustomers.length})`,
                    sideEmptyText: 'Không có khách hàng nào còn công nợ trong kỳ.',
                    sideItems: debtCustomers.map(r => ({
                        id: r.id,
                        title: r.customer_name || 'Khách hàng',
                        subtitle: `${fmtDate(r.record_date)} · ${r.service || 'Dịch vụ'} · TVV: ${r.consultant || '—'}`,
                        badge: fmtMoney(r.debt_amount),
                        badgeTone: 'rose'
                    }))
                });
            }

            // Fallback an toàn cho mọi role mới
            return res.json({
                success: true,
                mode: 'role_specific',
                cardMode: 'generic',
                botRole: role,
                roleLabel: `Nhóm chuyên môn (${role})`,
                group,
                startDate,
                endDate,
                rangeLabel,
                totalAllTimeCount: 0,
                latestDataDate: null,
                targetTab: 'employees',
                targetTabLabel: 'Xem Nhân sự nhóm',
                filterDefs: [],
                recentTitle: `Hoạt động nhóm (${rangeLabel})`,
                recentItems: [],
                sideTitle: 'Thông tin nhóm',
                sideEmptyText: 'Chưa có dữ liệu phát sinh trong kỳ.',
                sideItems: []
            });
        } catch (err) {
            console.error('[Dashboard Group Overview] Error:', err);
            return res.status(500).json({ error: err.message });
        }
    });
}
