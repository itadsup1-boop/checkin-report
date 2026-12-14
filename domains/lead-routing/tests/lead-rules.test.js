import test from 'node:test';
import assert from 'node:assert/strict';
import {
    evaluateSlaAction,
    generateLeadCode,
    LEAD_STATUS,
    parsePageLeadText,
    pickNextTeleRoundRobin
} from '../domain/lead-rules.js';

test('parsePageLeadText tách đúng SĐT, tên, cơ sở US/UK, nguồn Page và dịch vụ', () => {
    const parsed = parsePageLeadText('/lead 0987.654.321 | Nguyễn Lan | UK | Page Ads | Căng chỉ');
    assert.deepEqual(parsed, {
        phone: '0987654321',
        phoneDigits: '0987654321',
        customerName: 'Nguyễn Lan',
        branchCode: 'UK',
        sourcePage: 'Page Ads',
        serviceInterest: 'Căng chỉ'
    });
});

test('pickNextTeleRoundRobin chia xoay vòng chuẩn và bỏ qua Tele cũ khi thu hồi SLA', () => {
    const team = [
        { telegram_id: '101', name: 'Tele A' },
        { telegram_id: '102', name: 'Tele B' },
        { telegram_id: '103', name: 'Tele C' }
    ];
    assert.equal(pickNextTeleRoundRobin(team, null).telegram_id, '101');
    assert.equal(pickNextTeleRoundRobin(team, '101').telegram_id, '102');
    assert.equal(pickNextTeleRoundRobin(team, '103').telegram_id, '101');
    assert.equal(pickNextTeleRoundRobin(team, '102', '102').telegram_id, '101');
});

test('evaluateSlaAction nhắc sau 10 phút và tự thu hồi sau 20 phút', () => {
    const now = Date.now();
    const rule = { sla_remind_minutes: 10, sla_reassign_minutes: 20 };
    assert.equal(evaluateSlaAction({ status: LEAD_STATUS.ASSIGNED, assigned_at: new Date(now - 5 * 60000) }, rule, now), 'NONE');
    assert.equal(evaluateSlaAction({ status: LEAD_STATUS.ASSIGNED, assigned_at: new Date(now - 12 * 60000), sla_reminded_at: null }, rule, now), 'REMIND');
    assert.equal(evaluateSlaAction({ status: LEAD_STATUS.ASSIGNED, assigned_at: new Date(now - 12 * 60000), sla_reminded_at: new Date(now - 2 * 60000) }, rule, now), 'NONE');
    assert.equal(evaluateSlaAction({ status: LEAD_STATUS.ASSIGNED, assigned_at: new Date(now - 22 * 60000), sla_reminded_at: new Date(now - 10 * 60000) }, rule, now), 'REASSIGN');
});

test('generateLeadCode định dạng chuẩn LEAD-YYYYMMDD-XXXX', () => {
    assert.equal(generateLeadCode('2026-12-14', 7), 'LEAD-20261214-0007');
});
