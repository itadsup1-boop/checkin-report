-- Migration v68: Hệ thống Báo Cáo Cơ Sở (bot_role = 'branch_report')
-- Hoàn toàn additive-only, không chỉnh sửa bất kỳ bảng nào của timekeep/telesale.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Cấu hình form & lịch nhắc/tổng hợp theo từng nhóm cơ sở
CREATE TABLE IF NOT EXISTS branch_report_configs (
    telegram_group_id VARCHAR(64) PRIMARY KEY,
    staff_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
    supplement_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
    positions JSONB NOT NULL DEFAULT '[]'::jsonb,
    features JSONB NOT NULL DEFAULT '{}'::jsonb,
    schema_version INTEGER NOT NULL DEFAULT 1,
    updated_by VARCHAR(120),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Dữ liệu báo cáo hằng ngày của từng nhân viên trong nhóm cơ sở
CREATE TABLE IF NOT EXISTS branch_daily_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    telegram_group_id VARCHAR(64) NOT NULL,
    employee_id UUID REFERENCES employees(id) ON DELETE SET NULL,
    telegram_id VARCHAR(64) NOT NULL,
    report_date DATE NOT NULL,
    staff_name VARCHAR(255) NOT NULL,
    position VARCHAR(120) DEFAULT '',
    form_values JSONB NOT NULL DEFAULT '{}'::jsonb,
    computed_values JSONB NOT NULL DEFAULT '{}'::jsonb,
    fields_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
    schema_version INTEGER NOT NULL DEFAULT 1,
    edit_count INTEGER NOT NULL DEFAULT 0,
    submitted_by VARCHAR(120),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_branch_daily_reports_group_tg_date UNIQUE (telegram_group_id, telegram_id, report_date)
);

CREATE INDEX IF NOT EXISTS idx_branch_daily_reports_group_date
    ON branch_daily_reports (telegram_group_id, report_date DESC);

-- 3. Dữ liệu bổ sung tổng team do Admin nhập trên trang quản trị
CREATE TABLE IF NOT EXISTS branch_team_supplements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    telegram_group_id VARCHAR(64) NOT NULL,
    report_date DATE NOT NULL,
    supplement_values JSONB NOT NULL DEFAULT '{}'::jsonb,
    fields_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
    admin_note TEXT DEFAULT '',
    updated_by VARCHAR(120),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_branch_team_supplements_group_date UNIQUE (telegram_group_id, report_date)
);

-- 4. Bảng duyệt nghỉ / miễn báo cáo riêng cho nhóm cơ sở (không tác động timekeep)
CREATE TABLE IF NOT EXISTS branch_report_exemptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    telegram_group_id VARCHAR(64) NOT NULL,
    employee_id UUID REFERENCES employees(id) ON DELETE SET NULL,
    telegram_id VARCHAR(64) NOT NULL,
    staff_name VARCHAR(255) DEFAULT '',
    report_date DATE NOT NULL,
    reason TEXT DEFAULT '',
    status VARCHAR(32) NOT NULL DEFAULT 'APPROVED',
    approved_by VARCHAR(120),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_branch_report_exemptions_group_tg_date UNIQUE (telegram_group_id, telegram_id, report_date)
);

CREATE INDEX IF NOT EXISTS idx_branch_report_exemptions_group_date
    ON branch_report_exemptions (telegram_group_id, report_date);

-- 5. Chống chạy trùng cron nhắc việc & tổng hợp cuối ngày
CREATE TABLE IF NOT EXISTS branch_report_cron_dedup (
    telegram_group_id VARCHAR(64) NOT NULL,
    job_type VARCHAR(40) NOT NULL,
    report_date DATE NOT NULL,
    executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (telegram_group_id, job_type, report_date)
);
