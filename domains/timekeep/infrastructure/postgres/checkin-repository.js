/**
 * SQL của lượt điểm danh video và check-out (`tk_check_ins`).
 */
import { sameTelegramEmployeeSql } from './sibling-employee-sql.js';

export function createCheckinRepository({ pool }) {
    async function insertCheckIn({
        groupId, userId, date, checkInTime, videoUrl, workCredit = 1.0, checkinPenaltyAmount = 0,
        latitude = null, longitude = null, googleMapsUrl = null
    }) {
        await pool.query(
            `INSERT INTO tk_check_ins (group_id, user_id, date, check_in_time, video_file_id, status, work_credit, checkin_penalty_amount, checkin_latitude, checkin_longitude, checkin_google_maps_url)
             VALUES ($1, $2, $3, $4, $5, 'APPROVED', $6, $7, $8, $9, $10)
             ON CONFLICT (user_id, date) DO UPDATE SET
                group_id = EXCLUDED.group_id, check_in_time = EXCLUDED.check_in_time, video_file_id = EXCLUDED.video_file_id,
                work_credit = EXCLUDED.work_credit, checkin_penalty_amount = EXCLUDED.checkin_penalty_amount,
                checkin_latitude = COALESCE(EXCLUDED.checkin_latitude, tk_check_ins.checkin_latitude),
                checkin_longitude = COALESCE(EXCLUDED.checkin_longitude, tk_check_ins.checkin_longitude),
                checkin_google_maps_url = COALESCE(EXCLUDED.checkin_google_maps_url, tk_check_ins.checkin_google_maps_url)`,
            [groupId, userId, date, checkInTime, videoUrl, workCredit, checkinPenaltyAmount, latitude, longitude, googleMapsUrl]
        );
        const attendanceResult = checkinPenaltyAmount > 0 ? 'LATE' : 'ON_TIME';
        await pool.query(
            `INSERT INTO tk_attendance_daily_status (group_id, user_id, date, result, finalized_at, updated_at)
             SELECT target_group_id, $2, $3, $4, NOW(), NOW()
             FROM (
                 SELECT $1::uuid AS target_group_id
                 UNION
                 SELECT group_id AS target_group_id
                 FROM employees
                 WHERE id = $2 AND group_id IS NOT NULL
             ) g
             ON CONFLICT (group_id, user_id, date) DO UPDATE SET
                result = $4,
                finalized_at = COALESCE(tk_attendance_daily_status.finalized_at, NOW()),
                updated_at = NOW()`,
            [groupId, userId, date, attendanceResult]
        );
        await pool.query(
            `UPDATE tk_attendance_daily_status ds
             SET result = NULL,
                 finalized_at = NOW(),
                 updated_at = NOW()
             FROM employees e1, employees e2
             WHERE e1.id = $1
               AND e2.id <> $1
               AND ${sameTelegramEmployeeSql('e1', 'e2')}
               AND ds.user_id = e2.id
               AND ds.date = $2
               AND ds.result = 'LATE_NOTIFIED'
               AND ds.finalized_at IS NULL`,
            [userId, date]
        );
    }


    async function recordCheckOut({
        groupId = null, userId, date, checkoutTime, mediaFileId = null, checkoutStatus = 'HOAN_THANH', penaltyAmount = 0,
        latitude = null, longitude = null, googleMapsUrl = null
    }) {
        const result = await pool.query(
            `INSERT INTO tk_check_ins (
                 group_id, user_id, date, checkout_time, checkout_media_file_id, checkout_status, checkout_penalty_amount, status,
                 checkout_latitude, checkout_longitude, checkout_google_maps_url
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'APPROVED', $8, $9, $10)
             ON CONFLICT (user_id, date) DO UPDATE SET
                 group_id = COALESCE(tk_check_ins.group_id, EXCLUDED.group_id),
                 checkout_time = EXCLUDED.checkout_time,
                 checkout_media_file_id = COALESCE(EXCLUDED.checkout_media_file_id, tk_check_ins.checkout_media_file_id),
                 checkout_status = EXCLUDED.checkout_status,
                 checkout_penalty_amount = EXCLUDED.checkout_penalty_amount,
                 checkout_latitude = COALESCE(EXCLUDED.checkout_latitude, tk_check_ins.checkout_latitude),
                 checkout_longitude = COALESCE(EXCLUDED.checkout_longitude, tk_check_ins.checkout_longitude),
                 checkout_google_maps_url = COALESCE(EXCLUDED.checkout_google_maps_url, tk_check_ins.checkout_google_maps_url)
             RETURNING id, group_id, user_id, check_in_time, checkout_time, work_credit`,
            [groupId || null, userId, date, checkoutTime, mediaFileId, checkoutStatus, penaltyAmount, latitude, longitude, googleMapsUrl]
        );
        return result.rows[0] || null;
    }

    async function findCheckInOfDay(userIdOrFilter, maybeDate) {
        let userId = userIdOrFilter;
        let date = maybeDate;
        if (userIdOrFilter && typeof userIdOrFilter === 'object') {
            userId = userIdOrFilter.userId;
            date = userIdOrFilter.date;
        }
        const result = await pool.query(
            `SELECT c.*
             FROM tk_check_ins c
             LEFT JOIN employees ce ON ce.id = c.user_id
             LEFT JOIN employees te ON te.id = $1
             WHERE c.date = $2
               AND (c.user_id = $1 OR (te.id IS NOT NULL AND ce.id IS NOT NULL AND ${sameTelegramEmployeeSql('te', 'ce')}))
             ORDER BY CASE WHEN c.user_id = $1 THEN 0 ELSE 1 END ASC,
                      c.check_in_time ASC
             LIMIT 1`,
            [userId, date]
        );
        return result.rows[0] || null;
    }

    async function findGroupPolicy(telegramGroupId) {
        const result = await pool.query(
            `SELECT g.id AS group_id,
                    g.bot_role,
                    COALESCE(gs.attendance_policy, 'CLINIC') AS attendance_policy,
                    COALESCE(gs.checkout_min_time::text, '18:30:00') AS checkout_min_time,
                    COALESCE(gs.checkout_deadline::text, '23:59:00') AS checkout_deadline,
                    COALESCE(gs.marketing_checkin_deadline::text, '08:30:00') AS marketing_checkin_deadline,
                    COALESCE(gs.marketing_late_cutoff::text, '09:30:00') AS marketing_late_cutoff,
                    gs.marketing_sunday_checkin_deadline::text AS marketing_sunday_checkin_deadline,
                    gs.marketing_sunday_late_cutoff::text AS marketing_sunday_late_cutoff,
                    COALESCE(gs.marketing_checkin_penalty, 50000) AS marketing_checkin_penalty,
                    COALESCE(gs.marketing_checkout_penalty, 20000) AS marketing_checkout_penalty,
                    COALESCE(gs.effective_start_date::text, '2026-09-29') AS effective_start_date
             FROM telegram_groups g
             LEFT JOIN group_settings gs ON g.telegram_group_id = gs.telegram_group_id
             WHERE g.telegram_group_id = $1 OR g.id::text = $1
             LIMIT 1`,
            [String(telegramGroupId)]
        );
        return result.rows[0] || {
            attendance_policy: 'CLINIC',
            checkout_min_time: '18:30:00',
            checkout_deadline: '23:59:00',
            marketing_checkin_deadline: '08:30:00',
            marketing_late_cutoff: '09:30:00',
            marketing_sunday_checkin_deadline: null,
            marketing_sunday_late_cutoff: null,
            marketing_checkin_penalty: 50000,
            marketing_checkout_penalty: 20000,
            effective_start_date: '2026-09-29'
        };
    }

    async function findMarketingUncheckedOut({ date }) {
        const result = await pool.query(
            `SELECT c.id, c.group_id, c.user_id, c.date::text, c.check_in_time,
                    u.full_name, g.telegram_group_id,
                    COALESCE(gs.marketing_checkout_penalty, 20000) AS marketing_checkout_penalty
             FROM tk_check_ins c
             JOIN employees u ON c.user_id = u.id
             JOIN telegram_groups g ON c.group_id = g.id
             JOIN group_settings gs ON g.telegram_group_id = gs.telegram_group_id
             WHERE c.date = $1
               AND gs.attendance_policy = 'MARKETING'
               AND c.checkout_time IS NULL
               AND COALESCE(c.checkout_status, '') != 'QUEN_CHECKOUT'
               AND COALESCE(u.is_active, true) = true
               AND c.date >= COALESCE(gs.effective_start_date, '2026-09-29'::date)
               AND NOT EXISTS (
                   SELECT 1 FROM tk_leave_requests lr
                   LEFT JOIN employees le ON le.id = lr.user_id
                   WHERE lr.date = $1
                     AND (lr.user_id = u.id OR (le.id IS NOT NULL AND ${sameTelegramEmployeeSql('u', 'le')}))
                     AND lr.status IN ('PENDING', 'APPROVED')
                     AND lr.request_type IN ('FULL_DAY', 'HALF_DAY_PM', 'HALF_DAY_AM')
               )
               AND NOT EXISTS (
                   SELECT 1 FROM tk_schedules s
                   LEFT JOIN employees se ON se.id = s.user_id
                   WHERE s.date = $1
                     AND (s.user_id = u.id OR (se.id IS NOT NULL AND ${sameTelegramEmployeeSql('u', 'se')}))
                     AND s.shift_type = 'OFF'
               )
             ORDER BY u.full_name ASC`,
            [date]
        );
        return result.rows;
    }

    async function markMissedCheckout({ checkinId, penaltyAmount = 20000 }) {
        await pool.query(
            `UPDATE tk_check_ins
             SET checkout_status = 'QUEN_CHECKOUT',
                 checkout_penalty_amount = $2
             WHERE id = $1`,
            [checkinId, penaltyAmount]
        );
    }

    async function insertCheckoutPenalty({ groupId, userId, date, amount = 20000, reason }) {
        await pool.query(
            `INSERT INTO tk_penalties (group_id, user_id, date, violation_type, amount, reason, is_paid)
             VALUES ($1, $2, $3, 'MISSED_CHECKOUT', $4, $5, false)
             ON CONFLICT DO NOTHING`,
            [groupId, userId, date, amount, reason]
        );
    }

    async function clearCheckoutPenalty({ userId, date }) {
        await pool.query(
            `DELETE FROM tk_penalties
             WHERE user_id = $1 AND date = $2 AND violation_type = 'MISSED_CHECKOUT'`,
            [userId, date]
        );
    }

    async function insertLatePenalty({ groupId, userId, date, lateMinutes, amount, reason }) {
        await pool.query(
            `INSERT INTO tk_penalties (group_id, user_id, date, violation_type, late_minutes, amount, reason, is_paid)
             VALUES ($1, $2, $3, 'LATE', $4, $5, $6, false)
             ON CONFLICT DO NOTHING`,
            [groupId, userId, date, lateMinutes, amount, reason]
        );
    }

    async function findUserScheduleOfDay(userId, date) {
        const result = await pool.query(
            `SELECT s.shift_type
             FROM tk_schedules s
             LEFT JOIN employees se ON se.id = s.user_id
             LEFT JOIN employees te ON te.id = $1
             WHERE s.date = $2
               AND (s.user_id = $1 OR (te.id IS NOT NULL AND se.id IS NOT NULL AND ${sameTelegramEmployeeSql('te', 'se')}))
             ORDER BY CASE WHEN s.user_id = $1 THEN 0 ELSE 1 END ASC,
                      CASE WHEN s.shift_type <> 'OFF' THEN 0 ELSE 1 END ASC,
                      COALESCE(se.is_active, true) DESC,
                      COALESCE(s.updated_at, s.created_at) DESC
             LIMIT 1`,
            [userId, date]
        );
        return result.rows[0] || null;
    }

    async function findApprovedLateLeaveRequest(userId, date) {
        const result = await pool.query(
            `SELECT lr.id, lr.late_minutes, lr.reason
             FROM tk_leave_requests lr
             LEFT JOIN employees le ON le.id = lr.user_id
             LEFT JOIN employees te ON te.id = $1
             WHERE lr.date = $2
               AND lr.request_type = 'LATE'
               AND lr.status = 'APPROVED'
               AND (lr.user_id = $1 OR (te.id IS NOT NULL AND le.id IS NOT NULL AND ${sameTelegramEmployeeSql('te', 'le')}))
             ORDER BY CASE WHEN lr.user_id = $1 THEN 0 ELSE 1 END ASC,
                      lr.created_at DESC
             LIMIT 1`,
            [userId, date]
        );
        return result.rows[0] || null;
    }

    async function getMonthlyAttendancePenaltyStats({ userId, groupId, date }) {
        if (!userId) return { lateCount: 0, penaltyCount: 0, totalPenaltyAmount: 0 };
        try {
            const queryParams = [userId, date];
            let groupFilter = '';
            if (groupId) {
                queryParams.push(groupId);
                groupFilter = `AND (group_id = $${queryParams.length} OR group_id IS NULL)`;
            }

            const result = await pool.query(
                `SELECT 
                    COUNT(*)::int AS penalty_count,
                    COALESCE(SUM(amount), 0)::int AS total_penalty_amount,
                    COUNT(CASE WHEN violation_type = 'LATE' THEN 1 END)::int AS late_count
                 FROM tk_penalties
                 WHERE user_id = $1
                   AND date >= date_trunc('month', $2::date)
                   AND date <= $2::date
                   ${groupFilter}`,
                queryParams
            );
            const row = result.rows[0] || {};
            return {
                penaltyCount: Number(row.penalty_count || 0),
                totalPenaltyAmount: Number(row.total_penalty_amount || 0),
                lateCount: Number(row.late_count || 0)
            };
        } catch (err) {
            console.error('[getMonthlyAttendancePenaltyStats Error]:', err?.message || err);
            return { lateCount: 0, penaltyCount: 0, totalPenaltyAmount: 0 };
        }
    }

    return {
        insertCheckIn,
        recordCheckOut,
        findCheckInOfDay,
        findGroupPolicy,
        findMarketingUncheckedOut,
        markMissedCheckout,
        insertCheckoutPenalty,
        clearCheckoutPenalty,
        insertLatePenalty,
        findUserScheduleOfDay,
        findApprovedLateLeaveRequest,
        getMonthlyAttendancePenaltyStats
    };
}


