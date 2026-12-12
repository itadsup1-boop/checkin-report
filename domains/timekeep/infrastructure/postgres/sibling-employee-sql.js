/**
 * Đoạn SQL dùng chung để nhận diện cùng một nhân sự qua `user_id` hoặc nhiều
 * hồ sơ dùng chung `telegram_id` (kể cả `telegram_id` phân tách bằng dấu phẩy).
 */

export function telegramIdTokensSql(alias) {
    return `array_remove(string_to_array(replace(COALESCE(${alias}.telegram_id, ''), ' ', ''), ','), '')`;
}

export function sameTelegramEmployeeSql(leftAlias, rightAlias) {
    return `(
        ${rightAlias}.id = ${leftAlias}.id
        OR (
            NULLIF(TRIM(COALESCE(${leftAlias}.telegram_id, '')), '') IS NOT NULL
            AND NULLIF(TRIM(COALESCE(${rightAlias}.telegram_id, '')), '') IS NOT NULL
            AND ${telegramIdTokensSql(leftAlias)} && ${telegramIdTokensSql(rightAlias)}
        )
    )`;
}

export function checkedInTodayElsewhereSql(employeeAlias, dateParam) {
    return `EXISTS (
        SELECT 1
        FROM tk_check_ins c_any
        JOIN employees e_any ON e_any.id = c_any.user_id
        WHERE c_any.date = ${dateParam}
          AND ${sameTelegramEmployeeSql(employeeAlias, 'e_any')}
    )`;
}

