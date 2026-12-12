import test from 'node:test';
import assert from 'node:assert/strict';
import { dailyRows } from '../infrastructure/google-sheet/live-sales-report.js';
import { withSalesSyncLock } from '../infrastructure/postgres/sales-sync-lock.js';

test('month rollover clears old days and includes leap day', () => {
    const days = dailyRows([{ period: '02/2028', day: 29, total: 1, paid: '9000' }]);
    assert.equal(days[28][3], 9000);
    assert.equal(days[0][3], 0);
    assert.equal(days[29][0], null);
    assert.equal(dailyRows([{ period: '02/2027', day: 0 }])[28][0], null);
});

test('sync uses fresh sheet row and ignores deleted and unrelated records', async () => {
    const queries = [];
    const row = { id: 'a', sales_sheet_row_number: 7, sales_sheet_id: 'sheet' };
    const pool = { connect: async () => ({
        query: async sql => { queries.push(sql); return { rows: [row] }; },
        release() {}
    }) };
    const result = await withSalesSyncLock(pool, 'sheet', { id: 'a' }, async current => {
        assert.equal(current.sales_sheet_row_number, 7);
        return { synced: true, rowNumber: 7 };
    });
    assert.ok(result.synced);
    assert.match(queries[1], /advisory_xact_lock/);
    assert.equal(queries.at(-1), 'COMMIT');
    assert.equal((await withSalesSyncLock(pool, 'wrong', row, assert.fail)).synced, false);
    row.workflow_stage = 'DELETED';
    assert.equal((await withSalesSyncLock(pool, 'sheet', row, assert.fail)).synced, false);
    assert.equal(queries.at(-1), 'ROLLBACK');
});
