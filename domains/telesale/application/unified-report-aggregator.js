/**
 * TẦNG TỔNG HỢP TRUNG TÂM (Single Source of Truth)
 * Liên kết đồng nhất dữ liệu giữa:
 * - PostgreSQL (báo cáo ngày từ Telegram, chấm công, phạt)
 * - Google Sheets / Excel (BC Tele T{M}/{YY}, Thông báo chia số, lịch chia ca)
 * - Đầu ra Telegram (Ảnh PNG, DM Trợ Lí Cá Nhân, Thông báo nhóm)
 */

import { prepareConsolidatedTeamData } from '../domain/telesale-messages.js';
import { getBranchPhoneCounts } from '../../branch-report/infrastructure/postgres/branch-report-repository.js';

const DEFAULT_LEAD_SHARE_SHEET_ID = '1kb3wyvfLGyU7AScGAvMRiSMZq8pvWVSkPNJJhdj9VHs';

function round1(v) {
    return Math.round((Number(v) || 0) * 10) / 10;
}

export function getVnDateContext(nowFn = () => new Date(), overrideDateStr = null) {
    const currentDate = nowFn();
    const vnDateObj = new Date(currentDate.getTime() + 7 * 3600 * 1000);
    const dateStr = (overrideDateStr && /^\d{4}-\d{2}-\d{2}$/.test(overrideDateStr))
        ? overrideDateStr
        : vnDateObj.toISOString().split('T')[0];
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
        hourNum: Number(hours),
        minuteNum: Number(minutes)
    };
}

export function createUnifiedReportAggregator({
    pool,
    telesaleRepository,
    leadShareReader = null,
    now = () => new Date()
}) {
    /**
     * 1. Snapshot chuẩn cho Báo cáo Toàn Team Telesale (Hôm nay + Cả tháng đồng bộ Sheet + Chấm công).
     */
    async function getTelesaleTeamSnapshot({
        telegramGroupId,
        dateStr = null,
        includeToday = true,
        includeMonth = true
    }) {
        const vn = getVnDateContext(now, dateStr);
        const groupId = String(telegramGroupId);

        const [summaryRes, monthlyReports, mappings] = await Promise.all([
            includeToday && typeof telesaleRepository?.getDailyGroupSummary === 'function'
                ? telesaleRepository.getDailyGroupSummary(groupId, vn.dateStr, null)
                : Promise.resolve({ reports: [] }),
            includeMonth && typeof telesaleRepository?.getMonthlyEmployeeSummary === 'function'
                ? telesaleRepository.getMonthlyEmployeeSummary({
                    telegramGroupId: groupId,
                    fromDate: vn.fromDate,
                    toDate: vn.dateStr
                })
                : Promise.resolve([]),
            typeof telesaleRepository?.getTelesaleMappings === 'function'
                ? telesaleRepository.getTelesaleMappings(groupId, vn.dateStr)
                : Promise.resolve([])
        ]);

        const todayReports = summaryRes?.reports || [];
        const teamData = prepareConsolidatedTeamData({
            todayReports: includeToday ? todayReports : [],
            monthlyReports: includeMonth ? monthlyReports : []
        });

        const workingToday = mappings.filter(m =>
            m.attendance?.workedToday && !m.attendance?.isOff && !m.attendance?.isOnLeave
        );
        const allCheckedOut = workingToday.length > 0 && workingToday.every(m =>
            Boolean(m.attendance?.checkedOutToday || m.attendance?.checkOutTime)
        );
        const missingReporters = workingToday
            .filter(m => !m.hasReportedToday)
            .map(m => m.full_name || 'Nhân sự');
        const offOrLeaveNames = mappings
            .filter(m => m.attendance?.isOff || m.attendance?.isOnLeave)
            .map(m => m.full_name || 'Nhân sự');
        const sheetSynced = Array.isArray(monthlyReports) && monthlyReports.some(r => Boolean(r.sheet_synced));

        return {
            vn,
            todayReports,
            monthlyReports,
            teamData,
            mappings,
            workingToday,
            allCheckedOut,
            missingReporters,
            offOrLeaveNames,
            sheetSynced
        };
    }

    /**
     * 2. Snapshot chuẩn cho Báo cáo Doanh số Cơ sở (đọc JSONB form_values / computed_values).
     */
    async function getBranchSalesSnapshot({ telegramGroupId, dateStr = null }) {
        const vn = getVnDateContext(now, dateStr);
        const groupId = String(telegramGroupId);

        const monthKey = vn.dateStr.slice(0, 7);
        const [todayRes, monthRes, kpiRes, phones] = await Promise.all([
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
            ),
            pool.query(
                `SELECT COALESCE(e.full_name, k.staff_name, '') AS name,
                        COALESCE(k.monthly_kpi_target, 0)::numeric AS kpi_target
                 FROM branch_employee_kpis k
                 LEFT JOIN employees e ON k.telegram_id = e.telegram_id
                 WHERE k.telegram_group_id = $1 AND k.month_key = $2`,
                [groupId, monthKey]
            ).catch(() => ({ rows: [] })),
            getBranchPhoneCounts(pool, groupId, vn.dateStr, vn.dateStr)
        ]);

        const kpiByName = new Map();
        for (const row of kpiRes.rows) {
            const key = String(row.name || '').trim().toLowerCase();
            if (key && Number(row.kpi_target) > 0) kpiByName.set(key, Number(row.kpi_target));
        }

        const summarize = (rows, includeKpi = false) => {
            const counts = includeKpi ? phones?.month : phones?.range;
            const newC = counts?.newC ?? round1(rows.reduce((s, r) => s + Number(r.new_c || 0), 0));
            const oldC = counts?.oldC ?? round1(rows.reduce((s, r) => s + Number(r.old_c || 0), 0));
            const newRev = rows.reduce((s, r) => s + Number(r.new_rev || 0), 0);
            const oldRev = rows.reduce((s, r) => s + Number(r.old_rev || 0), 0);
            const totalRev = rows.reduce((s, r) => s + Number(r.tot_rev || 0), 0);
            const tbbNew = newC > 0 ? Math.round(newRev / newC) : 0;
            const tbbOld = oldC > 0 ? Math.round(oldRev / oldC) : 0;
            const newPct = totalRev > 0 ? Math.round((newRev / totalRev) * 100) : 0;
            const oldPct = totalRev > 0 ? (100 - newPct) : 0;
            return {
                rows: rows.map(r => {
                    const rNewC = round1(r.new_c);
                    const rOldC = round1(r.old_c);
                    const rNewRev = Number(r.new_rev || 0);
                    const rOldRev = Number(r.old_rev || 0);
                    const rTotRev = Number(r.tot_rev || 0);
                    const kpiTarget = includeKpi ? (kpiByName.get(String(r.name || '').trim().toLowerCase()) || 0) : 0;
                    return {
                        name: r.name,
                        newC: rNewC,
                        oldC: rOldC,
                        totalC: round1(rNewC + rOldC),
                        newRev: rNewRev,
                        oldRev: rOldRev,
                        totRev: rTotRev,
                        tbbNew: rNewC > 0 ? Math.round(rNewRev / rNewC) : 0,
                        tbbOld: rOldC > 0 ? Math.round(rOldRev / rOldC) : 0,
                        kpiTarget,
                        kpiPct: kpiTarget > 0 ? Math.round((rTotRev / kpiTarget) * 100) : null
                    };
                }),
                newC,
                oldC,
                totalC: round1(newC + oldC),
                phoneCounts: counts,
                newRev,
                oldRev,
                totalRev,
                tbbNew,
                tbbOld,
                newPct,
                oldPct
            };
        };

        return {
            vn,
            today: summarize(todayRes.rows, false),
            month: summarize(monthRes.rows, true)
        };
    }

    /**
     * 3. Snapshot chuẩn cho Báo cáo Chấm công (chỉ tính nhân sự đang active trong nhóm).
     */
    async function getAttendanceSnapshot({ telegramGroupId, dateStr = null }) {
        const vn = getVnDateContext(now, dateStr);
        const groupId = String(telegramGroupId);

        const empsRes = await pool.query(
            `SELECT e.id, e.full_name,
                    TO_CHAR(MIN(ci.check_in_time) AT TIME ZONE 'Asia/Bangkok', 'HH24:MI') AS checkin_time,
                    TO_CHAR(MAX(ci.checkout_time) AT TIME ZONE 'Asia/Bangkok', 'HH24:MI') AS checkout_time,
                    MAX(s.shift_type) AS shift_type,
                    MAX(CASE WHEN UPPER(lr.status) IN ('APPROVED', 'PENDING') THEN lr.request_type END) AS leave_type,
                    BOOL_OR(UPPER(lr.status) IN ('APPROVED', 'PENDING')) AS on_leave
             FROM employees e
             JOIN telegram_groups g ON g.id = e.group_id
             LEFT JOIN tk_check_ins ci ON ci.user_id = e.id AND ci.date = $2::date
             LEFT JOIN tk_schedules s ON s.user_id = e.id AND s.date = $2::date
             LEFT JOIN tk_leave_requests lr ON lr.user_id = e.id AND lr.date = $2::date AND UPPER(lr.status) IN ('APPROVED', 'PENDING')
             WHERE g.telegram_group_id = $1
               AND e.is_active = TRUE
               AND COALESCE(e.is_exempt_checkin, FALSE) = FALSE
             GROUP BY e.id, e.full_name
             ORDER BY e.full_name ASC`,
            [groupId, vn.dateStr]
        );

        const worked = [];
        const missing = [];
        const offLeave = [];

        for (const row of empsRes.rows) {
            const isOff = String(row.shift_type || '').toUpperCase() === 'OFF';
            const leaveType = String(row.leave_type || '').toUpperCase();
            const isLateLeave = leaveType === 'LATE';
            const isFullOrHalfLeave = Boolean(row.on_leave) && !isLateLeave;

            if (isFullOrHalfLeave) {
                const leaveNote = leaveType === 'HALF_DAY_AM'
                    ? 'Nghỉ sáng'
                    : (leaveType === 'HALF_DAY_PM' ? 'Nghỉ chiều' : 'Nghỉ đột xuất / phép');
                const ciSuffix = row.checkin_time ? ` · đã check-in ${row.checkin_time}` : '';
                offLeave.push({ name: row.full_name, label: `${row.full_name} (${leaveNote}${ciSuffix})` });
            } else if (isOff && !row.checkin_time) {
                offLeave.push({ name: row.full_name, label: `${row.full_name} (OFF)` });
            } else if (row.checkin_time) {
                const lateNote = isLateLeave ? ' · xin đi muộn' : '';
                worked.push({
                    name: row.full_name,
                    checkinTime: row.checkin_time,
                    checkoutTime: row.checkout_time || null,
                    label: `${row.full_name} (${row.checkin_time}${row.checkout_time ? ` → ${row.checkout_time}` : ' · chưa checkout'}${lateNote})`
                });
            } else {
                const lateNote = isLateLeave ? ' (đã xin đi muộn)' : '';
                missing.push(`${row.full_name}${lateNote}`);
            }
        }

        return { vn, worked, missing, offLeave };
    }

    /**
     * 4. Snapshot chuẩn cho Cảnh báo Vi phạm Quy định & Cơ chế (tk_penalties + chưa nộp BC + giới hạn chia số).
     */
    async function getViolationsSnapshot({
        telegramGroupId,
        reportType = 'telesale_team',
        dateStr = null,
        workingToday = []
    }) {
        const vn = getVnDateContext(now, dateStr);
        const groupId = String(telegramGroupId);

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
               AND (e.id IS NULL OR e.is_active = TRUE)
               AND (
                   g.telegram_group_id = $1
                   OR p.user_id IN (
                       SELECT e2.id FROM employees e2
                       JOIN telegram_groups g2 ON g2.id = e2.group_id
                       WHERE g2.telegram_group_id = $1 AND e2.is_active = TRUE
                   )
               )
             ORDER BY p.created_at ASC`,
            [groupId, vn.dateStr]
        );

        const penalties = penRes.rows.map(r => ({
            name: r.name,
            violationType: r.violation_type,
            lateMinutes: Number(r.late_minutes || 0),
            amount: Number(r.amount || 0),
            reason: r.reason || ''
        }));

        const missingReporters = reportType === 'telesale_team'
            ? workingToday.filter(m => !m.hasReportedToday).map(m => m.full_name || 'Nhân sự')
            : [];

        let leadShareLimits = [];
        if (reportType === 'telesale_team' && leadShareReader) {
            try {
                const ls = await leadShareReader.readTodayLeadShare({
                    spreadsheetId: DEFAULT_LEAD_SHARE_SHEET_ID,
                    tabGid: 20261203,
                    tabName: 'Thông báo chia số',
                    displayDate: vn.displayDate
                });
                if (ls?.limitNotes && !ls.limitNotes.toLowerCase().includes('không có vi phạm')) {
                    leadShareLimits = String(ls.limitNotes)
                        .split(/\r?\n/)
                        .map(s => s.trim())
                        .filter(Boolean);
                }
            } catch (lsErr) {
                console.warn('[UnifiedAggregator] Không đọc được ghi chú chia số:', lsErr.message);
            }
        }

        return {
            vn,
            penalties,
            totalPenaltyAmount: penalties.reduce((s, p) => s + p.amount, 0),
            missingReporters,
            leadShareLimits
        };
    }

    return {
        getVnDateContext: (overrideDateStr = null) => getVnDateContext(now, overrideDateStr),
        getTelesaleTeamSnapshot,
        getBranchSalesSnapshot,
        getAttendanceSnapshot,
        getViolationsSnapshot
    };
}
