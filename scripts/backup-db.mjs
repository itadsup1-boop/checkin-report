/**
 * Backup toàn bộ Database PostgreSQL (tất cả bảng trong schema `public`) ra file JSON
 * kèm metadata để có thể đối chiếu / khôi phục nhanh trước mọi đợt nâng cấp lớn.
 */

import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const outDir = path.resolve('..', '..', 'backups');
fs.mkdirSync(outDir, { recursive: true });

const vn = new Date(Date.now() + 7 * 3600 * 1000);
const stamp = vn.toISOString().replace(/[-:]/g, '').replace('T', '_').slice(0, 15);
const dbFile = path.join(outDir, `db_backup_${stamp}.json`);

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
    const tablesRes = await pool.query(`
        SELECT table_name
        FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
        ORDER BY table_name ASC
    `);
    const snapshot = {
        created_at: new Date().toISOString(),
        tables: {}
    };
    let totalRows = 0;
    for (const { table_name } of tablesRes.rows) {
        const rowsRes = await pool.query(`SELECT * FROM public."${table_name.replace(/"/g, '""')}"`);
        snapshot.tables[table_name] = rowsRes.rows;
        totalRows += rowsRes.rows.length;
    }
    fs.writeFileSync(dbFile, JSON.stringify(snapshot, null, 2), 'utf8');
    const sizeMb = (fs.statSync(dbFile).size / (1024 * 1024)).toFixed(2);
    console.log(`DB_BACKUP_OK: ${dbFile} (${tablesRes.rows.length} tables, ${totalRows} rows, ${sizeMb} MB)`);
} finally {
    await pool.end();
}
