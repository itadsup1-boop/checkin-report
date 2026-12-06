/**
 * Đăng ký Telegram handler cho vai trò Telesale:
 * - Lệnh /telesale hoặc /baocao_tele: Gửi nút mở Mini App 10s.
 * - Lệnh /tongket_ads: Xem tổng kết tức thì ngày hôm nay của nhóm.
 */

import crypto from 'node:crypto';
import { isTelesaleReportMessage, parseTelesaleTextMessage } from '../../domain/telesale-text-parser.js';
import {
    TELESALE_FORM_TEMPLATE,
    escapeHtml,
    buildMonthlyTeamSummaryByProjectMessage,
    buildMonthlyTeamSummaryByEmployeeMessage,
    prepareConsolidatedTeamData
} from '../../domain/telesale-messages.js';
import {
    renderTeamTelesaleReportImage,
    renderPersonalTelesaleReportImage
} from '../../infrastructure/image/telesale-report-card-image.js';

// Cache tạm lưu báo cáo chờ người dùng bấm nút xác nhận tên (TTL 15 phút)
const pendingTelesaleReports = new Map();

setInterval(() => {
    const now = Date.now();
    for (const [key, val] of pendingTelesaleReports.entries()) {
        if (now > val.expiresAt) {
            pendingTelesaleReports.delete(key);
        }
    }
}, 5 * 60 * 1000).unref();

function stripAccents(str) {
    if (!str) return '';
    return str
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toLowerCase()
        .trim();
}

export function registerTelesaleTelegramHandler({
    bot,
    telesaleRepository,
    summarizeDailyTelesale,
    submitTelesaleReport,
    getGroupRole
}) {
    if (!bot) return;

    // Lệnh /telesale, /baocao_tele, /form_tele: Gửi mẫu form 1 chạm copy kèm nút Mini App
    bot.command(['telesale', 'baocao_tele', 'baocaotele', 'form_tele', 'formtele', 'mau_tele'], async (ctx) => {
        try {
            const isGroup = ctx.chat.type === 'group' || ctx.chat.type === 'supergroup';
            if (isGroup) {
                const role = getGroupRole ? await getGroupRole(ctx.chat.id) : null;
                if (role && role !== 'telesale') {
                    // Nếu không phải nhóm telesale thì bỏ qua
                    return;
                }
            }

            const text = `📊 <b>HỆ THỐNG BÁO CÁO HÀNG NGÀY</b>\n\n` +
                `👇 <i>Bấm nút bên dưới để mở form điền báo cáo:</i>`;

            const miniAppUrl = process.env.MINI_APP_URL || 'https://bot.adsup.vn';
            let inlineKeyboard = [];

            if (isGroup) {
                const botUsername = ctx.botInfo?.username || process.env.BOT_USERNAME || 'baocao_kpi_adsup_bot';
                const appShortName = process.env.TELEGRAM_MINI_APP_SHORT_NAME || 'app';
                const token = process.env.TELEGRAM_BOT_TOKEN || '';
                const ts = Date.now();
                const groupId = ctx.chat.id.toString();
                const dataString = `telesale:${groupId}:${ts}`;
                const sig = crypto.createHmac('sha256', token).update(dataString).digest('hex');
                const telesaleUrl = `https://t.me/${botUsername}/${appShortName}?startapp=telesale_${groupId}_${ts}_${sig}`;

                inlineKeyboard.push([{ text: '⚡️ Điền Báo Cáo', url: telesaleUrl }]);
            } else {
                const directUrl = `${miniAppUrl}/mini-app/telesale.html?user_id=${ctx.from?.id || ''}`;
                inlineKeyboard.push([{ text: '⚡️ Điền Báo Cáo', web_app: { url: directUrl } }]);
            }

            await ctx.reply(text, {
                parse_mode: 'HTML',
                reply_markup: {
                    inline_keyboard: inlineKeyboard
                }
            });
        } catch (err) {
            console.error('[Telesale Command Error]:', err.message || err);
        }
    });

    // Lệnh /tongket_ads: Xem nhanh tổng kết trong ngày.
    // Giữ lại các bí danh cũ để không làm hỏng thói quen sử dụng hiện tại.
    bot.command(['tongket_ads', 'tongket_tele', 'tongkettel'], async (ctx) => {
        try {
            if (summarizeDailyTelesale) {
                const isGroup = ctx.chat?.type === 'group' || ctx.chat?.type === 'supergroup';
                const targetGroupId = isGroup ? String(ctx.chat.id) : null;
                // Lệnh thủ công phải gửi lại được dù báo cáo tự động trong ngày đã chạy.
                await summarizeDailyTelesale(targetGroupId, null, { manual: true, force: true });
            }
        } catch (err) {
            console.error('[Telesale Command Error /tongket_ads]:', err.message || err);
        }
    });

    // Lệnh /baocao, /baocao_ads, /bc_ads: Xem báo cáo tổng hợp từ đầu tháng đến nay theo từng nhân sự và từng dự án
    bot.command(['baocao', 'baocao_ads', 'baocaoads', 'bc_ads', 'bcads', 'baocaothang', 'baocao_thang'], async (ctx) => {
        try {
            const isGroup = ctx.chat.type === 'group' || ctx.chat.type === 'supergroup';
            if (isGroup && getGroupRole) {
                const role = await getGroupRole(ctx.chat.id);
                if (role && role !== 'telesale') {
                    return;
                }
            }

            let targetGroupId = isGroup ? ctx.chat.id.toString() : null;
            let groupTitle = ctx.chat.title || '';

            // Xác định ngày đầu tháng đến ngày hôm qua (vì số liệu ngày hôm nay chỉ được chốt cộng dồn vào mốc 09h sáng hôm sau)
            const now = new Date();
            const vnTime = new Date(now.getTime() + 7 * 3600 * 1000);
            const todayStr = vnTime.toISOString().split('T')[0];
            const [y, m, d] = todayStr.split('-').map(Number);
            const fromDate = `${y}-${String(m).padStart(2, '0')}-01`;

            const yesterdayVn = new Date(vnTime.getTime() - 24 * 3600 * 1000);
            const yesterdayStr = yesterdayVn.toISOString().split('T')[0];

            const commandText = (ctx.message?.text || '').toLowerCase();
            const onlyYesterday = commandText.includes('homqua') || commandText.includes('yesterday') || commandText.includes('hqua');
            // Mặc định đồng nhất 100% với báo cáo lũy kế tự động mốc 09h: lấy số liệu tính đến ngày hôm nay
            const toDate = onlyYesterday ? yesterdayStr : todayStr;

            // Nếu gọi trong chat riêng (private), tìm nhóm người dùng tham gia hoặc yêu cầu gọi trong nhóm
            if (!targetGroupId) {
                const userTgId = ctx.from?.id;
                if (userTgId && telesaleRepository.findEmployeeByTelegramId) {
                    const emp = await telesaleRepository.findEmployeeByTelegramId(userTgId);
                    if (emp?.telegram_group_id) {
                        targetGroupId = String(emp.telegram_group_id);
                    }
                }
                if (!targetGroupId) {
                    await ctx.reply('⚠️ Vui lòng gõ lệnh <code>/baocao_ads</code> trực tiếp bên trong nhóm báo cáo của bạn để xem số liệu độc lập của nhóm đó.', {
                        parse_mode: 'HTML'
                    });
                    return;
                }
            }

            let summary = null;
            if (telesaleRepository.getMonthlyTeamSummaryByProject) {
                summary = await telesaleRepository.getMonthlyTeamSummaryByProject({
                    telegramGroupId: targetGroupId,
                    fromDate,
                    toDate,
                    reportSlot: '09h'
                });
            }

            const msg1 = buildMonthlyTeamSummaryByProjectMessage({
                fromDate,
                toDate,
                groupName: groupTitle,
                summaryData: summary
            });

            await ctx.reply(msg1, {
                parse_mode: 'HTML',
                disable_web_page_preview: true
            });

            const msg2 = buildMonthlyTeamSummaryByEmployeeMessage({
                fromDate,
                toDate,
                groupName: groupTitle,
                summaryData: summary
            });

            await ctx.reply(msg2, {
                parse_mode: 'HTML',
                disable_web_page_preview: true
            });
        } catch (err) {
            console.error('[Telesale Command Error /baocao]:', err.message || err);
            try {
                await ctx.reply(`⚠️ Đã xảy ra lỗi khi tạo báo cáo: ${err.message || 'Lỗi hệ thống'}`);
            } catch (_) { }
        }
    });

    // Xử lý khi nhân sự bấm nút chọn tên của mình từ danh sách gợi ý
    // Nút "📊 Thống Kê BC Tổng" -> Gửi ảnh PNG chỉ gồm 2 phần: Toàn team hôm nay & Toàn team cả tháng (kèm 3 tỉ lệ Mới/Cũ/Tổng)
    bot.action(/^telesale_stats_menu:(.+)$/, async (ctx) => {
        try {
            const targetGroupId = ctx.match[1];
            await ctx.answerCbQuery('Đang tổng hợp báo cáo toàn team...');

            const now = new Date();
            const vnTime = new Date(now.getTime() + 7 * 3600 * 1000);
            const dateStr = vnTime.toISOString().split('T')[0];
            const [y, m, d] = dateStr.split('-');
            const fromDate = `${y}-${m}-01`;
            const displayDate = `${d}/${m}/${y}`;
            const monthLabel = `T${m}/${y}`;

            const [dailyRes, monthlyReports] = await Promise.all([
                telesaleRepository.getDailyGroupSummary
                    ? telesaleRepository.getDailyGroupSummary(targetGroupId, dateStr, null)
                    : Promise.resolve({ reports: [] }),
                telesaleRepository.getMonthlyEmployeeSummary
                    ? telesaleRepository.getMonthlyEmployeeSummary({
                        telegramGroupId: targetGroupId,
                        fromDate,
                        toDate: dateStr
                    })
                    : Promise.resolve([])
            ]);

            const teamData = prepareConsolidatedTeamData({
                todayReports: dailyRes?.reports || [],
                monthlyReports
            });

            if (typeof ctx.replyWithPhoto === 'function') {
                try {
                    const pngBuffer = await renderTeamTelesaleReportImage({
                        dateStr: displayDate,
                        monthLabel,
                        ...teamData
                    });
                    await ctx.replyWithPhoto(
                        { source: pngBuffer },
                        {
                            caption: `📊 <b>BÁO CÁO TỔNG TEAM TELESALE — ${displayDate}</b> (${monthLabel})`,
                            parse_mode: 'HTML'
                        }
                    );
                    return;
                } catch (imgErr) {
                    console.warn('[Telesale Team Stats Image Error]:', imgErr.message);
                }
            }

            if (typeof summarizeDailyTelesale === 'function') {
                await summarizeDailyTelesale(targetGroupId, null, { manual: true, force: true });
            }
        } catch (err) {
            console.error('[Telesale Stats Menu Error]:', err.message || err);
        }
    });

    // Nút "👤 Báo Cáo Cá Nhân" -> Hiển thị báo cáo hôm nay + lũy kế tháng của người bấm
    bot.action(/^telesale_stats_personal:(.+)$/, async (ctx) => {
        try {
            const targetGroupId = ctx.match[1];
            await ctx.answerCbQuery('Đang tổng hợp báo cáo cá nhân...');

            const now = new Date();
            const vnTime = new Date(now.getTime() + 7 * 3600 * 1000);
            const dateStr = vnTime.toISOString().split('T')[0];
            const [y, m, d] = dateStr.split('-');
            const fromDate = `${y}-${m}-01`;
            const displayDate = `${d}/${m}/${y}`;
            const monthLabel = `T${m}/${y}`;

            const tgUserId = String(ctx.from?.id || '');
            const emp = telesaleRepository.findEmployeeByTelegramId
                ? await telesaleRepository.findEmployeeByTelegramId(tgUserId)
                : null;
            const fallbackName = [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(' ').trim() || 'Bạn';
            const displayName = emp?.full_name || fallbackName;
            const normTarget = stripAccents(displayName);

            const [dailyRes, monthlyRows] = await Promise.all([
                telesaleRepository.getDailyGroupSummary
                    ? telesaleRepository.getDailyGroupSummary(targetGroupId, dateStr, null)
                    : Promise.resolve({ reports: [] }),
                telesaleRepository.getMonthlyEmployeeSummary
                    ? telesaleRepository.getMonthlyEmployeeSummary({ telegramGroupId: targetGroupId, fromDate, toDate: dateStr })
                    : Promise.resolve([])
            ]);

            const todayReport = (dailyRes?.reports || []).find(r =>
                (emp?.id && String(r.employee_id) === String(emp.id))
                || stripAccents(r.full_name || r.employee_name) === normTarget
            );
            const monthRow = (monthlyRows || []).find(r =>
                stripAccents(r.full_name) === normTarget
            );

            const fmtCompact = (val) => {
                const n = Math.round(Number(val) || 0);
                if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}tr`;
                if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
                return String(n);
            };
            const pct = (toi, nhan) => (nhan > 0 ? Number(((toi / nhan) * 100).toFixed(1)) : 0);
            const padR = (s, w) => (String(s).length >= w ? String(s).slice(0, w) : String(s) + ' '.repeat(w - String(s).length));
            const padLeft = (s, w) => (String(s).length >= w ? String(s).slice(0, w) : ' '.repeat(w - String(s).length) + String(s));

            const v = todayReport?.report_values || {};
            const dNhan = todayReport ? Number(v.so_nhan ?? todayReport.so_nhan ?? 0) : 0;
            const dTM = todayReport ? Number(v.toi_moi ?? 0) : 0;
            const dTC = todayReport ? Number(v.toi_cu ?? 0) : 0;
            const dToi = todayReport ? (Number(v.tong_toi_hnay ?? todayReport.tong_toi_hnay ?? 0) || (dTM + dTC)) : 0;
            const dDM = todayReport ? Number(v.ds_moi ?? 0) : 0;
            const dDC = todayReport ? Number(v.ds_cu ?? 0) : 0;
            const dDs = todayReport ? (Number(v.tong_ds_hnay ?? todayReport.tong_ds_hnay ?? 0) || (dDM + dDC)) : 0;
            const dCl = todayReport ? String(v.danh_gia_chat_luong_so || '').trim() : '';

            const mNhan = Number(monthRow?.so_nhan || 0);
            const mTM = Number(monthRow?.toi_moi || 0);
            const mTC = Number(monthRow?.toi_cu || 0);
            const mToi = Number(monthRow?.tong_toi || 0) || (mTM + mTC);
            const mDM = Number(monthRow?.ds_moi || 0);
            const mDC = Number(monthRow?.ds_cu || 0);
            const mDs = Number(monthRow?.tong_ds || 0) || (mDM + mDC);

            const tableLines = [
                `${padR('Chỉ số', 10)}│${padLeft('Hôm nay', 10)}│${padLeft(monthLabel, 10)}`,
                `${'─'.repeat(10)}┼${'─'.repeat(10)}┼${'─'.repeat(10)}`,
                `${padR('Số nhận', 10)}│${padLeft(todayReport ? dNhan : '—', 10)}│${padLeft(mNhan, 10)}`,
                `${padR('Tới mới', 10)}│${padLeft(todayReport ? dTM : '—', 10)}│${padLeft(mTM, 10)}`,
                `${padR('Tới cũ', 10)}│${padLeft(todayReport ? dTC : '—', 10)}│${padLeft(mTC, 10)}`,
                `${padR('Tổng tới', 10)}│${padLeft(todayReport ? dToi : '—', 10)}│${padLeft(mToi, 10)}`,
                `${padR('Tỉ lệ tới', 10)}│${padLeft(todayReport ? `${pct(dToi, dNhan)}%` : '—', 10)}│${padLeft(`${pct(mToi, mNhan)}%`, 10)}`,
                `${padR('DS mới', 10)}│${padLeft(todayReport ? fmtCompact(dDM) : '—', 10)}│${padLeft(fmtCompact(mDM), 10)}`,
                `${padR('DS cũ', 10)}│${padLeft(todayReport ? fmtCompact(dDC) : '—', 10)}│${padLeft(fmtCompact(mDC), 10)}`,
                `${padR('Tổng DS', 10)}│${padLeft(todayReport ? fmtCompact(dDs) : '—', 10)}│${padLeft(fmtCompact(mDs), 10)}`
            ];

            let sentPhoto = false;
            if (typeof ctx.replyWithPhoto === 'function') {
                try {
                    const pngBuffer = await renderPersonalTelesaleReportImage({
                        displayName,
                        dateStr: displayDate,
                        monthLabel,
                        hasToday: Boolean(todayReport),
                        today: {
                            soNhan: dNhan,
                            toiMoi: dTM,
                            toiCu: dTC,
                            tongToi: dToi,
                            dsMoi: dDM,
                            dsCu: dDC,
                            tongDs: dDs,
                            chatLuong: dCl
                        },
                        month: {
                            soNhan: mNhan,
                            toiMoi: mTM,
                            toiCu: mTC,
                            tongToi: mToi,
                            dsMoi: mDM,
                            dsCu: mDC,
                            tongDs: mDs
                        },
                        reportDays: Number(monthRow?.report_days || 0)
                    });
                    await ctx.replyWithPhoto(
                        { source: pngBuffer },
                        { caption: `👤 <b>BC CÁ NHÂN — ${escapeHtml(displayName)}</b> (${displayDate})`, parse_mode: 'HTML' }
                    );
                    sentPhoto = true;
                } catch (imgErr) {
                    console.warn('[Telesale Personal Image Error, fallback text]:', imgErr.message);
                }
            }

            if (!sentPhoto) {
                let msg = `👤 <b>BC CÁ NHÂN — ${escapeHtml(displayName)}</b> (${displayDate})\n`;
                msg += `<pre>${escapeHtml(tableLines.join('\n'))}</pre>`;
                if (dCl) {
                    msg += `\n💬 <b>CL số hôm nay:</b> <i>${escapeHtml(dCl)}</i>`;
                }
                await ctx.reply(msg, { parse_mode: 'HTML' });
            }
        } catch (err) {
            console.error('[Telesale Personal Stats Error]:', err.message || err);
        }
    });

    // Nút "👥 Báo Cáo Toàn Bộ Team" -> Gửi báo cáo tổng hợp toàn team (Hôm nay + Lũy kế tháng + Cảnh báo)
    bot.action(/^telesale_stats_team:(.+)$/, async (ctx) => {
        try {
            const targetGroupId = ctx.match[1];
            await ctx.answerCbQuery('Đang tổng hợp báo cáo toàn team...');
            if (typeof summarizeDailyTelesale === 'function') {
                await summarizeDailyTelesale(targetGroupId, null, { manual: true, force: true });
            }
        } catch (err) {
            console.error('[Telesale Team Stats Error]:', err.message || err);
        }
    });

    bot.action(/^tele_cf:([^:]+):(.+)$/, async (ctx) => {
        try {
            const draftId = ctx.match[1];
            const actionOrEmpId = ctx.match[2];

            const draft = pendingTelesaleReports.get(draftId);
            if (!draft || Date.now() > draft.expiresAt) {
                pendingTelesaleReports.delete(draftId);
                await ctx.answerCbQuery('⚠️ Yêu cầu xác nhận này đã hết hạn. Vui lòng gửi lại tin nhắn báo cáo mới.', { show_alert: true });
                await ctx.editMessageText('⚠️ Yêu cầu xác nhận báo cáo này đã hết hạn. Vui lòng gửi lại tin nhắn báo cáo mới.').catch(() => { });
                return;
            }

            if (actionOrEmpId === 'cancel') {
                pendingTelesaleReports.delete(draftId);
                await ctx.answerCbQuery('Đã hủy báo cáo.');
                await ctx.editMessageText('❌ Đã hủy xác nhận báo cáo. Bạn có thể gửi lại tin nhắn báo cáo mới bất kỳ lúc nào nhé.').catch(() => { });
                return;
            }

            const selectedMember = draft.candidates.find(c => String(c.id) === String(actionOrEmpId));
            if (!selectedMember) {
                await ctx.answerCbQuery('⚠️ Không tìm thấy nhân sự đã chọn.', { show_alert: true });
                return;
            }

            // Xóa draft khỏi bộ nhớ tạm
            pendingTelesaleReports.delete(draftId);

            // Cập nhật tên chuẩn vào payload và xác định người gửi
            draft.payload.employee_name = selectedMember.full_name;
            const telegramUserId = ctx.from?.id ? ctx.from.id.toString() : draft.telegramUserId;

            // Tiến hành ghi nhận báo cáo
            if (submitTelesaleReport) {
                await submitTelesaleReport({
                    telegramGroupId: draft.groupId,
                    telegramUserId,
                    employeeId: selectedMember.id,
                    payload: draft.payload,
                    replyToMessageId: draft.replyToMessageId
                });
            }

            await ctx.answerCbQuery(`Đã ghi nhận báo cáo cho ${selectedMember.full_name}!`);
            await ctx.editMessageText(
                `✅ <b>ĐÃ XÁC NHẬN BÁO CÁO!</b>\n` +
                `Báo cáo đã được ghi nhận thành công cho nhân sự: <b>${escapeHtml(selectedMember.full_name)}</b>.`,
                { parse_mode: 'HTML' }
            ).catch(() => { });
        } catch (err) {
            console.error('[Telesale Confirm Callback Error]:', err.message || err);
            await ctx.answerCbQuery('⚠️ Có lỗi xảy ra khi xác nhận báo cáo.', { show_alert: true }).catch(() => { });
        }
    });

    // Tự động nhận diện & ghi nhận báo cáo Telesale qua tin nhắn chat trong nhóm
    bot.on('text', async (ctx, next) => {
        try {
            const text = ctx.message?.text;
            if (!text) return next();

            const isGroup = ctx.chat.type === 'group' || ctx.chat.type === 'supergroup';
            const groupId = ctx.chat.id.toString();

            // Nếu trong nhóm, kiểm tra xem có đúng là nhóm Telesale không
            if (isGroup && getGroupRole) {
                const role = await getGroupRole(ctx.chat.id);
                if (role && role !== 'telesale') {
                    return next();
                }
            }

            // Kiểm tra xem tin nhắn có phải cú pháp báo cáo Telesale không
            if (!isTelesaleReportMessage(text)) {
                return next();
            }

            // Lấy cấu hình form động của nhóm (nếu có)
            let formConfig = null;
            if (telesaleRepository.getFormConfig) {
                try {
                    formConfig = await telesaleRepository.getFormConfig(groupId);
                } catch (_) { }
            }

            // Bóc tách nội dung báo cáo
            const parsed = parseTelesaleTextMessage(text, formConfig?.fields);
            if (!parsed.isValid) {
                return next();
            }

            const telegramUserId = ctx.from?.id ? ctx.from.id.toString() : null;
            const tgFullName = [ctx.from?.first_name, ctx.from?.last_name].filter(Boolean).join(' ');
            const candidateName = (parsed.employee_name || tgFullName || ctx.from?.username || 'Nhân sự').trim();

            // Lấy danh sách thành viên trong nhóm Telesale
            let groupMembers = [];
            if (telesaleRepository.findMembersInTelesaleGroup) {
                try {
                    groupMembers = await telesaleRepository.findMembersInTelesaleGroup(groupId);
                } catch (err) {
                    console.error('[Telesale] Lỗi lấy thành viên nhóm:', err.message || err);
                }
            }

            const inputLower = candidateName.toLowerCase();
            const inputNoAccent = stripAccents(candidateName);

            let exactMatch = null;
            const partialCandidates = [];

            for (const member of groupMembers) {
                const mName = (member.full_name || '').trim();
                const mLower = mName.toLowerCase();
                const mNoAccent = stripAccents(mName);

                // Khớp chính xác 100% (cùng chữ có dấu hoặc không dấu giống hoàn toàn)
                if (mLower === inputLower || (mNoAccent === inputNoAccent && mNoAccent.length >= 3 && mName.length === candidateName.length)) {
                    exactMatch = member;
                    break;
                }

                // Gần giống / Tên gọi rút gọn:
                // 1. Tên nhân sự kết thúc bằng tên nhập vào (ví dụ "Trịnh Khánh Phương" kết thúc bằng "Phương" hoặc "phuong")
                const isEndsWith = mLower.endsWith(' ' + inputLower) || mNoAccent.endsWith(' ' + inputNoAccent);
                // 2. Chứa từ khóa
                const isIncludes = (inputLower.length >= 2 && mLower.includes(inputLower)) || (inputNoAccent.length >= 2 && mNoAccent.includes(inputNoAccent));
                // 3. Người dùng nhập tên kèm tiền tố / hậu tố
                const isReverseIncludes = (mLower.length >= 2 && inputLower.includes(mLower)) || (mNoAccent.length >= 2 && inputNoAccent.includes(mNoAccent));

                if (isEndsWith || isIncludes || isReverseIncludes) {
                    partialCandidates.push(member);
                }
            }

            // Nếu không tìm thấy trong nhóm, tìm thử trên bảng employees
            if (!exactMatch && partialCandidates.length === 0 && telesaleRepository.findEmployeeByName) {
                try {
                    const fallbackEmp = await telesaleRepository.findEmployeeByName(candidateName, groupId);
                    if (fallbackEmp) {
                        const fbLower = (fallbackEmp.full_name || '').trim().toLowerCase();
                        if (fbLower === inputLower) {
                            exactMatch = fallbackEmp;
                        } else {
                            partialCandidates.push(fallbackEmp);
                        }
                    }
                } catch (_) { }
            }

            // Chuẩn bị payload nộp báo cáo
            const payload = {
                employee_name: candidateName,
                so_nhan: parsed.so_nhan,
                so_trung_knc_vang: parsed.so_trung_knc_vang,
                lich_pv_moi: parsed.lich_pv_moi,
                lich_pv_cu: parsed.lich_pv_cu,
                lich_ngay_mai: parsed.lich_ngay_mai,
                tong_toi_hnay: parsed.tong_toi_hnay,
                tong_bong_hnay: parsed.tong_bong_hnay,
                tong_ds_hnay: parsed.tong_ds_hnay,
                ...(parsed.customValues || {}),
                report_values: {
                    ...parsed,
                    ...(parsed.customValues || {})
                },
                services: parsed.customers?.length ? parsed.customers.map(c => ({
                    service_name: c.name,
                    lich: 1,
                    toi: 1,
                    ds: c.amount || 0
                })) : [],
                customers: parsed.customers || [],
                raw_text: text
            };

            // 1. TRƯỜNG HỢP TRÙNG KHỚP 100%: Ghi nhận luôn!
            if (exactMatch) {
                payload.employee_name = exactMatch.full_name;
                if (submitTelesaleReport) {
                    await submitTelesaleReport({
                        telegramGroupId: groupId,
                        telegramUserId,
                        employeeId: exactMatch.id,
                        payload,
                        replyToMessageId: ctx.message.message_id
                    });
                }
                return next();
            }

            // 2. TRƯỜNG HỢP GẦN GIỐNG: Bot hỏi "Bạn là ai?" kèm nút bấm inline
            if (partialCandidates.length > 0) {
                const draftId = crypto.randomUUID().slice(0, 8);
                pendingTelesaleReports.set(draftId, {
                    groupId,
                    telegramUserId,
                    payload,
                    replyToMessageId: ctx.message.message_id,
                    candidates: partialCandidates,
                    expiresAt: Date.now() + 15 * 60 * 1000 // Hết hạn sau 15 phút
                });

                const inline_keyboard = [];
                for (const c of partialCandidates.slice(0, 6)) {
                    inline_keyboard.push([{
                        text: `👤 ${c.full_name}`,
                        callback_data: `tele_cf:${draftId}:${c.id}`
                    }]);
                }
                inline_keyboard.push([{
                    text: '❌ Không phải tôi (Hủy)',
                    callback_data: `tele_cf:${draftId}:cancel`
                }]);

                await ctx.reply(
                    `❓ <b>XÁC NHẬN NHÂN SỰ NỘP BÁO CÁO</b>\n` +
                    `━━━━━━━━━━━━━━━━\n` +
                    `Bạn vừa điền tên: "<b>${escapeHtml(candidateName)}</b>"\n` +
                    `Hệ thống thấy tên này gần giống với các nhân sự trong nhóm dưới đây.\n\n` +
                    `👉 <b>Bạn là ai? Vui lòng bấm chọn chính xác tên của bạn:</b>`,
                    {
                        parse_mode: 'HTML',
                        reply_to_message_id: ctx.message.message_id,
                        reply_markup: { inline_keyboard }
                    }
                );
                return next();
            }

            // 3. TRƯỜNG HỢP HOÀN TOÀN KHÔNG TÌM THẤY TÊN GẦN GIỐNG
            await ctx.reply(
                `⚠️ <b>KHÔNG TÌM THẤY NHÂN SỰ</b>\n` +
                `━━━━━━━━━━━━━━━━\n` +
                `Hệ thống không tìm thấy nhân sự có tên "<b>${escapeHtml(candidateName)}</b>" trong nhóm.\n\n` +
                `👉 <i>Vui lòng điền đúng họ tên đầy đủ hoặc gửi lệnh <code>/telesale</code> để kiểm tra lại nhé!</i>`,
                {
                    parse_mode: 'HTML',
                    reply_to_message_id: ctx.message.message_id
                }
            );
        } catch (err) {
            console.error('[Telesale Text Handler Error]:', err.message || err);
            try {
                await ctx.reply(`⚠️ Đã xảy ra lỗi khi ghi nhận báo cáo: ${err.message || 'Lỗi hệ thống'}`, {
                    reply_to_message_id: ctx.message?.message_id
                });
            } catch (_) { }
        }

        return next();
    });
}
