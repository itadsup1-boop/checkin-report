import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pool from './index.js';

async function run() {
    const sql = await fs.readFile(fileURLToPath(new URL('./migrations/v72_branch_report_kpi_split.sql', import.meta.url)), 'utf8');
    await pool.query(sql);
    console.log('Migration v72 added split KPI columns to branch_employee_kpis successfully.');
}

run()
    .catch(error => {
        console.error('Migration v72 failed:', error);
        process.exitCode = 1;
    })
    .finally(async () => pool.end());
