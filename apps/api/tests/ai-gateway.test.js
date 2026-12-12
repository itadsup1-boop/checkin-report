import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { registerAiGateway } from '../ai-gateway.js';

test('AI Gateway summary routes execute successfully without 500 errors', async () => {
    const executedQueries = [];
    const mockPool = {
        async query(sql, params) {
            executedQueries.push({ sql, params });
            if (sql.includes('tk_check_ins')) {
                return {
                    rows: [
                        { date: '2026-10-24', group_id: '-5470063387', group_name: 'Adsup', checkin_count: 5, approved_count: 5, pending_count: 0, rejected_count: 0 }
                    ]
                };
            }
            if (sql.includes('tk_penalties')) {
                return { rows: [] };
            }
            if (sql.includes('tk_leave_requests')) {
                return {
                    rows: [
                        { date: '2026-10-24', status: 'APPROVED', request_type: 'HALF_DAY_AM', late_minutes: 0, user_id: 'u1', employee_id: 'u1', employee_name: 'Trịnh Quốc Việt', group_id: '-5470063387', group_name: 'Adsup' }
                    ]
                };
            }
            if (sql.includes('tk_schedules')) {
                return {
                    rows: [
                        { date: '2026-10-24', group_id: '-5470063387', group_name: 'Adsup', schedule_count: 5, off_count: 1, working_count: 4 }
                    ]
                };
            }
            return { rows: [] };
        }
    };

    process.env.AI_API_KEY = 'test-secret-key';
    const app = express();
    registerAiGateway({ app, pool: mockPool });

    // Helper to simulate request
    async function makeRequest(path) {
        return new Promise((resolve) => {
            const req = {
                method: 'GET',
                url: path,
                path: path.split('?')[0],
                query: Object.fromEntries(new URLSearchParams(path.includes('?') ? path.split('?')[1] : '')),
                headers: { 'x-api-key': 'test-secret-key' },
                get(name) {
                    return this.headers[name.toLowerCase()];
                }
            };
            const res = {
                statusCode: 200,
                headers: {},
                setHeader(k, v) { this.headers[k] = v; },
                status(code) { this.statusCode = code; return this; },
                json(payload) {
                    resolve({ status: this.statusCode, body: payload });
                }
            };

            // Dispatch through express router
            app.handle(req, res, (err) => {
                if (err) resolve({ status: 500, error: err });
                else resolve({ status: 404 });
            });
        });
    }

    // 1. Test /api/ai/attendance/summary
    const resAtt = await makeRequest('/api/ai/attendance/summary?date=2026-10-24');
    assert.equal(resAtt.status, 200, `Expected 200, got ${resAtt.status}: ${JSON.stringify(resAtt.body)}`);
    assert.equal(resAtt.body.success, true);
    assert.equal(resAtt.body.checkins.length, 1);
    assert.ok(Array.isArray(resAtt.body.penalty_details), 'penalty_details should be an array');

    // 1b. Test with month parameter
    const resAttMonth = await makeRequest('/api/ai/attendance/summary?month=2026-10');
    assert.equal(resAttMonth.status, 200);
    assert.equal(resAttMonth.body.period.from, '2026-10-01');
    assert.equal(resAttMonth.body.period.to, '2026-10-31');

    // 1c. Test /api/ai/attendance/details
    const resAttDetails = await makeRequest('/api/ai/attendance/details?date=2026-10-24');
    assert.equal(resAttDetails.status, 200);
    assert.equal(resAttDetails.body.success, true);
    assert.equal(resAttDetails.body.count, 1);
    assert.equal(resAttDetails.body.data.length, 1);

    // 2. Test /api/ai/leave/summary
    const resLeave = await makeRequest('/api/ai/leave/summary?date=2026-10-24');
    assert.equal(resLeave.status, 200, `Expected 200, got ${resLeave.status}: ${JSON.stringify(resLeave.body)}`);
    assert.equal(resLeave.body.success, true);
    assert.equal(resLeave.body.data[0].employee_id, 'u1');
    assert.equal(resLeave.body.data[0].user_id, 'u1');

    // 3. Test /api/ai/schedules/summary
    const resSched = await makeRequest('/api/ai/schedules/summary?date=2026-10-24');
    assert.equal(resSched.status, 200, `Expected 200, got ${resSched.status}: ${JSON.stringify(resSched.body)}`);
    assert.equal(resSched.body.success, true);
    assert.equal(resSched.body.data[0].schedule_count, 5);

    // 4. Test /api/ai/kpi/summary
    const resKpi = await makeRequest('/api/ai/kpi/summary?from=2026-10-01&to=2026-10-24');
    assert.equal(resKpi.status, 200);
    assert.equal(resKpi.body.success, true);

    // 5. Test /api/ai/kpi/report-status
    const resKpiStatus = await makeRequest('/api/ai/kpi/report-status?date=2026-10-24');
    assert.equal(resKpiStatus.status, 200);
    assert.equal(resKpiStatus.body.success, true);

    // Verify SQL queries did NOT reference tk_groups
    for (const q of executedQueries) {
        assert.ok(!q.sql.includes('tk_groups'), `SQL query contained tk_groups: ${q.sql}`);
        assert.ok(!q.sql.includes('r.employee_id AS user_id'), `SQL query contained r.employee_id AS user_id: ${q.sql}`);
    }
});
