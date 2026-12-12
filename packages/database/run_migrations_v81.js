import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const sqlPath = path.resolve('packages/database/migrations/v81_customer_pipeline_and_fanout.sql');

try {
    await pool.query(fs.readFileSync(sqlPath, 'utf8'));

    // Cấu hình sẵn luồng đồng bộ liên nhóm chuẩn cho Meditech (có thể chỉnh sửa 100% trên Web Admin)
    const meditechRouting = {
        enabled: true,
        handover_group_id: '-1002019033581',   // 88. MEDITECH HỒ SƠ KH
        approval_group_id: '-1002204365419',   // 3. MEDI XÉT DUYỆT TÀI CHÍNH
        sales_group_id: '-5415333881',         // 66. BCDS MEDITECH
        warehouse_group_id: '-1002251518652',  // 66. MEDITECH XUẤT NHẬP KHO
        auto_sync_handover: true,
        auto_sync_approval: true,
        auto_sync_sales: false,
        auto_sync_warehouse: true
    };
    await pool.query(
        `UPDATE public.telegram_groups
         SET sync_routing = $1::jsonb
         WHERE telegram_group_id IN ('-1002019033581', '-1002204365419')
           AND (sync_routing IS NULL OR sync_routing = '{}'::jsonb)`,
        [JSON.stringify(meditechRouting)]
    );
    console.log('✅ Migration v81 applied & Meditech multi-group routing initialized!');
} finally {
    await pool.end();
}
