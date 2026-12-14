/**
 * SQL của đơn nghỉ đột xuất tự động chấp nhận (`tk_leave_requests`) và các hiệu
 * ứng kèm theo trên `tk_schedules`/`tk_penalties`/`tk_attendance_daily_status`.
 *
 * Mọi hàm nhận `client` của transaction đang mở — quy trình duyệt/từ chối đơn
 * phải chạy trong một transaction để không lệch nửa chừng. Tham số dùng đúng
 * tên cột snake_case vì phần lớn lời gọi truyền thẳng bản ghi đọc từ
 * `tk_leave_requests` (đã ở dạng snake_case), tránh phải đổi tên qua lại.
 */

import { toDateKey } from '../../domain/leave-request-rules.js';

// Team Page chỉ nhận dữ liệu điều phối chia số của văn phòng đã liên kết.
export async function getTeamPageLateEvent(client, requestId) {
    const { rows } = await client.query(`
        SELECT r.id, r.status, r.late_minutes, to_char(r.date, 'DD/MM/YYYY') AS work_date,
               e.full_name, trim(office.group_name) AS office, page.telegram_group_id AS target
        FROM tk_leave_requests r
        JOIN employees e ON e.id = r.user_id AND e.is_active
        JOIN telegram_groups office ON office.id = r.group_id
            AND office.telegram_group_id = e.telegram_group_id
            AND office.is_active AND NOT office.is_deleted AND office.bot_role = 'timekeep'
        JOIN telegram_groups tele ON tele.group_name = '00. BC TELESALE'
            AND tele.is_active AND NOT tele.is_deleted AND tele.bot_role = 'telesale'
        JOIN telesale_form_configs f ON f.telegram_group_id = tele.telegram_group_id
        JOIN telegram_groups page ON page.telegram_group_id = f.schedule_settings->>'lead_share_target_group_id'
            AND upper(trim(page.group_name)) = 'TEAM PAGE' AND page.is_active AND NOT page.is_deleted
        WHERE r.id = $1 AND r.request_type = 'LATE'
          AND r.date >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
          AND lower(trim(office.group_name)) IN ('00. check in vp nam đồng', '00. check in vp nguyễn khang')
          AND lower(trim(e.role)) = 'telesale'`, [requestId]);
    if (rows.length > 1) throw Error('Ambiguous Team Page');
    return rows[0];
}

export async function dispatchTeamPageLate(pool, requestId, send) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['team-page-late:' + requestId]);
        const event = await getTeamPageLateEvent(client, requestId);
        let sent = false;
        if (event) {
            const key = 'team-page-late:' + event.target + ':' + requestId;
            const active = event.status === 'APPROVED';
            const change = active
                ? await client.query('INSERT INTO telesale_cron_dedup(dedup_key) VALUES ($1) ON CONFLICT DO NOTHING RETURNING dedup_key', [key])
                : await client.query('DELETE FROM telesale_cron_dedup WHERE dedup_key=$1 RETURNING dedup_key', [key]);
            if (change.rowCount === 1) {
                await send(event);
                sent = true;
            }
        }
        await client.query('COMMIT');
        return sent;
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

export function createLeaveRequestRepository() {
    async function restoreSchedule(client, { group_id, user_id, appliedShift }, snapshot, dateKey) {
        if (!snapshot?.existed) {
            await client.query(
                `DELETE FROM tk_schedules
                 WHERE user_id = $1 AND date = $2
                   AND group_id = $3 AND shift_type = $4 AND is_locked = TRUE`,
                [user_id, dateKey, group_id, appliedShift]
            );
            return;
        }

        await client.query(
            `INSERT INTO tk_schedules
                (group_id, user_id, date, shift_type, is_locked, proof_url, updated_by, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
             ON CONFLICT (user_id, date) DO UPDATE SET
                group_id = EXCLUDED.group_id,
                shift_type = EXCLUDED.shift_type,
                is_locked = EXCLUDED.is_locked,
                proof_url = EXCLUDED.proof_url,
                updated_by = EXCLUDED.updated_by,
                updated_at = NOW()`,
            [
                snapshot.groupId || group_id,
                user_id,
                dateKey,
                snapshot.shiftType,
                Boolean(snapshot.isLocked),
                snapshot.proofUrl || null,
                snapshot.updatedBy || null
            ]
        );
    }

    async function applyScheduleEffect(client, { group_id, user_id, dateKey, shiftType, updatedBy }) {
        await client.query(
            `INSERT INTO tk_schedules
                (group_id, user_id, date, shift_type, is_locked, updated_by, updated_at)
             VALUES ($1, $2, $3, $4, TRUE, $5, NOW())
             ON CONFLICT (user_id, date) DO UPDATE SET
                group_id = EXCLUDED.group_id,
                shift_type = EXCLUDED.shift_type,
                is_locked = TRUE,
                updated_by = EXCLUDED.updated_by,
                updated_at = NOW()`,
            [group_id, user_id, dateKey, shiftType, updatedBy]
        );
    }

    async function removePenaltiesCreatedByAcceptedLeave(client, { group_id, user_id, date }) {
        const result = await client.query(
            `DELETE FROM tk_penalties
             WHERE group_id = $1 AND user_id = $2 AND date = $3
               AND violation_type IN ('SUDDEN_LEAVE', 'CONSECUTIVE_LEAVE')
             RETURNING id, violation_type, amount`,
            [group_id, user_id, date]
        );
        return result.rows;
    }

    async function restoreLatePenaltyAfterRejection(client, { group_id, user_id, date }, discountSuffix) {
        const result = await client.query(
            `UPDATE tk_penalties
             SET amount = amount * 2,
                 reason = REPLACE(reason, $4, '')
             WHERE group_id = $1 AND user_id = $2 AND date = $3
               AND violation_type = 'LATE'
               AND amount > 0
               AND reason LIKE '%' || $4 || '%'
             RETURNING id, amount, reason`,
            [group_id, user_id, date, discountSuffix]
        );
        return result.rows;
    }

    /**
     * Phạt đi muộn của đúng ngày đó, nếu cron đã chốt trước khi đơn LATE được
     * tạo (nhân viên báo sau khi đã chấm công/đã bị tính phạt).
     */
    async function findLatePenaltyForDate(client, { group_id, user_id, date }) {
        const result = await client.query(
            `SELECT id, amount, late_minutes, reason FROM tk_penalties
             WHERE group_id = $1 AND user_id = $2 AND date = $3 AND violation_type = 'LATE'
             LIMIT 1`,
            [group_id, user_id, date]
        );
        return result.rows[0] || null;
    }

    /** Hồi tố mức phạt đã chốt khi đơn báo muộn đến muộn hơn (sau khi đã chấm công). */
    async function adjustLatePenaltyForLateAnnouncement(client, penaltyId, { amount, reason }) {
        const result = await client.query(
            `UPDATE tk_penalties SET amount = $1, reason = $2 WHERE id = $3 RETURNING id, amount, reason`,
            [amount, reason, penaltyId]
        );
        return result.rows[0] || null;
    }

    async function deleteOnLeaveStatus(client, { group_id, user_id, date }) {
        await client.query(`DELETE FROM tk_attendance_daily_status WHERE group_id = $1 AND user_id = $2 AND date = $3 AND result = 'ON_LEAVE'`, [group_id, user_id, date]);
    }

    async function deleteUnauthorizedAbsentPenalty(client, { group_id, user_id, date }) {
        await client.query(`DELETE FROM tk_penalties WHERE group_id = $1 AND user_id = $2 AND date = $3 AND violation_type = 'UNAUTHORIZED_ABSENT'`, [group_id, user_id, date]);
    }

    async function upsertAttendanceStatusOnLeave(client, { group_id, user_id, date }) {
        await client.query(
            `INSERT INTO tk_attendance_daily_status
                (group_id, user_id, date, result, finalized_at, updated_at)
             VALUES ($1, $2, $3, 'ON_LEAVE', NOW(), NOW())
             ON CONFLICT (group_id, user_id, date) DO UPDATE SET
                result = 'ON_LEAVE', finalized_at = NOW(), updated_at = NOW()`,
            [group_id, user_id, date]
        );
    }

    /** Bỏ cảnh báo ca sáng để nhân sự vẫn được chấm công cho ca chiều — dùng khi duyệt nghỉ nửa ngày sáng. */
    async function clearMorningLateWarning(client, { group_id, user_id, date }) {
        await client.query(`DELETE FROM tk_attendance_daily_status WHERE group_id = $1 AND user_id = $2 AND date = $3 AND result = 'LATE_NOTIFIED' AND finalized_at IS NULL`, [group_id, user_id, date]);
    }

    async function lockPreviousRequest(client, { group_id, user_id, date }) {
        const result = await client.query(
            `SELECT * FROM tk_leave_requests
             WHERE group_id = $1 AND user_id = $2 AND date = $3
               AND status IN ('PENDING', 'APPROVED', 'REJECTED')
             ORDER BY created_at DESC
             FOR UPDATE`,
            [group_id, user_id, date]
        );
        return result.rows[0] || null;
    }

    async function cancelPreviousRequests(client, { group_id, user_id, date }) {
        await client.query(`UPDATE tk_leave_requests SET status = 'CANCELLED' WHERE group_id = $1 AND user_id = $2 AND date = $3 AND status IN ('PENDING', 'APPROVED', 'REJECTED')`, [group_id, user_id, date]);
    }

    async function lockCurrentSchedule(client, { user_id, date }) {
        const result = await client.query(
            `SELECT group_id, shift_type, is_locked, proof_url, updated_by
             FROM tk_schedules
             WHERE user_id = $1 AND date = $2
             FOR UPDATE`,
            [user_id, date]
        );
        return result.rows[0] || null;
    }

    async function insertAutoAcceptedRequest(client, {
        group_id, user_id, requestType, lateMinutes, date, reason, proofUrl, approvedBy, previousSchedule
    }) {
        const result = await client.query(
            `INSERT INTO tk_leave_requests
                (group_id, user_id, request_type, late_minutes, date, reason, proof_url,
                 status, approved_by, auto_accepted, effective_applied_at, previous_schedule)
             VALUES ($1, $2, $3, $4, $5, $6, $7,
                     'APPROVED', $8, TRUE, NOW(), $9::jsonb)
             RETURNING *`,
            [group_id, user_id, requestType, lateMinutes, date, reason, proofUrl, approvedBy, JSON.stringify(previousSchedule)]
        );
        return result.rows[0];
    }

    async function lockRequestById(client, requestId) {
        const result = await client.query('SELECT * FROM tk_leave_requests WHERE id = $1 FOR UPDATE', [requestId]);
        return result.rows[0] || null;
    }

    async function markRequestRejected(client, requestId, rejectedBy) {
        await client.query(
            `UPDATE tk_leave_requests
             SET status = 'REJECTED', approved_by = $2, rejected_at = NOW()
             WHERE id = $1`,
            [requestId, rejectedBy]
        );
    }

    /* ---------- Duyệt/từ chối đơn qua nút Telegram ---------- */

    async function findForApproval(pool, requestId) {
        const result = await pool.query(
            `SELECT r.*, u.full_name, u.role, u.telegram_id as user_telegram_id, g.telegram_group_id
             FROM tk_leave_requests r
             JOIN employees u ON r.user_id = u.id
             JOIN telegram_groups g ON r.group_id = g.id
             WHERE r.id = $1`,
            [requestId]
        );
        return result.rows[0] || null;
    }

    async function findEmployeeFullNameByTelegramId(pool, telegramId) {
        const result = await pool.query('SELECT full_name FROM employees WHERE telegram_id = $1 LIMIT 1', [telegramId]);
        return result.rows[0]?.full_name || null;
    }

    /** Đơn PENDING cũ (chưa tự động chấp nhận) — luồng duyệt/từ chối kiểu cũ. */
    async function updateLegacyRequestStatus(pool, requestId, status, adminName) {
        await pool.query(
            'UPDATE tk_leave_requests SET status = $1, approved_by = $2 WHERE id = $3',
            [status, adminName, requestId]
        );
    }

    /** Ghi ca khi đơn PENDING cũ (FULL/HALF day) được duyệt — is_locked luôn TRUE, khác upsertScheduleDay dùng cho Mini App. */
    async function upsertApprovedShift(pool, { groupId, userId, date, shiftType }) {
        await pool.query(
            `INSERT INTO tk_schedules (group_id, user_id, date, shift_type, is_locked)
             VALUES ($1, $2, $3, $4, true)
             ON CONFLICT (user_id, date)
             DO UPDATE SET shift_type = $4, is_locked = true`,
            [groupId, userId, date, shiftType]
        );
    }

    async function creditClientMeetingCheckin(client, { group_id, user_id, date, credit, admin_note }) {
        const dateKey = toDateKey(date);
        const checkInTime = `${dateKey} 08:30:00+07`;

        await client.query(
            `INSERT INTO tk_check_ins (group_id, user_id, date, check_in_time, video_file_id, status, work_credit, checkin_penalty_amount, admin_note)
             VALUES ($1, $2, $3, $4, 'CLIENT_MEETING', 'APPROVED', $5, 0, $6)
             ON CONFLICT (user_id, date) DO UPDATE SET
                check_in_time = COALESCE(tk_check_ins.check_in_time, EXCLUDED.check_in_time),
                video_file_id = COALESCE(tk_check_ins.video_file_id, EXCLUDED.video_file_id),
                status = 'APPROVED',
                work_credit = EXCLUDED.work_credit,
                checkin_penalty_amount = 0,
                admin_note = EXCLUDED.admin_note`,
            [group_id, user_id, dateKey, checkInTime, credit, admin_note]
        );

        await client.query(
            `INSERT INTO tk_attendance_daily_status (group_id, user_id, date, result, finalized_at, updated_at)
             VALUES ($1, $2, $3, 'ON_TIME', NOW(), NOW())
             ON CONFLICT (group_id, user_id, date) DO UPDATE SET
                result = 'ON_TIME',
                finalized_at = COALESCE(tk_attendance_daily_status.finalized_at, NOW()),
                updated_at = NOW()`,
            [group_id, user_id, dateKey]
        );
    }

    async function countApprovedLateRequestsInMonth(client, { userId, startDate, endDate }) {
        const result = await client.query(
            `SELECT COUNT(*)::int AS count FROM tk_leave_requests
             WHERE user_id = $1 AND request_type = 'LATE' AND status = 'APPROVED'
               AND date >= $2 AND date <= $3`,
            [userId, startDate, endDate]
        );
        return Number(result.rows[0]?.count) || 0;
    }

    async function insertAutoRejectedLateRequest(client, { groupId, userId, lateMinutes, date, reason, proofUrl, rejectedReason }) {
        const result = await client.query(
            `INSERT INTO tk_leave_requests
                (group_id, user_id, request_type, late_minutes, date, reason, proof_url,
                 status, approved_by, auto_accepted, effective_applied_at, rejected_at)
             VALUES ($1, $2, 'LATE', $3, $4, $5, $6, 'REJECTED', $7, FALSE, NOW(), NOW())
             RETURNING *`,
            [groupId, userId, lateMinutes, date, reason, proofUrl, rejectedReason]
        );
        return result.rows[0];
    }

    return {
        restoreSchedule, applyScheduleEffect, removePenaltiesCreatedByAcceptedLeave,
        restoreLatePenaltyAfterRejection, findLatePenaltyForDate, adjustLatePenaltyForLateAnnouncement,
        deleteOnLeaveStatus, deleteUnauthorizedAbsentPenalty, upsertAttendanceStatusOnLeave,
        clearMorningLateWarning, lockPreviousRequest, cancelPreviousRequests, lockCurrentSchedule,
        insertAutoAcceptedRequest, lockRequestById, markRequestRejected, findForApproval,
        findEmployeeFullNameByTelegramId, updateLegacyRequestStatus, upsertApprovedShift,
        creditClientMeetingCheckin, countApprovedLateRequestsInMonth, insertAutoRejectedLateRequest
    };
}
