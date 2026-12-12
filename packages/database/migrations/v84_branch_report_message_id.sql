ALTER TABLE branch_daily_reports
    ADD COLUMN IF NOT EXISTS telegram_message_id TEXT NULL;
