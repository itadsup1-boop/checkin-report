import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pool from './index.js';

async function run() {
    const sql = await fs.readFile(
        fileURLToPath(new URL('./migrations/v74_customer_sales_approval.sql', import.meta.url)),
        'utf8'
    );
    await pool.query(sql);
    console.log('Migration v74 applied customer sales approval & split schema successfully.');
}

run()
    .catch(error => {
        console.error('Migration v74 failed:', error);
        process.exitCode = 1;
    })
    .finally(async () => pool.end());
