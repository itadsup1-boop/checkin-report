import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import pool from './index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sqlPath = path.join(__dirname, 'migrations', 'v70_employee_roles.sql');

async function run() {
    const sql = fs.readFileSync(sqlPath, 'utf8');
    console.log('[Migration v70] Đang chạy v70_employee_roles.sql...');
    await pool.query(sql);
    const res = await pool.query('SELECT COUNT(*)::int AS total FROM employee_roles');
    console.log(`[Migration v70] Hoàn tất! Tổng số chức vụ trong employee_roles: ${res.rows[0].total}`);
    await pool.end();
}

run().catch(err => {
    console.error('[Migration v70] Lỗi:', err);
    process.exit(1);
});
