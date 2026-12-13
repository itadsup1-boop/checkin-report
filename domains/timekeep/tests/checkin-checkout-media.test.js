import test from 'node:test';
import assert from 'node:assert/strict';
import moment from 'moment';
import { createSaveCheckin } from '../application/save-checkin.js';
import { registerVideoCheckinHandler } from '../interfaces/telegram/register-video-checkin-handler.js';
import { createGetScheduleView } from '../application/get-schedule-view.js';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { lookupAttendanceArea } from '../index.js';
import { parseGpsCoordinates, formatLocationLineHtml } from '../domain/location-rules.js';

test('Tra tên gần đúng một lần, chỉ gửi tọa độ làm tròn, giữ ghim chính xác', async () => {
    const gps = parseGpsCoordinates(21.012345, 105.876543, 20);
    let calls = 0;
    const request = async url => {
        calls++;
        assert.equal(url, 'https://photon.komoot.io/reverse?lat=21.012&lon=105.877&limit=1&radius=0.3');
        return { ok: true, json: async () => ({ features: [{ properties: { street: 'Xã Đàn & <A>', city: 'Hà Nội' } }] }) };
    };
    gps.area = await lookupAttendanceArea(gps, request);
    assert.equal(await lookupAttendanceArea(gps, request), gps.area);
    assert.equal(calls, 1);
    const html = formatLocationLineHtml(gps);
    assert.match(html, /Gần Xã Đàn &amp; &lt;A&gt;, Hà Nội/);
    assert.ok(html.includes(gps.googleMapsUrl));
    assert.doesNotMatch(html.replace(gps.googleMapsUrl, ''), /21\.012/);
});

test('Lỗi bản đồ vẫn có liên kết GPS', async () => {
    const gps = parseGpsCoordinates(20, 105);
    gps.area = await lookupAttendanceArea(gps, async () => { throw new Error('timeout'); });
    assert.equal(gps.area, '');
    assert.match(formatLocationLineHtml(gps), /Xem Google Maps/);
});

test('Mini App chỉ gửi một lần, không dùng tọa độ cũ hoặc phản hồi GPS đến trễ', async () => {
    const html = readFileSync(new URL('../../../apps/bot/public/checkin_upload.html', import.meta.url), 'utf8');
    const requests = [];
    const locations = [];
    const dom = new JSDOM(html, {
        url: 'https://example.test/?action=checkout&chat_id=-1',
        runScripts: 'dangerously',
        pretendToBeVisual: true,
        beforeParse(w) {
            w.Telegram = { WebApp: {
                ready() {}, expand() {}, initDataUnsafe: { user: { id: 1 } }, LocationManager: {
                    isInited: true, isLocationAvailable: true, isAccessRequested: true, isAccessGranted: false,
                    getLocation: fn => locations.push(fn)
                }
            } };
            w.fetch = async (path, options) => {
                requests.push(options.body);
                return { ok: true, json: async () => ({ success: true, isCheckout: true }) };
            };
            w.URL.createObjectURL = () => 'blob:test';
            w.URL.revokeObjectURL = () => {};
        }
    });
    const w = dom.window;
    try {
        await new Promise(resolve => w.addEventListener('load', resolve));
        assert.equal(locations.length, 0);
        w.Telegram.WebApp.LocationManager.isAccessGranted = true;
        w.document.dispatchEvent(new w.Event('visibilitychange'));
        assert.equal(locations.length, 1);
        const file = new w.File(['test'], 'checkout.jpg', { type: 'image/jpeg' });
        const native = w.document.getElementById('native');
        Object.defineProperty(native, 'files', { value: [file] });
        locations[0]({ latitude: 21, longitude: 105 });
        const now = w.Date.now();
        w.Date.now = () => now + 31000;
        native.dispatchEvent(new w.Event('change'));
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(requests.length, 0);
        locations[1]({ latitude: 22, longitude: 106 });
        locations[0]({ latitude: 23, longitude: 107 });
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(w.document.getElementById('done').hidden, false);
        assert.equal(requests.length, 1);
        assert.equal(requests[0].get('latitude'), '22');
        assert.equal(requests[0].get('mode'), 'checkout');
    } finally {
        w.close();
    }
});

test('1. Mini App: Check-in bằng ảnh được chấp nhận', async () => {
    let inserted = false;
    const saveCheckin = createSaveCheckin({
        checkinRepository: {
            findCheckInOfDay: async () => null,
            insertCheckIn: async () => { inserted = true; }
        },
        scheduleRepository: {
            findGroupByTelegramGroupId: async () => ({ id: 'grp-1' }),
            findTelegramGroupId: async () => '-1001'
        },
        findEmployeeContext: async () => ({ id: 'u1', role: 'Marketing', group_id: 'grp-1', full_name: 'Test User' }),
        isSystemAdmin: () => false,
        moment,
        fs: { mkdirSync: () => {}, writeFileSync: () => {} },
        path: { extname: f => f.endsWith('.jpg') ? '.jpg' : '.mp4', join: (...a) => a.join('/') },
        exec: () => {},
        bot: {},
        sendVideoToRoleGroup: async () => {},
        sendPhotoToRoleGroup: async () => {},
        uploadDir: '/tmp',
        syncSheets: async () => {}
    }).saveCheckin;

    const res = await saveCheckin({
        body: { chat_id: '-1001', telegram_id: '123', latitude: '21.028511', longitude: '105.854444' },
        file: { path: '/tmp/selfie.jpg', filename: 'selfie.jpg' }
    });

    assert.equal(res.ok, true);
    assert.equal(res.isCheckout, false);
    assert.equal(inserted, true);
});

test('2. Mini App: Check-in bằng VIDEO (MP4) được chấp nhận thành công', async () => {
    let inserted = false;
    const saveCheckin = createSaveCheckin({
        checkinRepository: {
            findCheckInOfDay: async () => null,
            findGroupPolicy: async () => ({ attendance_policy: 'MARKETING', marketing_checkin_deadline: '08:30:00' }),
            insertCheckIn: async () => { inserted = true; }
        },
        scheduleRepository: {
            findGroupByTelegramGroupId: async () => ({ id: 'grp-1' }),
            findTelegramGroupId: async () => '-1001'
        },
        findEmployeeContext: async () => ({ id: 'u1', role: 'Marketing', group_id: 'grp-1', full_name: 'Test User' }),
        isSystemAdmin: () => false,
        moment,
        fs: { mkdirSync: () => {}, writeFileSync: () => {} },
        path: { extname: f => f.endsWith('.mp4') ? '.mp4' : '.jpg', join: (...a) => a.join('/') },
        exec: () => {},
        bot: {},
        sendVideoToRoleGroup: async () => {},
        sendPhotoToRoleGroup: async () => {},
        uploadDir: '/tmp',
        syncSheets: async () => {}
    }).saveCheckin;

    const res = await saveCheckin({
        body: { chat_id: '-1001', telegram_id: '123', latitude: '21.028511', longitude: '105.854444' },
        file: { path: '/tmp/checkin.mp4', filename: 'checkin.mp4' }
    });

    assert.equal(res.ok, true);
    assert.equal(res.isCheckout, false);
    assert.equal(inserted, true);
});

test('3. Mini App: Check-out bằng ẢNH (sau khi đã check-in) được chấp nhận thành công', async () => {
    let recordedCheckout = false;
    let checkoutMediaRecorded = null;
    const saveCheckin = createSaveCheckin({
        checkinRepository: {
            findCheckInOfDay: async () => ({ id: 'c1', check_in_time: '2026-11-10 08:20:00' }),
            findGroupPolicy: async () => ({ attendance_policy: 'MARKETING', checkout_min_time: '18:30:00' }),
            recordCheckOut: async (data) => {
                recordedCheckout = true;
                checkoutMediaRecorded = data.mediaFileId;
            },
            clearCheckoutPenalty: async () => {}
        },
        scheduleRepository: {
            findGroupByTelegramGroupId: async () => ({ id: 'grp-1' }),
            findTelegramGroupId: async () => '-1001'
        },
        findEmployeeContext: async () => ({ id: 'u1', role: 'Marketing', group_id: 'grp-1', full_name: 'Test User' }),
        isSystemAdmin: () => false,
        moment: (...a) => {
            if (a.length === 0) return moment('2026-11-10 18:45:00', 'YYYY-MM-DD HH:mm:ss');
            return moment(...a);
        },
        fs: { mkdirSync: () => {}, writeFileSync: () => {} },
        path: { extname: f => f.endsWith('.jpg') ? '.jpg' : '.mp4', join: (...a) => a.join('/') },
        exec: () => {},
        bot: {},
        sendVideoToRoleGroup: async () => {},
        sendPhotoToRoleGroup: async () => {},
        uploadDir: '/tmp',
        syncSheets: async () => {}
    }).saveCheckin;

    const res = await saveCheckin({
        body: { chat_id: '-1001', telegram_id: '123', latitude: '21.028511', longitude: '105.854444' },
        file: { path: '/tmp/checkout_desk.jpg', filename: 'checkout_desk.jpg' }
    });

    assert.equal(res.ok, true);
    assert.equal(res.isCheckout, true);
    assert.equal(recordedCheckout, true);
    assert.match(checkoutMediaRecorded, /checkout_desk\.jpg/);
});

test('4. Mini App: Check-out bằng VIDEO (sau khi đã check-in) được chấp nhận thành công', async () => {
    let recordedCheckout = false;
    const saveCheckin = createSaveCheckin({
        checkinRepository: {
            findCheckInOfDay: async () => ({ id: 'c1', check_in_time: '2026-11-10 08:20:00' }),
            findGroupPolicy: async () => ({ attendance_policy: 'MARKETING', checkout_min_time: '18:30:00' }),
            recordCheckOut: async () => { recordedCheckout = true; },
            clearCheckoutPenalty: async () => {}
        },
        scheduleRepository: {
            findGroupByTelegramGroupId: async () => ({ id: 'grp-1' }),
            findTelegramGroupId: async () => '-1001'
        },
        findEmployeeContext: async () => ({ id: 'u1', role: 'Marketing', group_id: 'grp-1', full_name: 'Test User' }),
        isSystemAdmin: () => false,
        moment: (...a) => {
            if (a.length === 0) return moment('2026-11-10 18:45:00', 'YYYY-MM-DD HH:mm:ss');
            return moment(...a);
        },
        fs: { mkdirSync: () => {}, writeFileSync: () => {} },
        path: { extname: f => f.endsWith('.mp4') ? '.mp4' : '.jpg', join: (...a) => a.join('/') },
        exec: () => {},
        bot: {},
        sendVideoToRoleGroup: async () => {},
        sendPhotoToRoleGroup: async () => {},
        uploadDir: '/tmp',
        syncSheets: async () => {}
    }).saveCheckin;

    const res = await saveCheckin({
        body: { chat_id: '-1001', telegram_id: '123', latitude: '21.028511', longitude: '105.854444' },
        file: { path: '/tmp/checkout_video.mp4', filename: 'checkout_video.mp4' }
    });

    assert.equal(res.ok, true);
    assert.equal(res.isCheckout, true);
    assert.equal(recordedCheckout, true);
});

test('5. Nhóm Telegram: Gửi ẢNH kèm caption "check in" -> Bot cảnh báo bắt buộc gửi video', async () => {
    let handler;
    const bot = { on: (events, h) => { handler = h; } };
    let inserted = false;
    const replies = [];

    registerVideoCheckinHandler({
        bot,
        checkinRepository: {
            findGroupPolicy: async () => ({ attendance_policy: 'MARKETING', checkout_min_time: '18:30:00' }),
            findCheckInOfDay: async () => null,
            insertCheckIn: async () => { inserted = true; }
        },
        findEmployeeContext: async () => ({ id: 'u1', full_name: 'Lan', role: 'Marketing', group_id: 'grp-1' }),
        syncSheets: async () => {},
        moment
    });

    const ctx = {
        chat: { id: -1001, type: 'supergroup' },
        message: {
            message_id: 555,
            from: { id: 12345, first_name: 'Lan' },
            date: moment('2026-11-10 08:25:00', 'YYYY-MM-DD HH:mm:ss').unix(),
            caption: 'Lan check in ạ',
            photo: [{ file_id: 'photo_lan_checkin' }]
        },
        reply: async (text, opts) => replies.push({ text, opts })
    };

    await handler(ctx, () => {});

    assert.equal(inserted, false);
    assert.equal(replies.length, 1);
    assert.match(replies[0].text, /bắt buộc phải quay video/i);
    assert.match(replies[0].text, /không nhận ảnh/i);
});

test('6. Nhóm Telegram: Gửi VIDEO kèm caption "check in" -> Ghi nhận thành công', async () => {
    let handler;
    const bot = { on: (events, h) => { handler = h; } };
    let inserted = false;
    const replies = [];

    registerVideoCheckinHandler({
        bot,
        checkinRepository: {
            findGroupPolicy: async () => ({ attendance_policy: 'MARKETING', marketing_checkin_deadline: '08:30:00', checkout_min_time: '18:30:00' }),
            findCheckInOfDay: async () => null,
            insertCheckIn: async () => { inserted = true; }
        },
        findEmployeeContext: async () => ({ id: 'u1', full_name: 'Lan', role: 'Marketing', group_id: 'grp-1' }),
        syncSheets: async () => {},
        moment
    });

    const ctx = {
        chat: { id: -1001, type: 'supergroup' },
        message: {
            message_id: 556,
            from: { id: 12345, first_name: 'Lan' },
            date: moment('2026-11-10 08:25:00', 'YYYY-MM-DD HH:mm:ss').unix(),
            caption: 'Lan check in',
            video: { file_id: 'vid_lan_checkin' },
            location: { latitude: 21.028511, longitude: 105.854444 }
        },
        reply: async (text, opts) => replies.push({ text, opts })
    };

    await handler(ctx, () => {});

    assert.equal(inserted, true);
    assert.equal(replies.length, 1);
    assert.match(replies[0].text, /CHECK-IN HỢP LỆ/i);
});

test('7. Nhóm Telegram: Gửi ẢNH kèm caption "check out" sau giờ làm -> Ghi nhận thành công', async () => {
    let handler;
    const bot = { on: (events, h) => { handler = h; } };
    let recordedCheckout = false;
    const replies = [];

    registerVideoCheckinHandler({
        bot,
        checkinRepository: {
            findGroupPolicy: async () => ({ attendance_policy: 'MARKETING', checkout_min_time: '18:30:00' }),
            findCheckInOfDay: async () => ({ id: 'c1', check_in_time: '2026-11-10 08:25:00' }),
            recordCheckOut: async () => { recordedCheckout = true; }
        },
        findEmployeeContext: async () => ({ id: 'u1', full_name: 'Lan', role: 'Marketing', group_id: 'grp-1' }),
        syncSheets: async () => {},
        moment
    });

    const ctx = {
        chat: { id: -1001, type: 'supergroup' },
        message: {
            message_id: 557,
            from: { id: 12345, first_name: 'Lan' },
            date: moment('2026-11-10 18:40:00', 'YYYY-MM-DD HH:mm:ss').unix(),
            caption: 'Lan check out ạ',
            photo: [{ file_id: 'photo_desk_lan' }],
            location: { latitude: 21.028511, longitude: 105.854444 }
        },
        reply: async (text, opts) => replies.push({ text, opts })
    };

    await handler(ctx, () => {});

    assert.equal(recordedCheckout, true);
    assert.equal(replies.length, 1);
    assert.match(replies[0].text, /CHECK-OUT THÀNH CÔNG/i);
});

test('8. Nhóm Telegram: Gửi VIDEO kèm caption "check out" sau giờ làm -> Ghi nhận thành công', async () => {
    let handler;
    const bot = { on: (events, h) => { handler = h; } };
    let recordedCheckout = false;
    const replies = [];

    registerVideoCheckinHandler({
        bot,
        checkinRepository: {
            findGroupPolicy: async () => ({ attendance_policy: 'MARKETING', checkout_min_time: '18:30:00' }),
            findCheckInOfDay: async () => ({ id: 'c1', check_in_time: '2026-11-10 08:25:00' }),
            recordCheckOut: async () => { recordedCheckout = true; }
        },
        findEmployeeContext: async () => ({ id: 'u1', full_name: 'Lan', role: 'Marketing', group_id: 'grp-1' }),
        syncSheets: async () => {},
        moment
    });

    const ctx = {
        chat: { id: -1001, type: 'supergroup' },
        message: {
            message_id: 558,
            from: { id: 12345, first_name: 'Lan' },
            date: moment('2026-11-10 18:40:00', 'YYYY-MM-DD HH:mm:ss').unix(),
            caption: 'Lan check out',
            video: { file_id: 'vid_checkout_lan' },
            location: { latitude: 21.028511, longitude: 105.854444 }
        },
        reply: async (text, opts) => replies.push({ text, opts })
    };

    await handler(ctx, () => {});

    assert.equal(recordedCheckout, true);
    assert.equal(replies.length, 1);
    assert.match(replies[0].text, /CHECK-OUT THÀNH CÔNG/i);
});

test('9. Endpoint /api/timekeep/schedule/data: Trả về đúng has_checkin_today = true / false', async () => {
    const makeService = (existing) => createGetScheduleView({
        repository: {
            findGroupByTelegramGroupId: async () => ({ id: 'g1', schedule_registration_open: true }),
            findSchedulesInRange: async () => [],
            findGroupSchedulesInRange: async () => [],
            countApprovedLateRequestsInMonth: async () => 0
        },
        checkinRepository: {
            findCheckInOfDay: async () => existing
        },
        findEmployeeContext: async () => ({ id: 'u1', group_id: 'g1', role: 'nhan_vien' }),
        isSystemAdmin: () => false,
        moment
    }).getScheduleView;

    const resNo = await makeService(null)({ telegramId: '123', chatId: '-100' });
    assert.equal(resNo.data.has_checkin_today, false);

    const resYes = await makeService({ check_in_time: '2026-11-10 08:30:00' })({ telegramId: '123', chatId: '-100' });
    assert.equal(resYes.data.has_checkin_today, true);
});

