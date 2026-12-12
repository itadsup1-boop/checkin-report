import crypto from 'node:crypto';

const REPORT_SLOTS = new Set(['09h', '12h', '18h', 'DAILY']);
const MAX_LIMIT = 5000;

function todayInVietnam() {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Ho_Chi_Minh',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(new Date());
}

function isDate(value) {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

function parseDate(value, fallback) {
    const result = value || fallback;
    return isDate(result) ? result : null;
}

function parsePeriod(query, defaultFallback = todayInVietnam()) {
    if (query?.month && /^\d{4}-\d{2}$/.test(String(query.month).trim())) {
        const clean = String(query.month).trim();
        const [y, m] = clean.split('-').map(Number);
        const lastDay = new Date(y, m, 0).getDate();
        const from = `${clean}-01`;
        const to = `${clean}-${String(lastDay).padStart(2, '0')}`;
        return { from, to };
    }
    const today = todayInVietnam();
    const from = parseDate(query?.from || query?.date, defaultFallback || today);
    const to = parseDate(query?.to || query?.date, from);
    return { from, to };
}

function parseLimit(value, fallback = 500) {
    const parsed = Number.parseInt(value, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
    return Math.min(parsed, MAX_LIMIT);
}

function parseSlot(value, fallback = null) {
    if (value === undefined || value === null || value === '') return fallback;
    return value === 'ALL' || REPORT_SLOTS.has(value) ? value : undefined;
}

function parseNumber(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (value === null || value === undefined || value === '') return 0;
    const text = String(value).trim().replace(/\s/g, '');
    if (!text) return 0;
    const vietnameseInteger = /^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(text);
    const normalized = vietnameseInteger
        ? text.replace(/\./g, '').replace(',', '.')
        : text.replace(/,/g, '');
    const parsed = Number(normalized.replace(/[^\d.-]/g, ''));
    return Number.isFinite(parsed) ? parsed : 0;
}

function metric(values, names, fallback = 0) {
    for (const name of names) {
        if (values?.[name] !== undefined && values?.[name] !== null && values?.[name] !== '') {
            return parseNumber(values[name]);
        }
    }
    return fallback;
}

function reportMetrics(row) {
    const values = row.report_values && typeof row.report_values === 'object' ? row.report_values : {};
    const spend = metric(values, ['tong_chi_tieu', 'chi_tieu', 'spend', 'total_spend']);
    const messages = metric(values, ['tong_mess', 'mess', 'so_mess', 'messages', 'total_messages']);
    const sales = metric(values, ['tong_so', 'so', 'so_dien_thoai', 'sales', 'total_sales']);
    const revenue = metric(values, ['tong_ds', 'doanh_so', 'revenue', 'total_ds'], parseNumber(row.tong_ds_hnay));
    return {
        total_spend: spend,
        total_messages: messages,
        total_sales: sales,
        total_revenue: revenue,
        ads_percent: revenue > 0 ? Number(((spend / revenue) * 100).toFixed(1)) : null
    };
}

function aggregateAds(rows, groupBy = []) {
    const groups = new Map();
    for (const row of rows) {
        const values = reportMetrics(row);
        const keyValues = groupBy.map(field => {
            const raw = row[field] ?? '';
            return field === 'service_name'
                ? String(raw).normalize('NFC').trim().toLocaleLowerCase('vi-VN')
                : raw;
        });
        const key = JSON.stringify(keyValues);
        if (!groups.has(key)) {
            const item = {};
            for (const field of groupBy) item[field] = row[field] ?? '';
            item.total_spend = 0;
            item.total_messages = 0;
            item.total_sales = 0;
            item.total_revenue = 0;
            item.source_rows = 0;
            groups.set(key, item);
        }
        const item = groups.get(key);
        if (groupBy.includes('service_name')) {
            const current = String(item.service_name || '');
            const candidate = String(row.service_name || '').trim();
            if (current === current.toLocaleLowerCase('vi-VN') && candidate !== candidate.toLocaleLowerCase('vi-VN')) {
                item.service_name = candidate;
            }
        }
        item.total_spend += values.total_spend;
        item.total_messages += values.total_messages;
        item.total_sales += values.total_sales;
        item.total_revenue += values.total_revenue;
        item.source_rows += 1;
    }
    return [...groups.values()].map(item => ({
        ...item,
        ads_percent: item.total_revenue > 0
            ? Number(((item.total_spend / item.total_revenue) * 100).toFixed(1))
            : null
    }));
}

function addFilter(conditions, params, sql, value) {
    if (value === undefined || value === null || value === '') return;
    params.push(String(value));
    conditions.push(`${sql} = $${params.length}`);
}

function safeEqual(left, right) {
    const a = Buffer.from(String(left || ''));
    const b = Buffer.from(String(right || ''));
    return a.length === b.length && a.length > 0 && crypto.timingSafeEqual(a, b);
}

function aiAuth(req, res, next) {
    const configured = String(process.env.AI_API_KEY || '').trim();
    if (!configured) {
        return res.status(503).json({
            success: false,
            error_code: 'AI_API_NOT_CONFIGURED',
            message: 'AI_API_KEY chưa được cấu hình trên API server.'
        });
    }
    const provided = req.get('X-API-Key');
    if (!safeEqual(provided, configured)) {
        return res.status(401).json({ success: false, error_code: 'AI_API_UNAUTHORIZED' });
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-AI-Read-Only', 'true');
    return next();
}

function badRequest(res, message) {
    return res.status(400).json({ success: false, error_code: 'AI_INVALID_REQUEST', message });
}

function routeError(res, error) {
    console.error('[AI Gateway]', error);
    return res.status(500).json({
        success: false,
        error_code: 'AI_API_ERROR',
        message: 'Không thể đọc dữ liệu từ hệ thống lúc này.'
    });
}

function registerReadRoute(app, path, handler) {
    app.get(path, async (req, res) => {
        try {
            await handler(req, res);
        } catch (error) {
            routeError(res, error);
        }
    });
}

function buildReportRowsQuery({ from, to, reportSlot, includeCumulativeCorrections = false, groupId, staffId, project, service, limit }) {
    const conditions = ['r.report_date >= $1', 'r.report_date <= $2'];
    const params = [from, to];
    if (reportSlot && reportSlot !== 'ALL') {
        params.push(reportSlot);
        const slotParam = params.length;
        if (includeCumulativeCorrections && String(reportSlot).toLowerCase() === '09h') {
            params.push('%1/10%19/10%');
            conditions.push(`(
                r.report_slot = $${slotParam}
                OR (
                    r.report_slot IN ('12h', '18h')
                    AND COALESCE(r.report_values->>'noi_dung', '') ILIKE $${params.length}
                )
            )`);
        } else {
            conditions.push(`r.report_slot = $${slotParam}`);
        }
    }
    addFilter(conditions, params, 'r.telegram_group_id', groupId);
    addFilter(conditions, params, 'r.employee_id', staffId);
    addFilter(conditions, params, 'r.project_name', project);
    addFilter(conditions, params, 'r.service_name', service);
    params.push(limit);
    const limitIndex = params.length;
    return {
        params,
        text: `
            WITH ranked AS (
                SELECT r.id, r.telegram_group_id, r.employee_id,
                       COALESCE(NULLIF(TRIM(r.employee_name), ''), e.full_name, 'Chưa rõ') AS employee_name,
                       r.report_date, r.report_slot, r.project_name, r.service_name,
                       r.report_values, r.tong_ds_hnay, r.submitted_at,
                       ROW_NUMBER() OVER (
                           PARTITION BY r.telegram_group_id, r.employee_id, r.report_date,
                               r.report_slot, r.project_name, r.service_name
                           ORDER BY r.submitted_at DESC NULLS LAST, r.id DESC
                       ) AS rn
                FROM public.telesale_daily_reports r
                LEFT JOIN public.employees e ON e.id = r.employee_id
                WHERE ${conditions.join(' AND ')}
                  AND COALESCE(r.employee_name, '') NOT IN ('Boss', 'Longg', 'test', 'Boss Hỗ Trợ')
            )
            SELECT id, telegram_group_id, employee_id, employee_name,
                   report_date, report_slot, project_name, service_name,
                   report_values, tong_ds_hnay, submitted_at
            FROM ranked
            WHERE rn = 1
            ORDER BY report_date ASC, employee_name ASC, project_name ASC, service_name ASC
            LIMIT $${limitIndex}`
    };
}

export function registerAiGateway({ app, pool }) {
    app.use('/api/ai', aiAuth);

    registerReadRoute(app, '/api/ai/health', async (_req, res) => {
        const result = await pool.query('SELECT NOW() AS database_time');
        res.json({
            success: true,
            service: 'ai-gateway',
            read_only: true,
            database: 'connected',
            database_time: result.rows[0]?.database_time,
            capabilities: [
                'staff', 'groups', 'kpi', 'ads', 'attendance',
                'leave', 'schedules', 'appointments', 'retail', 'warehouse', 'tasks'
            ]
        });
    });

    registerReadRoute(app, '/api/ai/staff', async (req, res) => {
        const conditions = [];
        const params = [];
        if (req.query.active !== undefined) {
            params.push(String(req.query.active) !== 'false');
            conditions.push(`e.is_active = $${params.length}`);
        }
        addFilter(conditions, params, 'egm.telegram_group_id', req.query.group_id);
        params.push(parseLimit(req.query.limit, 1000));
        const result = await pool.query(`
            SELECT e.id, e.employee_code, e.full_name, e.department, e.position,
                   e.is_active, e.need_report,
                   COALESCE(ARRAY_AGG(DISTINCT egm.telegram_group_id)
                       FILTER (WHERE egm.telegram_group_id IS NOT NULL), '{}') AS group_ids
            FROM public.employees e
            LEFT JOIN public.employee_group_memberships egm ON egm.employee_id = e.id
            ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
            GROUP BY e.id
            ORDER BY e.full_name ASC
            LIMIT $${params.length}`, params);
        res.json({ success: true, data: result.rows });
    });

    registerReadRoute(app, '/api/ai/groups', async (_req, res) => {
        const result = await pool.query(`
            SELECT id, telegram_group_id, group_name, created_at
            FROM public.telegram_groups
            ORDER BY group_name ASC, created_at ASC`);
        res.json({ success: true, data: result.rows });
    });

    registerReadRoute(app, '/api/ai/kpi/summary', async (req, res) => {
        const today = todayInVietnam();
        const from = parseDate(req.query.from, today.slice(0, 8) + '01');
        const to = parseDate(req.query.to, today);
        if (!from || !to) return badRequest(res, 'from/to phải có định dạng YYYY-MM-DD.');
        const params = [from, to];
        const conditions = ['dr.report_date BETWEEN $1 AND $2'];
        addFilter(conditions, params, 'dr.telegram_group_id', req.query.group_id);
        addFilter(conditions, params, 'dr.employee_id', req.query.staff_id);
        const result = await pool.query(`
            SELECT dr.report_date, dr.telegram_group_id, dr.employee_id,
                   e.full_name AS employee_name,
                   COUNT(*)::int AS report_count,
                   COALESCE(SUM(dr.kpi_actual), 0)::int AS kpi_actual,
                   COALESCE(MAX(dr.kpi_required), 0)::int AS kpi_required,
                   COALESCE(SUM(GREATEST(0, dr.kpi_required - dr.kpi_actual)), 0)::int AS kpi_missing,
                   COALESCE(ROUND(AVG(
                       CASE 
                           WHEN dr.kpi_required > 0 THEN LEAST(100.0, (dr.kpi_actual::numeric / dr.kpi_required::numeric) * 100.0) 
                           ELSE 100.0 
                       END
                   )::numeric, 1), 0)::float AS completion_rate_avg,
                   COUNT(*) FILTER (WHERE dr.kpi_actual >= dr.kpi_required)::int AS achieved_count,
                   COUNT(*) FILTER (WHERE dr.kpi_actual < dr.kpi_required)::int AS missing_count,
                   JSON_AGG(JSON_BUILD_OBJECT(
                       'id', dr.id,
                       'kpi_actual', dr.kpi_actual,
                       'kpi_required', dr.kpi_required,
                       'status', dr.status,
                       'submitted_at', dr.submitted_at,
                       'raw_text', LEFT(dr.raw_text, 120)
                   ) ORDER BY dr.submitted_at ASC) AS reports
            FROM public.daily_reports dr
            LEFT JOIN public.employees e ON e.id = dr.employee_id
            WHERE ${conditions.join(' AND ')}
            GROUP BY dr.report_date, dr.telegram_group_id, dr.employee_id, e.full_name
            ORDER BY dr.report_date ASC, e.full_name ASC`, params);
        res.json({ success: true, period: { from, to }, data: result.rows });
    });

    registerReadRoute(app, '/api/ai/kpi/report-status', async (req, res) => {
        const today = todayInVietnam();
        const date = parseDate(req.query.date, today);
        if (!date) return badRequest(res, 'date phải có định dạng YYYY-MM-DD.');
        const params = [date];
        let groupFilter = '';
        if (req.query.group_id) {
            params.push(String(req.query.group_id));
            groupFilter = ` AND m.telegram_group_id = $${params.length}`;
        }
        const result = await pool.query(`
            WITH kpi_members AS (
                SELECT m.telegram_group_id, g.group_name, m.employee_id, e.full_name, e.telegram_id,
                       m.status AS member_status, m.need_report, m.current_kpi_target, m.pause_reason
                FROM public.employee_group_memberships m
                JOIN public.telegram_groups g ON g.telegram_group_id = m.telegram_group_id
                JOIN public.employees e ON e.id = m.employee_id
                WHERE g.bot_role = 'report' AND g.is_active = true ${groupFilter}
            ),
            daily_rep AS (
                SELECT dr.telegram_group_id, dr.employee_id,
                       COUNT(*)::int AS report_count,
                       SUM(dr.kpi_actual)::int AS kpi_actual,
                       MAX(dr.kpi_required)::int AS kpi_required,
                       SUM(GREATEST(0, dr.kpi_required - dr.kpi_actual))::int AS kpi_missing
                FROM public.daily_reports dr
                WHERE dr.report_date = $1
                GROUP BY dr.telegram_group_id, dr.employee_id
            ),
            sched AS (
                SELECT emp.telegram_id, s.shift_type
                FROM public.tk_schedules s
                JOIN public.employees emp ON emp.id = s.user_id
                WHERE s.date = $1
            ),
            cin AS (
                SELECT emp.telegram_id, ci.status AS checkin_status
                FROM public.tk_check_ins ci
                JOIN public.employees emp ON emp.id = ci.user_id
                WHERE ci.date = $1
            )
            SELECT km.telegram_group_id, km.group_name, km.employee_id, km.full_name,
                   km.member_status, km.need_report, km.current_kpi_target,
                   COALESCE(dr.report_count, 0) AS report_count,
                   COALESCE(dr.kpi_actual, 0) AS kpi_actual,
                   COALESCE(dr.kpi_required, km.current_kpi_target::int, 0) AS kpi_required,
                   COALESCE(dr.kpi_missing, 0) AS kpi_missing,
                   sc.shift_type,
                   ci.checkin_status,
                   CASE
                       WHEN km.member_status = 'PAUSED' THEN 'PAUSED'
                       WHEN dr.report_count > 0 AND dr.kpi_actual >= dr.kpi_required THEN 'ACHIEVED'
                       WHEN dr.report_count > 0 AND dr.kpi_actual < dr.kpi_required THEN 'UNDER_KPI'
                       WHEN sc.shift_type = 'OFF' THEN 'SCHEDULE_OFF'
                       WHEN km.need_report = false THEN 'EXEMPT'
                       ELSE 'MISSING'
                   END AS status
            FROM kpi_members km
            LEFT JOIN daily_rep dr ON dr.telegram_group_id = km.telegram_group_id AND dr.employee_id = km.employee_id
            LEFT JOIN sched sc ON sc.telegram_id = km.telegram_id
            LEFT JOIN cin ci ON ci.telegram_id = km.telegram_id
            ORDER BY km.group_name, km.full_name`, params);

        const submitted = result.rows.filter(r => r.report_count > 0).length;
        const missing = result.rows.filter(r => r.status === 'MISSING').length;
        const off = result.rows.filter(r => r.status === 'SCHEDULE_OFF').length;

        res.json({
            success: true,
            date,
            submitted_count: submitted,
            missing_count: missing,
            off_count: off,
            data: result.rows
        });
    });

    async function getAds(req, res, mode) {
        const today = todayInVietnam();
        const defaultFrom = `${today.slice(0, 8)}01`;
        const from = parseDate(req.query.from || req.query.date, defaultFrom);
        const to = parseDate(req.query.to || req.query.date, today);
        if (!from || !to) return badRequest(res, 'date/from/to phải có định dạng YYYY-MM-DD.');
        const defaultSlot = mode === 'daily' ? '18h' : '09h';
        const reportSlot = parseSlot(req.query.report_slot, defaultSlot);
        if (reportSlot === undefined) return badRequest(res, 'report_slot không hợp lệ.');
        const query = buildReportRowsQuery({
            from, to, reportSlot,
            includeCumulativeCorrections: mode !== 'daily',
            groupId: req.query.group_id,
            staffId: req.query.staff_id,
            project: req.query.project,
            service: req.query.service,
            limit: parseLimit(req.query.limit)
        });
        const result = await pool.query(query.text, query.params);
        const rows = result.rows.map(row => ({
            ...row,
            ...reportMetrics(row),
            report_values: row.report_values || {}
        }));
        const groupBy = mode === 'staff'
            ? ['employee_id', 'employee_name']
            : mode === 'project'
                ? ['project_name']
                : mode === 'service'
                    ? ['service_name']
                    : mode === 'monthly'
                        ? ['employee_id', 'employee_name', 'project_name', 'service_name']
                        : [];
        const data = groupBy.length ? aggregateAds(rows, groupBy) : rows;
        const totals = aggregateAds(rows)[0] || {
            total_spend: 0, total_messages: 0, total_sales: 0,
            total_revenue: 0, ads_percent: null, source_rows: 0
        };
        res.json({
            success: true,
            period: { from, to },
            report_scope: mode === 'daily' ? 'daily' : 'month_to_date_or_range',
            report_slot: reportSlot,
            report_selection: 'exact_slot',
            data,
            team_total: totals
        });
    }

    registerReadRoute(app, '/api/ai/ads/daily', (req, res) => getAds(req, res, 'daily'));
    registerReadRoute(app, '/api/ai/ads/monthly', (req, res) => getAds(req, res, 'monthly'));
    registerReadRoute(app, '/api/ai/ads/by-staff', (req, res) => getAds(req, res, 'staff'));
    registerReadRoute(app, '/api/ai/ads/by-project', (req, res) => getAds(req, res, 'project'));
    registerReadRoute(app, '/api/ai/ads/by-service', (req, res) => getAds(req, res, 'service'));

    registerReadRoute(app, '/api/ai/ads/report-status', async (req, res) => {
        const date = parseDate(req.query.date, todayInVietnam());
        const reportSlot = parseSlot(req.query.report_slot, '09h');
        if (!date || !reportSlot || reportSlot === 'ALL') return badRequest(res, 'date hoặc report_slot không hợp lệ.');
        const params = [date, reportSlot];
        const conditions = ['m.status = \'ACTIVE\'', 'm.need_report = TRUE'];
        addFilter(conditions, params, 'm.telegram_group_id', req.query.group_id);
        const result = await pool.query(`
            SELECT m.telegram_group_id AS group_id, e.id AS employee_id,
                   e.full_name AS employee_name,
                   CASE WHEN EXISTS (
                       SELECT 1 FROM public.telesale_daily_reports r
                       WHERE r.employee_id = e.id
                         AND r.telegram_group_id = m.telegram_group_id
                         AND r.report_date = $1
                         AND r.report_slot = $2
                   ) THEN 'SUBMITTED' ELSE 'MISSING' END AS report_status
            FROM public.employee_group_memberships m
            JOIN public.employees e ON e.id = m.employee_id
            WHERE ${conditions.join(' AND ')}
            ORDER BY e.full_name ASC`, params);
        const submitted = result.rows.filter(row => row.report_status === 'SUBMITTED').length;
        res.json({
            success: true,
            date,
            report_slot: reportSlot,
            submitted_count: submitted,
            missing_count: result.rows.length - submitted,
            complete: result.rows.length > 0 && submitted === result.rows.length,
            data: result.rows
        });
    });

    registerReadRoute(app, '/api/ai/attendance/summary', async (req, res) => {
        const { from, to } = parsePeriod(req.query);
        if (!from || !to) return badRequest(res, 'date/from/to/month không hợp lệ.');
        const params = [from, to];
        const groupFilter = req.query.group_id ? ' AND g.telegram_group_id = $3' : '';
        if (req.query.group_id) params.push(String(req.query.group_id));
        const [result, penalties, penaltyDetails] = await Promise.all([
            pool.query(`
                SELECT ci.date, g.telegram_group_id AS group_id, g.group_name,
                       COUNT(*)::int AS checkin_count,
                       COUNT(*) FILTER (WHERE ci.status = 'APPROVED')::int AS approved_count,
                       COUNT(*) FILTER (WHERE ci.status = 'PENDING')::int AS pending_count,
                       COUNT(*) FILTER (WHERE ci.status = 'REJECTED')::int AS rejected_count
                FROM public.tk_check_ins ci
                LEFT JOIN public.telegram_groups g ON g.id = ci.group_id
                WHERE ci.date BETWEEN $1 AND $2 ${groupFilter}
                GROUP BY ci.date, g.telegram_group_id, g.group_name
                ORDER BY ci.date ASC, g.group_name ASC`, params),
            pool.query(`
                SELECT p.date, p.violation_type, COUNT(*)::int AS count, COALESCE(SUM(p.amount), 0) AS amount
                FROM public.tk_penalties p
                LEFT JOIN public.telegram_groups g ON g.id = p.group_id
                WHERE p.date BETWEEN $1 AND $2 ${groupFilter}
                GROUP BY p.date, p.violation_type
                ORDER BY p.date ASC, p.violation_type ASC`, params),
            pool.query(`
                SELECT p.id, p.date, p.violation_type, p.late_minutes, p.amount, p.reason,
                       p.user_id, e.employee_code, e.full_name AS employee_name,
                       g.telegram_group_id AS group_id, g.group_name
                FROM public.tk_penalties p
                LEFT JOIN public.employees e ON e.id = p.user_id
                LEFT JOIN public.telegram_groups g ON g.id = p.group_id
                WHERE p.date BETWEEN $1 AND $2 ${groupFilter}
                ORDER BY p.date ASC, p.created_at ASC`, params)
        ]);
        res.json({
            success: true,
            period: { from, to },
            checkins: result.rows,
            penalties: penalties.rows,
            penalty_details: penaltyDetails.rows
        });
    });

    registerReadRoute(app, '/api/ai/attendance/details', async (req, res) => {
        const { from, to } = parsePeriod(req.query);
        if (!from || !to) return badRequest(res, 'date/from/to/month không hợp lệ.');
        const params = [from, to];
        const conditions = ['ci.date BETWEEN $1 AND $2'];
        if (req.query.group_id) {
            params.push(String(req.query.group_id));
            conditions.push(`g.telegram_group_id = $${params.length}`);
        }
        if (req.query.staff_id) {
            params.push(String(req.query.staff_id));
            conditions.push(`ci.user_id = $${params.length}::uuid`);
        }
        params.push(parseLimit(req.query.limit, 1000));
        const limitParam = `$${params.length}`;
        const result = await pool.query(`
            SELECT ci.id, ci.date, ci.check_in_time, ci.checkout_time,
                   ci.status, ci.work_credit, ci.checkin_penalty_amount, ci.checkout_penalty_amount,
                   ci.user_id, e.employee_code, e.full_name AS employee_name, e.position,
                   g.telegram_group_id AS group_id, g.group_name
            FROM public.tk_check_ins ci
            LEFT JOIN public.employees e ON e.id = ci.user_id
            LEFT JOIN public.telegram_groups g ON g.id = ci.group_id
            WHERE ${conditions.join(' AND ')}
            ORDER BY ci.date ASC, ci.check_in_time ASC
            LIMIT ${limitParam}`, params);
        res.json({ success: true, period: { from, to }, count: result.rows.length, data: result.rows });
    });

    registerReadRoute(app, '/api/ai/leave/summary', async (req, res) => {
        const { from, to } = parsePeriod(req.query);
        if (!from || !to) return badRequest(res, 'date/from/to/month không hợp lệ.');
        const params = [from, to];
        const groupFilter = req.query.group_id ? ' AND g.telegram_group_id = $3' : '';
        if (req.query.group_id) params.push(String(req.query.group_id));
        const result = await pool.query(`
            SELECT r.date, r.status, r.request_type, r.late_minutes,
                   r.user_id, r.user_id AS employee_id, e.full_name AS employee_name,
                   g.telegram_group_id AS group_id, g.group_name
            FROM public.tk_leave_requests r
            LEFT JOIN public.employees e ON e.id = r.user_id
            LEFT JOIN public.telegram_groups g ON g.id = r.group_id
            WHERE r.date BETWEEN $1 AND $2 ${groupFilter}
            ORDER BY r.date ASC, e.full_name ASC`, params);
        res.json({ success: true, period: { from, to }, data: result.rows });
    });

    registerReadRoute(app, '/api/ai/schedules/summary', async (req, res) => {
        const { from, to } = parsePeriod(req.query);
        if (!from || !to) return badRequest(res, 'date/from/to/month không hợp lệ.');
        const params = [from, to];
        const groupFilter = req.query.group_id ? ' AND g.telegram_group_id = $3' : '';
        if (req.query.group_id) params.push(String(req.query.group_id));
        const result = await pool.query(`
            SELECT s.date, g.telegram_group_id AS group_id, g.group_name,
                   COUNT(*)::int AS schedule_count,
                   COUNT(*) FILTER (WHERE s.shift_type = 'OFF')::int AS off_count,
                   COUNT(*) FILTER (WHERE s.shift_type <> 'OFF')::int AS working_count
            FROM public.tk_schedules s
            LEFT JOIN public.telegram_groups g ON g.id = s.group_id
            WHERE s.date BETWEEN $1 AND $2 ${groupFilter}
            GROUP BY s.date, g.telegram_group_id, g.group_name
            ORDER BY s.date ASC, g.group_name ASC`, params);
        res.json({ success: true, period: { from, to }, data: result.rows });
    });

    registerReadRoute(app, '/api/ai/appointments/summary', async (req, res) => {
        const { from, to } = parsePeriod(req.query);
        if (!from || !to) return badRequest(res, 'date/from/to/month không hợp lệ.');
        const result = await pool.query(`
            SELECT appointment_time::date AS appointment_date, status,
               COUNT(*)::int AS appointment_count,
               COUNT(*) FILTER (WHERE revenue IS NOT NULL AND BTRIM(revenue) <> '')::int AS revenue_record_count
            FROM public.customer_appointments
            WHERE appointment_time::date BETWEEN $1 AND $2
            GROUP BY appointment_time::date, status
            ORDER BY appointment_date ASC, status ASC`, [from, to]);
        res.json({ success: true, period: { from, to }, data: result.rows });
    });

    registerReadRoute(app, '/api/ai/retail/summary', async (req, res) => {
        const { from, to } = parsePeriod(req.query);
        if (!from || !to) return badRequest(res, 'date/from/to/month không hợp lệ.');
        const result = await pool.query(`
            SELECT c.checkin_date, c.employee_id, e.full_name AS employee_name,
                   COUNT(*)::int AS checkin_count,
                   COUNT(*) FILTER (WHERE c.is_valid = TRUE)::int AS valid_count,
                   COUNT(DISTINCT c.store_name)::int AS store_count
            FROM public.retail_checkins c
            LEFT JOIN public.employees e ON e.id = c.employee_id
            WHERE c.checkin_date BETWEEN $1 AND $2
            GROUP BY c.checkin_date, c.employee_id, e.full_name
            ORDER BY c.checkin_date ASC, e.full_name ASC`, [from, to]);
        res.json({ success: true, period: { from, to }, data: result.rows });
    });

    registerReadRoute(app, '/api/ai/warehouse/summary', async (req, res) => {
        const [inventory, orders] = await Promise.all([
            pool.query(`
                SELECT i.branch, COUNT(*)::int AS product_count,
                       COALESCE(SUM(i.quantity), 0) AS total_quantity
                FROM public.tk_inventory i
                GROUP BY i.branch
                ORDER BY i.branch ASC`),
            pool.query(`
                SELECT branch, status, COUNT(*)::int AS order_count
                FROM public.tk_warehouse_orders
                WHERE created_at >= COALESCE($1::date, CURRENT_DATE)
                  AND created_at < (COALESCE($2::date, CURRENT_DATE) + INTERVAL '1 day')
                GROUP BY branch, status
                ORDER BY branch ASC, status ASC`, [req.query.from || null, req.query.to || null])
        ]);
        res.json({ success: true, inventory: inventory.rows, orders: orders.rows });
    });

    registerReadRoute(app, '/api/ai/tasks/summary', async (req, res) => {
        const result = await pool.query(`
            SELECT t.status, t.priority,
                   COUNT(*)::int AS task_count,
                   COUNT(*) FILTER (WHERE t.due_at < NOW() AND t.status = 'ACTIVE')::int AS overdue_count,
                   COUNT(a.id)::int AS assignment_count,
                   COUNT(a.id) FILTER (WHERE a.assignment_status = 'DONE')::int AS done_count
            FROM ai_management.tasks t
            LEFT JOIN ai_management.task_assignees a ON a.task_id = t.id
            GROUP BY t.status, t.priority
            ORDER BY t.status ASC, t.priority ASC`);
        res.json({ success: true, data: result.rows });
    });
}
