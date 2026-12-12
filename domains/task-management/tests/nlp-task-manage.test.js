import test from 'node:test';
import assert from 'node:assert/strict';
import { registerNlpHandlers } from '../interfaces/telegram/register-nlp-handlers.js';

function createHarness(taskService) {
    const handlers = { messages: [], actions: [] };
    const bot = {
        on: (event, handler) => { if (event === 'message') handlers.messages.push(handler); },
        action: (pattern, handler) => handlers.actions.push({ pattern, handler })
    };
    const accessService = {
        getManager: async () => ({ telegram_user_id: '999', role: 'ADMIN' }),
        hasPermission: () => true,
        isWithinScope: () => true
    };
    const conversations = new Map();
    const conversationRegistry = {
        set: (id, state) => conversations.set(String(id), state),
        get: id => conversations.get(String(id)),
        clear: id => conversations.delete(String(id))
    };
    registerNlpHandlers({
        bot, taskService, taskRepository: {}, accessService,
        messagingService: {}, conversationRegistry
    });
    return { handlers };
}

function createContext({ text, fromId = '999' } = {}) {
    const replies = [];
    const ctx = {
        from: { id: fromId },
        chat: { type: 'private' },
        message: { text },
        reply: async (replyText, extra) => { replies.push({ text: replyText, extra }); }
    };
    return { ctx, replies };
}

test('NLU xem việc lặp: nhóm theo giờ × người, PAUSED hiện ngừng nhắc', async () => {
    const calls = [];
    const { handlers } = createHarness({
        listDailyRecurringForManager: async managerId => {
            calls.push(managerId);
            return [
                {
                    display_code: 101, title: 'Gọi khách', daily_reminder_time: '08:00',
                    status: 'ACTIVE', employee_name_snapshot: 'Nguyễn Văn A', employee_code_snapshot: 'NV001'
                },
                {
                    display_code: 102, title: 'Chốt đơn', daily_reminder_time: '08:00',
                    status: 'PAUSED', employee_name_snapshot: 'Nguyễn Văn A', employee_code_snapshot: 'NV001'
                }
            ];
        }
    });
    const { ctx, replies } = createContext({ text: 'Việc lặp hằng ngày của tôi' });
    await handlers.messages[0](ctx, () => {});

    assert.deepEqual(calls, ['999']);
    assert.equal(replies.length, 1);
    assert.match(replies[0].text, /VIỆC LẶP HẰNG NGÀY/);
    assert.match(replies[0].text, /08:00 — Nguyễn Văn A \(NV001\)/);
    assert.match(replies[0].text, /#T-101 Gọi khách — đang nhắc/);
    assert.match(replies[0].text, /#T-102 Chốt đơn — ⏸️ ngừng nhắc/);
});

test('NLU xem việc lặp: chưa có thì gợi ý cách tạo', async () => {
    const { handlers } = createHarness({
        listDailyRecurringForManager: async () => []
    });
    const { ctx, replies } = createContext({ text: 'danh sách việc hằng ngày' });
    await handlers.messages[0](ctx, () => {});

    assert.match(replies[0].text, /Bạn chưa có việc lặp hằng ngày nào/);
    assert.match(replies[0].text, /Giao NV001 gọi khách lúc 8h sáng hàng ngày/);
});

test('NLU ngừng nhắc và nhắc lại: gọi đúng service và trả lời xác nhận', async () => {
    const pauseCalls = [];
    const resumeCalls = [];
    const { handlers } = createHarness({
        pauseTask: async input => { pauseCalls.push(input); return { display_code: 101, title: 'Gọi khách' }; },
        resumeTask: async input => { resumeCalls.push(input); return { display_code: 101, title: 'Gọi khách' }; }
    });

    const pause = createContext({ text: 'Ngừng nhắc việc #T-101' });
    await handlers.messages[0](pause.ctx, () => {});
    assert.deepEqual(pauseCalls, [{ displayCode: '101', managerId: '999' }]);
    assert.match(pause.replies[0].text, /⏸️ Đã ngừng nhắc #T-101 — Gọi khách/);
    assert.match(pause.replies[0].text, /Nhắc lại việc #T-101/);

    const resume = createContext({ text: 'Nhắc lại việc #T-101' });
    await handlers.messages[0](resume.ctx, () => {});
    assert.deepEqual(resumeCalls, [{ displayCode: '101', managerId: '999' }]);
    assert.match(resume.replies[0].text, /▶️ Đã nhắc lại #T-101 — Gọi khách/);
});

test('NLU sửa việc lặp: đổi tên + giờ ("9h sáng" → 09:00)', async () => {
    const updateCalls = [];
    const { handlers } = createHarness({
        updateRecurringTask: async input => {
            updateCalls.push(input);
            return { display_code: 101, title: 'Gọi khách VIP', daily_reminder_time: '09:00' };
        }
    });
    const { ctx, replies } = createContext({ text: 'Sửa việc #T-101 thành gọi khách lúc 9h sáng' });
    await handlers.messages[0](ctx, () => {});

    assert.deepEqual(updateCalls, [{ displayCode: '101', managerId: '999', title: 'gọi khách', dailyReminderTime: '09:00' }]);
    assert.match(replies[0].text, /✏️ Đã sửa #T-101: tên: Gọi khách VIP, giờ nhắc: 09:00/);
});

test('NLU sửa việc lặp: giờ không đọc được thì báo lỗi, không gọi service', async () => {
    const updateCalls = [];
    const { handlers } = createHarness({
        updateRecurringTask: async input => { updateCalls.push(input); return {}; }
    });
    const { ctx, replies } = createContext({ text: 'Sửa việc #T-101 nhắc vào lúc hôm sau' });
    await handlers.messages[0](ctx, () => {});

    assert.equal(updateCalls.length, 0);
    assert.match(replies[0].text, /Không đọc được giờ mới/);
});

test('NLU quản lý việc lặp: lỗi service thì trả lời thông báo lỗi', async () => {
    const { handlers } = createHarness({
        pauseTask: async () => { const e = new Error('#T-101 đã bị hủy, không ngừng nhắc được.'); e.code = 'WRONG_STATE'; throw e; }
    });
    const { ctx, replies } = createContext({ text: 'Ngừng nhắc việc #T-101' });
    await handlers.messages[0](ctx, () => {});

    assert.equal(replies.length, 1);
    assert.match(replies[0].text, /❌ #T-101 đã bị hủy/);
});
