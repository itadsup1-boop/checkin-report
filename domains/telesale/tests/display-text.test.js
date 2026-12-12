import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { registerStartCommands } from '../../../apps/bot/commands/register-start-commands.js';
import { registerTelesaleTelegramHandler } from '../interfaces/telegram/register-telesale-handler.js';
import { createSendTelesaleReminder } from '../application/send-telesale-reminder.js';
import { createGetTelesaleBootstrap } from '../application/get-telesale-bootstrap.js';

describe('Hiển thị text menu & Mini App không dính chữ Telesale', () => {
    test('lệnh /start trong nhóm role telesale không hiển thị chữ Telesale trên tiêu đề và nút bấm', async () => {
        let startHandler = null;
        const replies = [];
        const mockBot = {
            start: (fn) => { startHandler = fn; },
            command: () => {}
        };
        const mockPool = {
            query: async () => ({ rows: [{ bot_role: 'telesale' }] })
        };

        registerStartCommands({
            bot: mockBot,
            pool: mockPool,
            requireGroupRole: async () => true,
            timekeepHelpHtml: ''
        });

        await startHandler({
            chat: { id: -5492969929, type: 'supergroup', title: '222. BC CHI TIÊU ADS TEAM ADSUP AGENCY' },
            botInfo: { username: 'baocao_kpi_adsup_bot' },
            reply: async (text, opts) => { replies.push({ text, opts }); }
        });

        assert.equal(replies.length, 1);
        assert.equal(replies[0].text, '📊 <b>HỆ THỐNG BÁO CÁO</b>');
        assert.doesNotMatch(replies[0].text, /telesale/i);

        const buttons = replies[0].opts.reply_markup.inline_keyboard.flat();
        assert.equal(buttons[0].text, '📊 Điền Báo Cáo');
        assert.equal(buttons[1].text, '👤 Đăng Ký Tài Khoản');
        for (const btn of buttons) {
            assert.doesNotMatch(btn.text, /telesale/i);
        }
    });

    test('lệnh /start trong chat riêng với deep link báo cáo không hiển thị chữ Telesale', async () => {
        let startHandler = null;
        const replies = [];
        const mockBot = {
            start: (fn) => { startHandler = fn; },
            command: () => {}
        };
        const mockPool = {
            query: async () => ({ rows: [{ role: 'Telesale' }] })
        };

        registerStartCommands({
            bot: mockBot,
            pool: mockPool,
            requireGroupRole: async () => true,
            timekeepHelpHtml: ''
        });

        await startHandler({
            chat: { id: 123456, type: 'private' },
            from: { id: 123456, first_name: 'Đức' },
            startPayload: 'telesale_-5492969929_1700000000_sig',
            reply: async (text, opts) => { replies.push({ text, opts }); }
        });

        await startHandler({
            chat: { id: 123456, type: 'private' },
            from: { id: 123456, first_name: 'Đức' },
            reply: async (text, opts) => { replies.push({ text, opts }); }
        });

        assert.equal(replies.length, 2);
        for (const reply of replies) {
            assert.doesNotMatch(reply.text, /telesale/i);
            for (const btn of reply.opts.reply_markup.inline_keyboard.flat()) {
                assert.equal(btn.text, '📊 Điền Báo Cáo');
                assert.doesNotMatch(btn.text, /telesale/i);
            }
        }
    });

    test('lệnh /telesale trong nhóm hiển thị tiêu đề và nút Điền Báo Cáo không chứa chữ Telesale', async () => {
        const commands = [];
        const replies = [];
        const mockBot = {
            command: (names, fn) => { commands.push({ names, fn }); },
            action: () => {},
            on: () => {}
        };

        registerTelesaleTelegramHandler({
            bot: mockBot,
            telesaleRepository: {},
            submitTelesaleReport: async () => {},
            summarizeDailyTelesale: async () => {},
            getGroupRole: async () => 'telesale'
        });

        const templateCmd = commands.find((c) => Array.isArray(c.names) && c.names.includes('telesale'));
        assert.ok(templateCmd);

        await templateCmd.fn({
            chat: { id: -5492969929, type: 'supergroup' },
            botInfo: { username: 'baocao_kpi_adsup_bot' },
            reply: async (text, opts) => { replies.push({ text, opts }); }
        });

        assert.equal(replies.length, 1);
        assert.match(replies[0].text, /MẪU BÁO CÁO HÀNG NGÀY/);
        assert.doesNotMatch(replies[0].text, /telesale/i);
        const btn = replies[0].opts.reply_markup.inline_keyboard[0][0];
        assert.equal(btn.text, '⚡️ Điền Báo Cáo');
        assert.doesNotMatch(btn.text, /telesale/i);
    });

    test('nút nhắc nộp báo cáo mặc định không chứa chữ Telesale', async () => {
        const sent = [];
        const sendReminder = createSendTelesaleReminder({
            telesaleRepository: {
                findActiveTelesaleGroups: async () => [{ telegram_group_id: '-5492969929', group_name: 'Ads' }],
                findMembersInTelesaleGroup: async () => [{ id: '1', full_name: 'A', telegram_id: '11' }],
                findReportedEmployeeIds: async () => [],
                hasEmployeeWorkedToday: async () => true
            },
            bot: {
                telegram: {
                    sendMessage: async (chatId, text, opts) => { sent.push({ chatId, text, opts }); }
                }
            }
        });

        await sendReminder('-5492969929');
        assert.equal(sent.length, 1);
        assert.equal(sent[0].opts.reply_markup.inline_keyboard[0][0].text, '⚡️ Điền Báo Cáo');
    });

    test('telesale.html và bootstrap fallback không hiển thị chữ Telesale cho người dùng', async () => {
        const htmlUrl = new URL('../../../apps/bot/public/telesale.html', import.meta.url);
        const html = await fs.readFile(htmlUrl, 'utf8');
        assert.match(html, /<title>Báo Cáo<\/title>/);
        assert.match(html, /<h1 id="appHeaderTitle">📊 Báo Cáo<\/h1>/);
        assert.doesNotMatch(html, /Báo Cáo Telesale/);
        assert.doesNotMatch(html, /Nhân sự Telesale/);

        const getBootstrap = createGetTelesaleBootstrap({
            telesaleRepository: {
                findEmployeeByTelegramId: async () => null,
                getMonthlyPreviousRevenue: async () => 0
            }
        });
        const data = await getBootstrap({ telegramGroupId: '-5492969929', telegramUserId: '999' });
        assert.equal(data.employee.full_name, 'Nhân sự');
    });
});

