import pool from '../packages/database/index.js';
import { Telegram } from 'telegraf';
import { registerStartCommands } from '../apps/bot/commands/register-start-commands.js';

const publish = process.argv.includes('--publish');
const tg = new Telegram(process.env.TELEGRAM_BOT_TOKEN);
const groups = [
    ['-4233999474', 'timekeep', 'Chấm công và lịch làm việc', 6],
    ['-4807311025', 'report', 'Đặt lịch và tra cứu khách hàng', 2],
    ['-1002228375063', 'report_tour', 'Báo tour và tổng hợp tháng', 5],
    ['-1002226331591', 'warehouse', 'Nhập, xuất và kiểm tra tồn kho', 4]
];
try {
    const botInfo = publish ? await tg.getMe() : { username: 'preview' };
    for (const [id, role, title, count] of groups) {
        const { rows } = await pool.query('SELECT group_name, bot_role, sync_routing FROM telegram_groups WHERE telegram_group_id=$1 AND is_active AND NOT is_deleted', [id]);
        if (rows[0]?.bot_role !== role) throw Error('Role mismatch ' + id);
        const chat = publish ? await tg.getChat(id) : { id, type: 'group', title: rows[0].group_name };
        if (!/\bUK\b/i.test(chat.title) || String(chat.id) !== id) throw Error('Unexpected chat');
        let start, markup;
        const bot = { use() {}, on() {}, command() {}, start(fn) { start = fn; } };
        registerStartCommands({ bot, pool: { query: async () => ({ rows }) } });
        await start({ chat, botInfo, reply: async (_, opts) => { markup = opts?.reply_markup; } });
        const buttons = markup?.inline_keyboard.flat();
        if (buttons?.length !== count || buttons.some(b => !b.url.includes('_' + id + '_'))) throw Error('Invalid menu ' + id);
        console.log(id, buttons.map(b => b.text).join(' | '));
        if (!publish) continue;
        const scope = { type: 'chat', chat_id: id };
        const commands = [
            { command: 'menu', description: title },
            { command: 'start', description: 'Mở bảng chức năng UK' },
            { command: 'check_dangky', description: 'Kiểm tra đăng ký thành viên' }
        ];
        const old = await tg.getMyCommands({ scope });
        await tg.setMyCommands([...commands, ...old.filter(c => !commands.some(n => n.command === c.command))], { scope });
        const saved = await tg.getMyCommands({ scope });
        console.log('menu', saved.map(c => c.command));
        const sent = await tg.sendMessage(id, 'UK • ' + title + '\nChọn chức năng bên dưới. Gõ /menu để mở lại bảng nút.', {
            disable_notification: true, reply_markup: markup
        });
        console.log('posted', sent.chat.id, sent.message_id, sent.reply_markup?.inline_keyboard.flat().length);
    }
} catch (e) {
    console.error(e.code, e.description || e.name);
    process.exitCode = 1;
} finally {
    await pool.end();
}
