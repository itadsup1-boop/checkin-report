/**
 * Service quản lý & thực thi lịch gửi Báo cáo Tự động về Nick Telegram Cá Nhân (DM).
 * Hỗ trợ tùy chỉnh: ID Telegram nhận, Nhóm nguồn, Loại báo cáo, Nội dung, Thời gian & Tần suất.
 */

import crypto from 'node:crypto';
import { prepareConsolidatedTeamData, escapeHtml } from '../domain/telesale-messages.js';
import { renderTeamTelesaleReportImage } from '../infrastructure/image/telesale-report-card-image.js';
import { buildLeadShareMessage } from '../infrastructure/google-sheet/telesale-lead-share-reader.js';

const VALID_REPORT_TYPES = new Set(['telesale_team', 'lead_share', 'sheet_sync', 'branch_sales', 'attendance']);
const VALID_TRIGGER_MODES = new Set(['FIXED_TIME', 'AFTER_ALL_CHECKOUT']);
const DEFAULT_LEAD_SHARE_SHEET_ID = '1kb3wyvfLGyU7AScGAvMRiSMZq8pvWVSkPNJJhdj9VHs';

function fmtVnd(val) {
    return `${Math.round(Number(val) || 0).toLocaleString('vi-VN')}đ`;
}

function getVnNowParts(nowFn) {
    const currentDate = nowFn();
    const vnDateObj = new Date(currentDate.getTime() + 7 * 3600 * 1000);
    const dateStr = vnDateObj.toISOString().split('T')[0];
    const [year, month, day] = dateStr.split('-');
    const hours = String(vnDateObj.getUTCHours()).padStart(2, '0');
    const minutes = String(vnDateObj.getUTCMinutes()).padStart(2, '0');
    return {
        dateStr,
        year: Number(year),
        month: Number(month),
        day: Number(day),
        displayDate: `${day}/${month}/${year}`,
        fromDate: `${year}-${month}-01`,
        monthLabel: `T${month}/${year}`,
        timeStr: `${hours}:${minutes}`,
        hourNum: Number(hours)
    };
}

export function createPersonalDmReportService({
    pool,
    telesaleRepository,
    leadShareReader = null,
    bot = null,
    now = () => new Date()
}) {
    async function listRules() {
        const res = await pool.query(
            `SELECT id, recipient_telegram_id, recipient_label, source_group_id, source_group_name,
                    report_type, trigger_mode, send_time, interval_days, content_options,
                    is_active, last_sent_date, last_sent_at, created_at, updated_at
             FROM personal_dm_report_rules
             ORDER BY created_at DESC`
        );
        return res.rows;
    }

    async function getRuleById(id) {
        const res = await pool.query(
            `SELECT id, recipient_telegram_id, recipient_label, source_group_id, source_group_name,
                    report_type, trigger_mode, send_time, interval_days, content_options,
                    is_active, last_sent_date, last_sent_at, created_at, updated_at
             FROM personal_dm_report_rules
             WHERE id = $1`,
            [id]
        );
        return res.rows[0] || null;
    }

    async function listAvailableGroups() {
        const res = await pool.query(
            `SELECT telegram_group_id, group_name, bot_role
             FROM telegram_groups
             WHERE is_active = TRUE
             ORDER BY group_name ASC`
        );
        return res.rows;
    }

    async function listAvailableContacts() {
        const res = await pool.query(
            `SELECT DISTINCT ON (TRIM(e.telegram_id))
                    TRIM(e.telegram_id) AS telegram_id,
                    COALESCE(NULLIF(TRIM(e.full_name), ''), TRIM(e.telegram_id)) AS full_name,
                    COALESCE(e.role, '') AS role,
                    COALESCE(g.group_name, '') AS group_name
             FROM employees e
             LEFT JOIN telegram_groups g ON g.id = e.group_id
             WHERE e.is_active = TRUE
               AND e.telegram_id IS NOT NULL
               AND TRIM(e.telegram_id) ~ '^-?[0-9]+$'
               AND COALESCE(TRIM(e.full_name), '') NOT LIKE '/%'
             ORDER BY TRIM(e.telegram_id),
                      CASE WHEN LENGTH(REGEXP_REPLACE(COALESCE(e.full_name, ''), '[^[:alnum:]]', '', 'g')) >= 2 THEN 0 ELSE 1 END,
                      e.created_at DESC NULLS LAST`
        );
        return res.rows.sort((a, b) => String(a.full_name).localeCompare(String(b.full_name), 'vi'));
    }

    function validateRuleInput(input) {
        const recipientTelegramId = String(input.recipient_telegram_id || '').trim();
        if (!/^-?\d+$/.test(recipientTelegramId)) {
            throw new Error('Telegram ID nhận báo cáo không hợp lệ (chỉ nhập chữ số, ví dụ: 5491701007).');
        }
        const sourceGroupId = String(input.source_group_id || '').trim();
        if (!sourceGroupId) {
            throw new Error('Vui lòng chọn nhóm nguồn cần báo cáo.');
        }
        const reportType = String(input.report_type || 'telesale_team').trim();
        if (!VALID_REPORT_TYPES.has(reportType)) {
            throw new Error('Loại báo cáo không hợp lệ.');
        }
        const triggerMode = VALID_TRIGGER_MODES.has(input.trigger_mode) ? input.trigger_mode : 'FIXED_TIME';
        const sendTime = /^\d{2}:\d{2}$/.test(String(input.send_time || '')) ? String(input.send_time) : '19:00';
        const intervalDays = Math.max(1, Math.min(31, Number(input.interval_days) || 1));
        const contentOptions = {
            include_today: input.content_options?.include_today !== false,
            include_month: input.content_options?.include_month !== false,
            include_missing_reporters: input.content_options?.include_missing_reporters !== false,
            include_off_leave: Boolean(input.content_options?.include_off_leave),
            include_lead_share: Boolean(input.content_options?.include_lead_share),
            include_violations: input.content_options?.include_violations !== false,
            include_leave_alerts: input.content_options?.include_leave_alerts !== false,
            sheet_url: String(input.content_options?.sheet_url || '').trim(),
            sheet_title: String(input.content_options?.sheet_title || '').trim(),
            sheet_mode: input.content_options?.sheet_mode === 'TABLE_RANGE' ? 'TABLE_RANGE' : 'AUTO_TODAY_ROW',
            watch_sheet_changes: input.content_options?.watch_sheet_changes !== false,
            watch_interval_minutes: Math.max(1, Math.min(60, Number(input.content_options?.watch_interval_minutes) || 5)),
            watch_until_time: /^\d{2}:\d{2}$/.test(String(input.content_options?.watch_until_time || ''))
                ? String(input.content_options.watch_until_time)
                : '08:30',
            _last_sent_hash: String(input.content_options?._last_sent_hash || ''),
            custom_note: String(input.content_options?.custom_note || '').trim()
        };

        return {
            recipient_telegram_id: recipientTelegramId,
            recipient_label: String(input.recipient_label || '').trim() || `ID ${recipientTelegramId}`,
            source_group_id: sourceGroupId,
            source_group_name: String(input.source_group_name || '').trim(),
            report_type: reportType,
            trigger_mode: triggerMode,
            send_time: sendTime,
            interval_days: intervalDays,
            content_options: contentOptions,
            is_active: input.is_active !== false
        };
    }

    async function createRule(input) {
        const data = validateRuleInput(input);
        let groupName = data.source_group_name;
        if (!groupName) {
            const g = await pool.query(
                'SELECT group_name FROM telegram_groups WHERE telegram_group_id = $1 LIMIT 1',
                [data.source_group_id]
            );
            groupName = g.rows[0]?.group_name || data.source_group_id;
        }
        const res = await pool.query(
            `INSERT INTO personal_dm_report_rules (
                recipient_telegram_id, recipient_label, source_group_id, source_group_name,
                report_type, trigger_mode, send_time, interval_days, content_options, is_active
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)
             RETURNING *`,
            [
                data.recipient_telegram_id,
                data.recipient_label,
                data.source_group_id,
                groupName,
                data.report_type,
                data.trigger_mode,
                data.send_time,
                data.interval_days,
                JSON.stringify(data.content_options),
                data.is_active
            ]
        );
        return res.rows[0];
    }

    async function updateRule(id, input) {
        const existing = await getRuleById(id);
        if (!existing) {
            throw new Error('Không tìm thấy lịch báo cáo cá nhân này.');
        }
        const merged = {
            ...existing,
            ...input,
            content_options: {
                ...(existing.content_options || {}),
                ...(input.content_options || {})
            }
        };
        const data = validateRuleInput(merged);
        let groupName = data.source_group_name;
        if (!groupName || data.source_group_id !== existing.source_group_id) {
            const g = await pool.query(
                'SELECT group_name FROM telegram_groups WHERE telegram_group_id = $1 LIMIT 1',
                [data.source_group_id]
            );
            groupName = g.rows[0]?.group_name || groupName || data.source_group_id;
        }
        const res = await pool.query(
            `UPDATE personal_dm_report_rules
             SET recipient_telegram_id = $1,
                 recipient_label = $2,
                 source_group_id = $3,
                 source_group_name = $4,
                 report_type = $5,
                 trigger_mode = $6,
                 send_time = $7,
                 interval_days = $8,
                 content_options = $9::jsonb,
                 is_active = $10,
                 updated_at = NOW()
             WHERE id = $11
             RETURNING *`,
            [
                data.recipient_telegram_id,
                data.recipient_label,
                data.source_group_id,
                groupName,
                data.report_type,
                data.trigger_mode,
                data.send_time,
                data.interval_days,
                JSON.stringify(data.content_options),
                data.is_active,
                id
            ]
        );
        return res.rows[0];
    }

    async function deleteRule(id) {
        const res = await pool.query('DELETE FROM personal_dm_report_rules WHERE id = $1 RETURNING id', [id]);
        if (res.rowCount === 0) {
            throw new Error('Không tìm thấy lịch báo cáo để xóa.');
        }
        return { deleted: true, id };
    }

    /**
     * Đồng bộ toàn bộ danh sách nhóm & lịch nhận báo cáo cho 1 người nhận (chống trùng lặp tự động).
     */
    async function syncRulesForRecipient({ recipientTelegramId, recipientLabel = '', items = [] }) {
        const cleanRecipientId = String(recipientTelegramId || '').trim();
        if (!/^-?\d+$/.test(cleanRecipientId)) {
            throw new Error('Telegram ID người nhận không hợp lệ.');
        }
        const cleanLabel = String(recipientLabel || '').trim() || `ID ${cleanRecipientId}`;

        // Khử trùng lặp theo (source_group_id + report_type + trigger_mode + send_time)
        const dedupMap = new Map();
        for (const item of (Array.isArray(items) ? items : [])) {
            const validated = validateRuleInput({
                ...item,
                recipient_telegram_id: cleanRecipientId,
                recipient_label: cleanLabel
            });
            const key = `${validated.source_group_id}|${validated.report_type}|${validated.trigger_mode}|${validated.send_time}`;
            if (!dedupMap.has(key)) {
                dedupMap.set(key, validated);
            }
        }
        const uniqueItems = Array.from(dedupMap.values());

        // Lấy tên nhóm mới nhất từ DB
        const allGroups = await listAvailableGroups();
        const groupNameById = new Map(allGroups.map(g => [String(g.telegram_group_id), g.group_name]));

        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            await client.query(
                'DELETE FROM personal_dm_report_rules WHERE recipient_telegram_id = $1',
                [cleanRecipientId]
            );

            const inserted = [];
            for (const item of uniqueItems) {
                const gName = groupNameById.get(String(item.source_group_id)) || item.source_group_name || item.source_group_id;
                const ins = await client.query(
                    `INSERT INTO personal_dm_report_rules (
                        recipient_telegram_id, recipient_label, source_group_id, source_group_name,
                        report_type, trigger_mode, send_time, interval_days, content_options, is_active
                     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)
                     RETURNING *`,
                    [
                        cleanRecipientId,
                        cleanLabel,
                        item.source_group_id,
                        gName,
                        item.report_type,
                        item.trigger_mode,
                        item.send_time,
                        item.interval_days,
                        JSON.stringify(item.content_options),
                        item.is_active
                    ]
                );
                inserted.push(ins.rows[0]);
            }

            await client.query('COMMIT');
            return inserted;
        } catch (err) {
            await client.query('ROLLBACK');
            throw err;
        } finally {
            client.release();
        }
    }

    async function buildViolationsWarningBlock({ rule, vn, workingToday = [] }) {
        const opts = rule.content_options || {};
        if (opts.include_violations === false) return '';

        const groupId = rule.source_group_id;
        const warnings = [];

        // 1. Quét toàn bộ lỗi vi phạm quy định công ty hôm nay (tk_penalties)
        try {
            const penRes = await pool.query(
                `SELECT COALESCE(e.full_name, 'Nhân sự') AS name,
                        p.violation_type,
                        p.late_minutes,
                        COALESCE(p.amount, 0)::numeric AS amount,
                        COALESCE(p.reason, '') AS reason
                 FROM tk_penalties p
                 LEFT JOIN employees e ON e.id = p.user_id
                 LEFT JOIN telegram_groups g ON g.id = p.group_id
                 WHERE p.date = $2::date
                   AND (
                       g.telegram_group_id = $1
                       OR p.user_id IN (
                           SELECT e2.id FROM employees e2
                           JOIN telegram_groups g2 ON g2.id = e2.group_id
                           WHERE g2.telegram_group_id = $1
                       )
                   )
                 ORDER BY p.created_at ASC`,
                [groupId, vn.dateStr]
            );
            if (penRes.rows.length > 0) {
                const totalPenalty = penRes.rows.reduce((s, r) => s + Number(r.amount || 0), 0);
                warnings.push(`• <b>Vi phạm quy định / Phạt hôm nay (${penRes.rows.length} lỗi · ${fmtVnd(totalPenalty)}):</b>`);
                for (const p of penRes.rows) {
                    const detail = p.reason || p.violation_type || 'Vi phạm quy định';
                    const lateTxt = Number(p.late_minutes) > 0 ? ` (${p.late_minutes}p)` : '';
                    const amtTxt = Number(p.amount) > 0 ? ` — <b>-${fmtVnd(p.amount)}</b>` : '';
                    warnings.push(`   - ${escapeHtml(p.name)}: ${escapeHtml(detail)}${lateTxt}${amtTxt}`);
                }
            }
        } catch (penErr) {
            console.warn('[Personal DM Violations] Lỗi truy vấn tk_penalties:', penErr.message);
        }

        // 2. Vi phạm cơ chế riêng theo loại báo cáo
        if (rule.report_type === 'telesale_team') {
            const missingReporters = workingToday
                .filter(m => !m.hasReportedToday)
                .map(m => m.full_name || 'Nhân sự');
            if (missingReporters.length > 0) {
                warnings.push(`• <b>Đi làm nhưng chưa nộp báo cáo (${missingReporters.length}):</b> ${missingReporters.map(escapeHtml).join(', ')}`);
            }

            // Đọc cảnh báo vi phạm cơ chế tỷ lệ chuyển đổi / cắt số từ tab Thông báo chia số
            if (leadShareReader) {
                try {
                    const ls = await leadShareReader.readTodayLeadShare({
                        spreadsheetId: DEFAULT_LEAD_SHARE_SHEET_ID,
                        tabGid: 20261203,
                        tabName: 'Thông báo chia số',
                        displayDate: vn.displayDate
                    });
                    if (ls?.limitNotes && !ls.limitNotes.toLowerCase().includes('không có vi phạm')) {
                        const noteItems = String(ls.limitNotes)
                            .split(/\r?\n/)
                            .map(s => s.trim())
                            .filter(Boolean);
                        if (noteItems.length > 0) {
                            warnings.push(`• <b>Vi phạm cơ chế tỷ lệ chia số (${noteItems.length}):</b>`);
                            noteItems.forEach(item => warnings.push(`   - ${escapeHtml(item)}`));
                        }
                    }
                } catch (lsErr) {
                    console.warn('[Personal DM Violations] Không đọc được ghi chú cơ chế chia số:', lsErr.message);
                }
            }
        }

        if (warnings.length === 0) {
            return `\n\n✅ <i>Không ghi nhận vi phạm quy định / cơ chế hôm nay.</i>`;
        }

        return `\n\n🚨 <b>CẢNH BÁO VI PHẠM QUY ĐỊNH &amp; CƠ CHẾ</b>\n${warnings.join('\n')}`;
    }

    async function buildBranchSalesMessage(rule, vn) {
        const opts = rule.content_options || {};
        const groupId = rule.source_group_id;
        const round1 = (v) => Math.round((Number(v) || 0) * 10) / 10;

        const [todayRes, monthRes] = await Promise.all([
            pool.query(
                `SELECT COALESCE(e.full_name, r.staff_name, 'Nhân sự') AS name,
                        COALESCE(NULLIF(r.form_values->>'don_moi', '')::numeric, 0) AS new_c,
                        COALESCE(NULLIF(r.form_values->>'don_cu', '')::numeric, 0) AS old_c,
                        COALESCE(NULLIF(r.form_values->>'ds_moi', '')::numeric, 0) AS new_rev,
                        COALESCE(NULLIF(r.form_values->>'ds_cu', '')::numeric, 0) AS old_rev,
                        COALESCE(NULLIF(r.form_values->>'ds_khach_1_lan', '')::numeric, 0) AS single_rev,
                        COALESCE(NULLIF(r.form_values->>'ds_khach_lieu_trinh', '')::numeric, 0) AS pkg_rev,
                        COALESCE(
                            NULLIF(r.computed_values->>'tong_ds', '')::numeric,
                            COALESCE(NULLIF(r.form_values->>'ds_moi', '')::numeric, 0) + COALESCE(NULLIF(r.form_values->>'ds_cu', '')::numeric, 0),
                            0
                        ) AS tot_rev
                 FROM branch_daily_reports r
                 LEFT JOIN employees e ON r.employee_id = e.id
                 WHERE r.telegram_group_id = $1 AND r.report_date = $2::date
                 ORDER BY tot_rev DESC, name ASC`,
                [groupId, vn.dateStr]
            ),
            pool.query(
                `SELECT COALESCE(e.full_name, r.staff_name, 'Nhân sự') AS name,
                        COALESCE(SUM(COALESCE(NULLIF(r.form_values->>'don_moi', '')::numeric, 0)), 0) AS new_c,
                        COALESCE(SUM(COALESCE(NULLIF(r.form_values->>'don_cu', '')::numeric, 0)), 0) AS old_c,
                        COALESCE(SUM(COALESCE(NULLIF(r.form_values->>'ds_moi', '')::numeric, 0)), 0) AS new_rev,
                        COALESCE(SUM(COALESCE(NULLIF(r.form_values->>'ds_cu', '')::numeric, 0)), 0) AS old_rev,
                        COALESCE(SUM(COALESCE(NULLIF(r.form_values->>'ds_khach_1_lan', '')::numeric, 0)), 0) AS single_rev,
                        COALESCE(SUM(COALESCE(NULLIF(r.form_values->>'ds_khach_lieu_trinh', '')::numeric, 0)), 0) AS pkg_rev,
                        COALESCE(SUM(COALESCE(
                            NULLIF(r.computed_values->>'tong_ds', '')::numeric,
                            COALESCE(NULLIF(r.form_values->>'ds_moi', '')::numeric, 0) + COALESCE(NULLIF(r.form_values->>'ds_cu', '')::numeric, 0),
                            0
                        )), 0) AS tot_rev
                 FROM branch_daily_reports r
                 LEFT JOIN employees e ON r.employee_id = e.id
                 WHERE r.telegram_group_id = $1
                   AND r.report_date >= $2::date AND r.report_date <= $3::date
                 GROUP BY COALESCE(e.full_name, r.staff_name, 'Nhân sự')
                 ORDER BY tot_rev DESC, name ASC`,
                [groupId, vn.fromDate, vn.dateStr]
            )
        ]);

        const lines = [
            `💰 <b>BÁO CÁO DOANH SỐ — ${escapeHtml(rule.source_group_name || groupId)}</b> (${vn.displayDate})`
        ];
        if (opts.custom_note) lines.push(`📝 <i>${escapeHtml(opts.custom_note)}</i>`);

        if (opts.include_today !== false) {
            const sumTodayRev = todayRes.rows.reduce((s, r) => s + Number(r.tot_rev || 0), 0);
            const sumTodayNewC = round1(todayRes.rows.reduce((s, r) => s + Number(r.new_c || 0), 0));
            const sumTodayOldC = round1(todayRes.rows.reduce((s, r) => s + Number(r.old_c || 0), 0));
            const sumTodayCust = round1(sumTodayNewC + sumTodayOldC);
            lines.push('', `📅 <b>HÔM NAY (${vn.displayDate}):</b> ${sumTodayCust} khách (M:${sumTodayNewC}/C:${sumTodayOldC}) · <b>${fmtVnd(sumTodayRev)}</b>`);
            if (todayRes.rows.length === 0) {
                lines.push('• Chưa có báo cáo hôm nay');
            } else {
                todayRes.rows.forEach((r, idx) => {
                    const totC = round1(Number(r.new_c || 0) + Number(r.old_c || 0));
                    lines.push(`${idx + 1}. <b>${escapeHtml(r.name)}</b>: Đón ${totC} (M:${round1(r.new_c)}/C:${round1(r.old_c)}) · <b>${fmtVnd(r.tot_rev)}</b>`);
                });
            }
        }

        if (opts.include_month !== false) {
            const sumMonthRev = monthRes.rows.reduce((s, r) => s + Number(r.tot_rev || 0), 0);
            const sumMonthNewC = round1(monthRes.rows.reduce((s, r) => s + Number(r.new_c || 0), 0));
            const sumMonthOldC = round1(monthRes.rows.reduce((s, r) => s + Number(r.old_c || 0), 0));
            const sumMonthCust = round1(sumMonthNewC + sumMonthOldC);
            lines.push('', `📊 <b>LŨY KẾ ${vn.monthLabel}:</b> ${sumMonthCust} khách (M:${sumMonthNewC}/C:${sumMonthOldC}) · <b>${fmtVnd(sumMonthRev)}</b>`);
            if (monthRes.rows.length === 0) {
                lines.push('• Chưa có dữ liệu tháng này');
            } else {
                monthRes.rows.forEach((r, idx) => {
                    const totC = round1(Number(r.new_c || 0) + Number(r.old_c || 0));
                    lines.push(`${idx + 1}. <b>${escapeHtml(r.name)}</b>: Đón ${totC} (M:${round1(r.new_c)}/C:${round1(r.old_c)}) · <b>${fmtVnd(r.tot_rev)}</b>`);
                });
            }
        }

        return lines.join('\n');
    }

    async function buildAttendanceMessage(rule, vn) {
        const opts = rule.content_options || {};
        const groupId = rule.source_group_id;

        const empsRes = await pool.query(
            `SELECT e.id, e.full_name,
                    TO_CHAR(MIN(ci.check_in_time) AT TIME ZONE 'Asia/Bangkok', 'HH24:MI') AS checkin_time,
                    TO_CHAR(MAX(ci.checkout_time) AT TIME ZONE 'Asia/Bangkok', 'HH24:MI') AS checkout_time,
                    MAX(s.shift_type) AS shift_type,
                    BOOL_OR(lr.id IS NOT NULL) AS on_leave
             FROM employees e
             JOIN telegram_groups g ON g.id = e.group_id
             LEFT JOIN tk_check_ins ci ON ci.user_id = e.id AND ci.date = $2::date
             LEFT JOIN tk_schedules s ON s.user_id = e.id AND s.date = $2::date
             LEFT JOIN tk_leave_requests lr ON lr.user_id = e.id AND lr.date = $2::date AND lr.status IN ('approved', 'pending')
             WHERE g.telegram_group_id = $1 AND e.is_active = TRUE
             GROUP BY e.id, e.full_name
             ORDER BY e.full_name ASC`,
            [groupId, vn.dateStr]
        );

        const worked = [];
        const missing = [];
        const offLeave = [];

        for (const row of empsRes.rows) {
            const isOff = String(row.shift_type || '').toUpperCase() === 'OFF';
            if (row.on_leave || isOff) {
                offLeave.push(`${row.full_name} (${row.on_leave ? 'Nghỉ phép' : 'OFF'})`);
            } else if (row.checkin_time) {
                worked.push(`${row.full_name} (${row.checkin_time}${row.checkout_time ? ` → ${row.checkout_time}` : ' · chưa checkout'})`);
            } else {
                missing.push(row.full_name);
            }
        }

        const lines = [
            `🕒 <b>BÁO CÁO CHẤM CÔNG — ${escapeHtml(rule.source_group_name || groupId)}</b> (${vn.displayDate})`
        ];
        if (opts.custom_note) lines.push(`📝 <i>${escapeHtml(opts.custom_note)}</i>`);
        lines.push('', `✅ <b>Đi làm (${worked.length}):</b>`);
        if (worked.length === 0) lines.push('• Chưa có nhân sự check-in');
        else worked.forEach(w => lines.push(`• ${escapeHtml(w)}`));

        if (opts.include_missing_reporters !== false) {
            lines.push('', `⚠️ <b>Chưa chấm công (${missing.length}):</b> ${missing.length > 0 ? missing.map(escapeHtml).join(', ') : 'Không có'}`);
        }
        if (opts.include_off_leave && offLeave.length > 0) {
            lines.push('', `🏖 <b>Nghỉ OFF / Phép (${offLeave.length}):</b> ${offLeave.map(escapeHtml).join(', ')}`);
        }

        return lines.join('\n');
    }

    async function executeRule(rule, options = {}) {
        const isManual = Boolean(options?.manual || options?.force);
        const checkAllCheckedOut = Boolean(options?.checkAllCheckedOut);

        if (!bot) {
            throw new Error('Bot Telegram chưa sẵn sàng để gửi báo cáo cá nhân.');
        }

        const vn = getVnNowParts(now);
        const opts = rule.content_options || {};
        const groupId = rule.source_group_id;
        const recipientId = String(rule.recipient_telegram_id).trim();

        if (!isManual) {
            if (!rule.is_active) return { sent: false, reason: 'inactive' };
            if (!options?.onlyIfChanged && rule.last_sent_date && String(rule.last_sent_date).slice(0, 10) === vn.dateStr) {
                return { sent: false, reason: 'already_sent_today' };
            }
            const intervalDays = Math.max(1, Number(rule.interval_days) || 1);
            if (intervalDays > 1 && vn.day % intervalDays !== 0) {
                return { sent: false, reason: 'interval_skip' };
            }
        }

        // Kiểm tra điều kiện all checkout nếu chế độ AFTER_ALL_CHECKOUT đang quét sớm
        let mappings = [];
        if (rule.report_type === 'telesale_team' && typeof telesaleRepository?.getTelesaleMappings === 'function') {
            mappings = await telesaleRepository.getTelesaleMappings(groupId, vn.dateStr);
        }
        const workingToday = mappings.filter(m => m.attendance?.workedToday && !m.attendance?.isOff && !m.attendance?.isOnLeave);

        if (!isManual && checkAllCheckedOut) {
            if (workingToday.length === 0) return { sent: false, reason: 'no_working_staff' };
            const allCheckedOut = workingToday.every(m => Boolean(m.attendance?.checkedOutToday || m.attendance?.checkOutTime));
            if (!allCheckedOut) return { sent: false, reason: 'waiting_checkout' };
        }

        // Khóa chống gửi trùng giữa các worker (bỏ qua khóa ngày khi đang quét thay đổi Sheet trước 08:30)
        if (!isManual && !options?.onlyIfChanged && typeof telesaleRepository?.acquireNotificationLock === 'function') {
            const acquired = await telesaleRepository.acquireNotificationLock(`personal_dm_rule:${rule.id}:${vn.dateStr}`);
            if (!acquired) return { sent: false, reason: 'lock_exists' };
        }

        let sentContentHash = '';

        if (rule.report_type === 'sheet_sync') {
            if (!leadShareReader?.readGenericSheetNotification) {
                throw new Error('Chưa cấu hình module đọc Google Sheet.');
            }
            const sheetUrl = opts.sheet_url;
            if (!sheetUrl) {
                throw new Error('Vui lòng dán Link Google Sheet / Excel cần đồng bộ.');
            }
            const res = await leadShareReader.readGenericSheetNotification({
                sheetUrl,
                displayDate: vn.displayDate,
                title: opts.sheet_title || '',
                mode: opts.sheet_mode || 'AUTO_TODAY_ROW'
            });
            let msg = res.message;
            if (opts.custom_note) msg = `📝 <i>${escapeHtml(opts.custom_note)}</i>\n\n${msg}`;
            const hashSource = msg.replace(/^🕒.*$/gm, '').trim();
            sentContentHash = crypto.createHash('sha256').update(hashSource).digest('hex');

            if (options?.onlyIfChanged) {
                if (opts._last_sent_hash && opts._last_sent_hash === sentContentHash) {
                    return { sent: false, reason: 'unchanged' };
                }
                msg = `🔄 <b>CẬP NHẬT MỚI TỪ GOOGLE SHEET (${vn.timeStr})</b>\n\n${msg}`;
            }

            await bot.telegram.sendMessage(recipientId, msg, { parse_mode: 'HTML', disable_web_page_preview: true });
        } else if (rule.report_type === 'lead_share') {
            if (!leadShareReader) throw new Error('Chưa cấu hình module đọc Sheet Thông báo chia số.');
            const cfg = await telesaleRepository?.getFormConfig?.(groupId).catch(() => null);
            const sched = cfg?.schedule_settings || {};
            const data = await leadShareReader.readTodayLeadShare({
                spreadsheetId: sched.lead_share_spreadsheet_id || DEFAULT_LEAD_SHARE_SHEET_ID,
                tabGid: Number(sched.lead_share_tab_gid) || 20261203,
                tabName: sched.lead_share_tab_name || 'Thông báo chia số',
                displayDate: vn.displayDate
            });
            let msg = buildLeadShareMessage(data);
            if (opts.custom_note) msg = `📝 <i>${escapeHtml(opts.custom_note)}</i>\n\n${msg}`;
            const hashSource = msg.replace(/^🕒.*$/gm, '').trim();
            sentContentHash = crypto.createHash('sha256').update(hashSource).digest('hex');

            if (options?.onlyIfChanged) {
                if (opts._last_sent_hash && opts._last_sent_hash === sentContentHash) {
                    return { sent: false, reason: 'unchanged' };
                }
                msg = `🔄 <b>CẬP NHẬT THAY ĐỔI CHIA SỐ (${vn.timeStr})</b>\n\n${msg}`;
            }

            await bot.telegram.sendMessage(recipientId, msg, { parse_mode: 'HTML', disable_web_page_preview: true });
        } else if (rule.report_type === 'branch_sales') {
            let msg = await buildBranchSalesMessage(rule, vn);
            msg += await buildViolationsWarningBlock({ rule, vn });
            await bot.telegram.sendMessage(recipientId, msg, { parse_mode: 'HTML', disable_web_page_preview: true });
        } else if (rule.report_type === 'attendance') {
            let msg = await buildAttendanceMessage(rule, vn);
            msg += await buildViolationsWarningBlock({ rule, vn });
            await bot.telegram.sendMessage(recipientId, msg, { parse_mode: 'HTML', disable_web_page_preview: true });
        } else {
            // Mặc định: telesale_team (ảnh PNG 2 bảng + thống kê chưa báo cáo)
            const [summaryRes, monthlyReports] = await Promise.all([
                opts.include_today !== false && telesaleRepository?.getDailyGroupSummary
                    ? telesaleRepository.getDailyGroupSummary(groupId, vn.dateStr, null)
                    : Promise.resolve({ reports: [] }),
                opts.include_month !== false && telesaleRepository?.getMonthlyEmployeeSummary
                    ? telesaleRepository.getMonthlyEmployeeSummary({ telegramGroupId: groupId, fromDate: vn.fromDate, toDate: vn.dateStr })
                    : Promise.resolve([])
            ]);

            const todayReports = summaryRes?.reports || [];
            const teamData = prepareConsolidatedTeamData({
                todayReports: opts.include_today !== false ? todayReports : [],
                monthlyReports: opts.include_month !== false ? monthlyReports : []
            });

            const captionLines = [
                `📊 <b>BÁO CÁO ${escapeHtml(rule.source_group_name || 'TELESALE')} — ${vn.displayDate}</b>`
            ];
            if (opts.custom_note) {
                captionLines.push(`📝 <i>${escapeHtml(opts.custom_note)}</i>`);
            }
            if (opts.include_missing_reporters !== false) {
                const missingReporters = workingToday
                    .filter(m => !m.hasReportedToday)
                    .map(m => m.full_name || 'Nhân sự');
                if (missingReporters.length > 0) {
                    captionLines.push(`⚠️ <b>Chưa báo cáo (${missingReporters.length}):</b> ${missingReporters.map(escapeHtml).join(', ')}`);
                } else if (workingToday.length > 0) {
                    captionLines.push(`✅ <b>Đủ báo cáo:</b> ${workingToday.length}/${workingToday.length} nhân sự đi làm đã nộp`);
                } else {
                    captionLines.push(`ℹ️ Hôm nay đã nộp: <b>${todayReports.length}</b> báo cáo`);
                }
            }
            if (opts.include_off_leave) {
                const offNames = mappings
                    .filter(m => m.attendance?.isOff || m.attendance?.isOnLeave)
                    .map(m => m.full_name || 'Nhân sự');
                if (offNames.length > 0) {
                    captionLines.push(`🏖 <i>Nghỉ OFF / Phép (${offNames.length}): ${offNames.map(escapeHtml).join(', ')}</i>`);
                }
            }

            const caption = captionLines.join('\n');
            if (typeof bot?.telegram?.sendPhoto === 'function') {
                const pngBuffer = await renderTeamTelesaleReportImage({
                    dateStr: vn.displayDate,
                    monthLabel: vn.monthLabel,
                    ...teamData
                });
                await bot.telegram.sendPhoto(recipientId, { source: pngBuffer }, { caption, parse_mode: 'HTML' });
            } else {
                await bot.telegram.sendMessage(recipientId, caption, { parse_mode: 'HTML' });
            }

            // Gửi khối Cảnh báo vi phạm quy định & cơ chế (nếu bật)
            const violationsBlock = await buildViolationsWarningBlock({ rule, vn, workingToday });
            if (violationsBlock) {
                await bot.telegram.sendMessage(recipientId, violationsBlock.trim(), {
                    parse_mode: 'HTML',
                    disable_web_page_preview: true
                });
            }

            if (opts.include_lead_share && leadShareReader) {
                try {
                    const data = await leadShareReader.readTodayLeadShare({
                        spreadsheetId: DEFAULT_LEAD_SHARE_SHEET_ID,
                        tabGid: 20261203,
                        tabName: 'Thông báo chia số',
                        displayDate: vn.displayDate
                    });
                    await bot.telegram.sendMessage(recipientId, buildLeadShareMessage(data), {
                        parse_mode: 'HTML',
                        disable_web_page_preview: true
                    });
                } catch (lsErr) {
                    console.warn('[Personal DM] Lỗi đính kèm Thông báo chia số:', lsErr.message);
                }
            }
        }

        if (!isManual && rule.id) {
            const nextOpts = sentContentHash
                ? { ...(rule.content_options || {}), _last_sent_hash: sentContentHash }
                : (rule.content_options || {});
            await pool.query(
                `UPDATE personal_dm_report_rules
                 SET last_sent_date = $1::date, last_sent_at = NOW(), content_options = $2::jsonb, updated_at = NOW()
                 WHERE id = $3`,
                [vn.dateStr, JSON.stringify(nextOpts), rule.id]
            );
        }

        return {
            sent: true,
            ruleId: rule.id,
            recipientId,
            reportType: rule.report_type,
            dateStr: vn.dateStr
        };
    }

    async function runDueRulesTick() {
        const vn = getVnNowParts(now);
        const rules = await listRules();
        const activeRules = rules.filter(r => r.is_active);
        const minuteNum = Number(vn.timeStr.split(':')[1]);

        for (const rule of activeRules) {
            try {
                const alreadySentToday = Boolean(rule.last_sent_date && String(rule.last_sent_date).slice(0, 10) === vn.dateStr);
                const isSheetRule = rule.report_type === 'sheet_sync' || rule.report_type === 'lead_share';
                const watchChanges = isSheetRule && rule.content_options?.watch_sheet_changes !== false;
                const watchUntil = rule.content_options?.watch_until_time || '08:30';

                // Nếu đã gửi hôm nay rồi và là lịch đồng bộ Sheet có bật tự quét trước giờ chốt (vd 08:30):
                // Quét lại theo chu kỳ watch_interval_minutes (mặc định 5 phút), chỉ gửi nếu dữ liệu Sheet thay đổi.
                if (alreadySentToday) {
                    const watchInterval = Math.max(1, Math.min(60, Number(rule.content_options?.watch_interval_minutes) || 5));
                    if (watchChanges && minuteNum % watchInterval === 0 && vn.timeStr > rule.send_time && vn.timeStr <= watchUntil) {
                        await executeRule(rule, { onlyIfChanged: true, force: false, checkAllCheckedOut: false });
                    }
                    continue;
                }

                if (rule.trigger_mode === 'AFTER_ALL_CHECKOUT') {
                    if (vn.timeStr === rule.send_time) {
                        await executeRule(rule, { checkAllCheckedOut: false });
                    } else if (vn.hourNum >= 16) {
                        await executeRule(rule, { checkAllCheckedOut: true });
                    }
                } else if (vn.timeStr === rule.send_time) {
                    await executeRule(rule, { checkAllCheckedOut: false });
                }
            } catch (err) {
                console.error(`[Personal DM Cron] Lỗi chạy rule ${rule.id}:`, err.message || err);
            }
        }
    }

    return {
        listRules,
        getRuleById,
        listAvailableGroups,
        listAvailableContacts,
        createRule,
        updateRule,
        deleteRule,
        syncRulesForRecipient,
        executeRule,
        runDueRulesTick
    };
}
