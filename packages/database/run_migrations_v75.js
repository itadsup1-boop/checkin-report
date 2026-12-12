import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pool from './index.js';

async function run() {
    const sql = await fs.readFile(
        fileURLToPath(new URL('./migrations/v75_customer_custom_forms.sql', import.meta.url)),
        'utf8'
    );
    await pool.query(sql);
    console.log('Migration v75 applied custom forms & approval fields successfully.');
}

run()
    .catch(error => {
        console.error('Migration v75 failed:', error);
        process.exitCode = 1;
    })
    .finally(async () => pool.end());
