-- v70_employee_roles.sql
-- Danh mục chức vụ toàn hệ thống cho phép nhân viên tự chọn khi đăng ký tài khoản Mini App.
-- Các chức vụ mặc định gắn cờ is_system = TRUE để bảo vệ nghiệp vụ chấm công/kho/thị trường.

CREATE TABLE IF NOT EXISTS employee_roles (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE,
    sort_order INTEGER NOT NULL DEFAULT 100,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    is_system BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_employee_roles_active_order
    ON employee_roles (is_active, sort_order, id);

INSERT INTO employee_roles (name, sort_order, is_active, is_system)
VALUES
    ('Quản lý', 1, TRUE, TRUE),
    ('Quản lý kho', 2, TRUE, TRUE),
    ('Kế toán', 3, TRUE, TRUE),
    ('Telesale', 4, TRUE, TRUE),
    ('Sales', 5, TRUE, TRUE),
    ('Nhân viên thị trường', 6, TRUE, TRUE),
    ('Kỹ thuật viên', 7, TRUE, TRUE),
    ('Chăm sóc khách hàng', 8, TRUE, TRUE),
    ('Marketing', 9, TRUE, TRUE),
    ('Bộ phận khác', 10, TRUE, TRUE)
ON CONFLICT (name) DO NOTHING;
