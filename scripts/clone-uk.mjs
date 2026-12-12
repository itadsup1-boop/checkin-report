// node scripts/clone-uk.mjs reception=-... handover=-... profile=-... approval=-... sales=-... [--apply]
import pool from '../packages/database/index.js';
import { configureUK, required } from '../domains/customer/infrastructure/postgres/uk-workflow.js';

const db = await pool.connect();
try {
    const args = process.argv.slice(2);
    const ids = {};
    for (const arg of args) {
        if (arg === '--apply') continue;
        const [key, value] = arg.split('=');
        if (!required.includes(key) || !/^-[0-9]+$/.test(value) || ids[key]) throw Error('Sai tham số: ' + key);
        ids[key] = value;
    }
    await db.query('BEGIN');
    const result = await configureUK(db, ids);
    const apply = args.includes('--apply');
    await db.query(apply ? 'COMMIT' : 'ROLLBACK');
    console.log(apply ? 'Đã áp dụng' : 'Xem trước', result);
} catch (error) {
    await db.query('ROLLBACK');
    console.error(error.message);
    process.exitCode = 1;
} finally {
    db.release();
    await pool.end();
}
