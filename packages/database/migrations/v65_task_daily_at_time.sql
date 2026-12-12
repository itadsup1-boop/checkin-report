-- v65: Chế độ nhắc hằng ngày đúng giờ cố định (DAILY_AT_TIME)
-- "Giao NV001 gọi khách lúc 8h sáng hàng ngày" → nhắc đúng 08:00 mỗi ngày đến khi xong.

ALTER TABLE ai_management.tasks ADD COLUMN IF NOT EXISTS daily_reminder_time TIME;

ALTER TABLE ai_management.tasks DROP CONSTRAINT IF EXISTS tasks_reminder_mode_check;
ALTER TABLE ai_management.tasks ADD CONSTRAINT tasks_reminder_mode_check
    CHECK (reminder_mode IN ('ONCE_BEFORE_DUE', 'DAILY_AFTER_CHECKIN', 'DAILY_AT_TIME'));
