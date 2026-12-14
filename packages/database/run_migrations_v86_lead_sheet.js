/**
 * Migration v86: Bổ sung cấu hình Google Sheet nguồn của Team Page (source_sheet_id, source_sheet_tab)
 * vào `crm_lead_routing_rules` và `source_sheet_row` vào `crm_leads` để đồng bộ 2 chiều Sheet <-> Telegram.
 */
import 'dotenv/config';
import pool from './index.js';

export async function runMigrationV86(db = pool) {
    await db.query(`
        ALTER TABLE public.crm_lead_routing_rules
            ADD COLUMN IF NOT EXISTS source_sheet_id VARCHAR(256),
            ADD COLUMN IF NOT EXISTS source_sheet_tab VARCHAR(128);

        ALTER TABLE public.crm_leads
            ADD COLUMN IF NOT EXISTS source_sheet_id VARCHAR(256),
            ADD COLUMN IF NOT EXISTS source_sheet_tab VARCHAR(128),
            ADD COLUMN IF NOT EXISTS source_sheet_row INTEGER;
    `);
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
    runMigrationV86(pool)
        .then(() => {
            console.log('✅ Migration v86 (source_sheet_id & 2-way lead sheet sync) hoàn tất.');
            return pool.end();
        })
        .catch(err => {
            console.error('❌ Migration v86 lỗi:', err);
            process.exit(1);
        });
}
