-- v80: Thêm cột config JSONB cho group_reminder_rules để cấu hình Đối soát chênh lệch trực tiếp trên Web Admin
ALTER TABLE public.group_reminder_rules
    ADD COLUMN IF NOT EXISTS config JSONB NOT NULL DEFAULT '{}'::jsonb;
