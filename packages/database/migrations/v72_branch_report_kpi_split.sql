-- v72_branch_report_kpi_split.sql
-- Chia KPI tháng nhân viên thành 2 phần:
-- 1) KPI Khách mới: TBB mục tiêu * Lượng khách tới mục tiêu = KPI DS khách mới
-- 2) KPI Khách cũ : KPI DS khách cũ (chia theo doanh số tổng của từng nhân viên)
-- Kèm cờ điều kiện bắt buộc nhập (require_new_kpi, require_old_kpi).

ALTER TABLE branch_employee_kpis
    ADD COLUMN IF NOT EXISTS new_customer_tbb_target NUMERIC(16, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS new_customer_visit_target NUMERIC(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS new_customer_ds_target NUMERIC(16, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS old_customer_ds_target NUMERIC(16, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS require_new_kpi BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS require_old_kpi BOOLEAN NOT NULL DEFAULT FALSE;
