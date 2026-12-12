-- Migration v86: Lưu message_id của duy nhất 1 tin nhắn BCDS tổng mỗi ngày theo nhóm cơ sở
CREATE TABLE IF NOT EXISTS public.branch_daily_summary_messages (
    telegram_group_id VARCHAR(64) NOT NULL,
    report_date DATE NOT NULL,
    telegram_message_id VARCHAR(64) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (telegram_group_id, report_date)
);
