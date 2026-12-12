import test from 'node:test';
import assert from 'node:assert/strict';
import { configureUK, required } from '../infrastructure/postgres/uk-workflow.js';
import { isHandoverChat } from '../domain/handover-group.js';

test('UK handover review only on its own configured group', () => {
    const route = { enabled: true, uk_workflow: true, handover_group_id: '-123' };
    assert.equal(isHandoverChat('-123', route), true);
    assert.equal(isHandoverChat('-124', route), false);
    assert.equal(isHandoverChat('-123', { ...route, enabled: false }), false);
    assert.equal(isHandoverChat('-5277999287'), true);
});

test('reject incomplete mapping, duplicate IDs and Meditech IDs before writing', async () => {
    const ids = Object.fromEntries(required.map((key, i) => [key, '-' + (100 + i)]));
    await assert.rejects(configureUK({}, { reception: '-123' }), /Thiếu ID/);
    for (const sales of [ids.reception, '-5415333881', '-1002228375063']) {
        await assert.rejects(configureUK({}, { ...ids, sales }), /Trùng ID/);
    }
});
