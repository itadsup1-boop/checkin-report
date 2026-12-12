-- Migration v69: Bảng KPI tháng theo từng nhân viên cho Báo Cáo Cơ Sở
-- Hoàn toàn additive-only, tách biệt khỏi bảng employees và tk_*.

CREATE TABLE IF NOT EXISTS branch_employee_kpis (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    telegram_group_id VARCHAR(64) NOT NULL,
    telegram_id VARCHAR(64) NOT NULL,
    staff_name VARCHAR(255) DEFAULT '',
    month_key VARCHAR(7) NOT NULL, -- YYYY-MM
    monthly_kpi_target BIGINT NOT NULL DEFAULT 0,
    updated_by VARCHAR(120),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_branch_employee_kpis_group_tg_month UNIQUE (telegram_group_id, telegram_id, month_key)
);

CREATE INDEX IF NOT EXISTS idx_branch_employee_kpis_group_month
    ON branch_employee_kpis (telegram_group_id, month_key);
