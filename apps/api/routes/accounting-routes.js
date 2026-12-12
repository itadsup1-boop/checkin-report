import ExcelJS from 'exceljs';

function getDateRangeVN(rawStart, rawEnd) {
    const nowVN = new Date(Date.now() + 7 * 3600 * 1000);
    const today = nowVN.toISOString().slice(0, 10);
    const ym = today.slice(0, 7);
    const [y, m] = ym.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const defaultStart = `${ym}-01`;
    const defaultEnd = `${ym}-${String(lastDay).padStart(2, '0')}`;

    const startDate = /^\d{4}-\d{2}-\d{2}$/.test(String(rawStart || '').trim())
        ? String(rawStart).trim()
        : defaultStart;
    const endDate = /^\d{4}-\d{2}-\d{2}$/.test(String(rawEnd || '').trim())
        ? String(rawEnd).trim()
        : defaultEnd;

    return { startDate, endDate };
}

function normalizeBranch(raw) {
    const u = String(raw || 'ALL').trim().toUpperCase();
    return ['US', 'UK'].includes(u) ? u : 'ALL';
}

async function loadAccountingDataset(pool, { startDate, endDate, branch }) {
    const branchParam = branch === 'ALL' ? null : branch;

    const [productsRes, stockRes, periodMoveRes, customerOrdersRes, servicesRes, serviceItemsRes] = await Promise.all([
        pool.query(`
            SELECT p.id, p.barcode, p.product_name,
                   COALESCE(p.invoice_name, '') AS invoice_name,
                   COALESCE(p.pack_spec, '') AS pack_spec,
                   COALESCE(p.import_unit, '') AS import_unit,
                   COALESCE(p.conversion_rate, 1)::numeric AS conversion_rate,
                   COALESCE(p.base_unit, 'cái') AS base_unit,
                   COALESCE(p.is_active, TRUE) AS is_active,
                   COALESCE(ap.product_code, p.barcode, '') AS product_code,
                   COALESCE(ap.category_name, '') AS category_name,
                   COALESCE(ap.supplier_name, '') AS supplier_name,
                   COALESCE(ap.pack_price, 0)::numeric AS pack_price,
                   COALESCE(ap.cost_price, 0)::numeric AS cost_price,
                   COALESCE(ap.sell_price, 0)::numeric AS sell_price,
                   COALESCE(ap.reorder_target, 0)::numeric AS reorder_target,
                   COALESCE(ap.note, '') AS note,
                   ap.updated_by, ap.updated_at
            FROM tk_products p
            LEFT JOIN accounting_product_pricing ap ON ap.product_id = p.id
            WHERE COALESCE(p.is_active, TRUE) = TRUE
            ORDER BY p.product_name ASC
        `),
        pool.query(`
            SELECT product_id,
                   ROUND(SUM(CASE WHEN branch = 'US' THEN quantity_delta ELSE 0 END)::numeric, 2) AS stock_us,
                   ROUND(SUM(CASE WHEN branch = 'UK' THEN quantity_delta ELSE 0 END)::numeric, 2) AS stock_uk,
                   ROUND(SUM(quantity_delta)::numeric, 2) AS stock_total
            FROM tk_warehouse_ledger
            GROUP BY product_id
        `),
        pool.query(`
            SELECT product_id,
                   ROUND(SUM(CASE WHEN event_type IN ('PRODUCT_IMPORT', 'TRANSFER_IN', 'ADJUSTMENT_INCREASE') AND quantity_delta > 0 THEN quantity_delta ELSE 0 END)::numeric, 2) AS imported_qty,
                   ROUND(SUM(CASE WHEN event_type IN ('CUSTOMER_EXPORT', 'TRANSFER_OUT', 'ADJUSTMENT_DECREASE') AND quantity_delta < 0 THEN ABS(quantity_delta) ELSE 0 END)::numeric, 2) AS exported_qty,
                   ROUND(SUM(CASE WHEN event_type = 'CUSTOMER_EXPORT' AND quantity_delta < 0 THEN ABS(quantity_delta) ELSE 0 END)::numeric, 2) AS customer_export_qty
            FROM tk_warehouse_ledger
            WHERE (created_at AT TIME ZONE 'Asia/Bangkok')::date >= $1::date
              AND (created_at AT TIME ZONE 'Asia/Bangkok')::date <= $2::date
              AND ($3::text IS NULL OR branch = $3)
            GROUP BY product_id
        `, [startDate, endDate, branchParam]),
        pool.query(`
            SELECT o.id AS order_id,
                   o.order_code,
                   o.branch,
                   COALESCE(o.customer_name, 'Khách lẻ') AS customer_name,
                   COALESCE(o.doctor_name, '') AS doctor_name,
                   COALESCE(o.technician_name, '') AS technician_name,
                   (o.created_at AT TIME ZONE 'Asia/Bangkok')::date::text AS doc_date,
                   l.product_id,
                   COALESCE(p.product_name, 'Vật tư') AS product_name,
                   COALESCE(p.base_unit, 'cái') AS base_unit,
                   ABS(l.quantity_delta)::numeric AS qty,
                   COALESCE(ap.cost_price, 0)::numeric AS cost_price,
                   COALESCE(ap.sell_price, 0)::numeric AS sell_price
            FROM tk_warehouse_ledger l
            JOIN tk_warehouse_orders o ON o.id = l.order_id
            LEFT JOIN tk_products p ON p.id = l.product_id
            LEFT JOIN accounting_product_pricing ap ON ap.product_id = l.product_id
            WHERE l.event_type = 'CUSTOMER_EXPORT'
              AND l.quantity_delta < 0
              AND (l.created_at AT TIME ZONE 'Asia/Bangkok')::date >= $1::date
              AND (l.created_at AT TIME ZONE 'Asia/Bangkok')::date <= $2::date
              AND ($3::text IS NULL OR l.branch = $3)
            ORDER BY o.created_at DESC, p.product_name ASC
        `, [startDate, endDate, branchParam]),
        pool.query(`
            SELECT id, service_name
            FROM tk_warehouse_services
            WHERE COALESCE(is_active, TRUE) = TRUE
            ORDER BY service_name ASC
        `),
        pool.query(`
            SELECT sp.service_id, sp.product_id,
                   COALESCE(sp.default_quantity, 1)::numeric AS default_quantity,
                   p.product_name, COALESCE(p.base_unit, 'cái') AS base_unit
            FROM tk_warehouse_service_products sp
            JOIN tk_products p ON p.id = sp.product_id
            WHERE COALESCE(p.is_active, TRUE) = TRUE
            ORDER BY sp.display_order ASC, p.product_name ASC
        `)
    ]);

    const stockMap = new Map(stockRes.rows.map(r => [r.product_id, r]));
    const moveMap = new Map(periodMoveRes.rows.map(r => [r.product_id, r]));

    const products = productsRes.rows.map(p => {
        const st = stockMap.get(p.id) || {};
        const mv = moveMap.get(p.id) || {};
        const stockUs = Number(st.stock_us || 0);
        const stockUk = Number(st.stock_uk || 0);
        const stockTotal = Number(st.stock_total || 0);
        const activeStock = branch === 'US' ? stockUs : (branch === 'UK' ? stockUk : stockTotal);
        const safeStock = Math.max(0, activeStock);
        const importedQty = Number(mv.imported_qty || 0);
        const exportedQty = Number(mv.exported_qty || 0);
        const customerExportQty = Number(mv.customer_export_qty || 0);
        const costPrice = Number(p.cost_price || 0);
        const sellPrice = Number(p.sell_price || 0);
        const reorderTarget = Number(p.reorder_target || 0);
        const needImportQty = reorderTarget > 0 ? Math.max(0, Math.round((reorderTarget - safeStock) * 100) / 100) : 0;

        return {
            id: p.id,
            barcode: p.barcode || '',
            product_code: p.product_code || p.barcode || '',
            category_name: p.category_name || '',
            supplier_name: p.supplier_name || '',
            invoice_name: p.invoice_name || '',
            product_name: p.product_name,
            pack_spec: p.pack_spec || '',
            import_unit: p.import_unit || '',
            conversion_rate: Number(p.conversion_rate) || 1,
            base_unit: p.base_unit,
            pack_price: Number(p.pack_price || 0),
            stock_us: stockUs,
            stock_uk: stockUk,
            stock_total: stockTotal,
            active_stock: activeStock,
            imported_qty: importedQty,
            exported_qty: exportedQty,
            customer_export_qty: customerExportQty,
            cost_price: costPrice,
            sell_price: sellPrice,
            reorder_target: reorderTarget,
            need_import_qty: needImportQty,
            need_import_cost: Math.round(needImportQty * costPrice),
            stock_value: Math.round(safeStock * costPrice),
            imported_cost: Math.round(importedQty * costPrice),
            exported_cost: Math.round(exportedQty * costPrice),
            customer_export_cost: Math.round(customerExportQty * costPrice),
            customer_export_sell: Math.round(customerExportQty * sellPrice),
            unit_margin: sellPrice - costPrice,
            note: p.note || '',
            updated_by: p.updated_by || null,
            updated_at: p.updated_at || null
        };
    });

    const ordersMap = new Map();
    for (const row of customerOrdersRes.rows) {
        if (!ordersMap.has(row.order_id)) {
            ordersMap.set(row.order_id, {
                order_id: row.order_id,
                order_code: row.order_code || 'Đơn xuất',
                branch: row.branch || '',
                doc_date: row.doc_date,
                customer_name: row.customer_name,
                doctor_name: row.doctor_name,
                technician_name: row.technician_name,
                items: [],
                total_cost: 0,
                total_sell: 0
            });
        }
        const entry = ordersMap.get(row.order_id);
        const qty = Number(row.qty || 0);
        const cost = Math.round(qty * Number(row.cost_price || 0));
        const sell = Math.round(qty * Number(row.sell_price || 0));
        entry.items.push({
            product_id: row.product_id,
            product_name: row.product_name,
            base_unit: row.base_unit,
            qty,
            cost_price: Number(row.cost_price || 0),
            sell_price: Number(row.sell_price || 0),
            line_cost: cost,
            line_sell: sell
        });
        entry.total_cost += cost;
        entry.total_sell += sell;
    }

    const customerOrders = Array.from(ordersMap.values()).map(o => ({
        ...o,
        gross_profit: o.total_sell - o.total_cost,
        items_summary: o.items.map(i => `${i.product_name} (${i.qty} ${i.base_unit})`).join(', ')
    }));

    const itemsByService = new Map();
    for (const si of serviceItemsRes.rows) {
        if (!itemsByService.has(si.service_id)) itemsByService.set(si.service_id, []);
        itemsByService.get(si.service_id).push({
            product_id: si.product_id,
            product_name: si.product_name,
            base_unit: si.base_unit,
            default_quantity: Number(si.default_quantity || 1)
        });
    }
    const services = servicesRes.rows.map(s => ({
        id: s.id,
        service_name: s.service_name,
        items: itemsByService.get(s.id) || []
    }));

    const totalStockValue = products.reduce((s, p) => s + p.stock_value, 0);
    const totalImportedCost = products.reduce((s, p) => s + p.imported_cost, 0);
    const totalExportedCost = products.reduce((s, p) => s + p.customer_export_cost, 0);
    const totalExportedSell = products.reduce((s, p) => s + p.customer_export_sell, 0);
    const totalNeedImportQty = products.reduce((s, p) => s + p.need_import_qty, 0);
    const totalNeedImportCost = products.reduce((s, p) => s + p.need_import_cost, 0);
    const pricedProducts = products.filter(p => p.cost_price > 0).length;
    const customerOrderCount = customerOrders.length;
    const avgCostPerCustomer = customerOrderCount > 0 ? Math.round(totalExportedCost / customerOrderCount) : 0;
    const avgSellPerCustomer = customerOrderCount > 0 ? Math.round(totalExportedSell / customerOrderCount) : 0;

    return {
        startDate,
        endDate,
        branch,
        summary: {
            totalProducts: products.length,
            pricedProducts,
            unpricedProducts: products.length - pricedProducts,
            totalStockValue,
            totalImportedCost,
            totalExportedCost,
            totalExportedSell,
            totalGrossProfit: totalExportedSell - totalExportedCost,
            customerOrderCount,
            avgCostPerCustomer,
            avgSellPerCustomer,
            totalNeedImportQty: Math.round(totalNeedImportQty * 100) / 100,
            totalNeedImportCost
        },
        products,
        customerOrders,
        services
    };
}

export function registerAccountingRoutes({ app, pool }) {
    app.get('/api/admin/accounting/overview', async (req, res) => {
        res.set('Cache-Control', 'no-store');
        try {
            const { startDate, endDate } = getDateRangeVN(req.query.startDate, req.query.endDate);
            const branch = normalizeBranch(req.query.branch);
            const data = await loadAccountingDataset(pool, { startDate, endDate, branch });
            return res.json({ success: true, ...data });
        } catch (err) {
            console.error('[Accounting] overview error:', err);
            return res.status(500).json({ success: false, message: err.message });
        }
    });

    app.put('/api/admin/accounting/pricing/:productId', async (req, res) => {
        try {
            const { productId } = req.params;
            const costPrice = Math.max(0, Number(req.body?.cost_price) || 0);
            const sellPrice = Math.max(0, Number(req.body?.sell_price) || 0);
            const reorderTarget = Math.max(0, Number(req.body?.reorder_target) || 0);
            const note = String(req.body?.note || '').trim().slice(0, 300);
            const updatedBy = req.admin?.fullName || req.admin?.username || 'Admin';

            const result = await pool.query(`
                INSERT INTO accounting_product_pricing (product_id, cost_price, sell_price, reorder_target, note, updated_by, updated_at)
                VALUES ($1, $2, $3, $4, $5, $6, NOW())
                ON CONFLICT (product_id) DO UPDATE SET
                    cost_price = EXCLUDED.cost_price,
                    sell_price = EXCLUDED.sell_price,
                    reorder_target = EXCLUDED.reorder_target,
                    note = EXCLUDED.note,
                    updated_by = EXCLUDED.updated_by,
                    updated_at = NOW()
                RETURNING *
            `, [productId, costPrice, sellPrice, reorderTarget, note, updatedBy]);

            return res.json({ success: true, data: result.rows[0] });
        } catch (err) {
            console.error('[Accounting] update pricing error:', err);
            return res.status(500).json({ success: false, message: err.message });
        }
    });

    app.post('/api/admin/accounting/pricing/bulk', async (req, res) => {
        const items = Array.isArray(req.body?.items) ? req.body.items : [];
        if (items.length === 0) {
            return res.status(400).json({ success: false, message: 'Danh sách cập nhật giá trống.' });
        }
        const updatedBy = req.admin?.fullName || req.admin?.username || 'Admin';
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            for (const item of items) {
                if (!item?.product_id) continue;
                const pCode = String(item.product_code || '').trim().slice(0, 80);
                const convRate = Math.max(1, Number(item.conversion_rate) || 1);
                const packPrice = Math.max(0, Number(item.pack_price) || 0);
                const rawCost = Number(item.cost_price);
                const cPrice = rawCost > 0
                    ? Math.round(rawCost * 100) / 100
                    : (packPrice > 0 ? Math.round((packPrice / convRate) * 100) / 100 : 0);
                const sPrice = Math.max(0, Number(item.sell_price) || 0);
                const rTarget = Math.max(0, Number(item.reorder_target) || 0);

                await client.query(`
                    INSERT INTO accounting_product_pricing
                        (product_id, product_code, category_name, supplier_name, pack_price, cost_price, sell_price, reorder_target, note, updated_by, updated_at)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())
                    ON CONFLICT (product_id) DO UPDATE SET
                        product_code = EXCLUDED.product_code,
                        category_name = EXCLUDED.category_name,
                        supplier_name = EXCLUDED.supplier_name,
                        pack_price = EXCLUDED.pack_price,
                        cost_price = EXCLUDED.cost_price,
                        sell_price = EXCLUDED.sell_price,
                        reorder_target = EXCLUDED.reorder_target,
                        note = EXCLUDED.note,
                        updated_by = EXCLUDED.updated_by,
                        updated_at = NOW()
                `, [
                    item.product_id,
                    pCode,
                    String(item.category_name || '').trim().slice(0, 120),
                    String(item.supplier_name || '').trim().slice(0, 150),
                    packPrice,
                    cPrice,
                    sPrice,
                    rTarget,
                    String(item.note || '').trim().slice(0, 300),
                    updatedBy
                ]);

                // Đồng bộ 2 chiều về hệ thống Kho (invoice_name, product_name, pack_spec, import_unit, conversion_rate, base_unit)
                const invName = item.invoice_name !== undefined ? (String(item.invoice_name || '').trim() || null) : undefined;
                const packSpec = item.pack_spec !== undefined ? (String(item.pack_spec || '').trim() || null) : undefined;
                const impUnit = item.import_unit !== undefined ? (String(item.import_unit || '').trim() || null) : undefined;
                const baseUnit = item.base_unit !== undefined ? (String(item.base_unit || '').trim() || null) : undefined;
                const prodName = item.product_name !== undefined ? (String(item.product_name || '').trim() || null) : undefined;
                await client.query(
                    `UPDATE tk_products
                     SET barcode = COALESCE(NULLIF($2, ''), barcode),
                         invoice_name = COALESCE($3, invoice_name),
                         pack_spec = COALESCE($4, pack_spec),
                         import_unit = COALESCE($5, import_unit),
                         conversion_rate = COALESCE($6, conversion_rate),
                         base_unit = COALESCE($7, base_unit),
                         product_name = COALESCE($8, product_name)
                     WHERE id = $1`,
                    [item.product_id, pCode, invName ?? null, packSpec ?? null, impUnit ?? null, item.conversion_rate ? convRate : null, baseUnit ?? null, prodName ?? null]
                ).catch(() => {});
                if (cPrice > 0) {
                    await client.query(
                        `INSERT INTO tk_product_prices (product_id, unit_price, created_at)
                         SELECT $1, $2, NOW()
                         WHERE NOT EXISTS (
                             SELECT 1 FROM tk_product_prices
                             WHERE product_id = $1
                               AND unit_price = $2
                               AND created_at > NOW() - INTERVAL '1 minute'
                         )`,
                        [item.product_id, cPrice]
                    ).catch(() => {});
                }
            }
            await client.query('COMMIT');
            return res.json({ success: true, updated: items.length });
        } catch (err) {
            await client.query('ROLLBACK');
            console.error('[Accounting] bulk pricing error:', err);
            return res.status(500).json({ success: false, message: err.message });
        } finally {
            client.release();
        }
    });

    app.get('/api/admin/accounting/export', async (req, res) => {
        try {
            const { startDate, endDate } = getDateRangeVN(req.query.startDate, req.query.endDate);
            const branch = normalizeBranch(req.query.branch);
            const data = await loadAccountingDataset(pool, { startDate, endDate, branch });

            const wb = new ExcelJS.Workbook();
            wb.creator = 'ADSUP Agency KPI Master';
            wb.created = new Date();

            // Sheet 1: Tổng hợp kế toán
            const ws1 = wb.addWorksheet('1_TONG_HOP_KE_TOAN');
            ws1.columns = [
                { header: 'Hạng mục thống kê', key: 'label', width: 42 },
                { header: 'Giá trị', key: 'value', width: 24 },
                { header: 'Ghi chú', key: 'note', width: 38 }
            ];
            ws1.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
            ws1.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };

            const s = data.summary;
            ws1.addRows([
                { label: 'Kỳ báo cáo', value: `${startDate} đến ${endDate}`, note: `Cơ sở: ${branch === 'ALL' ? 'Tất cả (US + UK)' : branch}` },
                { label: 'Tổng số sản phẩm đồng bộ từ kho', value: s.totalProducts, note: `Đã nhập giá code: ${s.pricedProducts} | Chưa nhập giá: ${s.unpricedProducts}` },
                { label: 'Tổng giá trị tồn kho hiện tại (Giá code)', value: s.totalStockValue, note: 'Tính theo Tồn hiện tại × Giá code hàng' },
                { label: 'Tổng tiền hàng đã nhập trong kỳ (Giá code)', value: s.totalImportedCost, note: 'Tính theo SL nhập trong kỳ × Giá code hàng' },
                { label: 'Tổng chi phí vật tư xuất cho khách trong kỳ', value: s.totalExportedCost, note: `${s.customerOrderCount} lượt khách xuất vật tư` },
                { label: 'Chi phí vật tư trung bình / 1 khách', value: s.avgCostPerCustomer, note: 'Tổng chi phí vật tư xuất khách ÷ Số lượt khách' },
                { label: 'Tổng giá bán vật tư xuất khách trong kỳ', value: s.totalExportedSell, note: `Giá bán TB/khách: ${s.avgSellPerCustomer.toLocaleString('vi-VN')}đ` },
                { label: 'Lợi nhuận gộp vật tư (Giá bán - Giá code)', value: s.totalGrossProfit, note: 'Theo đơn xuất vật tư trong kỳ' },
                { label: 'Tổng SL hàng cần nhập bổ sung', value: s.totalNeedImportQty, note: 'Theo định mức tồn tối thiểu kế toán đặt' },
                { label: 'Tổng tiền hàng cần nhập dự kiến (VNĐ)', value: s.totalNeedImportCost, note: 'SL cần nhập × Giá code hàng' }
            ]);
            ws1.eachRow((row, idx) => {
                if (idx >= 3 && typeof row.getCell(2).value === 'number' && idx !== 3 && idx !== 10) {
                    row.getCell(2).numFmt = '#,##0"đ"';
                }
            });

            // Sheet 2: Danh mục tồn kho & Giá code / Giá bán / Tiền hàng cần nhập
            const ws2 = wb.addWorksheet('2_TON_KHO_VA_GIA_CODE');
            ws2.columns = [
                { header: 'STT', key: 'stt', width: 6 },
                { header: 'Mã vạch', key: 'barcode', width: 16 },
                { header: 'Tên sản phẩm', key: 'product_name', width: 32 },
                { header: 'ĐVT', key: 'base_unit', width: 10 },
                { header: 'Tồn US', key: 'stock_us', width: 10 },
                { header: 'Tồn UK', key: 'stock_uk', width: 10 },
                { header: 'Tổng tồn', key: 'active_stock', width: 11 },
                { header: 'SL Nhập kỳ', key: 'imported_qty', width: 12 },
                { header: 'SL Xuất kỳ', key: 'exported_qty', width: 12 },
                { header: 'Giá code hàng (Vốn)', key: 'cost_price', width: 18 },
                { header: 'Giá bán', key: 'sell_price', width: 18 },
                { header: 'Giá trị tồn kho', key: 'stock_value', width: 20 },
                { header: 'Chi phí nhập kỳ', key: 'imported_cost', width: 20 },
                { header: 'Định mức tồn', key: 'reorder_target', width: 14 },
                { header: 'SL cần nhập', key: 'need_import_qty', width: 13 },
                { header: 'Tiền hàng cần nhập', key: 'need_import_cost', width: 20 }
            ];
            ws2.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
            ws2.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
            data.products.forEach((p, idx) => {
                const row = ws2.addRow({ stt: idx + 1, ...p });
                [10, 11, 12, 13, 16].forEach(c => { row.getCell(c).numFmt = '#,##0'; });
            });
            const totalRow2 = ws2.addRow({
                product_name: 'TỔNG CỘNG',
                stock_value: s.totalStockValue,
                imported_cost: s.totalImportedCost,
                need_import_qty: s.totalNeedImportQty,
                need_import_cost: s.totalNeedImportCost
            });
            totalRow2.font = { bold: true };
            [12, 13, 16].forEach(c => { totalRow2.getCell(c).numFmt = '#,##0'; });

            // Sheet 3: Chi phí vật tư trên từng khách hàng
            const ws3 = wb.addWorksheet('3_CHI_PHI_TREN_1_KHACH');
            ws3.columns = [
                { header: 'STT', key: 'stt', width: 6 },
                { header: 'Ngày', key: 'doc_date', width: 13 },
                { header: 'Mã đơn', key: 'order_code', width: 22 },
                { header: 'Cơ sở', key: 'branch', width: 10 },
                { header: 'Khách hàng', key: 'customer_name', width: 24 },
                { header: 'Chi tiết vật tư xuất', key: 'items_summary', width: 45 },
                { header: 'Chi phí vốn (Giá code)', key: 'total_cost', width: 20 },
                { header: 'Tổng giá bán', key: 'total_sell', width: 20 },
                { header: 'Lãi gộp', key: 'gross_profit', width: 20 }
            ];
            ws3.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
            ws3.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4338CA' } };
            data.customerOrders.forEach((o, idx) => {
                const row = ws3.addRow({ stt: idx + 1, ...o });
                [7, 8, 9].forEach(c => { row.getCell(c).numFmt = '#,##0'; });
            });
            const totalRow3 = ws3.addRow({
                customer_name: `TỔNG (${data.customerOrders.length} khách)`,
                total_cost: s.totalExportedCost,
                total_sell: s.totalExportedSell,
                gross_profit: s.totalGrossProfit
            });
            totalRow3.font = { bold: true };
            [7, 8, 9].forEach(c => { totalRow3.getCell(c).numFmt = '#,##0'; });

            const filename = `BaoCao_KeToan_Kho_${startDate}_${endDate}.xlsx`;
            res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
            await wb.xlsx.write(res);
            res.end();
        } catch (err) {
            console.error('[Accounting] export error:', err);
            return res.status(500).json({ success: false, message: err.message });
        }
    });
}
