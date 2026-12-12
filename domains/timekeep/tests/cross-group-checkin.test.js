import test from 'node:test';
import assert from 'node:assert/strict';
import moment from 'moment';
import { createGetScheduleView } from '../application/get-schedule-view.js';
import { createSaveCheckin } from '../application/save-checkin.js';
import { registerVideoCheckinHandler } from '../interfaces/telegram/register-video-checkin-handler.js';
import { createAttendanceCronRepository } from '../infrastructure/postgres/attendance-cron-repository.js';
import { createPenaltyRepository } from '../infrastructure/postgres/penalty-repository.js';
import { createCheckinRepository } from '../infrastructure/postgres/checkin-repository.js';

function makeScheduleViewService({
    user = { id: 'emp-home', group_id: 'grp-home', role: 'Marketing', full_name: 'Huệ' },
    group = { id: 'grp-other', bot_role: 'timekeep', schedule_registration_open: true },
    existingCheckin = null
} = {}) {
    return createGetScheduleView({
        repository: {
            findGroupByTelegramGroupId: async () => group,
            findGroupRegistrationFlag: async () => true,
            findSchedulesInRange: async () => [],
            findGroupSchedulesInRange: async () => [],
            countApprovedLateRequestsInMonth: async () => 0
        },
        checkinRepository: {
            findCheckInOfDay: async () => existingCheckin
        },
        findEmployeeContext: async () => ({ ...user }),
        isSystemAdmin: () => false,
        moment
    }).getScheduleView;
}

test('getScheduleView: action=checkin cho phép nhân viên ở nhóm khác mở check-in và thấy has_checkin_today từ hồ sơ anh em', async () => {
    const getScheduleView = makeScheduleViewService({
        existingCheckin: {
            user_id: 'emp-sibling',
            check_in_time: '2026-11-11 08:25:00',
            checkout_time: null
        }
    });

    const res = await getScheduleView({ telegramId: '8655607118', chatId: '-100999', action: 'checkin' });

    assert.equal(res.ok, true);
    assert.equal(res.data.has_checkin_today, true);
    assert.equal(res.data.existing_checkin.check_in_time, '2026-11-11 08:25:00');
});

test('getScheduleView: vẫn chặn nhân viên nhóm khác khi mở đăng ký lịch hoặc action khác checkin', async () => {
    const getScheduleView = makeScheduleViewService();

    const resSchedule = await getScheduleView({ telegramId: '8655607118', chatId: '-100999', action: 'schedule' });
    assert.equal(resSchedule.ok, false);
    assert.equal(resSchedule.status, 404);
    assert.match(resSchedule.message, /chưa đăng ký tài khoản trong nhóm này/);

    const resLeave = await getScheduleView({ telegramId: '8655607118', chatId: '-100999', action: 'leave' });
    assert.equal(resLeave.ok, false);
    assert.equal(resLeave.status, 404);
});

test('getScheduleView: chặn nhóm không phải timekeep (bot_role=warehouse) dù action=checkin', async () => {
    const getScheduleView = makeScheduleViewService({
        group: { id: 'grp-wh', bot_role: 'warehouse', schedule_registration_open: true }
    });

    const res = await getScheduleView({ telegramId: '8655607118', chatId: '-100wh', action: 'checkin' });

    assert.equal(res.ok, false);
    assert.equal(res.status, 403);
    assert.match(res.message, /không được cấu hình chức năng chấm công/);
});

test('saveCheckin: cho phép check-in chéo cơ sở qua Mini App theo nhóm đang thao tác và chặn nhóm ngoài timekeep', async () => {
    const insertedCheckins = [];
    const recordedCheckouts = [];
    const clearedPenalties = [];
    let currentGroup = { id: 'grp-branch-b', telegram_group_id: '-100branch', bot_role: 'timekeep' };
    let currentExisting = null;

    const fakeMoment = (...args) => {
        if (args.length === 0) return moment('2026-11-11 08:20:00 +07:00', 'YYYY-MM-DD HH:mm:ss Z');
        return moment(...args);
    };
    Object.assign(fakeMoment, moment);

    const { saveCheckin } = createSaveCheckin({
        checkinRepository: {
            findCheckInOfDay: async () => currentExisting,
            insertCheckIn: async data => insertedCheckins.push(data),
            recordCheckOut: async data => recordedCheckouts.push(data),
            clearCheckoutPenalty: async data => clearedPenalties.push(data),
            findGroupPolicy: async () => ({
                group_id: 'grp-branch-b',
                bot_role: 'timekeep',
                attendance_policy: 'MARKETING',
                marketing_checkin_deadline: '08:30:00',
                marketing_late_cutoff: '09:30:00',
                checkout_min_time: '18:30:00',
                effective_start_date: '2026-09-25'
            }),
            findUserScheduleOfDay: async () => ({ shift_type: 'CA_2' }),
            findApprovedLateLeaveRequest: async () => null,
            getMonthlyAttendancePenaltyStats: async () => ({ lateCount: 0, penaltyCount: 0, totalPenaltyAmount: 0 })
        },
        scheduleRepository: {
            findGroupByTelegramGroupId: async () => currentGroup,
            findTelegramGroupId: async () => '-100home'
        },
        findEmployeeContext: async () => ({
            id: 'emp-home',
            group_id: 'grp-home',
            full_name: 'Huệ',
            role: 'Content'
        }),
        isSystemAdmin: () => false,
        moment: fakeMoment,
        fs: { mkdirSync: () => {}, writeFileSync: () => {} },
        path: {
            extname: file => (file.endsWith('.mp4') ? '.mp4' : '.jpg'),
            join: (...parts) => parts.join('/')
        },
        exec: (cmd, cb) => cb(null),
        bot: {},
        sendVideoToRoleGroup: async () => {},
        sendPhotoToRoleGroup: async () => {},
        uploadDir: '/tmp',
        syncSheets: async () => {}
    });

    // 1. Check-in chéo cơ sở vào grp-branch-b
    const resCheckin = await saveCheckin({
        body: { chat_id: '-100branch', telegram_id: '8655607118', latitude: '21.028511', longitude: '105.854444' },
        file: { path: '/tmp/cross.mp4', filename: 'cross.mp4' }
    });
    assert.equal(resCheckin.ok, true);
    assert.equal(resCheckin.isCheckout, false);
    assert.equal(insertedCheckins.length, 1);
    assert.equal(insertedCheckins[0].groupId, 'grp-branch-b');
    assert.equal(insertedCheckins[0].userId, 'emp-home');

    // 2. Check-out chéo khi lượt check-in trong ngày thuộc hồ sơ anh em 'emp-sibling-mdt'
    currentExisting = {
        id: 'ci-1',
        user_id: 'emp-sibling-mdt',
        check_in_time: '2026-11-11 08:20:00'
    };
    const fakeCheckoutMoment = (...args) => {
        if (args.length === 0) return moment('2026-11-11 18:45:00 +07:00', 'YYYY-MM-DD HH:mm:ss Z');
        return moment(...args);
    };
    Object.assign(fakeCheckoutMoment, moment);
    const { saveCheckin: saveCheckout } = createSaveCheckin({
        checkinRepository: {
            findCheckInOfDay: async () => currentExisting,
            insertCheckIn: async () => {},
            recordCheckOut: async data => recordedCheckouts.push(data),
            clearCheckoutPenalty: async data => clearedPenalties.push(data),
            findGroupPolicy: async () => ({ attendance_policy: 'MARKETING', checkout_min_time: '18:30:00' }),
            findUserScheduleOfDay: async () => null,
            findApprovedLateLeaveRequest: async () => null
        },
        scheduleRepository: {
            findGroupByTelegramGroupId: async () => currentGroup,
            findTelegramGroupId: async () => '-100branch'
        },
        findEmployeeContext: async () => ({ id: 'emp-branch', group_id: 'grp-branch-b', full_name: 'Huệ', role: 'Content' }),
        isSystemAdmin: () => false,
        moment: fakeCheckoutMoment,
        fs: { mkdirSync: () => {}, writeFileSync: () => {} },
        path: { extname: () => '.jpg', join: (...parts) => parts.join('/') },
        exec: (cmd, cb) => cb(null),
        bot: {},
        sendVideoToRoleGroup: async () => {},
        sendPhotoToRoleGroup: async () => {},
        uploadDir: '/tmp',
        syncSheets: async () => {}
    });

    const resCheckout = await saveCheckout({
        body: { chat_id: '-100branch', telegram_id: '8655607118', latitude: '21.028511', longitude: '105.854444' },
        file: { path: '/tmp/desk.jpg', filename: 'desk.jpg' }
    });
    assert.equal(resCheckout.ok, true);
    assert.equal(resCheckout.isCheckout, true);
    assert.equal(recordedCheckouts[0].userId, 'emp-sibling-mdt');
    assert.equal(clearedPenalties[0].userId, 'emp-sibling-mdt');

    // 3. Chặn nhóm ngoài timekeep
    currentGroup = { id: 'grp-wh', telegram_group_id: '-100wh', bot_role: 'warehouse' };
    const resBlocked = await saveCheckin({
        body: { chat_id: '-100wh', telegram_id: '8655607118' },
        file: { path: '/tmp/cross.mp4', filename: 'cross.mp4' }
    });
    assert.equal(resBlocked.ok, false);
    assert.equal(resBlocked.status, 403);
});

test('registerVideoCheckinHandler: cho phép check-in chéo nhóm timekeep, chống tạo lượt thứ 2 qua hồ sơ anh em, check-out đúng userId gốc và bỏ qua nhóm ngoài timekeep', async () => {
    let handler;
    const insertedCheckins = [];
    const recordedCheckouts = [];
    let policy = { group_id: 'grp-branch-mkt', bot_role: 'timekeep', attendance_policy: 'MARKETING', marketing_checkin_deadline: '08:30:00', checkout_min_time: '18:30:00', effective_start_date: '2026-09-25' };
    let existingCheckin = null;

    registerVideoCheckinHandler({
        bot: { on: (_events, fn) => { handler = fn; } },
        checkinRepository: {
            findGroupPolicy: async () => policy,
            findCheckInOfDay: async () => existingCheckin,
            findUserScheduleOfDay: async () => ({ shift_type: 'CA_SANG' }),
            findApprovedLateLeaveRequest: async () => null,
            insertCheckIn: async data => insertedCheckins.push(data),
            recordCheckOut: async data => recordedCheckouts.push(data)
        },
        findEmployeeContext: async () => ({ id: 'emp-home', group_id: 'grp-home', full_name: 'Vũ Quang Long', role: 'Marketing' }),
        syncSheets: async () => {},
        moment
    });

    // 1. Nhóm warehouse -> bỏ qua hoàn toàn
    policy = { group_id: 'grp-wh', bot_role: 'warehouse', attendance_policy: 'CLINIC' };
    const repliesWh = [];
    let nextWh = false;
    await handler({
        chat: { id: -100777, type: 'supergroup' },
        message: {
            message_id: 1,
            from: { id: 8239532242, first_name: 'Long' },
            date: moment('2026-11-11 08:25:00 +07:00', 'YYYY-MM-DD HH:mm:ss Z').unix(),
            caption: 'check in',
            video: { file_id: 'vid_wh' }
        },
        reply: async text => repliesWh.push(text)
    }, () => { nextWh = true; });
    assert.equal(nextWh, true);
    assert.equal(repliesWh.length, 0);
    assert.equal(insertedCheckins.length, 0);

    // 2. Check-in chéo nhóm Marketing (ghi nhận theo group_id của nhóm thực tế check-in)
    policy = { group_id: 'grp-branch-mkt', bot_role: 'timekeep', attendance_policy: 'MARKETING', marketing_checkin_deadline: '08:30:00', checkout_min_time: '18:30:00', effective_start_date: '2026-09-25' };
    const repliesCross = [];
    await handler({
        chat: { id: -5470063387, type: 'supergroup' },
        message: {
            message_id: 2,
            from: { id: 8239532242, first_name: 'Long' },
            date: moment('2026-11-11 08:25:00 +07:00', 'YYYY-MM-DD HH:mm:ss Z').unix(),
            caption: 'Long check in',
            video: { file_id: 'vid_cross_1' },
            location: { latitude: 21.028511, longitude: 105.854444 }
        },
        reply: async text => repliesCross.push(text)
    }, () => {});
    assert.equal(insertedCheckins.length, 1);
    assert.equal(insertedCheckins[0].groupId, 'grp-branch-mkt');
    assert.equal(insertedCheckins[0].userId, 'emp-home');
    assert.match(repliesCross[0], /CHECK-IN HỢP LỆ/);

    // 3. Nhóm Clinic khác: đã có check-in từ hồ sơ anh em ('emp-sibling-other') -> không tạo dòng check-in thứ 2
    policy = { group_id: 'grp-clinic-2', bot_role: 'timekeep', attendance_policy: 'CLINIC' };
    existingCheckin = { id: 'ci-sibling', user_id: 'emp-sibling-other', check_in_time: '2026-11-11 08:25:00' };
    const repliesDup = [];
    await handler({
        chat: { id: -1002224124601, type: 'supergroup' },
        message: {
            message_id: 3,
            from: { id: 8239532242, first_name: 'Long' },
            date: moment('2026-11-11 09:00:00 +07:00', 'YYYY-MM-DD HH:mm:ss Z').unix(),
            caption: 'check in',
            video: { file_id: 'vid_dup_clinic' },
            location: { latitude: 21.028511, longitude: 105.854444 }
        },
        reply: async text => repliesDup.push(text)
    }, () => {});
    assert.equal(insertedCheckins.length, 1, 'Không được insert lượt thứ 2');
    assert.match(repliesDup[0], /hôm nay bạn đã check-in rồi/);

    // 4. Check-out từ nhóm khác: cập nhật đúng userId gốc của lượt check-in
    policy = { group_id: 'grp-branch-mkt', bot_role: 'timekeep', attendance_policy: 'MARKETING', checkout_min_time: '18:30:00', effective_start_date: '2026-09-25' };
    const repliesCheckout = [];
    await handler({
        chat: { id: -5470063387, type: 'supergroup' },
        message: {
            message_id: 4,
            from: { id: 8239532242, first_name: 'Long' },
            date: moment('2026-11-11 18:40:00 +07:00', 'YYYY-MM-DD HH:mm:ss Z').unix(),
            caption: 'check out',
            photo: [{ file_id: 'photo_checkout' }],
            location: { latitude: 21.028511, longitude: 105.854444 }
        },
        reply: async text => repliesCheckout.push(text)
    }, () => {});
    assert.equal(recordedCheckouts.length, 1);
    assert.equal(recordedCheckouts[0].userId, 'emp-sibling-other');
    assert.match(repliesCheckout[0], /CHECK-OUT THÀNH CÔNG/);
});

test('SQL repositories: nhắc ca, phạt 14:00 và check-in dùng nhận diện nhân sự toàn hệ thống theo telegram_id', async () => {
    const queries = [];
    const db = {
        async query(sql, params) {
            queries.push({ sql, params });
            return { rows: [] };
        }
    };

    const cronRepo = createAttendanceCronRepository({ pool: db });
    await cronRepo.findUncheckedForShift({ groupUuid: 'g1', date: '2026-11-11', shiftTypes: ['CA_SANG'], telegramGroupId: '-1001' });
    await cronRepo.findLateForShift({ groupUuid: 'g1', date: '2026-11-11', shiftTypes: ['CA_SANG'], telegramGroupId: '-1001' });
    await cronRepo.findApprovedLateRequestsForShift({ groupUuid: 'g1', date: '2026-11-11', shiftTypes: ['CA_SANG'], telegramGroupId: '-1001' });
    await cronRepo.findFirstCheckInsOfDay('2026-11-11');

    const penaltyRepo = createPenaltyRepository();
    await penaltyRepo.findAbsenceCandidates(db, {
        date: '2026-11-11', workingShifts: ['CA_SANG'], leaveRequestTypes: ['FULL_DAY'],
        requireScheduleBeforeShift: true, groupId: null, userId: null
    });

    const checkinRepo = createCheckinRepository({ pool: db });
    await checkinRepo.insertCheckIn({
        groupId: 'g-branch', userId: 'u-1', date: '2026-11-11',
        checkInTime: '2026-11-11 08:20:00', videoUrl: 'vid-1'
    });
    await checkinRepo.findCheckInOfDay({ userId: 'u-1', date: '2026-11-11' });
    await checkinRepo.findUserScheduleOfDay('u-1', '2026-11-11');

    // 3 truy vấn nhắc/báo muộn kiểm tra check-in trên toàn hệ thống theo telegram_id
    for (const q of queries.slice(0, 3)) {
        assert.match(q.sql, /FROM tk_check_ins c_any/);
        assert.match(q.sql, /string_to_array\(replace\(COALESCE\(u\.telegram_id/);
    }
    // findFirstCheckInsOfDay dò lịch anh em bằng LEFT JOIN LATERAL
    assert.match(queries[3].sql, /LEFT JOIN LATERAL/);
    assert.match(queries[3].sql, /FROM tk_schedules s/);

    // findAbsenceCandidates kiểm tra check-in toàn hệ thống
    assert.match(queries[4].sql, /FROM tk_check_ins c_any/);
    assert.match(queries[4].sql, /string_to_array\(replace\(COALESCE\(e\.telegram_id/);

    // insertCheckIn cập nhật group_id, ghi nhận trạng thái cả nhóm check-in lẫn nhóm gốc và xóa LATE_NOTIFIED chưa chốt của hồ sơ anh em
    assert.match(queries[5].sql, /group_id = EXCLUDED\.group_id/);
    assert.match(queries[6].sql, /SELECT \$1::uuid AS target_group_id[\s\S]*UNION[\s\S]*SELECT group_id AS target_group_id/);
    assert.match(queries[7].sql, /UPDATE tk_attendance_daily_status ds[\s\S]*SET result = NULL,[\s\S]*ds\.result = 'LATE_NOTIFIED'/);

    // findCheckInOfDay & findUserScheduleOfDay tìm cả hồ sơ anh em
    assert.match(queries[8].sql, /string_to_array\(replace\(COALESCE\(te\.telegram_id/);
    assert.match(queries[9].sql, /string_to_array\(replace\(COALESCE\(te\.telegram_id/);
});

