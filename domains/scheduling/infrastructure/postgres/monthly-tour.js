export async function monthlyTours(pool, groupId, month) {
    const result = await pool.query(
        `SELECT t.id, to_char(t.report_date, 'YYYY-MM-DD') AS day,
                t.service, t.ktv_names, t.tour_credit::float AS credit,
                t.telegram_user_id::text AS reporter_id, t.reported_by, staff.telegram_username
         FROM ktv_tour_reports t
         JOIN telegram_groups g ON g.telegram_group_id = t.group_id AND g.bot_role = 'report_tour'
         LEFT JOIN LATERAL (
             SELECT telegram_username FROM employees
             WHERE telegram_id = t.telegram_user_id::text AND NULLIF(trim(telegram_username), '') IS NOT NULL
             ORDER BY (telegram_group_id = t.group_id) DESC NULLS LAST, is_active DESC, id LIMIT 1
         ) staff ON true
         WHERE t.group_id = $1 AND t.report_date >= $2::date
           AND t.report_date < $2::date + interval '1 month'
           AND t.is_valid AND t.status = 'VALID'
         ORDER BY t.report_date DESC, t.id DESC`,
        [groupId, month + '-01']
    );
    return result.rows;
}
