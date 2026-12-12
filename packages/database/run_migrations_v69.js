import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pool from './index.js';

async function run() {
    const sql = await fs.readFile(fileURLToPath(new URL('./migrations/v69_branch_report_kpi.sql', import.meta.url)), 'utf8');
    await pool.query(sql);
    console.log('Migration v69 created branch_employee_kpis table successfully.');
}

run()
    .catch(error => {
        console.error('Migration v69 failed:', error);
        process.exitCode = 1;
    })
    .finally(async () => pool.end());
