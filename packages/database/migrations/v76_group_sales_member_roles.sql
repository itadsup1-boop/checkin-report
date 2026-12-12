-- Migration v76: Phân quyền tự động theo nick Telegram trong từng nhóm (APPROVER / REPORTER / VIEWER)

CREATE TABLE IF NOT EXISTS public.group_sales_member_roles (
    telegram_group_id VARCHAR(64) NOT NULL,
    telegram_id VARCHAR(64) NOT NULL,
    username TEXT,
    full_name TEXT,
    role VARCHAR(30) NOT NULL DEFAULT 'REPORTER',
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (telegram_group_id, telegram_id)
);

CREATE INDEX IF NOT EXISTS idx_group_sales_member_roles_group
    ON public.group_sales_member_roles (telegram_group_id, role);
