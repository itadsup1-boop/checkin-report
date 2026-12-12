import test from 'node:test';
import assert from 'node:assert/strict';
import { registerNlpHandlers } from '../interfaces/telegram/register-nlp-handlers.js';

function createHarness({ employeesByNames = [] } = {}) {
    const handlers = { messages: [], actions: [] };
    const bot = {
        on: (event, handler) => { if (event === 'message') handlers.messages.push(handler); },
        action: (pattern, handler) => handlers.actions.push({ pattern, handler })
    };
    const prepareCalls = [];
    const confirmCalls = [];
    const messagingService = {
        prepareMessage: async input => {
            prepareCalls.push(input);
            const recipients = (input.codes || [])
                .map(code => employeesByNames.find(employee => employee.employee_code === code))
                .filter(Boolean);
            return { recipients, missing: [], unreachable: [], content: input.text };
        },
        confirmSend: async input => { confirmCalls.push(input); return { results: [] }; }
    };
    const taskRepository = {
        findEmployeesByNames: async () => employeesByNames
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
        bot, taskService: {}, taskRepository, accessService, messagingService, conversationRegistry
    });
    return { handlers, prepareCalls, confirmCalls };
}

function createContext({ text = null, fromId = '999', match = null } = {}) {
    const replies = [];
    const callbacks = [];
    const edits = [];
    const ctx = {
        from: { id: fromId },
        chat: { type: 'private' },
        message: text === null ? null : { text },
        match,
        reply: async (replyText, extra) => { replies.push({ text: replyText, extra }); },
        answerCbQuery: async (answerText, extra) => { callbacks.push({ text: answerText, ...extra }); },
        editMessageText: async (editText) => { edits.push(editText); }
    };
    return { ctx, replies, callbacks, edits };
}

function findActionHandler(handlers, callbackData) {
    return handlers.actions.find(entry => entry.pattern.test(callbackData))?.handler;
}

test('Gửi tin theo tên trùng: hỏi chọn rồi gửi đúng người đã chọn', async () => {
    const employees = [
        { id: 1, employee_code: 'NV001', full_name: 'Nguyễn Nam', telegram_id: '111' },
        { id: 2, employee_code: 'NV002', full_name: 'Trần Nam', telegram_id: '222' }
    ];
    const { handlers, prepareCalls } = createHarness({ employeesByNames: employees });
    const { ctx, replies } = createContext({ text: 'Gửi cho Nam họp 8h sáng mai' });
    await handlers.messages[0](ctx, () => {});

    assert.equal(replies.length, 1);
    assert.match(replies[0].text, /Tìm thấy 2 nhân viên khớp tên "Nam"/);
    const keyboard = replies[0].extra.reply_markup.inline_keyboard;
    assert.equal(keyboard.length, 2);
    assert.match(keyboard[0][0].text, /Nguyễn Nam \(NV001\)/);
    assert.match(keyboard[0][0].callback_data, /^nlp:msgwho:[0-9a-f]+:0$/);

    const callbackData = keyboard[1][0].callback_data;
    const actionHandler = findActionHandler(handlers, callbackData);
    const choice = createContext({ match: callbackData.match(/^nlp:msgwho:([0-9a-f]+):(\d+)$/) });
    await actionHandler(choice.ctx, () => {});

    assert.equal(prepareCalls.length, 1);
    assert.deepEqual(prepareCalls[0].codes, ['NV002']);
    assert.equal(prepareCalls[0].text, 'họp 8h sáng mai');
    assert.match(choice.replies[0].text, /XÁC NHẬN GỬI TIN CÁ NHÂN/);
    assert.match(choice.replies[0].text, /NV002 — Trần Nam/);
    assert.match(choice.edits[0], /Đã chọn Trần Nam \(NV002\)/);
});

test('Gửi tin theo tên duy nhất: gửi thẳng không cần chọn', async () => {
    const employees = [{ id: 1, employee_code: 'NV001', full_name: 'Nguyễn Nam', telegram_id: '111' }];
    const { handlers, prepareCalls } = createHarness({ employeesByNames: employees });
    const { ctx, replies } = createContext({ text: 'Gửi Nam họp lúc 9h' });
    await handlers.messages[0](ctx, () => {});

    assert.equal(prepareCalls.length, 1);
    assert.deepEqual(prepareCalls[0].codes, ['NV001']);
    assert.equal(prepareCalls[0].text, 'họp lúc 9h');
    assert.equal(replies.length, 1);
    assert.match(replies[0].text, /XÁC NHẬN GỬI TIN CÁ NHÂN/);
    assert.match(replies[0].extra.reply_markup.inline_keyboard[0][0].callback_data, /^nlp:msg:ok:[0-9a-f]+$/);
});

test('Gửi tin theo tên không tìm thấy: báo lỗi kèm gợi ý dùng mã NV', async () => {
    const { handlers, prepareCalls } = createHarness({ employeesByNames: [] });
    const { ctx, replies } = createContext({ text: 'Gửi cho Nam họp 8h sáng mai' });
    await handlers.messages[0](ctx, () => {});

    assert.equal(prepareCalls.length, 0);
    assert.equal(replies.length, 1);
    assert.match(replies[0].text, /Không tìm thấy nhân viên có tên "Nam"/);
});

test('Gửi tin theo tên khớp quá 10 người: yêu cầu ghi rõ tên đầy đủ hơn', async () => {
    const employees = Array.from({ length: 11 }, (_, index) => ({
        id: index + 1,
        employee_code: `NV${String(index + 1).padStart(3, '0')}`,
        full_name: `Nhân viên Nam ${index + 1}`,
        telegram_id: String(100 + index)
    }));
    const { handlers, prepareCalls } = createHarness({ employeesByNames: employees });
    const { ctx, replies } = createContext({ text: 'Gửi cho Nam họp 8h sáng mai' });
    await handlers.messages[0](ctx, () => {});

    assert.equal(prepareCalls.length, 0);
    assert.equal(replies.length, 1);
    assert.match(replies[0].text, /11 nhân viên khớp tên "Nam"/);
    assert.match(replies[0].text, /ghi rõ tên đầy đủ hơn/);
    assert.equal(replies[0].extra, undefined);
});
