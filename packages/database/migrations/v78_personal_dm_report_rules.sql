-- Migration v78: Bảng cấu hình lịch gửi Báo cáo Tự động về Nick Telegram Cá Nhân (DM)
-- Cho phép Admin/Sếp chọn ID Telegram cá nhân, chọn nhóm nguồn, loại báo cáo, nội dung và khung giờ gửi.

CREATE TABLE IF NOT EXISTS personal_dm_report_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    recipient_telegram_id TEXT NOT NULL,
    recipient_label TEXT NOT NULL DEFAULT '',
    source_group_id TEXT NOT NULL,
    source_group_name TEXT NOT NULL DEFAULT '',
    report_type TEXT NOT NULL DEFAULT 'telesale_team',
    trigger_mode TEXT NOT NULL DEFAULT 'FIXED_TIME',
    send_time TEXT NOT NULL DEFAULT '19:00',
    interval_days INTEGER NOT NULL DEFAULT 1,
    content_options JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    last_sent_date DATE,
    last_sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_personal_dm_rules_active
    ON personal_dm_report_rules (is_active, send_time);

CREATE INDEX IF NOT EXISTS idx_personal_dm_rules_recipient
    ON personal_dm_report_rules (recipient_telegram_id);

-- Seed sẵn 1 lịch mẫu cho Sếp (5491701007) theo dõi nhóm 00. BC TELESALE nếu bảng đang trống
INSERT INTO personal_dm_report_rules (
    recipient_telegram_id,
    recipient_label,
    source_group_id,
    source_group_name,
    report_type,
    trigger_mode,
    send_time,
    interval_days,
    content_options,
    is_active
)
SELECT
    '5491701007',
    'Sếp',
    '-5400720656',
    '00. BC TELESALE',
    'telesale_team',
    'AFTER_ALL_CHECKOUT',
    '19:00',
    1,
    '{"include_today": true, "include_month": true, "include_missing_reporters": true, "include_off_leave": true, "include_lead_share": false, "custom_note": ""}'::jsonb,
    TRUE
WHERE NOT EXISTS (SELECT 1 FROM personal_dm_report_rules);
