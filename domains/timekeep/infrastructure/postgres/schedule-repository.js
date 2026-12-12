/**
 * SQL của lịch trực (`tk_schedules`) và cờ mở/đóng đăng ký lịch tuần.
 */

export function createScheduleRepository({ pool }) {
    /** Người bấm nút cùng cờ đăng ký của nhóm — một truy vấn cho cả hai. */
    async function findCallerWithFlag(telegramId, chatId) {
        const result = await pool.query(
            `SELECT u.role, g.id AS group_id, g.schedule_registration_open
             FROM employees u
             JOIN telegram_groups g ON u.group_id = g.id
             WHERE u.telegram_id = $1 AND g.telegram_group_id = $2`,
            [telegramId, chatId]
        );
        return result.rows[0] || null;
    }

    async function setRegistrationOpen(groupId, isOpen) {
        await pool.query(
            'UPDATE telegram_groups SET schedule_registration_open = $1 WHERE id = $2',
            [isOpen, groupId]
        );
    }

    /* ---------- Quản trị lịch trực từ Web Admin ---------- */

    // `date::text` để Postgres không trả về Date của JS rồi bị lệch múi giờ khi
    // serialize sang JSON — Web Admin cần đúng chuỗi YYYY-MM-DD.
    const SCHEDULE_COLUMNS = `id, group_id, user_id, date::text AS date, shift_type,
        is_locked, created_at, proof_url, updated_by, updated_at`;

    async function updateShift(scheduleId, shiftType) {
        const result = await pool.query(
            `UPDATE tk_schedules
             SET shift_type = $1, updated_by = 'admin', updated_at = NOW()
             WHERE id = $2
             RETURNING ${SCHEDULE_COLUMNS}`,
            [shiftType, scheduleId]
        );
        return result.rows[0] || null;
    }

    async function findTelegramGroupIdOfSchedule(scheduleId) {
        const result = await pool.query(
            `SELECT tg.telegram_group_id
             FROM tk_schedules schedule
             JOIN telegram_groups tg ON tg.id = schedule.group_id
             WHERE schedule.id = $1`,
            [scheduleId]
        );
        return result.rows[0]?.telegram_group_id || null;
    }

    async function findTelegramGroupIdOfEmployee(userId) {
        const result = await pool.query(
            `SELECT tg.telegram_group_id
             FROM employees employee
             JOIN telegram_groups tg ON tg.id = employee.group_id
             WHERE employee.id = $1`,
            [userId]
        );
        return result.rows[0]?.telegram_group_id || null;
    }

    /** Nhóm của nhân sự, để ghi kèm vào lịch Admin tạo tay. */
    async function findGroupIdOfEmployee(userId) {
        const result = await pool.query(
            `SELECT tg.id AS group_id
             FROM employees u
             JOIN telegram_groups tg ON u.telegram_group_id = tg.telegram_group_id
             WHERE u.id = $1`,
            [userId]
        );
        return result.rows[0]?.group_id || null;
    }

    /** Một nhân sự chỉ có một ca mỗi ngày — trùng thì ghi đè, không tạo dòng thứ hai. */
    async function upsertSchedule({ groupId, userId, date, shiftType }) {
        const result = await pool.query(
            `INSERT INTO tk_schedules (group_id, user_id, date, shift_type, is_locked, updated_by, updated_at)
             VALUES ($1, $2, $3, $4, false, 'admin', NOW())
             ON CONFLICT (user_id, date)
             DO UPDATE SET shift_type = $4, updated_by = 'admin', updated_at = NOW()
             RETURNING ${SCHEDULE_COLUMNS}`,
            [groupId, userId, date, shiftType]
        );
        return result.rows[0];
    }

    async function deleteSchedule(scheduleId) {
        const result = await pool.query(
            `DELETE FROM tk_schedules WHERE id = $1 RETURNING ${SCHEDULE_COLUMNS}`,
            [scheduleId]
        );
        return result.rows[0] || null;
    }

    /* ---------- Mini App "Đăng ký lịch tuần" ---------- */

    async function findGroupByTelegramGroupId(telegramGroupId) {
        const result = await pool.query(
            'SELECT * FROM telegram_groups WHERE telegram_group_id = $1 LIMIT 1',
            [telegramGroupId]
        );
        return result.rows[0] || null;
    }

    async function findGroupRegistrationFlag(groupId) {
        const result = await pool.query(
            'SELECT schedule_registration_open FROM telegram_groups WHERE id = $1 LIMIT 1',
            [groupId]
        );
        return result.rows[0]?.schedule_registration_open ?? true;
    }

    async function findEmployeeById(id) {
        const result = await pool.query('SELECT * FROM employees WHERE id = $1', [id]);
        return result.rows[0] || null;
    }

    async function findSchedulesInRange(userId, fromDate, toDate) {
        const result = await pool.query(
            `SELECT date::text, shift_type, is_locked, proof_url, updated_by, updated_at
             FROM tk_schedules
             WHERE user_id = $1 AND date >= $2 AND date <= $3`,
            [userId, fromDate, toDate]
        );
        return result.rows;
    }

    async function findGroupSchedulesInRange(groupId, fromDate, toDate) {
        const result = await pool.query(
            `SELECT s.date::text, s.shift_type, u.id as user_id, u.full_name, u.role
             FROM tk_schedules s
             JOIN employees u ON s.user_id = u.id
             WHERE s.group_id = $1 AND s.date >= $2 AND s.date <= $3`,
            [groupId, fromDate, toDate]
        );
        return result.rows;
    }

    async function findGroupEmployees(groupId) {
        const result = await pool.query(
            'SELECT id, full_name, role, telegram_id FROM employees WHERE group_id = $1 ORDER BY full_name ASC',
            [groupId]
        );
        return result.rows;
    }

    async function isManager(telegramId) {
        const result = await pool.query(
            "SELECT 1 FROM employees WHERE telegram_id = $1 AND role IN ('Quản lý', 'Quản lý kho') LIMIT 1",
            [telegramId]
        );
        return result.rows.length > 0;
    }

    /** Ai khác đã đăng ký OFF hoặc có đơn nghỉ cùng ngày, cùng bộ phận/vai trò — mỗi bộ phận tối đa 1 người nghỉ/ngày. */
    async function findOffOverlap(groupId, date, role, excludeUserId) {
        const normalizedRole = String(role || '').trim();
        if (!normalizedRole) return null;

        const scheduleRes = await pool.query(
            `SELECT u.full_name, u.role, 'Lịch tuần OFF' AS source_label
             FROM tk_schedules s
             JOIN employees u ON s.user_id = u.id
             WHERE s.group_id = $1
               AND s.date = $2
               AND s.shift_type = 'OFF'
               AND LOWER(TRIM(COALESCE(u.role, ''))) = LOWER($3)
               AND u.id != $4
             LIMIT 1`,
            [groupId, date, normalizedRole, excludeUserId]
        );
        if (scheduleRes.rows[0]) return scheduleRes.rows[0];

        const leaveRes = await pool.query(
            `SELECT u.full_name, u.role,
                    CASE WHEN r.status = 'APPROVED' THEN 'Đơn nghỉ đã duyệt' ELSE 'Đơn nghỉ chờ duyệt' END AS source_label
             FROM tk_leave_requests r
             JOIN employees u ON r.user_id = u.id
             WHERE r.group_id = $1
               AND r.date = $2
               AND r.status IN ('PENDING', 'APPROVED')
               AND r.request_type IN ('FULL_DAY', 'HALF_DAY_AM', 'HALF_DAY_PM')
               AND LOWER(TRIM(COALESCE(u.role, ''))) = LOWER($3)
               AND u.id != $4
             LIMIT 1`,
            [groupId, date, normalizedRole, excludeUserId]
        );
        return leaveRes.rows[0] || null;
    }

    /** Lấy danh sách Telegram ID của Quản lý / Admin trong nhóm để gửi DM thông báo đơn nghỉ. */
    async function findManagerTelegramIds(groupId) {
        const result = await pool.query(
            `SELECT DISTINCT telegram_id
             FROM employees
             WHERE group_id = $1
               AND telegram_id IS NOT NULL
               AND TRIM(telegram_id) <> ''
               AND LOWER(TRIM(COALESCE(role, ''))) IN ('quản lý', 'quản lý kho', 'admin', 'owner')`,
            [groupId]
        );
        return result.rows.map(r => String(r.telegram_id).trim()).filter(Boolean);
    }

    async function findExistingShiftsForDates(userId, dates) {
        const result = await pool.query(
            'SELECT date::text, shift_type FROM tk_schedules WHERE user_id = $1 AND date = ANY($2::date[])',
            [userId, dates]
        );
        const map = {};
        result.rows.forEach(row => { map[row.date] = row.shift_type; });
        return map;
    }

    /** Ghi đè một ngày, ba biến thể khác nhau ở cách xử lý cột updated_by/updated_at. */
    async function upsertScheduleDay({ groupId, userId, date, shiftType, isLocked, proofUrl, adminName, modifiedAt, clearAdminTracking }) {
        if (adminName) {
            await pool.query(
                `INSERT INTO tk_schedules (group_id, user_id, date, shift_type, is_locked, proof_url, updated_by, updated_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
                 ON CONFLICT (user_id, date)
                 DO UPDATE SET shift_type = EXCLUDED.shift_type,
                               is_locked = EXCLUDED.is_locked,
                               proof_url = COALESCE(EXCLUDED.proof_url, tk_schedules.proof_url),
                               updated_by = EXCLUDED.updated_by,
                               updated_at = EXCLUDED.updated_at`,
                [groupId, userId, date, shiftType, isLocked, proofUrl, adminName, modifiedAt]
            );
        } else if (clearAdminTracking) {
            await pool.query(
                `INSERT INTO tk_schedules (group_id, user_id, date, shift_type, is_locked, proof_url, updated_by, updated_at)
                 VALUES ($1, $2, $3, $4, $5, $6, NULL, NULL)
                 ON CONFLICT (user_id, date)
                 DO UPDATE SET shift_type = EXCLUDED.shift_type,
                               is_locked = EXCLUDED.is_locked,
                               proof_url = COALESCE(EXCLUDED.proof_url, tk_schedules.proof_url),
                               updated_by = NULL,
                               updated_at = NULL`,
                [groupId, userId, date, shiftType, isLocked, proofUrl]
            );
        } else {
            await pool.query(
                `INSERT INTO tk_schedules (group_id, user_id, date, shift_type, is_locked, proof_url)
                 VALUES ($1, $2, $3, $4, $5, $6)
                 ON CONFLICT (user_id, date)
                 DO UPDATE SET shift_type = EXCLUDED.shift_type,
                               is_locked = EXCLUDED.is_locked,
                               proof_url = COALESCE(EXCLUDED.proof_url, tk_schedules.proof_url)`,
                [groupId, userId, date, shiftType, isLocked, proofUrl]
            );
        }
    }

    async function findTelegramGroupId(groupId) {
        const result = await pool.query('SELECT telegram_group_id FROM telegram_groups WHERE id = $1', [groupId]);
        return result.rows[0]?.telegram_group_id || null;
    }

    async function cancelPendingScheduleChangeRequests(userId, weekStartDate) {
        await pool.query(
            `UPDATE tk_leave_requests
             SET status = 'CANCELLED'
             WHERE user_id = $1 AND request_type = 'SCHEDULE_CHANGE' AND date = $2 AND status = 'PENDING'`,
            [userId, weekStartDate]
        );
    }

    async function insertScheduleChangeRequest({ groupId, userId, weekStartDate, daysJson, proofUrl, status = 'APPROVED', approvedBy = 'Hệ thống tự động chấp nhận' }) {
        const result = await pool.query(
            `INSERT INTO tk_leave_requests (group_id, user_id, request_type, late_minutes, date, reason, proof_url, status, approved_by, auto_accepted, effective_applied_at)
             VALUES ($1, $2, 'SCHEDULE_CHANGE', 0, $3, $4, $5, $6, $7, true, NOW())
             RETURNING id`,
            [groupId, userId, weekStartDate, daysJson, proofUrl, status, approvedBy]
        );
        return result.rows[0].id;
    }

    async function insertPendingLeaveRequest({ groupId, userId, requestType, lateMinutes, date, reason, proofUrl }) {
        const result = await pool.query(
            `INSERT INTO tk_leave_requests (group_id, user_id, request_type, late_minutes, date, reason, proof_url, status, approved_by, auto_accepted, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING', NULL, FALSE, NOW())
             RETURNING *`,
            [groupId, userId, requestType, Number(lateMinutes) || 0, date, reason, proofUrl]
        );
        return result.rows[0];
    }

    async function countApprovedLateRequestsInMonth(userId, startDate, endDate) {
        const result = await pool.query(
            `SELECT COUNT(*)::int AS count FROM tk_leave_requests
             WHERE user_id = $1 AND request_type = 'LATE' AND status = 'APPROVED'
               AND date >= $2 AND date <= $3`,
            [userId, startDate, endDate]
        );
        return Number(result.rows[0]?.count) || 0;
    }

    return {
        findCallerWithFlag, setRegistrationOpen,
        updateShift, findGroupIdOfEmployee, findTelegramGroupIdOfSchedule,
        findTelegramGroupIdOfEmployee, upsertSchedule, deleteSchedule,
        findGroupByTelegramGroupId, findGroupRegistrationFlag, findEmployeeById,
        findSchedulesInRange, findGroupSchedulesInRange, findGroupEmployees, isManager,
        findOffOverlap, findManagerTelegramIds, findExistingShiftsForDates, upsertScheduleDay,
        findTelegramGroupId, cancelPendingScheduleChangeRequests, insertScheduleChangeRequest,
        insertPendingLeaveRequest, countApprovedLateRequestsInMonth
    };
}
