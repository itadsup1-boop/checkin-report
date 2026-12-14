import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    notifyTeamPageLate, teamPageLateText,
    effectiveShiftForRequest,
    snapshotSchedule
} from '../application/leave-request-service.js';

test('Team Page nhận đúng thời lượng, không lộ lý do và không gửi lặp khi duyệt lại', async () => {
    const event = { full_name: 'Nhân viên A', work_date: '14/12/2026', late_minutes: 60,
        status: 'APPROVED', reason: 'private', proof_url: 'secret', target: '-1' };
    const sent = [];
    const keys = new Set();
    let routed = false;
    const pool = { connect: async () => ({
        async query(sql, params) {
            if (sql.includes('FROM tk_leave_requests')) return { rows: routed ? [event] : [] };
            if (sql.startsWith('INSERT INTO telesale_cron_dedup')) {
                const before = keys.size;
                keys.add(params[0]);
                return { rowCount: keys.size - before };
            }
            if (sql.startsWith('DELETE FROM telesale_cron_dedup')) return { rowCount: Number(keys.delete(params[0])) };
            return {};
        }, release() {}
    }) };
    const notify = () => notifyTeamPageLate(pool, 1, '09:00', async (target, text) => sent.push({ target, text }));
    assert.equal(await notify(), false);
    routed = true;
    event.status = 'PENDING';
    assert.equal(await notify(), false);
    event.status = 'APPROVED';
    assert.equal(await notify(), true);
    assert.equal(await notify(), false);
    assert.equal(sent[0].target, '-1');
    assert.match(sent[0].text, /09:00 \(60 phút\)/);
    assert.match(teamPageLateText({ ...event, office: '00. Check in VP NGUYỄN KHANG' }), /Telesale Nguyễn Khang/);
    assert.match(teamPageLateText({ ...event, office: '00. CHECK IN vp Nam Đồng' }), /Telesale Nam Đồng/);
    assert.doesNotMatch(sent[0].text, /private|secret/);
    assert.doesNotMatch(teamPageLateText(event, '99:99'), /99:99/);
    event.status = 'REJECTED';
    assert.equal(await notify(), true);
    assert.equal(await notify(), false);
    assert.equal(sent.length, 2);
    assert.match(sent[1].text, /thu hồi/);
});

test('maps immediate leave request types to the effective schedule', () => {
    assert.equal(effectiveShiftForRequest('FULL_DAY'), 'OFF');
    assert.equal(effectiveShiftForRequest('HALF_DAY_AM'), 'HALF_DAY_PM_WORK');
    assert.equal(effectiveShiftForRequest('HALF_DAY_PM'), 'CA_SANG');
    assert.equal(effectiveShiftForRequest('LATE'), null);
});

test('captures enough schedule state to restore after rejection', () => {
    assert.deepEqual(snapshotSchedule(null), { existed: false });
    assert.deepEqual(snapshotSchedule({
        group_id: 'group-1',
        shift_type: 'CA_SANG',
        is_locked: false,
        proof_url: '/proof.jpg',
        updated_by: 'Admin A'
    }), {
        existed: true,
        groupId: 'group-1',
        shiftType: 'CA_SANG',
        isLocked: false,
        proofUrl: '/proof.jpg',
        updatedBy: 'Admin A'
    });
});

test('new requests are auto-accepted and group notification only exposes reject', () => {
    const route = fs.readFileSync(new URL('../application/save-leave-request.js', import.meta.url), 'utf8');

    assert.match(route, /createAutoAcceptedLeaveRequest\(\{/);
    assert.match(route, /ĐƠN ĐÃ ĐƯỢC TỰ ĐỘNG CHẤP NHẬN/);
    assert.match(route, /callback_data: `reject_leave_\$\{requestId\}`/);
    assert.doesNotMatch(route, /callback_data: `approve_leave_\$\{requestId\}`/);
});

test('only APPROVED requests affect absence and late penalty rules', () => {
    const penaltyRepo = fs.readFileSync(new URL('../infrastructure/postgres/penalty-repository.js', import.meta.url), 'utf8');
    const attendanceCronRepo = fs.readFileSync(new URL('../infrastructure/postgres/attendance-cron-repository.js', import.meta.url), 'utf8');

    assert.match(penaltyRepo, /UPPER\(r\.status\) = 'APPROVED'/);
    assert.match(attendanceCronRepo, /request_type = 'LATE'[\s\S]{0,120}status = 'APPROVED'/);
});

test('monthly late request quota: max 3 approved per month, rejects from 4th', async () => {
    const { getMonthDateRange, checkLateRequestMonthlyQuota, MAX_MONTHLY_LATE_REQUESTS } = await import('../domain/leave-request-rules.js');

    assert.equal(MAX_MONTHLY_LATE_REQUESTS, 3);

    const range = getMonthDateRange('2026-10-14');
    assert.equal(range.startOfMonth, '2026-10-01');
    assert.equal(range.endOfMonth, '2026-10-31');
    assert.equal(range.monthStr, '10/2026');

    // 0 approved requests used
    const q0 = checkLateRequestMonthlyQuota({ approvedCount: 0 });
    assert.equal(q0.isExceeded, false);
    assert.equal(q0.used, 0);
    assert.equal(q0.remaining, 3);

    // 2 approved requests used -> 3rd request is allowed
    const q2 = checkLateRequestMonthlyQuota({ approvedCount: 2 });
    assert.equal(q2.isExceeded, false);
    assert.equal(q2.used, 2);
    assert.equal(q2.remaining, 1);

    // 3 approved requests used -> 4th request is EXCEEDED (auto-rejected)
    const q3 = checkLateRequestMonthlyQuota({ approvedCount: 3 });
    assert.equal(q3.isExceeded, true);
    assert.equal(q3.used, 3);
    assert.equal(q3.remaining, 0);

    const route = fs.readFileSync(new URL('../application/save-leave-request.js', import.meta.url), 'utf8');
    assert.match(route, /countApprovedLateRequestsInMonth/);
    assert.match(route, /ĐÃ TỰ ĐỘNG TỪ CHỐI YÊU CẦU ĐI MUỘN/);
});

test('urgent leave requests do not credit checkin work', () => {
    const serviceContent = fs.readFileSync(new URL('../application/leave-request-service.js', import.meta.url), 'utf8');
    const reviewContent = fs.readFileSync(new URL('../application/review-leave-request.js', import.meta.url), 'utf8');

    assert.doesNotMatch(serviceContent, /creditClientMeetingCheckin/);
    assert.doesNotMatch(reviewContent, /creditClientMeetingCheckin/);
});

test('LATE request always auto-approves even if group approval_settings.leave_late is MANUAL', () => {
    const route = fs.readFileSync(new URL('../application/save-leave-request.js', import.meta.url), 'utf8');
    assert.match(route, /const approvalMode = isLate\s*\?\s*'AUTO'/);
});

test('getScheduleView accepts employee resolved in target timekeep group via resolved_group_id', async () => {
    const { createGetScheduleView } = await import('../application/get-schedule-view.js');
    const fakeMoment = () => {
        const api = {
            startOf: () => fakeMoment(),
            add: () => fakeMoment(),
            subtract: () => fakeMoment(),
            hours: () => fakeMoment(),
            minutes: () => fakeMoment(),
            seconds: () => fakeMoment(),
            utcOffset: () => fakeMoment(),
            format: () => '2026-12-13',
            isSameOrAfter: () => false
        };
        return api;
    };
    const { getScheduleView } = createGetScheduleView({
        repository: {
            findGroupByTelegramGroupId: async () => ({ id: 'timekeep-g1', bot_role: 'timekeep', schedule_registration_open: true }),
            findSchedulesInRange: async () => [],
            findGroupSchedulesInRange: async () => [],
            findGroupEmployees: async () => [],
            countApprovedLateRequestsInMonth: async () => 0
        },
        checkinRepository: { findCheckInOfDay: async () => null },
        findEmployeeContext: async () => ({ id: 'emp-toan', full_name: 'Toàn', role: 'Kỹ thuật viên', group_id: 'customer-g2', resolved_group_id: 'timekeep-g1' }),
        isSystemAdmin: () => false,
        moment: fakeMoment
    });
    const out = await getScheduleView({ telegramId: '8938829155', chatId: '-1002224124601', action: 'leave' });
    assert.equal(out.ok, true);
    assert.equal(out.data.user.full_name, 'Toàn');
});


