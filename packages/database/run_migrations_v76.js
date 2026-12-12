import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pool from './index.js';

async function run() {
    const sql = await fs.readFile(
        fileURLToPath(new URL('./migrations/v76_group_sales_member_roles.sql', import.meta.url)),
        'utf8'
    );
    await pool.query(sql);
    console.log('Migration v76 created group_sales_member_roles successfully.');
}

run()
    .catch(error => {
        console.error('Migration v76 failed:', error);
        process.exitCode = 1;
    })
    .finally(async () => pool.end());
