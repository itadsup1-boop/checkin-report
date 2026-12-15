/**
 * Service quản lý & thực thi lịch gửi Báo cáo Tự động về Nick Telegram Cá Nhân (DM).
 * Hỗ trợ tùy chỉnh: ID Telegram nhận, Nhóm nguồn, Loại báo cáo, Nội dung, Thời gian & Tần suất.
 */

import crypto from 'node:crypto';
import { escapeHtml } from '../domain/telesale-messages.js';
import { renderTeamTelesaleReportImage } from '../infrastructure/image/telesale-report-card-image.js';
import { buildLeadShareMessage } from '../infrastructure/google-sheet/telesale-lead-share-reader.js';
import { createUnifiedReportAggregator, getVnDateContext } from './unified-report-aggregator.js';

const VALID_REPORT_TYPES = new Set(['telesale_team', 'lead_share', 'sheet_sync', 'branch_sales', 'attendance']);
const VALID_TRIGGER_MODES = new Set(['FIXED_TIME', 'AFTER_ALL_CHECKOUT']);
const DEFAULT_LEAD_SHARE_SHEET_ID = '1kb3wyvfLGyU7AScGAvMRiSMZq8pvWVSkPNJJhdj9VHs';

function fmtVnd(val) {
    const n = Math.round(Number(val) || 0);
    if (n === 0) return '0';
    const abs = Math.abs(n);
    const sign = n < 0 ? '-' : '';
    if (abs >= 1_000_000) {
        const m = Math.round((abs / 1_000_000) * 100) / 100;
        return `${sign}${String(m).replace('.', ',')}tr`;
    }
    if (abs >= 1_000) {
        const k = Math.round((abs / 1_000) * 10) / 10;
        return `${sign}${String(k).replace('.', ',')}k`;
    }
    return `${sign}${abs}đ`;
}

export function classifyRuleCategory(rule) {
    const type = String(rule?.report_type || '').toLowerCase();
    const gName = String(rule?.source_group_name || '').toLowerCase();
    const title = String(rule?.content_options?.sheet_title || '').toLowerCase();

    if (type === 'attendance') return 'attendance';
    if (type === 'branch_sales') return 'revenue';
    if (
        gName.includes('ads')
        || gName.includes('mkt')
        || gName.includes('marketing')
        || gName.includes('chi tiêu')
        || title.includes('mkt')
        || title.includes('marketing')
        || title.includes('ads')
    ) {
        return 'marketing';
    }
    return 'sale';
}

export function createPersonalDmReportService({
    pool,
    telesaleRepository,
    leadShareReader = null,
    bot = null,
    now = () => new Date()
}) {
    const aggregator = createUnifiedReportAggregator({
        pool,
        telesaleRepository,
        leadShareReader,
        now
    });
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
            _last_sent_message_id: input.content_options?._last_sent_message_id || null,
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

        const snap = await aggregator.getViolationsSnapshot({
            telegramGroupId: rule.source_group_id,
            reportType: rule.report_type,
            dateStr: vn.dateStr,
            workingToday
        });

        const warnings = [];
        if (snap.penalties.length > 0) {
            warnings.push(`• <b>Vi phạm quy định / Phạt hôm nay (${snap.penalties.length} lỗi · ${fmtVnd(snap.totalPenaltyAmount)}):</b>`);
            for (const p of snap.penalties) {
                const detail = p.reason || p.violationType || 'Vi phạm quy định';
                const lateTxt = p.lateMinutes > 0 ? ` (${p.lateMinutes}p)` : '';
                const amtTxt = p.amount > 0 ? ` — <b>-${fmtVnd(p.amount)}</b>` : '';
                warnings.push(`   - ${escapeHtml(p.name)}: ${escapeHtml(detail)}${lateTxt}${amtTxt}`);
            }
        }
        if (snap.missingReporters.length > 0) {
            warnings.push(`• <b>Đi làm nhưng chưa nộp báo cáo (${snap.missingReporters.length}):</b> ${snap.missingReporters.map(escapeHtml).join(', ')}`);
        }
        if (snap.leadShareLimits.length > 0) {
            warnings.push(`• <b>Vi phạm cơ chế tỷ lệ chia số (${snap.leadShareLimits.length}):</b>`);
            snap.leadShareLimits.forEach(item => warnings.push(`   - ${escapeHtml(item)}`));
        }

        if (warnings.length === 0) {
            return `\n\n<i>Không ghi nhận vi phạm quy định / cơ chế hôm nay.</i>`;
        }
        return `\n\n<b>CẢNH BÁO VI PHẠM QUY ĐỊNH &amp; CƠ CHẾ</b>\n${warnings.join('\n')}`;
    }

    function fmtShortMoney(n) {
        const v = Math.round(Number(n) || 0);
        if (v === 0) return '0';
        if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(v % 1_000_000 === 0 ? 0 : 1)}tr`;
        if (v >= 1_000) return `${Math.round(v / 1_000)}k`;
        return String(v);
    }

    function buildSalesTableBlock(title, bucket, showKpi = false) {
        const out = [
            `<b>${title}</b>`,
            `${bucket.phoneCounts ? 'Khách theo SĐT' : 'Đón'}: <b>${bucket.totalC}</b> (Mới: ${bucket.newC} | Cũ: ${bucket.oldC})`,
            ...(bucket.phoneCounts?.partial ? [`<i>Trong đó ${bucket.phoneCounts.partial} số chỉ có phần đuôi.</i>`] : []),
            ...(bucket.phoneCounts?.unresolved ? [`<i>Chưa tính ${bucket.phoneCounts.unresolved} phiếu thiếu số hoặc trùng đuôi chưa xác định.</i>`] : []),
            `Tổng DS: <b>${fmtVnd(bucket.totalRev)}</b>`,
            `• DS Mới: <b>${fmtVnd(bucket.newRev)}</b> (${bucket.newPct}%) | TBB Mới: <b>${fmtVnd(bucket.tbbNew)}</b>`,
            `• DS Cũ: <b>${fmtVnd(bucket.oldRev)}</b> (${bucket.oldPct}%) | TBB Cũ: <b>${fmtVnd(bucket.tbbOld)}</b>`
        ];
        if (!bucket.rows || bucket.rows.length === 0) {
            out.push('<i>Không có phát sinh.</i>');
            return out;
        }
        const pad = (s, w, right = false) => {
            const str = String(s || '').slice(0, w);
            return right ? str.padStart(w, ' ') : str.padEnd(w, ' ');
        };
        const hasAnyKpi = showKpi && bucket.rows.some(r => r.kpiPct !== null && r.kpiPct !== undefined);
        if (bucket.phoneCounts) out.push('<i>M/C bên dưới là phần công mới/cũ của từng người.</i>');
        const header = hasAnyKpi
            ? `${pad('NV', 11)}|${pad('M/C', 6, true)}|${pad('DS M', 6, true)}|${pad('DS C', 6, true)}|${pad('TBB M', 6, true)}|${pad('KPI', 4, true)}`
            : `${pad('NV', 12)}|${pad('M/C', 6, true)}|${pad('DS M', 6, true)}|${pad('DS C', 6, true)}|${pad('TBB M/C', 9, true)}`;
        const sep = '-'.repeat(header.length);
        const bodyRows = bucket.rows.map(r => {
            const shortName = String(r.name || '').trim().split(/\s+/).slice(-2).join(' ');
            const mc = `${r.newC}/${r.oldC}`;
            const dsm = fmtShortMoney(r.newRev);
            const dsc = fmtShortMoney(r.oldRev);
            if (hasAnyKpi) {
                const kpiStr = r.kpiPct !== null && r.kpiPct !== undefined ? `${r.kpiPct}%` : '-';
                return `${pad(shortName, 11)}|${pad(mc, 6, true)}|${pad(dsm, 6, true)}|${pad(dsc, 6, true)}|${pad(fmtShortMoney(r.tbbNew), 6, true)}|${pad(kpiStr, 4, true)}`;
            }
            const tbbPair = `${fmtShortMoney(r.tbbNew)}/${fmtShortMoney(r.tbbOld)}`;
            return `${pad(shortName, 12)}|${pad(mc, 6, true)}|${pad(dsm, 6, true)}|${pad(dsc, 6, true)}|${pad(tbbPair, 9, true)}`;
        });
        out.push(`<pre>${escapeHtml([header, sep, ...bodyRows].join('\n'))}</pre>`);
        return out;
    }

    async function buildBranchSalesMessage(rule, vn) {
        const opts = rule.content_options || {};
        const snap = await aggregator.getBranchSalesSnapshot({
            telegramGroupId: rule.source_group_id,
            dateStr: vn.dateStr
        });

        const lines = [
            `<b>BÁO CÁO DOANH SỐ — ${escapeHtml(rule.source_group_name || rule.source_group_id)} (${vn.displayDate})</b>`
        ];
        if (opts.custom_note) lines.push(`<i>${escapeHtml(opts.custom_note)}</i>`);

        if (opts.include_today !== false) {
            lines.push('', ...buildSalesTableBlock(`1. HÔM NAY (${vn.displayDate})`, snap.today, false));
        }

        if (opts.include_month !== false) {
            lines.push('', ...buildSalesTableBlock(`2. LŨY KẾ THÁNG ${vn.monthLabel}`, snap.month, true));
        }

        return lines.join('\n');
    }

    async function buildAttendanceMessage(rule, vn) {
        const opts = rule.content_options || {};
        const snap = await aggregator.getAttendanceSnapshot({
            telegramGroupId: rule.source_group_id,
            dateStr: vn.dateStr
        });

        const lines = [
            `<b>BÁO CÁO CHẤM CÔNG — ${escapeHtml(rule.source_group_name || rule.source_group_id)}</b> (${vn.displayDate})`
        ];
        if (opts.custom_note) lines.push(`<i>${escapeHtml(opts.custom_note)}</i>`);
        lines.push('', `<b>Đi làm (${snap.worked.length}):</b>`);
        if (snap.worked.length === 0) lines.push('• Chưa có nhân sự check-in');
        else snap.worked.forEach(w => lines.push(`• ${escapeHtml(w.label)}`));

        if (opts.include_missing_reporters !== false) {
            lines.push('', `<b>Chưa chấm công (${snap.missing.length}):</b> ${snap.missing.length > 0 ? snap.missing.map(escapeHtml).join(', ') : 'Không có'}`);
        }
        if (opts.include_off_leave && snap.offLeave.length > 0) {
            lines.push('', `<b>Nghỉ OFF / Phép (${snap.offLeave.length}):</b> ${snap.offLeave.map(o => escapeHtml(o.label)).join(', ')}`);
        }

        return lines.join('\n');
    }

    async function executeRule(rule, options = {}) {
        const isManual = Boolean(options?.manual || options?.force);
        const checkAllCheckedOut = Boolean(options?.checkAllCheckedOut);

        if (!bot) {
            throw new Error('Bot Telegram chưa sẵn sàng để gửi báo cáo cá nhân.');
        }

        const vn = getVnDateContext(now);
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
        let sentMessageId = null;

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
            if (opts.custom_note) msg = `<i>${escapeHtml(opts.custom_note)}</i>\n\n${msg}`;
            const hashSource = msg.replace(/^Cập nhật tự động lúc:.*$/gm, '').trim();
            sentContentHash = crypto.createHash('sha256').update(hashSource).digest('hex');

            if (options?.onlyIfChanged) {
                if (opts._last_sent_hash && opts._last_sent_hash === sentContentHash) {
                    return { sent: false, reason: 'unchanged' };
                }
                msg = `<b>CẬP NHẬT MỚI TỪ GOOGLE SHEET (${vn.timeStr})</b>\n\n${msg}`;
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
            if (opts.custom_note) msg = `<i>${escapeHtml(opts.custom_note)}</i>\n\n${msg}`;
            const hashSource = msg.replace(/^Cập nhật tự động lúc:.*$/gm, '').trim();
            sentContentHash = crypto.createHash('sha256').update(hashSource).digest('hex');

            if (options?.onlyIfChanged) {
                if (opts._last_sent_hash && opts._last_sent_hash === sentContentHash) {
                    return { sent: false, reason: 'unchanged' };
                }
                msg = `<b>CẬP NHẬT THAY ĐỔI CHIA SỐ (${vn.timeStr})</b>\n\n${msg}`;
            }

            await bot.telegram.sendMessage(recipientId, msg, { parse_mode: 'HTML', disable_web_page_preview: true });
        } else if (rule.report_type === 'branch_sales') {
            let msg = await buildBranchSalesMessage(rule, vn);
            msg += await buildViolationsWarningBlock({ rule, vn });
            const hashSource = msg.replace(/^Cập nhật tự động lúc:.*$/gm, '').trim();
            sentContentHash = crypto.createHash('sha256').update(hashSource).digest('hex');

            if (options?.onlyIfChanged && opts._last_sent_hash && opts._last_sent_hash === sentContentHash) {
                return { sent: false, reason: 'unchanged' };
            }
            msg += `\n\n<i>Cập nhật tự động lúc: ${vn.timeStr} (${vn.displayDate})</i>`;

            if (options?.editInPlace && opts._last_sent_message_id && typeof bot?.telegram?.editMessageText === 'function') {
                try {
                    await bot.telegram.editMessageText(recipientId, opts._last_sent_message_id, undefined, msg, {
                        parse_mode: 'HTML',
                        disable_web_page_preview: true
                    });
                    sentMessageId = opts._last_sent_message_id;
                } catch (_) {
                    const sent = await bot.telegram.sendMessage(recipientId, msg, { parse_mode: 'HTML', disable_web_page_preview: true });
                    sentMessageId = sent?.message_id || null;
                }
            } else {
                const sent = await bot.telegram.sendMessage(recipientId, msg, { parse_mode: 'HTML', disable_web_page_preview: true });
                sentMessageId = sent?.message_id || null;
            }
        } else if (rule.report_type === 'attendance') {
            let msg = await buildAttendanceMessage(rule, vn);
            msg += await buildViolationsWarningBlock({ rule, vn });
            const hashSource = msg.replace(/^Cập nhật tự động lúc:.*$/gm, '').trim();
            sentContentHash = crypto.createHash('sha256').update(hashSource).digest('hex');

            if (options?.onlyIfChanged && opts._last_sent_hash && opts._last_sent_hash === sentContentHash) {
                return { sent: false, reason: 'unchanged' };
            }
            msg += `\n\n<i>Cập nhật tự động lúc: ${vn.timeStr} (${vn.displayDate})</i>`;

            if (options?.editInPlace && opts._last_sent_message_id && typeof bot?.telegram?.editMessageText === 'function') {
                try {
                    await bot.telegram.editMessageText(recipientId, opts._last_sent_message_id, undefined, msg, {
                        parse_mode: 'HTML',
                        disable_web_page_preview: true
                    });
                    sentMessageId = opts._last_sent_message_id;
                } catch (_) {
                    const sent = await bot.telegram.sendMessage(recipientId, msg, { parse_mode: 'HTML', disable_web_page_preview: true });
                    sentMessageId = sent?.message_id || null;
                }
            } else {
                const sent = await bot.telegram.sendMessage(recipientId, msg, { parse_mode: 'HTML', disable_web_page_preview: true });
                sentMessageId = sent?.message_id || null;
            }
        } else {
            // Mặc định: telesale_team (đọc từ UnifiedReportAggregator — 1 nguồn sự thật duy nhất)
            const snap = await aggregator.getTelesaleTeamSnapshot({
                telegramGroupId: groupId,
                dateStr: vn.dateStr,
                includeToday: opts.include_today !== false,
                includeMonth: opts.include_month !== false
            });
            const { todayReports, teamData, missingReporters, offOrLeaveNames } = snap;
            const effectiveWorkingToday = snap.workingToday;

            const captionLines = [
                `<b>BÁO CÁO ${escapeHtml(rule.source_group_name || 'TELESALE')} — ${vn.displayDate}</b>`
            ];
            if (opts.custom_note) {
                captionLines.push(`<i>${escapeHtml(opts.custom_note)}</i>`);
            }
            if (opts.include_missing_reporters !== false) {
                if (missingReporters.length > 0) {
                    captionLines.push(`<b>Chưa báo cáo (${missingReporters.length}):</b> ${missingReporters.map(escapeHtml).join(', ')}`);
                } else if (effectiveWorkingToday.length > 0) {
                    captionLines.push(`<b>Đủ báo cáo:</b> ${effectiveWorkingToday.length}/${effectiveWorkingToday.length} nhân sự đi làm đã nộp`);
                } else {
                    captionLines.push(`Hôm nay đã nộp: <b>${todayReports.length}</b> báo cáo`);
                }
            }
            if (opts.include_off_leave && offOrLeaveNames.length > 0) {
                captionLines.push(`<i>Nghỉ OFF / Phép (${offOrLeaveNames.length}): ${offOrLeaveNames.map(escapeHtml).join(', ')}</i>`);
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
            const violationsBlock = await buildViolationsWarningBlock({ rule, vn, workingToday: effectiveWorkingToday });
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
            const nextOpts = {
                ...(rule.content_options || {}),
                ...(sentContentHash ? { _last_sent_hash: sentContentHash } : {}),
                ...(sentMessageId ? { _last_sent_message_id: sentMessageId } : {})
            };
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
        const vn = getVnDateContext(now);
        const rules = await listRules();
        const activeRules = rules.filter(r => r.is_active);
        const minuteNum = Number(vn.timeStr.split(':')[1]);

        for (const rule of activeRules) {
            try {
                const alreadySentToday = Boolean(rule.last_sent_date && String(rule.last_sent_date).slice(0, 10) === vn.dateStr);
                const isSheetRule = rule.report_type === 'sheet_sync' || rule.report_type === 'lead_share';
                const watchChanges = isSheetRule && rule.content_options?.watch_sheet_changes !== false;
                const watchUntil = rule.content_options?.watch_until_time || '08:30';

                // Nếu đã gửi hôm nay rồi:
                // 1) Lịch đồng bộ Sheet: quét lại theo watch_interval_minutes đến watchUntil (mặc định 08:30)
                // 2) Lịch Chấm công / Doanh số Cơ sở: tự động quét lại mỗi 5 phút đến 22:00 và cập nhật trực tiếp
                //    trên tin nhắn đã gửi (editInPlace) khi có người check-in muộn, check-out, hoặc xin nghỉ đột xuất!
                if (alreadySentToday) {
                    if (watchChanges) {
                        const watchInterval = Math.max(1, Math.min(60, Number(rule.content_options?.watch_interval_minutes) || 5));
                        if (minuteNum % watchInterval === 0 && vn.timeStr > rule.send_time && vn.timeStr <= watchUntil) {
                            await executeRule(rule, { onlyIfChanged: true, force: false, checkAllCheckedOut: false });
                        }
                    } else if ((rule.report_type === 'attendance' || rule.report_type === 'branch_sales') && minuteNum % 5 === 0 && vn.hourNum < 22) {
                        await executeRule(rule, { onlyIfChanged: true, editInPlace: true, force: false, checkAllCheckedOut: false });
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

    /**
     * Quét lại toàn bộ dữ liệu mới nhất của tất cả nhóm & trường đã chọn cho 1 nick (hoặc toàn hệ thống),
     * hỗ trợ lọc theo danh mục: 'all' | 'attendance' | 'revenue' | 'sale' | 'marketing'.
     */
    async function refreshAllRules({ recipientTelegramId = null, category = 'all' } = {}) {
        const vn = getVnDateContext(now);
        const allRules = await listRules();
        const cat = String(category || 'all').toLowerCase();
        const targetRules = allRules.filter(r =>
            r.is_active
            && (!recipientTelegramId || String(r.recipient_telegram_id) === String(recipientTelegramId))
            && (cat === 'all' || classifyRuleCategory(r) === cat)
        );

        let sentCount = 0;
        const errors = [];
        for (const rule of targetRules) {
            try {
                await executeRule(rule, { manual: true, force: true });
                sentCount += 1;
            } catch (err) {
                errors.push(`${rule.source_group_name || rule.source_group_id}: ${err.message || 'Lỗi'}`);
            }
        }

        return {
            category: cat,
            total: targetRules.length,
            sentCount,
            errors,
            timeStr: vn.timeStr,
            displayDate: vn.displayDate
        };
    }

    async function getCategoryCountsForRecipient(recipientTelegramId) {
        const allRules = await listRules();
        const mine = allRules.filter(r => r.is_active && String(r.recipient_telegram_id) === String(recipientTelegramId));
        const counts = { attendance: 0, revenue: 0, sale: 0, marketing: 0, total: mine.length };
        for (const r of mine) {
            const c = classifyRuleCategory(r);
            if (counts[c] !== undefined) counts[c] += 1;
        }
        return counts;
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
        refreshAllRules,
        getCategoryCountsForRecipient,
        runDueRulesTick
    };
}
