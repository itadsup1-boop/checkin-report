/**
 * SQL quản trị lịch Nhắc việc / Cảnh báo / Tổng hợp báo cáo tự động theo từng nhóm Telegram.
 */

export function createGroupReminderRepository({ pool }) {
    async function listRules(groupId) {
        const res = await pool.query(
            `SELECT r.*, tg.group_name, tg.telegram_group_id, tg.sales_sheet_id
             FROM public.group_reminder_rules r
             JOIN public.telegram_groups tg ON tg.id = r.group_id
             WHERE r.group_id = $1
             ORDER BY r.schedule_time ASC, r.created_at DESC`,
            [groupId]
        );
        return res.rows;
    }

    async function getRuleById(id) {
        const res = await pool.query(
            `SELECT r.*, tg.group_name, tg.telegram_group_id, tg.sales_sheet_id
             FROM public.group_reminder_rules r
             JOIN public.telegram_groups tg ON tg.id = r.group_id
             WHERE r.id = $1
             LIMIT 1`,
            [id]
        );
        return res.rows[0] || null;
    }

    async function createRule(data) {
        const res = await pool.query(
            `INSERT INTO public.group_reminder_rules
             (group_id, rule_type, title, message, schedule_time, days_of_week,
              target_mode, target_positions, target_telegram_ids, is_active, config)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8::jsonb, $9::jsonb, $10, $11::jsonb)
             RETURNING *`,
            [
                data.groupId,
                data.ruleType || 'REMINDER',
                data.title,
                data.message || '',
                data.scheduleTime || '18:00',
                JSON.stringify(data.daysOfWeek || [1, 2, 3, 4, 5, 6, 7]),
                data.targetMode || 'ALL',
                JSON.stringify(data.targetPositions || []),
                JSON.stringify(data.targetTelegramIds || []),
                data.isActive !== false,
                JSON.stringify(data.config || {})
            ]
        );
        return res.rows[0];
    }

    async function updateRule(id, data) {
        const res = await pool.query(
            `UPDATE public.group_reminder_rules
             SET rule_type = COALESCE($2, rule_type),
                 title = COALESCE($3, title),
                 message = COALESCE($4, message),
                 schedule_time = COALESCE($5, schedule_time),
                 days_of_week = COALESCE($6::jsonb, days_of_week),
                 target_mode = COALESCE($7, target_mode),
                 target_positions = COALESCE($8::jsonb, target_positions),
                 target_telegram_ids = COALESCE($9::jsonb, target_telegram_ids),
                 is_active = COALESCE($10, is_active),
                 config = COALESCE($11::jsonb, config),
                 updated_at = NOW()
             WHERE id = $1
             RETURNING *`,
            [
                id,
                data.ruleType ?? null,
                data.title ?? null,
                data.message ?? null,
                data.scheduleTime ?? null,
                data.daysOfWeek ? JSON.stringify(data.daysOfWeek) : null,
                data.targetMode ?? null,
                data.targetPositions ? JSON.stringify(data.targetPositions) : null,
                data.targetTelegramIds ? JSON.stringify(data.targetTelegramIds) : null,
                data.isActive ?? null,
                data.config !== undefined ? JSON.stringify(data.config || {}) : null
            ]
        );
        return res.rows[0] || null;
    }

    async function deleteRule(id) {
        const res = await pool.query(
            'DELETE FROM public.group_reminder_rules WHERE id = $1 RETURNING id',
            [id]
        );
        return res.rows[0] || null;
    }

    async function findDueRules(hhmm, todayStr) {
        const res = await pool.query(
            `SELECT r.*, tg.group_name, tg.telegram_group_id, tg.sales_sheet_id
             FROM public.group_reminder_rules r
             JOIN public.telegram_groups tg ON tg.id = r.group_id
             WHERE r.is_active = true
               AND tg.is_active = true
               AND COALESCE(tg.is_deleted, false) = false
               AND r.schedule_time = $1
               AND (r.last_sent_date IS NULL OR r.last_sent_date < $2::date)`,
            [hhmm, todayStr]
        );
        return res.rows;
    }

    async function markSent(id, todayStr) {
        await pool.query(
            'UPDATE public.group_reminder_rules SET last_sent_date = $2::date WHERE id = $1',
            [id, todayStr]
        );
    }

    return { listRules, getRuleById, createRule, updateRule, deleteRule, findDueRules, markSent };
}
