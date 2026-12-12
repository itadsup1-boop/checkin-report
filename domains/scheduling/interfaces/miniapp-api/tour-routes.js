/**
 * Các endpoint phục vụ 3 màn hình Báo Tour, Sửa Tour và Check Tour trên Mini App.
 *
 * Tầng interfaces — kiểm tra tham số, gọi application service, trả JSON.
 */

import { isTourManagerOrAdmin } from '../telegram/register-tour-edit-approval.js';

export function registerTourRoutes({
    botApp,
    authenticateTelegramMiniApp,
    tourRepository,
    processTourReport,
    moment,
    tourEditRepo = null,
    bot = null,
    escapeHtml = null,
    adminIds = ''
}) {
    botApp.get('/api/schedules/tour/monthly', authenticateTelegramMiniApp, async (req, res) => {
        const { chatId, month } = req.query;
        if (!chatId || !/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) {
            return res.status(400).json({ success: false, message: 'Chọn tháng hợp lệ.' });
        }
        try {
            const member = await bot.telegram.getChatMember(chatId, Number(req.verifiedTelegramId));
            if (!['member', 'administrator', 'creator'].includes(member.status)) {
                return res.status(403).json({ success: false, message: 'Bạn cần là thành viên nhóm tour.' });
            }
            const rows = await tourRepository.monthlyTours(chatId, month);
            const { ktvs } = await tourRepository.getKtvList(chatId);
            const aliases = {};
            for (const name of new Set(rows.flatMap(row => row.ktv_names || []))) {
                const key = name.trim().toLowerCase();
                const matched = ktvs.filter(k => k.name.toLowerCase() === key || k.name.toLowerCase().endsWith(' ' + key));
                if (matched.length === 1 && matched[0].username) aliases[name] = matched[0].username;
            }
            res.set('Cache-Control', 'no-store').json({ success: true, rows, aliases });
        } catch {
            res.status(503).json({ success: false, message: 'Chưa tải được báo cáo. Hãy thử lại.' });
        }
    });

    // 1. Gợi ý khách đã đặt lịch trong ngày hôm nay
    botApp.get('/api/schedules/tour/suggestions', async (req, res) => {
        try {
            const { groupId, date } = req.query;
            if (!groupId) return res.status(400).json({ success: false, error: 'Thiếu groupId' });
            const todayStr = date || (moment ? moment().utcOffset(7).format('YYYY-MM-DD') : new Date().toISOString().split('T')[0]);
            const list = await tourRepository.getTodayAppointmentSuggestions(groupId, todayStr);
            res.json({ success: true, data: list });
        } catch (err) {
            console.error('Lỗi GET /api/schedules/tour/suggestions:', err);
            res.status(500).json({ success: false, error: err.message });
        }
    });

    // 2. Danh sách bác sĩ trong hệ thống / nhóm
    botApp.get('/api/schedules/tour/doctors', async (req, res) => {
        try {
            const { groupId } = req.query;
            const doctors = await tourRepository.getDoctorList(groupId || '');
            res.json({ success: true, data: doctors });
        } catch (err) {
            console.error('Lỗi GET /api/schedules/tour/doctors:', err);
            res.status(500).json({ success: false, error: err.message });
        }
    });

    // 2.1. Danh sách nhân viên có role là Kỹ thuật viên
    botApp.get('/api/schedules/tour/ktvs', async (req, res) => {
        try {
            const { groupId, telegram_id } = req.query;
            const result = await tourRepository.getKtvList(groupId || '', telegram_id || '');
            const ktvs = Array.isArray(result) ? result : (result.ktvs || []);
            res.json({
                success: true,
                data: ktvs,
                userLastKtv: result.userLastKtv || '',
                userEmpName: result.userEmpName || ''
            });
        } catch (err) {
            console.error('Lỗi GET /api/schedules/tour/ktvs:', err);
            res.status(500).json({ success: false, error: err.message });
        }
    });

    // 3. Thống kê công tour của KTV (hôm nay, tháng này, tổng tích lũy)
    botApp.get('/api/schedules/tour/stats', async (req, res) => {
        try {
            const { groupId, date, telegram_id, ktv_name } = req.query;
            if (!groupId) return res.status(400).json({ success: false, error: 'Thiếu groupId' });
            const dateStr = date || (moment ? moment().utcOffset(7).format('YYYY-MM-DD') : new Date().toISOString().split('T')[0]);
            const stats = await tourRepository.getKtvStats(telegram_id, ktv_name, groupId, dateStr);
            res.json({ success: true, data: stats });
        } catch (err) {
            console.error('Lỗi GET /api/schedules/tour/stats:', err);
            res.status(500).json({ success: false, error: err.message });
        }
    });

    // 4. Danh sách các tour đã báo gần đây (cho tab Sửa Tour - của ai người đó sửa)
    botApp.get('/api/schedules/tour/recent', async (req, res) => {
        try {
            const { groupId, limit, telegram_id, ktv_name } = req.query;
            if (!groupId) return res.status(400).json({ success: false, error: 'Thiếu groupId' });
            const tours = await tourRepository.findRecentTours(groupId, {
                limit: limit ? Number(limit) : 30,
                telegramUserId: telegram_id,
                ktvName: ktv_name
            });
            res.json({ success: true, data: tours });
        } catch (err) {
            console.error('Lỗi GET /api/schedules/tour/recent:', err);
            res.status(500).json({ success: false, error: err.message });
        }
    });

    // 5. Gửi báo tour mới từ Mini App
    botApp.post('/api/schedules/tour/submit', async (req, res) => {
        try {
            const outcome = await processTourReport.submitFromMiniApp(req.body);
            res.json(outcome);
        } catch (err) {
            console.error('Lỗi POST /api/schedules/tour/submit:', err);
            res.status(500).json({ success: false, error: err.message });
        }
    });

    // 6. Cập nhật thông tin tour đã báo (Sửa Tour — KTV gửi yêu cầu chờ Quản lý/Admin duyệt; Quản lý/Admin sửa thẳng)
    botApp.put('/api/schedules/tour/:id', async (req, res) => {
        try {
            const tourId = req.params.id;
            const body = req.body || {};
            const groupId = String(body.groupId || body.group_id || '').trim();
            const requesterTgId = String(body.telegram_id || body.telegramUserId || body.user_id || '').trim();

            if (tourEditRepo && bot?.telegram?.sendMessage && groupId) {
                const isDirectAllowed = await isTourManagerOrAdmin({
                    tourEditRepo, bot, chatId: groupId, telegramId: requesterTgId, adminIds
                });
                if (!isDirectAllowed) {
                    const esc = escapeHtml || (s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'));
                    let oldTour = {};
                    try {
                        const existing = await tourRepository.findById?.(tourId);
                        if (existing) oldTour = existing;
                    } catch { /* ignore */ }

                    const requesterName = String(body.ktv_name || body.ktvName || body.telegram_name || requesterTgId || 'KTV').trim();
                    const reqId = await tourEditRepo.createEditRequest({
                        tourId,
                        groupId,
                        requestedByTelegramId: requesterTgId || null,
                        requestedByName: requesterName,
                        oldData: oldTour,
                        newPayload: body
                    });
                    const lines = [
                        '<b>YÊU CẦU SỬA CÔNG TOUR (CHỜ QUẢN LÝ / ADMIN DUYỆT)</b>',
                        `<b>Người yêu cầu:</b> ${esc(requesterName)}`,
                        `<b>Khách hàng:</b> ${esc(body.customer_name || body.customerName || oldTour.customer_name || '—')}`,
                        ...(body.service || body.service_name ? [`<b>Dịch vụ mới:</b> ${esc(body.service || body.service_name)}`] : []),
                        ...(body.doctor_name || body.doctor ? [`<b>Bác sĩ mới:</b> ${esc(body.doctor_name || body.doctor)}`] : []),
                        ...(body.ktv_name || body.ktvName ? [`<b>KTV mới:</b> ${esc(body.ktv_name || body.ktvName)}`] : []),
                        ...(body.tour_credit !== undefined ? [`<b>Công tour mới:</b> ${esc(body.tour_credit)}`] : []),
                        ...(body.note || body.reason ? [`<b>Lý do / Ghi chú:</b> ${esc(body.note || body.reason)}`] : [])
                    ];
                    await bot.telegram.sendMessage(groupId, lines.join('\n'), {
                        parse_mode: 'HTML',
                        reply_markup: {
                            inline_keyboard: [[
                                { text: 'Duyệt sửa Công Tour', callback_data: `tour_edit_approve:${reqId}` },
                                { text: 'Từ chối', callback_data: `tour_edit_reject:${reqId}` }
                            ]]
                        }
                    });
                    return res.json({
                        success: true,
                        pendingApproval: true,
                        requestId: reqId,
                        message: 'Đã gửi yêu cầu sửa Công Tour vào nhóm! Chờ Quản lý hoặc Admin phê duyệt để áp dụng.'
                    });
                }
            }

            const outcome = await processTourReport.updateTour({
                id: tourId,
                ...body
            });
            res.json(outcome);
        } catch (err) {
            console.error('Lỗi PUT /api/schedules/tour/:id:', err);
            res.status(500).json({ success: false, error: err.message });
        }
    });
}
