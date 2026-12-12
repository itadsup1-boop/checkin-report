import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const sqlPath = path.resolve('packages/database/migrations/v80_reminder_reconcile_config.sql');

try {
    const sql = fs.readFileSync(sqlPath, 'utf8');
    await pool.query(sql);

    // Tạo sẵn 1 lịch đối soát mẫu lúc 21:30 hằng ngày cho nhóm 3. MEDI XÉT DUYỆT TÀI CHÍNH nếu chưa có
    await pool.query(`
        INSERT INTO public.group_reminder_rules
            (group_id, rule_type, title, message, schedule_time, days_of_week, target_mode, target_positions, target_telegram_ids, is_active, config)
        SELECT tg.id, 'RECONCILE',
               'Đối soát chênh lệch Xét duyệt ↔ Doanh số cuối ngày',
               'Tự động so khớp dữ liệu Báo cáo xét duyệt (Bot) với bảng Doanh số Kế toán.',
               '21:30', '[1,2,3,4,5,6,7]'::jsonb, 'POSITION', '["Kế toán","Quản lý"]'::jsonb, '[]'::jsonb, true,
               '{"source_tab":"DT chi tiết ngày","bot_tab":"DT TỰ ĐỘNG (BOT)","only_alert_on_diff":false,"min_diff_vnd":0}'::jsonb
        FROM public.telegram_groups tg
        WHERE tg.telegram_group_id = '-1002204365419'
          AND NOT EXISTS (
              SELECT 1 FROM public.group_reminder_rules r
              WHERE r.group_id = tg.id AND r.rule_type = 'RECONCILE'
          )
    `);
    console.log('✅ Migration v80 applied successfully!');
} finally {
    await pool.end();
}
