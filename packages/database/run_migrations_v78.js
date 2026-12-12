import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pool from './index.js';

async function run() {
    const sql = await fs.readFile(
        fileURLToPath(new URL('./migrations/v78_customer_edit_approval.sql', import.meta.url)),
        'utf8'
    );
    await pool.query(sql);
    console.log('Migration v78 applied pending edit approval columns successfully.');
}

run()
    .catch(error => {
        console.error('Migration v78 failed:', error);
        process.exitCode = 1;
    })
    .finally(async () => pool.end());
