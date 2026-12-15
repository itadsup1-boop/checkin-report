import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describeTeamDay, createGetPersonalStats } from '../../domains/timekeep/application/get-personal-stats.js';
import moment from 'moment';

test('theo dõi tuần tách OFF, nghỉ nửa buổi, đơn xin muộn và giờ thực tế', () => {
    const base = { date: '2026-12-14', shift_type: 'CA_9_17', arrival: '08:50', departure: '16:45' };
    const early = describeTeamDay({ ...base, types: ['LATE'], minutes: 30 });
    assert.equal(early.requested, 30);
    assert.equal(early.delta, -10);
    assert.equal(early.earlyOut, 15);
    assert.equal(describeTeamDay({ ...base, arrival: '09:32' }).delta, 32);
    assert.equal(describeTeamDay({ ...base, shift_type: 'OFF' }).rest, 0);
    assert.equal(describeTeamDay({ ...base, types: ['HALF_DAY_PM'] }).rest, 0.5);
    assert.equal(describeTeamDay({ ...base, types: ['FULL_DAY','HALF_DAY_AM'] }).rest, 1);
    assert.equal(describeTeamDay({ ...base, arrival: null }).delta, null);
});

test('chỉ quản lý đã xác thực đúng nhóm mới nhận chi tiết tuần', async () => {
    const user = { id: 'u', group_id: 'g', resolved_group_id: 'g', role: 'admin' };
    const { getPersonalStats } = createGetPersonalStats({
        moment, isSystemAdmin: () => false, findEmployeeContext: async () => user,
        scheduleRepository: { findGroupByTelegramGroupId: async () => ({ id: 'g' }) },
        attendanceRepository: { findGroupSchedulesForRange: async () => [], findLatePenaltiesInRange: async () => [],
            findTeamWeek: async () => [] }
    });
    const read = async verified => (await getPersonalStats({ telegramId: '1', chatId: '2', verified })).data.team_week;
    assert.equal(await read(false), undefined);
    assert.deepEqual(await read(true), []);
    user.group_id = 'other';
    assert.equal(await read(true), undefined);
    user.group_id = 'g';
    user.role = 'employee';
    assert.equal(await read(true), undefined);
});

import { findEmployeeForTimekeepContext } from './timekeep-employee-context.js';

test('ưu tiên hồ sơ của đúng nhóm khi một Telegram ID thuộc nhiều nhóm', async () => {
    const expected = { id: 'mdt-employee', full_name: 'Trang' };
    const calls = [];
    const pool = {
        async query(sql, params) {
            calls.push({ sql, params });
            return { rows: [expected] };
        }
    };

    const employee = await findEmployeeForTimekeepContext(pool, 8031762214, -1002224124601);

    assert.equal(employee, expected);
    assert.equal(calls.length, 1);
    assert.match(calls[0].sql, /telegram_group\.telegram_group_id = \$2/);
    assert.deepEqual(calls[0].params, ['8031762214', '-1002224124601']);
});

test('chỉ dùng hồ sơ toàn cục làm dự phòng khi không có hồ sơ trong nhóm', async () => {
    const fallback = { id: 'fallback-employee' };
    const pool = {
        calls: 0,
        async query() {
            this.calls += 1;
            return this.calls === 1 ? { rows: [] } : { rows: [fallback] };
        }
    };

    const employee = await findEmployeeForTimekeepContext(pool, '123', '-456');

    assert.equal(employee, fallback);
    assert.equal(pool.calls, 2);
});

test('nhận diện telegram_id dạng chuỗi nhiều ID phân tách dấu phẩy và ưu tiên hồ sơ timekeep đang có lịch hôm nay', async () => {
    const calls = [];
    const pool = {
        async query(sql, params) {
            calls.push({ sql, params });
            return { rows: calls.length === 1 ? [] : [{ id: 'emp-timekeep-active' }] };
        }
    };

    const employee = await findEmployeeForTimekeepContext(pool, 8655607118, -5589101669);

    assert.equal(employee.id, 'emp-timekeep-active');
    assert.equal(calls.length, 2);
    assert.match(calls[0].sql, /string_to_array\(replace\(COALESCE\(employee\.telegram_id, ''\), ' ', ''\), ','\)/);
    assert.match(calls[1].sql, /g\.bot_role = 'timekeep'/);
    assert.match(calls[1].sql, /tk_schedules s/);
    assert.match(calls[1].sql, /Asia\/Bangkok/);
    assert.match(calls[1].sql, /COALESCE\(gm\.status, 'ACTIVE'\) <> 'PAUSED'/);
});

test('mọi API chấm công theo nhóm dùng chung bộ nhận diện hồ sơ', () => {
    // 5 dịch vụ chuyển vào domains/timekeep/application/ đều gọi qua
    // findEmployeeContext (bó sẵn findEmployeeForTimekeepContext + pool ở
    // domains/timekeep/index.js) thay vì tự viết SQL lấy hồ sơ riêng.
    const domainFiles = [
        'get-schedule-view.js', 'save-weekly-schedule.js', 'save-leave-request.js',
        'save-checkin.js', 'get-personal-stats.js'
    ];
    let usageCount = 0;
    for (const file of domainFiles) {
        const source = fs.readFileSync(
            new URL(`../../domains/timekeep/application/${file}`, import.meta.url), 'utf8');
        const matches = source.match(/findEmployeeContext\(telegramId, chatId\)/g) || [];
        assert.ok(matches.length > 0, `${file} phải gọi findEmployeeContext`);
        usageCount += matches.length;
    }
    assert.equal(usageCount, 5);

    const personalStatsSource = fs.readFileSync(
        new URL('../../domains/timekeep/application/get-personal-stats.js', import.meta.url), 'utf8');
    assert.doesNotMatch(
        personalStatsSource,
        /SELECT id, full_name, role, group_id FROM employees WHERE telegram_id = \$1 LIMIT 1/
    );
});
