export async function findEmployeeForTimekeepContext(pool, telegramId, chatId) {
    if (chatId) {
        const scopedResult = await pool.query(
            `SELECT employee.*,
                    COALESCE(target_group.id, employee.group_id) AS resolved_group_id
             FROM employees employee
             LEFT JOIN telegram_groups telegram_group ON telegram_group.id = employee.group_id
             LEFT JOIN telegram_groups target_group ON target_group.telegram_group_id = $2
             WHERE (
                 employee.telegram_id = $1
                 OR $1 = ANY(array_remove(string_to_array(replace(COALESCE(employee.telegram_id, ''), ' ', ''), ','), ''))
             )
               AND (
                   telegram_group.telegram_group_id = $2
                   OR (
                       target_group.id IS NOT NULL
                       AND (
                           EXISTS (
                               SELECT 1 FROM employee_group_memberships gm2
                               WHERE gm2.employee_id = employee.id
                                 AND gm2.telegram_group_id = target_group.telegram_group_id
                                 AND COALESCE(gm2.status, 'ACTIVE') <> 'PAUSED'
                           )
                           OR EXISTS (
                               SELECT 1 FROM tk_schedules s2
                               WHERE s2.user_id = employee.id AND s2.group_id = target_group.id
                           )
                           OR EXISTS (
                               SELECT 1 FROM tk_check_ins c2
                               WHERE c2.user_id = employee.id AND c2.group_id = target_group.id
                           )
                       )
                   )
               )
             ORDER BY CASE WHEN telegram_group.telegram_group_id = $2 THEN 0 ELSE 1 END ASC,
                      COALESCE(employee.is_active, true) DESC,
                      employee.created_at DESC,
                      employee.id DESC
             LIMIT 1`,
            [String(telegramId), String(chatId)]
        );
        if (scopedResult.rows.length > 0) {
            return scopedResult.rows[0];
        }
    }

    const fallbackResult = await pool.query(
        `SELECT e.*
         FROM employees e
         LEFT JOIN telegram_groups g ON g.id = e.group_id
         LEFT JOIN employee_group_memberships gm
           ON gm.employee_id = e.id AND gm.telegram_group_id = g.telegram_group_id
         WHERE (
             e.telegram_id = $1
             OR $1 = ANY(array_remove(string_to_array(replace(COALESCE(e.telegram_id, ''), ' ', ''), ','), ''))
         )
         ORDER BY COALESCE(e.is_active, true) DESC,
                  CASE WHEN g.bot_role = 'timekeep' AND COALESCE(g.is_active, true) = true AND COALESCE(g.is_deleted, false) = false THEN 0 ELSE 1 END ASC,
                  CASE WHEN EXISTS (
                      SELECT 1 FROM tk_schedules s
                      WHERE s.user_id = e.id
                        AND s.date = (NOW() AT TIME ZONE 'Asia/Bangkok')::date
                        AND s.shift_type <> 'OFF'
                  ) THEN 0 ELSE 1 END ASC,
                  CASE WHEN COALESCE(gm.status, 'ACTIVE') <> 'PAUSED' THEN 0 ELSE 1 END ASC,
                  e.created_at ASC,
                  e.id ASC
         LIMIT 1`,
        [String(telegramId)]
    );
    return fallbackResult.rows[0] || null;
}
