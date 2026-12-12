import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNlpMessage } from '../interfaces/telegram/nlp-parser.js';
import { parseDeadlineVi } from '../application/task-service.js';

test('NLU nhận diện các câu giao việc và deadline tiếng Việt', () => {
    assert.deepEqual(parseNlpMessage('Giao NV001 gọi khách lúc 5h chiều'), {
        command: 'giao', codes: ['NV001'], title: 'gọi khách', dueInput: '5h chiều',
        priority: 'NORMAL', reminderMode: 'ONCE_BEFORE_DUE'
    });
    assert.equal(parseNlpMessage('Gửi việc cho em MaiNV003 hoàn thành báo cáo trước 18h nay').codes[0], 'NV003');
    assert.equal(parseNlpMessage('Gửi việc cho em MaiNV003 hoàn thành báo cáo trước 18h nay').title, 'hoàn thành báo cáo');
    const byName = parseNlpMessage('Giao cho Nguyễn Văn An gọi khách lúc 5h chiều');
    assert.deepEqual(byName, {
        command: 'giao', codes: [], title: 'gọi khách', dueInput: '5h chiều',
        assigneeQuery: 'Nguyễn Văn An', sourceText: 'Giao cho Nguyễn Văn An gọi khách lúc 5h chiều',
        priority: 'NORMAL', reminderMode: 'ONCE_BEFORE_DUE'
    });
    const byGroup = parseNlpMessage('Giao trong nhóm Marketing, Nguyễn Văn An kiểm tra dữ liệu lúc 9h mai');
    assert.equal(byGroup.groupQuery, 'Marketing');
    assert.equal(byGroup.assigneeQuery, 'Nguyễn Văn An');
    assert.equal(byGroup.title, 'kiểm tra dữ liệu');
    const employeeBeforeGroup = parseNlpMessage('Giao cho An trong nhóm Marketing gọi khách lúc 5h chiều');
    assert.equal(employeeBeforeGroup.groupQuery, 'Marketing');
    assert.equal(employeeBeforeGroup.assigneeQuery, 'An');
    assert.equal(employeeBeforeGroup.title, 'gọi khách');
    const employeeAtGroup = parseNlpMessage('Giao Long xử lý khách hàng gấp ở nhóm test');
    assert.equal(employeeAtGroup.groupQuery, 'test');
    assert.equal(employeeAtGroup.assigneeQuery, 'Long');
    assert.equal(employeeAtGroup.title, 'xử lý khách hàng gấp');
});

test('NLU: "hàng ngày" + giờ → nhắc đúng giờ mỗi ngày, "hàng ngày" không giờ → sau check-in', () => {
    const dailyAtTime = parseNlpMessage('Giao NV001 gọi khách lúc 8h sáng hàng ngày');
    assert.equal(dailyAtTime.reminderMode, 'DAILY_AT_TIME');
    assert.equal(dailyAtTime.dueInput, '8h sáng');
    assert.equal(dailyAtTime.title, 'gọi khách hàng ngày');

    const dailyEachDay = parseNlpMessage('Giao NV001 tổng hợp dữ liệu 17h mỗi ngày');
    assert.equal(dailyEachDay.reminderMode, 'DAILY_AT_TIME');

    const dailyNoTime = parseNlpMessage('Giao NV001 gọi khách hàng ngày');
    assert.equal(dailyNoTime.reminderMode, 'DAILY_AFTER_CHECKIN');

    const once = parseNlpMessage('Giao NV001 gọi khách lúc 5h chiều');
    assert.equal(once.reminderMode, 'ONCE_BEFORE_DUE');
});

test('NLU ưu tiên giao việc khi câu chứa "báo cáo" thay vì bắt nhầm báo cáo chấm công', () => {
    const giao = parseNlpMessage('Giao NV001 làm báo cáo ngày mai');
    assert.equal(giao.command, 'giao');
    assert.deepEqual(giao.codes, ['NV001']);
    assert.equal(giao.title, 'làm báo cáo ngày mai');
    assert.equal(parseNlpMessage('Báo cáo thống kê nhóm Kinh doanh hôm nay').command, 'baocaodiem');
    assert.equal(parseNlpMessage('Hôm nay ai đi làm muộn?').command, 'baocaodiem');
});

test('NLU báo cáo: tên nhóm không cần chữ "nhóm", ngày quá khứ bất kỳ, cắt đúng trước mốc ngày', () => {
    const today = parseNlpMessage('Báo cáo telesale hôm nay');
    assert.equal(today.command, 'baocaodiem');
    assert.equal(today.metric, 'summary');
    assert.equal(today.groupQuery, 'telesale');
    assert.equal(today.fromInput, 'hôm nay');
    const yesterday = parseNlpMessage('Báo cáo ads hôm qua');
    assert.equal(yesterday.groupQuery, 'ads');
    assert.equal(yesterday.fromInput, 'hôm qua');
    const anyDate = parseNlpMessage('Báo cáo kho 15/10/2026');
    assert.equal(anyDate.groupQuery, 'kho');
    assert.equal(anyDate.fromInput, '15/10/2026');
    const withWord = parseNlpMessage('Báo cáo telesale ngày 05/10');
    assert.equal(withWord.groupQuery, 'telesale');
    assert.equal(withWord.fromInput, '05/10');
    assert.equal(parseNlpMessage('Báo cáo chấm công hôm nay').groupQuery, null);
    assert.equal(parseNlpMessage('Báo cáo thống kê nhóm Kinh doanh từ 01/10 đến 20/10').groupQuery, 'Kinh doanh');
});

test('NLU nhận diện task, nhắc việc, tin nhắn và Excel', () => {
    assert.equal(parseNlpMessage('Hoàn thành #T-101'), null);
    assert.deepEqual(parseNlpMessage('Việc nào sắp hết hạn'), { command: 'viecsaptoihan' });
    assert.deepEqual(parseNlpMessage('Việc nào quá hạn rồi'), { command: 'viectruhan' });
    assert.deepEqual(parseNlpMessage('Nhắn cho NV001 kiểm tra dữ liệu'), {
        command: 'guitin', codes: ['NV001'], all: false, recipientName: null, content: 'kiểm tra dữ liệu'
    });
    assert.equal(parseNlpMessage('Kêu mọi người họp lúc 9h sáng mai').all, true);
    assert.deepEqual(parseNlpMessage('Lấy công việc ra file Excel'), { command: 'xuatexcel', kind: 'TASKS' });
    assert.equal(parseNlpMessage('Công việc của tôi'), null);
    assert.equal(parseNlpMessage('Tôi nhận việc này'), null);
});

test('NLU gửi tin theo tên: "cho <tên>"', () => {
    assert.deepEqual(parseNlpMessage('Gửi cho Nam họp 8h sáng mai'), {
        command: 'guitin', codes: [], all: false, recipientName: 'Nam', content: 'họp 8h sáng mai'
    });
    assert.deepEqual(parseNlpMessage('Gửi tin anh Nam họp 8h'), {
        command: 'guitin', codes: [], all: false, recipientName: 'Nam', content: 'họp 8h'
    });
    assert.deepEqual(parseNlpMessage('Gửi cho Nguyễn Văn An báo cáo doanh số'), {
        command: 'guitin', codes: [], all: false, recipientName: 'Nguyễn Văn An', content: 'báo cáo doanh số'
    });
    assert.deepEqual(parseNlpMessage('Nhắn cho em Mai hoàn thành báo cáo'), {
        command: 'guitin', codes: [], all: false, recipientName: 'Mai', content: 'hoàn thành báo cáo'
    });
});

test('NLU gửi tin theo tên: không cần "cho" ("Gửi Nam họp lúc 9h")', () => {
    assert.deepEqual(parseNlpMessage('Gửi Nam họp lúc 9h'), {
        command: 'guitin', codes: [], all: false, recipientName: 'Nam', content: 'họp lúc 9h'
    });
    assert.deepEqual(parseNlpMessage('Nhắn Phong kiểm tra kho gấp'), {
        command: 'guitin', codes: [], all: false, recipientName: 'Phong', content: 'kiểm tra kho gấp'
    });
});

test('NLU không nuốt câu thường thành gửi tin theo tên', () => {
    assert.equal(parseNlpMessage('Gửi cho tôi kiểm tra dữ liệu'), null);
    assert.equal(parseNlpMessage('Gửi báo cáo doanh số'), null);
    assert.equal(parseNlpMessage('Tôi nhận việc này'), null);
    assert.equal(parseNlpMessage('Gửi Nam'), null);
    assert.equal(parseNlpMessage('Kêu mọi người họp lúc 9h sáng mai').all, true);
    assert.equal(parseNlpMessage('Nhắn cho NV001 kiểm tra dữ liệu').codes[0], 'NV001');
});

test('parseDeadlineVi tái sử dụng được cách nói 9h mai và 5h chiều', () => {
    const now = new Date('2026-10-19T05:00:00.000Z');
    assert.equal(parseDeadlineVi('5h chiều', now).toISOString(), '2026-10-19T10:00:00.000Z');
    assert.equal(parseDeadlineVi('9h mai', now).toISOString(), '2026-10-20T02:00:00.000Z');
});

test('NLU quản lý việc lặp: xem / ngừng nhắc / nhắc lại', () => {
    assert.deepEqual(parseNlpMessage('Việc lặp hằng ngày của tôi'), { command: 'vieclap' });
    assert.deepEqual(parseNlpMessage('danh sách việc hằng ngày'), { command: 'vieclap' });
    assert.deepEqual(parseNlpMessage('Ngừng nhắc việc #T-101'), { command: 'tamdungviec', displayCode: '101' });
    assert.deepEqual(parseNlpMessage('tạm dừng #T-101'), { command: 'tamdungviec', displayCode: '101' });
    assert.deepEqual(parseNlpMessage('Nhắc lại việc #T-101'), { command: 'batnhacviec', displayCode: '101' });
    assert.deepEqual(parseNlpMessage('bật nhắc lại T-101'), { command: 'batnhacviec', displayCode: '101' });
});

test('NLU quản lý việc lặp: sửa tên và giờ nhắc', () => {
    assert.deepEqual(parseNlpMessage('Sửa việc #T-101 thành gọi khách lúc 9h sáng'), {
        command: 'suaviec', displayCode: '101', title: 'gọi khách', dueInput: '9h sáng'
    });
    assert.deepEqual(parseNlpMessage('Sửa #T-101 thành tổng hợp báo cáo'), {
        command: 'suaviec', displayCode: '101', title: 'tổng hợp báo cáo'
    });
    assert.deepEqual(parseNlpMessage('đổi #T-101 nhắc lúc 15:30'), {
        command: 'suaviec', displayCode: '101', dueInput: '15:30'
    });
});

test('NLU không nhầm câu thường thành quản lý việc lặp', () => {
    assert.equal(parseNlpMessage('Công việc của tôi hôm nay có gì'), null);
    // câu giao việc thắng trước quản lý việc lặp
    assert.equal(parseNlpMessage('Giao NV001 việc #T-101 hỗ trợ').command, 'giao');
});
