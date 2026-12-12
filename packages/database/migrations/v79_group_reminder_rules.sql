-- Migration v79: Cấu hình nhắc việc, cảnh báo & báo cáo tự động theo từng nhóm Telegram

CREATE TABLE IF NOT EXISTS public.group_reminder_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    group_id UUID NOT NULL REFERENCES public.telegram_groups(id) ON DELETE CASCADE,
    rule_type VARCHAR(20) NOT NULL DEFAULT 'REMINDER',
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    schedule_time VARCHAR(5) NOT NULL DEFAULT '18:00',
    days_of_week JSONB NOT NULL DEFAULT '[1,2,3,4,5,6,7]'::jsonb,
    target_mode VARCHAR(20) NOT NULL DEFAULT 'ALL',
    target_positions JSONB NOT NULL DEFAULT '[]'::jsonb,
    target_telegram_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_active BOOLEAN DEFAULT TRUE,
    last_sent_date DATE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_group_reminder_rules_schedule
    ON public.group_reminder_rules (is_active, schedule_time);
