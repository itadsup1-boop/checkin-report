import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pool from './index.js';

async function run() {
    const sql = await fs.readFile(fileURLToPath(new URL('./migrations/v68_branch_report.sql', import.meta.url)), 'utf8');
    await pool.query(sql);
    console.log('Migration v68 created branch_report tables successfully.');
}

run()
    .catch(error => {
        console.error('Migration v68 failed:', error);
        process.exitCode = 1;
    })
    .finally(async () => pool.end());
