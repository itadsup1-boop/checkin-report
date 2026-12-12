-- v83: Bổ sung cột mẫu chuẩn Hóa đơn / Quy cách đóng gói / Đơn giá theo Hộp -> tự tính Đơn giá theo ĐVT nhỏ nhất
ALTER TABLE public.tk_products
    ADD COLUMN IF NOT EXISTS invoice_name TEXT,
    ADD COLUMN IF NOT EXISTS pack_spec TEXT;

ALTER TABLE public.accounting_product_pricing
    ADD COLUMN IF NOT EXISTS pack_price NUMERIC(14, 2) DEFAULT 0;
