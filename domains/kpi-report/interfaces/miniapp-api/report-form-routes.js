/**
 * Mini App "Điền báo cáo": đọc báo cáo hôm nay để prefill form, và nộp báo cáo
 * (kèm ảnh) khi nhân viên gửi từ form thay vì gõ tay trong Telegram.
 *
 * Hợp đồng tương thích — hai đường dẫn và hình dạng phản hồi giữ nguyên như cũ
 * vì Mini App đang chạy thật gọi vào: `GET /api/bot/get-report-today`,
 * `POST /api/bot/submit-report`.
 */

import { parseReport, computeReportDeadline } from '../../domain/report-parsing.js';
import { getEffectiveKpiTarget } from '../../domain/kpi-target.js';

function extractPrefillFields(rawText) {
    let tinNhan = '0';
    const tinNhanMatch = rawText.match(/(?:tin nhắn|tin gửi|tin gui).*?:\s*(\d+)/i);
    if (tinNhanMatch) tinNhan = tinNhanMatch[1];

    let doanhThu = '0';
    const doanhThuMatch = rawText.match(/(?:doanh thu|doanh số|số ds).*?:\s*(.+)/i);
    if (doanhThuMatch) doanhThu = doanhThuMatch[1].trim();

    const lines = rawText.split('\n');
    let isParsingLichKhach = false;
    const lichKhachLines = [];
    for (const line of lines) {
        if (line.toLowerCase().includes('lịch khách')) {
            isParsingLichKhach = true;
            const parts = line.split(':');
            if (parts.length > 1 && parts[1].trim() !== '') {
                lichKhachLines.push(parts[1].trim());
            }
            continue;
        }
        if (isParsingLichKhach) {
            if (line.trim() === '' || line.match(/^(số tin|doanh thu|báo cáo)/i)) {
                isParsingLichKhach = false;
            } else {
                lichKhachLines.push(line.trim());
            }
        }
    }

    return { tinNhan, doanhThu, lichKhach: lichKhachLines.join('\n') };
}

export function registerReportFormRoutes({
    botApp, authenticateTelegramMiniApp, getGroupRole, pool,
    reportRepository, groupConfigRepository, finalizeReport, sendReportPhotos,
    getEmployeeMembership, sendMessageToRoleGroup, bot
}) {
    // API KPI endpoints role guard — chỉ nhóm role 'report' mới được gọi các route dưới.
    botApp.use('/api/bot', async (req, res, next) => {
        const groupId =
            req.body?.telegram_group_id || req.body?.chat_id || req.body?.chatId ||
            req.query?.chat_id || req.query?.chatId || req.query?.telegram_group_id;
        if (groupId) {
            const role = await getGroupRole(groupId);
            if (role !== 'report') {
                return res.status(403).json({ success: false, message: 'Nhóm này không được cấu hình chức năng báo cáo KPI.' });
            }
        }
        next();
    });

    botApp.get('/api/bot/get-report-today', authenticateTelegramMiniApp, async (req, res) => {
        try {
            const telegramId = req.verifiedTelegramId || req.query.telegramId;
            let { chatId } = req.query;
            if (!telegramId) {
                return res.status(400).json({ success: false, message: 'Thiếu thông tin xác thực.' });
            }

            const employee = await reportRepository.findEmployeeByTelegramId(telegramId.toString());
            if (!employee || employee.is_active === false) {
                return res.json({ success: false, message: 'Tài khoản của bạn đã bị vô hiệu hóa trong hệ thống.' });
            }
            if (!chatId || chatId === 'undefined' || chatId === 'null') {
                chatId = employee.telegram_group_id;
            }
            if (!chatId) {
                return res.status(400).json({ success: false, message: 'Không xác định được nhóm báo cáo.' });
            }
            chatId = chatId.toString().split('_')[0];

            const scopedUser = await getEmployeeMembership(pool, telegramId, chatId);
            if (!scopedUser) {
                return res.status(403).json({ success: false, message: 'Bạn chưa đăng ký KPI trong nhóm này.' });
            }
            if (scopedUser.membership_status !== 'ACTIVE') {
                return res.status(403).json({ success: false, message: 'Bạn đang được tạm dừng KPI trong nhóm này.' });
            }

            const today = new Date().toISOString().split('T')[0];
            let rawText = null;

            const pending = await reportRepository.findPendingRawText(telegramId.toString(), chatId.toString());
            if (pending) {
                rawText = pending.raw_text;
            } else {
                const report = await reportRepository.findTodayReport(chatId.toString(), scopedUser.id, today);
                if (report) rawText = report.raw_text;
            }

            if (rawText) {
                return res.json({ success: true, data: extractPrefillFields(rawText) });
            }
            return res.json({ success: false });
        } catch (err) {
            console.error('Lỗi khi lấy báo cáo cũ:', err);
            res.status(500).json({ success: false });
        }
    });

    botApp.post('/api/bot/submit-report', authenticateTelegramMiniApp, async (req, res) => {
        try {
            let { chatId, tinNhan, doanhThu, lichKhach, customersData, images } = req.body;
            const telegramId = req.verifiedTelegramId || req.body.telegramId;
            if (!telegramId) {
                return res.status(400).json({ success: false, message: 'Thiếu thông tin xác thực.' });
            }

            let user = await reportRepository.findEmployeeByTelegramId(telegramId.toString());
            if (!user) {
                return res.status(400).json({ success: false, message: 'Bạn chưa dùng lệnh /setup để đăng ký tài khoản.' });
            }
            if (user.is_active === false) {
                return res.status(403).json({ success: false, message: 'Tài khoản của bạn đã bị vô hiệu hóa trong hệ thống. Vui lòng liên hệ Admin.' });
            }

            if (!chatId || chatId === 'undefined' || chatId === 'null') {
                chatId = user.telegram_group_id;
            }
            if (!chatId) {
                return res.status(400).json({ success: false, message: 'Không xác định được nhóm báo cáo. Vui lòng thử lại từ trong nhóm Telegram.' });
            }
            chatId = chatId.toString().split('_')[0];

            const scopedUser = await getEmployeeMembership(pool, telegramId, chatId);
            if (!scopedUser) {
                return res.status(403).json({ success: false, message: 'Bạn chưa đăng ký KPI trong nhóm này. Vui lòng dùng /setup trong đúng nhóm.' });
            }
            if (scopedUser.membership_status !== 'ACTIVE') {
                return res.status(403).json({ success: false, message: 'Bạn đang được Admin tạm dừng báo cáo KPI trong nhóm này.' });
            }
            user = scopedUser;

            const command_trigger = (await groupConfigRepository.findWorkflowTrigger(chatId.toString())) || '#baocao';
            const remind_time_1 = (await groupConfigRepository.findRemindTime(chatId.toString())) || '17:00:00';

            const finalReportText = `${command_trigger}\nSố tin nhắn: ${tinNhan}\nDoanh thu: ${doanhThu}\nLịch khách:\n${lichKhach}`;
            const parsedJSON = parseReport(finalReportText, command_trigger);

            if (!parsedJSON.is_valid) {
                return res.status(400).json({ success: false, message: parsedJSON.error_msg || 'Báo cáo sai cú pháp. Vui lòng kiểm tra lại.' });
            }

            // Lưu lịch khách hàng vào DB để nhắc nhở
            if (customersData && Array.isArray(customersData)) {
                for (const c of customersData) {
                    if (!c.thoiGianRaw) continue;
                    try {
                        const aptTime = new Date(c.thoiGianRaw);
                        if (!isNaN(aptTime.getTime())) {
                            await reportRepository.upsertReportAppointment({
                                telegramId: user.telegram_id,
                                employeeName: user.full_name,
                                groupId: chatId.toString(),
                                customerName: c.ten,
                                phone: c.sdt,
                                service: c.dv,
                                sessions: c.soBuoi,
                                appointmentTime: aptTime
                            });
                        }
                    } catch (e) {
                        console.error('Lỗi parse ngày hẹn:', e);
                    }
                }
            }

            const kpiTarget = getEffectiveKpiTarget(user);

            const today = new Date().toISOString().split('T')[0];
            const oldReport = await reportRepository.findTodayReport(chatId.toString(), user.id, today);
            const old_kpi = oldReport ? oldReport.kpi_actual : 0;

            let new_photos_needed = parsedJSON.kpi_actual - old_kpi;
            if (new_photos_needed < 0) new_photos_needed = 0;

            let sentPhotos = 0;
            const reportRoles = ['report', 'report_tour'];

            if (images && Array.isArray(images) && images.length > 0) {
                try {
                    const { sentPhotos: sent, hashedImages } = await sendReportPhotos.sendAndHash(chatId.toString(), images, user.full_name);
                    sentPhotos = sent;
                    await sendReportPhotos.warnDuplicatesAndSaveHashes(chatId.toString(), hashedImages, user.id, user.full_name);
                } catch (e) {
                    console.error('Lỗi gửi ảnh từ form (bị bắt ở catch ngoài):', e);
                }
            }

            const remaining_photos = new_photos_needed - sentPhotos;

            if (remaining_photos <= 0) {
                const formattedDate = new Date().toLocaleDateString('vi-VN');
                await finalizeReport(user, parsedJSON, kpiTarget, telegramId.toString(), chatId.toString(), finalReportText, bot);

                const completionMessage = await sendMessageToRoleGroup(bot, chatId.toString(), reportRoles,
                    `👤 <b>Cập nhật báo cáo: ${user.full_name} ngày ${formattedDate}</b>\n` +
                    `💬 Số tin: ${tinNhan}\n` +
                    `💰 Doanh thu: ${parsedJSON.doanh_thu.toLocaleString('vi-VN')}đ\n` +
                    `📅 Lịch khách:\n${lichKhach}\n` +
                    `✅ Đã lưu lên hệ thống thành công (Đã nhận đủ ảnh)!`,
                    { parse_mode: 'HTML' },
                    'submit_report_complete'
                );

                if (!completionMessage) {
                    return res.status(502).json({
                        success: false,
                        reportSaved: true,
                        message: 'Báo cáo đã được lưu nhưng không thể gửi thông báo vào nhóm Telegram. Vui lòng liên hệ Admin kiểm tra trạng thái nhóm và quyền gửi tin của Bot.'
                    });
                }

                await reportRepository.deletePendingReport(telegramId.toString(), chatId.toString());
            } else {
                const deadline_at = computeReportDeadline(remind_time_1);

                await reportRepository.upsertPendingReportFromForm({
                    telegramId: telegramId.toString(),
                    groupId: chatId.toString(),
                    rawText: finalReportText,
                    kpiActual: parsedJSON.kpi_actual,
                    requiredPhotos: new_photos_needed,
                    receivedPhotos: sentPhotos,
                    deadlineAt: deadline_at,
                    customersData
                });

                const formattedDate = new Date().toLocaleDateString('vi-VN');
                const strReceived = sentPhotos > 0 ? `(Đã tải lên form: ${sentPhotos} ảnh) ` : '';
                const pendingMessage = await sendMessageToRoleGroup(bot, chatId.toString(), reportRoles,
                    `👤 <b>Cập nhật báo cáo: ${user.full_name} ngày ${formattedDate}</b>\n` +
                    `💬 Số tin nhắn: ${tinNhan}\n` +
                    `💰 Doanh thu: ${parsedJSON.doanh_thu.toLocaleString('vi-VN')}đ\n` +
                    `📅 Lịch khách:\n${lichKhach}\n\n` +
                    `⏳ Hệ thống đã ghi nhận.\n` +
                    `📸 ${strReceived}VUI LÒNG GỬI THÊM ĐÚNG ${remaining_photos} ẢNH MINH CHỨNG VÀO NHÓM NÀY.\n` +
                    `⏰ Hạn chót nộp ảnh: ${deadline_at.toLocaleTimeString('vi-VN')} để chốt số liệu!`,
                    { parse_mode: 'HTML' },
                    'submit_report_waiting_photos'
                );

                if (!pendingMessage) {
                    return res.status(502).json({
                        success: false,
                        reportSaved: true,
                        message: 'Báo cáo đã được ghi nhận nhưng không thể gửi yêu cầu bổ sung ảnh vào nhóm Telegram. Vui lòng liên hệ Admin kiểm tra trạng thái nhóm và quyền gửi tin của Bot.'
                    });
                }
            }

            res.json({ success: true });
        } catch (err) {
            console.error('Lỗi khi submit report từ form:', err);
            res.status(500).json({ success: false, message: err.message });
        }
    });

    // API xem toàn bộ danh sách phạt cộng dồn theo tháng của TẤT CẢ nhân sự trong nhóm (mọi thành viên trong nhóm đều xem được)
    botApp.get('/api/bot/monthly-penalties', authenticateTelegramMiniApp, async (req, res) => {
        res.setHeader('Cache-Control', 'no-store, must-revalidate');
        try {
            const chatId = String(req.query.chat_id || req.query.chatId || req.query.telegram_group_id || '').trim();
            if (!chatId) {
                return res.status(400).json({ success: false, message: 'Thiếu thông tin nhóm Telegram.' });
            }

            const nowVN = new Date(Date.now() + 7 * 3600 * 1000);
            const todayVN = nowVN.toISOString().slice(0, 10);
            const nowHHMM = `${String(nowVN.getUTCHours()).padStart(2, '0')}:${String(nowVN.getUTCMinutes()).padStart(2, '0')}`;
            const defaultMonth = todayVN.slice(0, 7);
            const rawMonth = String(req.query.month || defaultMonth).trim();
            const month = /^\d{4}-\d{2}$/.test(rawMonth) ? rawMonth : defaultMonth;
            const [yearNum, monthNum] = month.split('-').map(Number);
            const monthStart = `${month}-01`;
            const lastDay = new Date(Date.UTC(yearNum, monthNum, 0)).getUTCDate();
            const monthEnd = `${month}-${String(lastDay).padStart(2, '0')}`;
            const monthLabel = `${String(monthNum).padStart(2, '0')}/${yearNum}`;

            // Thông tin nhóm & cấu hình phạt không nộp báo cáo
            const groupRes = await pool.query(
                `SELECT tg.id, tg.telegram_group_id, tg.group_name,
                        gs.remind_time_1, gs.penalty_missing_report
                 FROM telegram_groups tg
                 LEFT JOIN group_settings gs ON tg.telegram_group_id = gs.telegram_group_id
                 WHERE tg.telegram_group_id = $1
                 LIMIT 1`,
                [chatId]
            );
            const groupRow = groupRes.rows[0] || { telegram_group_id: chatId, group_name: '' };
            const parsedMissingPenalty = parseFloat(groupRow.penalty_missing_report);
            const missingReportAmount = Number.isFinite(parsedMissingPenalty) ? parsedMissingPenalty : 100000;

            // Tính mốc giờ chốt phạt trong ngày (remind_time_1 + 120 phút, mặc định 20:00)
            let penaltyCutoffHHMM = '20:00';
            if (groupRow.remind_time_1) {
                const [rh, rm] = String(groupRow.remind_time_1).split(':').map(Number);
                if (Number.isFinite(rh) && Number.isFinite(rm)) {
                    const totalMin = rh * 60 + rm + 120;
                    penaltyCutoffHHMM = `${String(Math.floor(totalMin / 60) % 24).padStart(2, '0')}:${String(totalMin % 60).padStart(2, '0')}`;
                }
            }

            // Ngày cuối cùng trong tháng cần kiểm tra thiếu báo cáo
            let checkEndDate = monthEnd;
            if (month > defaultMonth) {
                checkEndDate = '';
            } else if (month === defaultMonth) {
                if (nowHHMM >= penaltyCutoffHHMM) {
                    checkEndDate = todayVN;
                } else {
                    const yest = new Date(nowVN.getTime() - 86400000);
                    const yestStr = yest.toISOString().slice(0, 10);
                    checkEndDate = yestStr >= monthStart ? yestStr : '';
                }
            }

            // Toàn bộ nhân sự thuộc nhóm báo cáo KPI (active membership + những ai đã nộp báo cáo trong tháng)
            const membersRes = await pool.query(
                `SELECT e.id, e.full_name, e.telegram_id, e.role, e.position,
                        m.need_report, m.current_kpi_target,
                        COALESCE(m.created_at, e.created_at)::date::text AS joined_date
                 FROM employee_group_memberships m
                 JOIN employees e ON e.id = m.employee_id
                 WHERE m.telegram_group_id = $1
                   AND m.status = 'ACTIVE'
                   AND e.is_active = TRUE
                 ORDER BY e.full_name ASC`,
                [chatId]
            );

            // Toàn bộ báo cáo KPI của nhóm trong tháng
            const reportsRes = await pool.query(
                `SELECT dr.id, dr.employee_id, e.full_name, e.telegram_id, e.role,
                        dr.report_date::text AS report_date, dr.kpi_required, dr.kpi_actual,
                        dr.completion_rate, dr.status, dr.is_late, dr.raw_text
                 FROM daily_reports dr
                 JOIN employees e ON e.id = dr.employee_id
                 WHERE dr.telegram_group_id = $1
                   AND dr.report_date >= $2::date
                   AND dr.report_date <= $3::date
                 ORDER BY dr.report_date DESC`,
                [chatId, monthStart, monthEnd]
            );

            // Gom danh sách nhân sự đầy đủ
            const staffMap = new Map();
            for (const m of membersRes.rows) {
                const isExemptRole = ['quản lý', 'quản lý kho', 'admin'].includes(String(m.role || '').trim().toLowerCase());
                staffMap.set(m.id, {
                    employeeId: m.id,
                    fullName: m.full_name,
                    telegramId: String(m.telegram_id || '').split(',')[0].trim(),
                    role: m.role || m.position || '',
                    needsReport: Boolean(m.need_report) && Number(m.current_kpi_target || 0) > 0 && !isExemptRole,
                    joinedDate: m.joined_date || monthStart,
                    reports: [],
                    penalties: []
                });
            }
            for (const r of reportsRes.rows) {
                if (!staffMap.has(r.employee_id)) {
                    staffMap.set(r.employee_id, {
                        employeeId: r.employee_id,
                        fullName: r.full_name,
                        telegramId: String(r.telegram_id || '').split(',')[0].trim(),
                        role: r.role || '',
                        needsReport: false,
                        joinedDate: monthStart,
                        reports: [],
                        penalties: []
                    });
                }
                staffMap.get(r.employee_id).reports.push({
                    id: r.id,
                    reportDate: r.report_date,
                    kpiActual: Number(r.kpi_actual || 0),
                    kpiRequired: Number(r.kpi_required || 0),
                    completionRate: Number(r.completion_rate || 0),
                    status: r.status || '',
                    isLate: Boolean(r.is_late),
                    rawText: r.raw_text || ''
                });
            }

            const staffListRaw = Array.from(staffMap.values());
            const allEmpIds = staffListRaw.map(s => s.employeeId);
            const allTgIds = Array.from(new Set(staffListRaw.map(s => s.telegramId).filter(Boolean)));

            // Tìm tất cả hồ sơ anh em cùng telegram_id để lấy cả phạt chấm công / quy định công ty (tk_penalties) + lịch nghỉ OFF/phép
            const siblingByTg = new Map();
            const allSiblingIds = new Set(allEmpIds);
            if (allTgIds.length > 0) {
                const sibRes = await pool.query(
                    `SELECT id, telegram_id FROM employees WHERE telegram_id = ANY($1::varchar[])`,
                    [allTgIds]
                );
                for (const row of sibRes.rows) {
                    const tg = String(row.telegram_id || '').trim();
                    if (!siblingByTg.has(tg)) siblingByTg.set(tg, []);
                    siblingByTg.get(tg).push(row.id);
                    allSiblingIds.add(row.id);
                }
            }
            const siblingIdArr = Array.from(allSiblingIds);

            // 1. Phạt đã ghi trong penalty_records của nhóm
            const kpiPenRes = allEmpIds.length > 0
                ? await pool.query(
                    `SELECT id, employee_id, report_date::text AS penalty_date, reason, amount, status
                     FROM penalty_records
                     WHERE telegram_group_id = $1
                       AND report_date >= $2::date
                       AND report_date <= $3::date`,
                    [chatId, monthStart, monthEnd]
                )
                : { rows: [] };

            // 2. Phạt đã ghi trong tk_penalties (quy định công ty / chấm công)
            const tkPenRes = siblingIdArr.length > 0
                ? await pool.query(
                    `SELECT tp.id, tp.user_id, e.telegram_id, tp.date::text AS penalty_date,
                            tp.violation_type, tp.amount, tp.reason, tp.is_paid, tg.group_name
                     FROM tk_penalties tp
                     JOIN employees e ON e.id = tp.user_id
                     LEFT JOIN telegram_groups tg ON tg.id = tp.group_id
                     WHERE tp.user_id = ANY($1::uuid[])
                       AND tp.date >= $2::date
                       AND tp.date <= $3::date`,
                    [siblingIdArr, monthStart, monthEnd]
                )
                : { rows: [] };

            // 3. Ngày nghỉ công ty (dạng khoảng start_date..end_date), lịch OFF & đơn xin nghỉ trong tháng (để không phạt nhầm ngày nghỉ)
            const holidayRes = await pool.query(
                `SELECT start_date::text AS start_date, end_date::text AS end_date
                 FROM company_holidays
                 WHERE start_date <= $2::date
                   AND end_date >= $1::date
                   AND COALESCE(UPPER(status), 'ACTIVE') <> 'CANCELLED'`,
                [monthStart, monthEnd]
            );
            const holidaySet = new Set();
            for (const h of holidayRes.rows) {
                const start = new Date(`${h.start_date}T00:00:00Z`);
                const end = new Date(`${h.end_date}T00:00:00Z`);
                for (let cur = new Date(start); cur <= end; cur.setUTCDate(cur.getUTCDate() + 1)) {
                    const ds = cur.toISOString().slice(0, 10);
                    if (ds >= monthStart && ds <= monthEnd) holidaySet.add(ds);
                }
            }

            const offRes = siblingIdArr.length > 0
                ? await pool.query(
                    `SELECT s.date::text AS d, e.telegram_id
                     FROM tk_schedules s
                     JOIN employees e ON e.id = s.user_id
                     WHERE s.user_id = ANY($1::uuid[])
                       AND s.date >= $2::date AND s.date <= $3::date
                       AND UPPER(s.shift_type) = 'OFF'`,
                    [siblingIdArr, monthStart, monthEnd]
                )
                : { rows: [] };
            const offByTg = new Map();
            for (const row of offRes.rows) {
                const tg = String(row.telegram_id || '').trim();
                if (!offByTg.has(tg)) offByTg.set(tg, new Set());
                offByTg.get(tg).add(row.d);
            }

            const leaveRes = siblingIdArr.length > 0
                ? await pool.query(
                    `SELECT l.date::text AS d, e.telegram_id
                     FROM tk_leave_requests l
                     JOIN employees e ON e.id = l.user_id
                     WHERE l.user_id = ANY($1::uuid[])
                       AND l.date >= $2::date AND l.date <= $3::date
                       AND l.status IN ('approved', 'pending')`,
                    [siblingIdArr, monthStart, monthEnd]
                )
                : { rows: [] };
            const leaveByTg = new Map();
            for (const row of leaveRes.rows) {
                const tg = String(row.telegram_id || '').trim();
                if (!leaveByTg.has(tg)) leaveByTg.set(tg, new Set());
                leaveByTg.get(tg).add(row.d);
            }

            const VIOLATION_LABELS = {
                LATE: 'Đi muộn',
                UNAUTHORIZED_ABSENT: 'Vắng không phép',
                MISSING_CHECKOUT: 'Quên check-out',
                MISSING_REPORT: 'Không nộp báo cáo',
                LATE_REPORT: 'Nộp báo cáo muộn',
                TELESALE_LATE: 'Báo cáo Telesale muộn',
                TELESALE_MISSING: 'Không nộp báo cáo Telesale'
            };

            // Gắn penalty_records vào từng nhân sự
            const recordedMissingSet = new Set();
            for (const p of kpiPenRes.rows) {
                const staff = staffMap.get(p.employee_id);
                if (!staff) continue;
                const amount = Math.abs(Number(p.amount) || 0);
                const isPaid = String(p.status || '').toUpperCase() === 'PAID';
                staff.penalties.push({
                    id: `kpi_${p.id}`,
                    date: p.penalty_date,
                    category: 'Báo cáo KPI',
                    reason: p.reason || 'Không nộp báo cáo KPI đúng hạn',
                    amount,
                    isPaid
                });
                if (String(p.reason || '').toLowerCase().includes('không nộp báo cáo')) {
                    recordedMissingSet.add(`${p.employee_id}::${p.penalty_date}`);
                }
            }

            // Gắn tk_penalties (quy định công ty / chấm công) theo telegram_id
            const staffByTg = new Map();
            for (const s of staffListRaw) {
                if (s.telegramId) staffByTg.set(s.telegramId, s);
            }
            for (const p of tkPenRes.rows) {
                const staff = staffByTg.get(String(p.telegram_id || '').trim()) || staffMap.get(p.user_id);
                if (!staff) continue;
                const amount = Math.abs(Number(p.amount) || 0);
                const typeLabel = VIOLATION_LABELS[p.violation_type] || p.violation_type || 'Vi phạm quy định công ty';
                staff.penalties.push({
                    id: `tk_${p.id}`,
                    date: p.penalty_date,
                    category: typeLabel,
                    reason: p.reason || typeLabel,
                    amount,
                    isPaid: Boolean(p.is_paid)
                });
            }

            // Bổ sung tự động các ngày thiếu báo cáo KPI trong tháng (khi cron cũ chưa ghi vào penalty_records)
            if (checkEndDate && missingReportAmount > 0) {
                const endDay = Number(checkEndDate.slice(8, 10));
                for (const staff of staffListRaw) {
                    if (!staff.needsReport) continue;
                    const reportedDates = new Set(staff.reports.map(r => r.reportDate));
                    const offDates = offByTg.get(staff.telegramId) || new Set();
                    const leaveDates = leaveByTg.get(staff.telegramId) || new Set();

                    for (let d = 1; d <= endDay; d++) {
                        const dateStr = `${month}-${String(d).padStart(2, '0')}`;
                        if (dateStr < staff.joinedDate) continue;
                        if (holidaySet.has(dateStr) || offDates.has(dateStr) || leaveDates.has(dateStr)) continue;
                        if (reportedDates.has(dateStr)) continue;
                        if (recordedMissingSet.has(`${staff.employeeId}::${dateStr}`)) continue;

                        staff.penalties.push({
                            id: `auto_missing_${staff.employeeId}_${dateStr}`,
                            date: dateStr,
                            category: 'Không nộp báo cáo',
                            reason: 'Không nộp báo cáo KPI đúng hạn',
                            amount: missingReportAmount,
                            isPaid: false
                        });
                    }
                }
            }

            // Tổng hợp cộng dồn theo tháng cho từng nhân sự
            const staffList = staffListRaw.map(s => {
                s.penalties.sort((a, b) => String(b.date).localeCompare(String(a.date)));
                const totalPenaltyAmount = s.penalties.reduce((sum, p) => sum + p.amount, 0);
                return {
                    employeeId: s.employeeId,
                    fullName: s.fullName,
                    role: s.role,
                    reportDays: s.reports.length,
                    violationCount: s.penalties.length,
                    totalPenaltyAmount,
                    penalties: s.penalties,
                    reports: s.reports
                };
            });

            staffList.sort((a, b) => b.totalPenaltyAmount - a.totalPenaltyAmount || a.fullName.localeCompare(b.fullName, 'vi'));

            const groupSummary = {
                totalStaff: staffList.length,
                staffWithPenalties: staffList.filter(s => s.totalPenaltyAmount > 0).length,
                totalViolations: staffList.reduce((sum, s) => sum + s.violationCount, 0),
                totalPenaltyAmount: staffList.reduce((sum, s) => sum + s.totalPenaltyAmount, 0),
                totalReports: staffList.reduce((sum, s) => sum + s.reportDays, 0)
            };

            res.json({
                success: true,
                month,
                monthLabel,
                group: {
                    groupName: groupRow.group_name || '',
                    missingReportAmount
                },
                groupSummary,
                staffList
            });
        } catch (err) {
            console.error('[KPI Report Monthly Penalties Error]:', err);
            res.status(500).json({ success: false, message: 'Lỗi tải danh sách phạt tháng: ' + err.message });
        }
    });
}
