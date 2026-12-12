-- v75: Accounting product pricing (cost_price / sell_price / reorder_target) synced with tk_products

CREATE TABLE IF NOT EXISTS accounting_product_pricing (
    product_id UUID PRIMARY KEY REFERENCES tk_products(id) ON DELETE CASCADE,
    cost_price NUMERIC(14, 2) NOT NULL DEFAULT 0,
    sell_price NUMERIC(14, 2) NOT NULL DEFAULT 0,
    reorder_target NUMERIC(12, 2) NOT NULL DEFAULT 0,
    note TEXT,
    updated_by VARCHAR(120),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Seed existing unit_price from tk_product_prices as initial cost_price (non-destructive)
INSERT INTO accounting_product_pricing (product_id, cost_price, updated_by)
SELECT DISTINCT ON (product_id) product_id, COALESCE(unit_price, 0), 'migration_v75'
FROM tk_product_prices
ORDER BY product_id, created_at DESC
ON CONFLICT (product_id) DO NOTHING;
