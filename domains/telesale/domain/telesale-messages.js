/**
 * Soạn nội dung tin nhắn Telegram cho module Báo Cáo Telesale.
 *
 * Thuần nghiệp vụ — không viết SQL, không phụ thuộc thư viện mạng.
 */

import { formatVnd } from './telesale-rules.js';

export function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/**
 * Soạn tin nhắn báo cáo cá nhân chuẩn xác theo mẫu chỉ đạo (hỗ trợ cả Tele truyền thống và Ads theo giờ).
 */
export function buildDynamicTelesaleReportMessage({
    employeeName,
    dateStr,
    fields,
    dynamicResult,
    sheetUrl,
    customers = [],
    reportSlot = null,
    projectName = '',
    serviceName = '',
    services = []
}) {
    const isAdsReport = Boolean(
        reportSlot ||
        projectName ||
        serviceName ||
        (services && services.length > 0) ||
        (fields && fields.some(f => f.key === 'tong_chi_tieu' || f.key === 'ty_le_ads_cong_don'))
    );

    if (isAdsReport) {
        let msg = `📊 <b>BÁO CÁO ADS THEO GIỜ</b>\n`;
        if (dateStr) msg += `📅 Ngày: <b>${escapeHtml(dateStr)}</b> - bot tự động\n`;
        if (reportSlot) msg += `⏰ Giờ báo cáo: <b>${escapeHtml(reportSlot)}</b> - bot tự động\n`;
        msg += `👤 Nhân viên Ads: <b>${escapeHtml(employeeName) || 'Chưa xác định'}</b>\n\n`;

        msg += `<b>NHÂN VIÊN ADS NHẬP</b>\n`;
        if (projectName) msg += `DỰ ÁN: <b>${escapeHtml(projectName)}</b>\n`;

        const activeFields = (fields || []).filter(f => !f.is_hidden).sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
        const inputFields = activeFields.filter(f => f.category === 'INPUT' && f.key !== 'ghi_chu');
        const calcFields = activeFields.filter(f => f.category !== 'INPUT');

        if (services && Array.isArray(services) && services.length > 0) {
            services.forEach((s, idx) => {
                const sName = s.service_name || `Dịch vụ ${idx + 1}`;
                const sVals = s.report_values || s;
                msg += `\n🏷 <b>DỊCH VỤ ${services.length > 1 ? (idx + 1) + ': ' : ''}${escapeHtml(sName)}</b>\n`;
                for (const f of inputFields) {
                    const rawVal = sVals[f.key] ?? 0;
                    let valFormatted = rawVal;
                    if (f.data_type === 'currency' || f.type === 'currency') {
                        valFormatted = new Intl.NumberFormat('vi-VN').format(Number(rawVal) || 0);
                    } else if (f.data_type === 'number' || f.type === 'number') {
                        valFormatted = new Intl.NumberFormat('vi-VN').format(Number(rawVal) || 0);
                    }
                    let suffix = '';
                    if (f.key === 'tong_mess' && (typeof rawVal === 'number' || !isNaN(Number(rawVal)))) {
                        suffix = ' tin nhắn';
                    } else if (f.key === 'tong_so') {
                        suffix = ' SĐT khách hàng';
                    }
                    msg += `${escapeHtml(f.label)}: <b>${valFormatted}${suffix}</b>\n`;
                }
                const sChiTieu = sVals['tong_chi_tieu'];
                const sMess = sVals['tong_mess'];
                const sSo = sVals['tong_so'];
                if (sChiTieu != null && (sMess != null || sSo != null)) {
                    msg += `Giá mess: <b>${formatUnitCost(sChiTieu, sMess)}</b> | Giá số: <b>${formatUnitCost(sChiTieu, sSo)}</b>\n`;
                }
            });

            msg += `\n━━━━━━━━━━━━━━━━\n`;
            msg += `🤖 <b>(BOT TỰ ĐỘNG CỘNG TỔNG CÁC DỊCH VỤ)</b>\n`;
            for (const f of inputFields) {
                if (f.data_type === 'currency' || f.data_type === 'number' || f.type === 'currency' || f.type === 'number') {
                    const valFormatted = dynamicResult.formatted?.[f.key] ?? (
                        (f.data_type === 'currency' || f.type === 'currency')
                            ? new Intl.NumberFormat('vi-VN').format(Number(dynamicResult.values?.[f.key]) || 0)
                            : new Intl.NumberFormat('vi-VN').format(Number(dynamicResult.values?.[f.key]) || 0)
                    );
                    let suffix = '';
                    if (f.key === 'tong_mess') {
                        suffix = ' tin nhắn';
                    } else if (f.key === 'tong_so') {
                        suffix = ' SĐT khách hàng';
                    }
                    msg += `• ${escapeHtml(f.label)}: <b>${valFormatted}${suffix}</b>\n`;
                }
            }
            const totChiTieu = dynamicResult.values?.['tong_chi_tieu'];
            const totMess = dynamicResult.values?.['tong_mess'];
            const totSo = dynamicResult.values?.['tong_so'];
            if (totChiTieu != null && (totMess != null || totSo != null)) {
                msg += `• Giá mess: <b>${formatUnitCost(totChiTieu, totMess)}</b> | Giá số: <b>${formatUnitCost(totChiTieu, totSo)}</b>\n`;
            }
            for (const f of calcFields) {
                const valFormatted = dynamicResult.formatted?.[f.key] ?? dynamicResult.values?.[f.key] ?? 0;
                const badgeObj = dynamicResult.badges?.[f.key];
                const badgeText = badgeObj ? ` ${escapeHtml(badgeObj.badge)}` : '';
                const botTag = f.is_hourly_cumulative ? ' -  BOT TỰ ĐỘNG' : '';
                msg += `• ${escapeHtml(f.label)}: <b>${valFormatted}</b>${botTag}${badgeText}\n`;
            }
        } else {
            if (serviceName) msg += `DỊCH VỤ: <b>${escapeHtml(serviceName)}</b>\n`;

            for (const f of inputFields) {
                const valFormatted = dynamicResult.formatted?.[f.key] ?? dynamicResult.values?.[f.key] ?? 0;
                let suffix = '';
                if (f.key === 'tong_mess' && (typeof valFormatted === 'number' || !isNaN(Number(valFormatted)))) {
                    suffix = ' tin nhắn';
                } else if (f.key === 'tong_so') {
                    suffix = ' SĐT khách hàng';
                }
                msg += `${escapeHtml(f.label)}: <b>${valFormatted}${suffix}</b>\n`;
            }

            const chiTieuVal = dynamicResult.values?.['tong_chi_tieu'];
            const messVal = dynamicResult.values?.['tong_mess'];
            const soVal = dynamicResult.values?.['tong_so'];
            if (chiTieuVal != null && (messVal != null || soVal != null)) {
                msg += `Giá mess: <b>${formatUnitCost(chiTieuVal, messVal)}</b> | Giá số: <b>${formatUnitCost(chiTieuVal, soVal)}</b>\n`;
            }

            for (const f of calcFields) {
                const valFormatted = dynamicResult.formatted?.[f.key] ?? dynamicResult.values?.[f.key] ?? 0;
                const badgeObj = dynamicResult.badges?.[f.key];
                const badgeText = badgeObj ? ` ${escapeHtml(badgeObj.badge)}` : '';
                const botTag = f.is_hourly_cumulative ? ' -  BOT TỰ ĐỘNG' : '';
                msg += `${escapeHtml(f.label)}: <b>${valFormatted}</b>${botTag}${badgeText}\n`;
            }
        }

        const ghiChu = dynamicResult.values?.['ghi_chu'] || (services && services.find(s => (s.report_values?.ghi_chu || s.ghi_chu))?.ghi_chu);
        if (ghiChu && String(ghiChu).trim()) {
            msg += `\n📝 <b>Ghi chú / Vấn đề cần xử lý:</b> <i>${escapeHtml(ghiChu)}</i>\n`;
        }

        return msg.trimEnd();
    }

    let msg = `📊 <b>BÁO CÁO TELE HÀNG NGÀY</b>\n`;
    if (dateStr) msg += `📅 Ngày: ${escapeHtml(dateStr)}\n`;
    msg += `Nhân sự: <b>${escapeHtml(employeeName) || 'Chưa xác định'}</b>\n\n`;

    const activeFields = (fields || []).filter(f => !f.is_hidden).sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
    const inputFields = activeFields.filter(f => f.category === 'INPUT');
    const calcFields = activeFields.filter(f => f.category !== 'INPUT');

    for (const f of inputFields) {
        const valFormatted = dynamicResult.formatted?.[f.key] ?? dynamicResult.values?.[f.key] ?? 0;
        msg += `${escapeHtml(f.label)}: <b>${valFormatted}</b>\n`;
    }

    if (customers && customers.length > 0) {
        msg += `\n📋 <b>Chi tiết khách hàng:</b>\n`;
        customers.forEach((c, idx) => {
            const cName = escapeHtml(c.name || `Khách hàng ${idx + 1}`);
            const cAmount = c.amount ? ` - <b>${formatVnd(c.amount)}</b>` : '';
            msg += `${idx + 1}. ${cName}${cAmount}\n`;
        });
    }

    if (calcFields.length > 0) {
        msg += `\n<b>🤖 BOT tự tính toán:</b>\n`;
        for (const f of calcFields) {
            const valFormatted = dynamicResult.formatted?.[f.key] ?? dynamicResult.values?.[f.key] ?? 0;
            const badgeObj = dynamicResult.badges?.[f.key];
            const badgeText = badgeObj ? ` ${escapeHtml(badgeObj.badge)}` : '';
            msg += `• ${escapeHtml(f.label)}: <b>${valFormatted}</b>${badgeText}\n`;
        }
    }

    return msg.trimEnd();
}

export function buildTelesaleReportMessage({
    employeeName,
    dateStr,
    stats,
    sheetUrl,
    fields = null,
    dynamicResult = null,
    customers = [],
    reportSlot = null,
    projectName = '',
    serviceName = '',
    services = []
}) {
    if (fields && Array.isArray(fields) && fields.length > 0 && dynamicResult) {
        const custList = customers?.length ? customers : (stats?.services?.length ? stats.services.map((s, idx) => ({ index: idx + 1, name: s.service_name, amount: s.ds })) : []);
        return buildDynamicTelesaleReportMessage({
            employeeName,
            dateStr,
            fields,
            dynamicResult,
            sheetUrl,
            customers: custList,
            reportSlot,
            projectName,
            serviceName,
            services: services?.length ? services : (stats?.services || [])
        });
    }

    let lichStatus = '✅';
    if (stats.isLichWarning) {
        lichStatus = '⚠️ (Cảnh báo &lt; 25%)';
    }

    let toiStatus = '✅';
    if (stats.isToiWarning) {
        toiStatus = '⚠️ (Cảnh báo &lt; 15%)';
    } else if (stats.isToiReward) {
        toiStatus = '🌟 (Khen thưởng &gt; 19%)';
    }

    let msg = `📊 <b>BÁO CÁO TELE HÀNG NGÀY</b>\n`;
    if (dateStr) msg += `📅 Ngày: ${escapeHtml(dateStr)}\n`;
    msg += `Nhân sự: <b>${escapeHtml(employeeName) || 'Chưa xác định'}</b>\n`;
    msg += `Số nhận: ${stats.so_nhan}\n`;
    msg += `Số trùng / KNC/ Văng: ${stats.so_trung_knc_vang}\n`;
    msg += `Số lịch PV mới: ${stats.lich_pv_moi}\n`;
    msg += `Số lịch PV cũ: ${stats.lich_pv_cu}\n`;
    msg += `Lịch hẹn ngày mai: ${stats.lich_ngay_mai}\n`;
    msg += `Tổng tới hôm nay: ${stats.tong_toi_hnay}\n`;
    msg += `Tổng bong hôm nay: ${stats.tong_bong_hnay}\n`;
    msg += `TỔNG DS hnay: ${formatVnd(stats.tong_ds_hnay)}\n\n`;

    if (stats.services && stats.services.length > 0) {
        msg += `📋 <b>Chi tiết theo dịch vụ:</b>\n`;
        stats.services.forEach(s => {
            msg += `• <b>${escapeHtml(s.service_name)}</b>: ${s.lich} lịch | ${s.toi} tới | ${formatVnd(s.ds)}\n`;
        });
        msg += `\n`;
    }

    msg += `<b>10. BOT tự cộng:</b>\n`;
    msg += `Tổng lịch cộng dồn: <b>${stats.tong_lich} lịch</b>\n`;
    msg += `Tổng DS cộng dồn tháng: <b>${formatVnd(stats.tong_ds_thang)}</b>\n`;
    msg += `Tổng khách tới cộng dồn: <b>${stats.tong_toi} khách</b>\n`;
    msg += `Tỷ lệ khách tới / doanh số cộng dồn: <b>${formatVnd(stats.ty_le_khach_toi_ds)}/khách</b>\n`;
    msg += `Tỷ lệ lịch cộng dồn: <b>${stats.ty_le_lich}%</b> ${lichStatus}\n`;
    msg += `Tỉ lệ tới cộng dồn: <b>${stats.ty_le_toi}%</b> ${toiStatus}`;

    return msg;
}

export const TELESALE_FORM_TEMPLATE = `Nhân sự: 
Số nhận: 
Số trùng / KNC/ Văng: 
Số lịch PV mới: 
Số lịch PV cũ: 
Lịch hẹn ngày mai: 
Tổng tới hôm nay: 
Tổng bong hôm nay: 
TỔNG DS hnay: `;

/**
 * Soạn tin nhắn nhắc nộp báo cáo lúc 18:00 (hoặc giờ cấu hình theo nhóm).
 */
export function buildTelesaleReminderMessage({
    groupName,
    pendingStaff = [],
    formTemplate = null,
    fields = null,
    remindTime = '18:00',
    deadlineTime = '19:00',
    penaltyAmount = 50000,
    slotId = null,
    slotLabel = null,
    isOverdueReminder = false,
    overdueHours = 1
}) {
    const slotTitle = slotLabel || slotId;

    if (isOverdueReminder) {
        let msg = slotTitle
            ? `⚠️ <b>NHẮC BÁO CÁO - QUÁ HẠN ${overdueHours}H (MỐC ${escapeHtml(slotTitle)})</b>\n`
            : `⚠️ <b>NHẮC BÁO CÁO - ĐÃ QUÁ HẠN ${overdueHours}H</b>\n`;
        if (groupName) msg += `Nhóm: <b>${escapeHtml(groupName)}</b>\n`;
        msg += `━━━━━━━━━━━━━━━━\n`;
        if (slotTitle) {
            msg += `• Mốc giờ quy định: <b>${escapeHtml(slotTitle)}</b> (Hạn chót: <b>${escapeHtml(deadlineTime)}</b>)\n`;
        } else {
            msg += `• Hạn chót ban đầu: <b>${escapeHtml(deadlineTime)}</b>\n`;
        }
        msg += `• Tình trạng: <b>Đã quá ${overdueHours} giờ</b> kể từ khung giờ quy định mà chưa có báo cáo!\n\n`;

        if (Array.isArray(pendingStaff) && pendingStaff.length > 0) {
            msg += `📋 <b>Nhân sự chưa nộp báo cáo${slotTitle ? ` mốc ${escapeHtml(slotTitle)}` : ''}:</b>\n`;
            pendingStaff.forEach((s, idx) => {
                const safeName = escapeHtml(s.full_name);
                const tgId = s.linked_telegram_id || s.telegram_id;
                const mention = tgId ? `<a href="tg://user?id=${tgId}">${safeName}</a>` : `<b>${safeName}</b>`;
                msg += `${idx + 1}. ${mention}\n`;
            });
            msg += `<i>(Nhân sự nghỉ ca OFF / có phép đã được tự động miễn nhắc)</i>\n\n`;
        }

        msg += `👉 <i>Các bạn vui lòng bấm nút bên dưới để mở Mini App và hoàn thành báo cáo ngay nhé!</i>`;
        return msg;
    }

    let msg = slotTitle
        ? `⏰ <b>NHẮC NỘP BÁO CÁO MỐC ${escapeHtml(slotTitle)}</b>\n`
        : `⏰ <b>NHẮC NỘP BÁO CÁO TELESALE HÀNG NGÀY</b>\n`;
    if (groupName) msg += `Nhóm: <b>${escapeHtml(groupName)}</b>\n`;
    msg += `━━━━━━━━━━━━━━━━\n`;
    if (slotTitle) {
        msg += `• Mốc báo cáo: <b>${escapeHtml(slotTitle)}</b>\n`;
        msg += `• Thời gian nhắc: <b>${escapeHtml(remindTime)}</b>\n`;
        msg += `• Cập nhật muộn nhất: <b>${escapeHtml(deadlineTime)}</b>\n\n`;
    } else {
        msg += `• Thời gian báo cáo: trước <b>${escapeHtml(remindTime)}</b>\n`;
        msg += `• Cập nhật muộn nhất: <b>${escapeHtml(deadlineTime)}</b>\n`;
        const penaltyStr = `${new Intl.NumberFormat('vi-VN').format(penaltyAmount)}đ`;
        msg += `• Quá ${escapeHtml(deadlineTime)}: Phạt <b>${penaltyStr}/lần</b> theo quy định (trừ nhân sự có lịch OFF / không đi làm).\n\n`;
    }

    if (Array.isArray(pendingStaff) && pendingStaff.length > 0) {
        msg += `📋 <b>Nhân sự đi làm hôm nay chưa nộp báo cáo:</b>\n`;
        pendingStaff.forEach((s, idx) => {
            const safeName = escapeHtml(s.full_name);
            const tgId = s.linked_telegram_id || s.telegram_id;
            const mention = tgId ? `<a href="tg://user?id=${tgId}">${safeName}</a>` : `<b>${safeName}</b>`;
            msg += `${idx + 1}. ${mention}\n`;
        });
        msg += `<i>(Nhân sự nghỉ ca OFF / có phép đã được tự động miễn nhắc)</i>\n\n`;
    }

    msg += `👇 <i>Vui lòng bấm nút <b>📝 Điền Báo Cáo</b> (gõ /start) để nộp báo cáo trên hệ thống.</i>`;
    return msg;
}

/**
 * Soạn tin nhắn phạt muộn nộp báo cáo (sau 19:00 hoặc giờ tuỳ biến).
 */
export function buildTelesalePenaltyNotice({ employeeName, telegramId, dateStr, penaltyAmount = 50000, deadlineTime = '19:00' }) {
    const safeName = escapeHtml(employeeName);
    const mention = telegramId ? `<a href="tg://user?id=${telegramId}">${safeName}</a>` : `<b>${safeName}</b>`;
    let msg = `⚠️ <b>QUÁ HẠN BÁO CÁO TELESALE (SAU ${escapeHtml(deadlineTime)})</b>\n`;
    msg += `━━━━━━━━━━━━━━━━\n`;
    msg += `Nhân sự: ${mention}\n`;
    msg += `Ngày vi phạm: <b>${escapeHtml(dateStr)}</b>\n`;
    msg += `Lỗi vi phạm: Chưa nộp báo cáo Telesale trước ${escapeHtml(deadlineTime)} (không có lịch nghỉ OFF).\n`;
    msg += `Mức phạt: <b>${formatVnd(penaltyAmount)}</b> (đã ghi nhận vào sổ phạt).`;
    return msg;
}

/**
 * Soạn tin tổng kết toàn đội trong ngày (chốt lúc 19:00 hoặc giờ tuỳ biến).
 */
export function buildTelesaleDailyTeamSummary({
    dateStr,
    teamTotals = {},
    memberSummaries = [],
    sheetUrl,
    dynamicFields = null,
    summaryFields = null,
    dynamicTotals = {},
    summaryTemplate = 'BY_EMPLOYEE',
    byService = {},
    byProject = {},
    reportSlot = null,
    monthlySummary = null,
    isFinalDailySummary = false,
    isPreliminary = false,
    isCompleteSummary = false,
    wasPostPartial = false
}) {
    if (summaryTemplate === 'BY_SERVICE') {
        if (isFinalDailySummary) {
            let msg = `📊 <b>TỔNG KẾT ADS CUỐI NGÀY (NGÀY ${escapeHtml(dateStr)})</b>\n`;
            msg += `━━━━━━━━━━━━━━━━\n`;

            const totChiTieu = Number(dynamicTotals.tong_chi_tieu || 0);
            const totMess = Number(dynamicTotals.tong_mess || 0);
            const totSo = Number(dynamicTotals.tong_so || 0);

            msg += `🎯 <b>TỔNG TOÀN ĐỘI</b>\n`;
            msg += `• Chi tiêu: <b>${formatVnd(totChiTieu)}</b> | Mess: <b>${new Intl.NumberFormat('vi-VN').format(totMess)}</b> | Số: <b>${new Intl.NumberFormat('vi-VN').format(totSo)}</b>\n`;
            msg += `• Giá mess: <b>${formatUnitCost(totChiTieu, totMess)}</b> | Giá số: <b>${formatUnitCost(totChiTieu, totSo)}</b>\n`;
            return msg.trimEnd();
        }

        let msg = `🤖 <b>(BOT TỔNG HỢP BÁO CÁO )</b>\n`;
        if (isPreliminary) {
            msg += `📊 <b>TỔNG HỢP BC CỘNG DỒN TẤT CẢ DỰ ÁN (BÁO CÁO TRƯỚC 19H)</b>\n`;
        } else if (isCompleteSummary && wasPostPartial) {
            msg += `📊 <b>TỔNG HỢP BC CỘNG DỒN TẤT CẢ DỰ ÁN (TỔNG KẾT ĐẦY ĐỦ)</b>\n`;
        } else {
            msg += `📊 <b>TỔNG HỢP BC CỘNG DỒN TẤT CẢ DỰ ÁN</b>\n`;
        }
        if (dateStr) msg += `📅 Ngày: <b>${escapeHtml(dateStr)}</b>`;
        if (reportSlot) {
            if (isPreliminary) {
                msg += ` • ⏰ Giờ: <b>${escapeHtml(reportSlot)} (Tạm tính)</b>`;
            } else if (isCompleteSummary && wasPostPartial) {
                msg += ` • ⏰ Giờ: <b>${escapeHtml(reportSlot)} (Đầy đủ)</b>`;
            } else {
                msg += ` • ⏰ Giờ: <b>${escapeHtml(reportSlot)}</b>`;
            }
        }
        msg += `\n━━━━━━━━━━━━━━━━\n`;

        const serviceKeys = Object.keys(byService || {});
        if (serviceKeys.length > 0) {
            msg += `<b>THEO DỊCH VỤ</b>\n\n`;
            for (const sKey of serviceKeys) {
                const sObj = byService[sKey];
                const sTotals = sObj.totals || {};
                const chiTieu = Number(sTotals.tong_chi_tieu || 0);
                const mess = Number(sTotals.tong_mess || 0);
                const so = Number(sTotals.tong_so || 0);
                const ds = Number(sTotals.tong_ds || 0);
                const dsCongDon = Number(sTotals.tong_ds_cong_don ?? ds);
                const chiTieuCongDon = Number(sTotals.tong_chi_tieu_cong_don ?? chiTieu);
                const tyLeAds = dsCongDon > 0 ? Number(((chiTieuCongDon / dsCongDon) * 100).toFixed(1)) : 0;

                msg += `🏷 <b>Dịch vụ: ${escapeHtml(sKey)}</b>\n`;
                msg += `• Tổng chi tiêu: <b>${formatVnd(chiTieu)}</b>\n`;
                msg += `• Tổng Mess: <b>${new Intl.NumberFormat('vi-VN').format(mess)}</b>\n`;
                msg += `• Tổng số: <b>${new Intl.NumberFormat('vi-VN').format(so)}</b>\n`;
                msg += `• Giá mess: <b>${formatUnitCost(chiTieu, mess)}</b> | Giá số: <b>${formatUnitCost(chiTieu, so)}</b>\n`;
                msg += `• Tổng DS: <b>${formatVnd(ds)}</b>\n`;
                msg += `• Tổng DS cộng dồn: <b>${formatVnd(dsCongDon)}</b>\n`;
                msg += `• Tổng chi tiêu cộng dồn: <b>${formatVnd(chiTieuCongDon)}</b>\n`;
                msg += `• % Ads cộng dồn: <b>${tyLeAds}%</b>\n`;

                if (monthlySummary?.byService?.[sKey]) {
                    const ms = monthlySummary.byService[sKey];
                    const msTyLe = ms.tyLeAds != null ? ms.tyLeAds : (ms.doanhSo > 0 ? Number(((ms.chiTieu / ms.doanhSo) * 100).toFixed(1)) : 0);
                    msg += `• % Ads tổng tháng: <b>${msTyLe}%</b> (Chi: <b>${formatVnd(ms.chiTieu)}</b> | DS: <b>${formatVnd(ms.doanhSo)}</b>)\n`;
                }
                msg += `\n`;
            }
        }

        // Tổng hợp tất cả dịch vụ
        const totChiTieu = Number(dynamicTotals.tong_chi_tieu || 0);
        const totMess = Number(dynamicTotals.tong_mess || 0);
        const totSo = Number(dynamicTotals.tong_so || 0);
        const totDs = Number(dynamicTotals.tong_ds || teamTotals?.tong_ds || 0);
        const totDsCongDon = Number(dynamicTotals.tong_ds_cong_don ?? totDs);
        const totChiTieuCongDon = Number(dynamicTotals.tong_chi_tieu_cong_don ?? totChiTieu);
        const totTyLeAds = totDsCongDon > 0 ? Number(((totChiTieuCongDon / totDsCongDon) * 100).toFixed(1)) : 0;

        msg += `━━━━━━━━━━━━━━━━\n`;
        msg += `🏆 <b>TỔNG HỢP TẤT CẢ DỊCH VỤ:</b>\n`;
        msg += `• Tổng chi tiêu: <b>${formatVnd(totChiTieu)}</b>\n`;
        msg += `• Tổng Mess: <b>${new Intl.NumberFormat('vi-VN').format(totMess)}</b>\n`;
        msg += `• Tổng số: <b>${new Intl.NumberFormat('vi-VN').format(totSo)}</b>\n`;
        msg += `• Giá mess: <b>${formatUnitCost(totChiTieu, totMess)}</b> | Giá số: <b>${formatUnitCost(totChiTieu, totSo)}</b>\n`;
        msg += `• Tổng DS: <b>${formatVnd(totDs)}</b>\n`;
        msg += `• Tổng DS cộng dồn: <b>${formatVnd(totDsCongDon)}</b>\n`;
        msg += `• Tổng chi tiêu cộng dồn: <b>${formatVnd(totChiTieuCongDon)}</b>\n`;
        msg += `• % Ads cộng dồn: <b>${totTyLeAds}%</b>\n`;

        if (monthlySummary?.teamTotals) {
            const mTotals = monthlySummary.teamTotals;
            const mTyLe = mTotals.tyLeAds != null ? mTotals.tyLeAds : (mTotals.doanhSo > 0 ? Number(((mTotals.chiTieu / mTotals.doanhSo) * 100).toFixed(1)) : 0);
            msg += `• % Ads tổng tháng: <b>${mTyLe}%</b> (Chi: <b>${formatVnd(mTotals.chiTieu)}</b> | DS: <b>${formatVnd(mTotals.doanhSo)}</b>)\n`;
        }

        // Thu thập ghi chú từ các báo cáo
        const allNotes = [];
        for (const sKey of serviceKeys) {
            const sObj = byService[sKey];
            for (const r of (sObj.reports || [])) {
                const note = r.report_values?.ghi_chu || r.report_values?.noi_dung;
                if (note && String(note).trim()) {
                    const emp = r.full_name || 'Nhân sự';
                    allNotes.push(`• <b>${escapeHtml(emp)}</b> (${escapeHtml(sKey)}): ${escapeHtml(note)}`);
                }
            }
        }

        if (allNotes.length > 0) {
            msg += `\n📝 <b>Ghi chú / Vấn đề cần xử lý:</b>\n${allNotes.join('\n')}\n`;
        }

        if (isPreliminary) {
            msg += `\n⚠️ <i>(Báo cáo trước 19h. Khi các nhân sự còn lại nộp bổ sung đủ, bot sẽ tự động gửi tổng kết toàn đội)</i>\n`;
        } else if (isCompleteSummary && wasPostPartial) {
            msg += `\n✅ <i>(Đã nhận đủ báo cáo bổ sung của toàn bộ nhân sự - Tổng kết hoàn chỉnh)</i>\n`;
        }

        return msg.trimEnd();
    }

    let msg = `📊 <b>TỔNG KẾT TELESALE TOÀN ĐỘI NGÀY ${escapeHtml(dateStr)}</b>\n`;
    msg += `━━━━━━━━━━━━━━━━\n`;

    if (dynamicFields && Array.isArray(dynamicFields) && summaryFields && Array.isArray(summaryFields) && summaryFields.length > 0) {
        let effectiveSummaryFields = [...summaryFields];
        if (!effectiveSummaryFields.includes('so_trung_knc_vang') && dynamicFields.some(f => f.key === 'so_trung_knc_vang')) {
            const soNhanIdx = effectiveSummaryFields.indexOf('so_nhan');
            if (soNhanIdx !== -1) {
                effectiveSummaryFields.splice(soNhanIdx + 1, 0, 'so_trung_knc_vang');
            } else {
                effectiveSummaryFields.unshift('so_trung_knc_vang');
            }
        }

        if (!effectiveSummaryFields.includes('lich_ngay_mai') && dynamicFields.some(f => f.key === 'lich_ngay_mai')) {
            const tongToiIdx = effectiveSummaryFields.indexOf('tong_toi');
            if (tongToiIdx !== -1) {
                effectiveSummaryFields.splice(tongToiIdx + 1, 0, 'lich_ngay_mai');
            } else {
                const tongLichIdx = effectiveSummaryFields.indexOf('tong_lich');
                if (tongLichIdx !== -1) {
                    effectiveSummaryFields.splice(tongLichIdx + 1, 0, 'lich_ngay_mai');
                } else {
                    effectiveSummaryFields.push('lich_ngay_mai');
                }
            }
        }

        for (const fKey of effectiveSummaryFields) {
            const f = dynamicFields.find(field => field.key === fKey);
            if (!f) continue;
            const rawVal = dynamicTotals[fKey] ?? teamTotals[fKey] ?? (fKey === 'so_trung_knc_vang' ? (teamTotals.tong_vang || teamTotals.so_trung_knc_vang || 0) : (fKey === 'lich_ngay_mai' ? (teamTotals.lich_ngay_mai || 0) : 0));
            let valStr = '';
            if (f.data_type === 'currency' || f.type === 'currency') {
                valStr = formatVnd(rawVal);
            } else if (f.data_type === 'percentage' || f.type === 'percentage') {
                valStr = `${Number(rawVal).toFixed(1)}%`;
            } else {
                valStr = new Intl.NumberFormat('vi-VN').format(Number(rawVal) || 0);
            }
            let label = f.label;
            if (fKey === 'so_trung_knc_vang' || fKey === 'tong_vang') {
                if (!label.startsWith('🌪')) {
                    label = `🌪 Tổng khách văng/knc`;
                }
            }
            msg += `• ${escapeHtml(label)}: <b>${valStr}</b>\n`;
        }
    } else {
        msg += `📥 Tổng số nhận: <b>${teamTotals.so_nhan}</b>\n`;
        msg += `🌪 Tổng khách văng/knc: <b>${teamTotals.tong_vang || teamTotals.so_trung_knc_vang || 0}</b>\n`;
        msg += `🗓 Tổng lịch chốt: <b>${teamTotals.tong_lich}</b>\n`;
        msg += `🚶‍♂️ Tổng khách tới: <b>${teamTotals.tong_toi}</b>\n`;
        msg += `❌ Tổng khách bong: <b>${teamTotals.tong_bong}</b>\n`;
        msg += `📅 Tổng lịch hẹn ngày mai: <b>${teamTotals.lich_ngay_mai || 0}</b>\n`;
        msg += `💰 <b>TỔNG DOANH SỐ: ${formatVnd(teamTotals.tong_ds)}</b>\n`;
    }

    msg += `━━━━━━━━━━━━━━━━\n`;
    msg += `<b>Chi tiết từng nhân sự:</b>\n`;

    if (memberSummaries.length === 0) {
        msg += `<i>Hôm nay chưa có nhân sự nào nộp báo cáo.</i>\n`;
    } else {
        for (const m of memberSummaries) {
            msg += `• <b>${escapeHtml(m.name)}</b>: ${m.so_nhan} số | ${m.tong_lich} lịch | ${m.tong_toi} tới | ${m.lich_ngay_mai || 0} lịch mai | ${formatVnd(m.tong_ds_hnay)}\n`;
        }
    }

    return msg.trimEnd();
}

/**
 * Soạn tin nhắn thống kê hiệu suất:
 * - Khen thưởng Tỷ lệ Tới (> 19%)
 * - Cảnh báo Tỷ lệ Lịch (< 25%)
 * - Cảnh báo Tỷ lệ Tới (< 15%)
 * Trả về null nếu không có ai thuộc các danh sách trên.
 */
export function buildTelesaleWarningSummaryMessage({
    dateStr,
    lichWarnings = [],
    toiWarnings = [],
    toiRewards = []
}) {
    const hasWarnings = (lichWarnings && lichWarnings.length > 0) || (toiWarnings && toiWarnings.length > 0);
    const hasRewards = toiRewards && toiRewards.length > 0;

    if (!hasWarnings && !hasRewards) {
        return null;
    }

    let msg = `📊 <b>THỐNG KÊ HIỆU SUẤT TELESALE NGÀY ${escapeHtml(dateStr)}</b>\n`;
    msg += `━━━━━━━━━━━━━━━━\n`;

    if (hasRewards) {
        msg += `🌟 <b>KHEN THƯỞNG TỶ LỆ TỚI (&gt; 19%):</b>\n`;
        for (const r of toiRewards) {
            msg += `• <b>${escapeHtml(r.name)}</b>: ${r.tong_toi}/${r.so_nhan} số (<b>${r.ty_le_toi}%</b> 🌟)\n`;
        }
        msg += `\n`;
    }

    if (lichWarnings && lichWarnings.length > 0) {
        msg += `📉 <b>CẢNH BÁO TỶ LỆ LỊCH (&lt; 25%):</b>\n`;
        for (const w of lichWarnings) {
            msg += `• <b>${escapeHtml(w.name)}</b>: ${w.tong_lich}/${w.so_nhan} số (<b>${w.ty_le_lich}%</b>)\n`;
        }
        msg += `\n`;
    }

    if (toiWarnings && toiWarnings.length > 0) {
        msg += `📉 <b>CẢNH BÁO TỶ LỆ TỚI (&lt; 15%):</b>\n`;
        for (const w of toiWarnings) {
            msg += `• <b>${escapeHtml(w.name)}</b>: ${w.tong_toi}/${w.so_nhan} số (<b>${w.ty_le_toi}%</b>)\n`;
        }
        msg += `\n`;
    }

    return msg.trimEnd();
}

export function formatUnitCost(cost, count) {
    if (!count || Number(count) <= 0) return '0 đ';
    const unit = Math.round(Number(cost || 0) / Number(count));
    return `${new Intl.NumberFormat('vi-VN').format(unit)} đ`;
}

export function getShortEmployeeName(fullName) {
    if (!fullName) return '';
    const clean = fullName.replace(/adsup/i, '').trim();
    if (/việt/i.test(clean)) return 'Việt';
    if (/đức/i.test(clean)) return 'Đức';
    if (/ninh/i.test(clean)) return 'Ninh';
    const parts = clean.split(/\s+/);
    return parts[parts.length - 1];
}

/**
 * TIN NHẮN 1: Báo cáo Ads theo Dự án (Gom tổng dịch vụ toàn team theo từng dự án).
 */
export function buildMonthlyTeamSummaryByProjectMessage({
    fromDate,
    toDate,
    groupName = '',
    summaryData
}) {
    const formatDisplayDate = (dStr) => {
        if (!dStr) return '';
        const parts = dStr.split('-');
        return parts.length === 3 ? `${parts[2]}/${parts[1]}` : dStr;
    };

    const fromFormatted = formatDisplayDate(fromDate);
    const toFormatted = formatDisplayDate(toDate);
    const dateRange = fromFormatted === toFormatted ? fromFormatted : `${fromFormatted} – ${toFormatted}`;

    const formatNumber = (num) => new Intl.NumberFormat('vi-VN').format(Math.round(num || 0));

    const formatTyLeAds = (tyLe, doanhSo, chiTieu) => {
        if (doanhSo > 0) {
            const val = typeof tyLe === 'number' ? tyLe : (chiTieu > 0 ? (chiTieu / doanhSo) * 100 : 0);
            const formatted = `${val.toFixed(1)}%`;
            if (val >= 30) return `${formatted} ⚠️`;
            if (val <= 15) return `${formatted} 🌟`;
            return formatted;
        }
        return '0%';
    };

    let msg = `📊 <b>BÁO CÁO ADS THEO DỰ ÁN (${dateRange})</b>\n`;
    if (groupName) {
        msg += `🏢 Nhóm: <b>${escapeHtml(groupName)}</b>\n`;
    }
    msg += `━━━━━━━━━━━━━━━━\n\n`;

    let projects = summaryData?.projects || [];
    const teamTotals = summaryData?.teamTotals || { chiTieu: 0, mess: 0, so: 0, doanhSo: 0, tyLeAds: null };

    // Fallback: nếu chưa có projects, tạo từ employees để tương thích ngược
    if (projects.length === 0 && summaryData?.employees?.length > 0) {
        const prjMap = new Map();
        for (const emp of summaryData.employees) {
            for (const p of (emp.projects || [])) {
                const pName = p.projectName || 'Chung';
                if (!prjMap.has(pName)) {
                    prjMap.set(pName, {
                        projectName: pName,
                        chiTieu: 0,
                        mess: 0,
                        so: 0,
                        doanhSo: 0,
                        tyLeAds: 0,
                        services: []
                    });
                }
                const cur = prjMap.get(pName);
                cur.chiTieu += p.chiTieu || 0;
                cur.mess += p.mess || 0;
                cur.so += p.so || 0;
                cur.doanhSo += p.doanhSo || 0;
                if (Array.isArray(p.services)) {
                    cur.services.push(...p.services);
                }
            }
        }
        projects = Array.from(prjMap.values());
    }

    if (projects.length === 0 && (!summaryData?.employees || summaryData.employees.length === 0)) {
        msg += `<i>Chưa có dữ liệu báo cáo Ads nào trong giai đoạn này.</i>`;
        return msg;
    }

    projects.forEach((p) => {
        const pTyLe = p.doanhSo > 0 ? (p.chiTieu / p.doanhSo) * 100 : 0;
        msg += `🏢 <b>DỰ ÁN: ${escapeHtml(p.projectName.toUpperCase())}</b>\n`;

        const svcs = p.services || [];
        if (svcs.length > 0) {
            svcs.forEach((s) => {
                const sTyLe = s.doanhSo > 0 ? (s.chiTieu / s.doanhSo) * 100 : 0;
                msg += `• <b>${escapeHtml(s.serviceName)}:</b>\n`;
                if (s.chiTieu === 0 && s.doanhSo === 0 && s.mess === 0 && s.so === 0) {
                    msg += `▫️ Chi: <b>0 đ</b> | DS: <b>0 đ</b> | Data: <b>0 mess</b> | <b>0 số</b>\n`;
                } else if (s.so === 0) {
                    msg += `▫️ Chi: <b>${formatVnd(s.chiTieu)}</b> | DS: <b>${formatVnd(s.doanhSo)}</b>\n`;
                    msg += `▫️ Data: <b>${formatNumber(s.mess)} mess</b> | <b>0 số</b> | % Ads: <b>${formatTyLeAds(sTyLe, s.doanhSo, s.chiTieu)}</b>\n`;
                } else {
                    msg += `▫️ Chi: <b>${formatVnd(s.chiTieu)}</b> | DS: <b>${formatVnd(s.doanhSo)}</b>\n`;
                    msg += `▫️ Data: <b>${formatNumber(s.mess)} mess</b> | <b>${formatNumber(s.so)} số</b> (Giá mess: <b>${formatUnitCost(s.chiTieu, s.mess)}</b> | Giá số: <b>${formatUnitCost(s.chiTieu, s.so)}</b>)\n`;
                    msg += `▫️ % Ads: <b>${formatTyLeAds(sTyLe, s.doanhSo, s.chiTieu)}</b>\n`;
                }
            });
        } else {
            // Fallback khi không có danh sách dịch vụ chi tiết
            msg += `▫️ Chi: <b>${formatVnd(p.chiTieu)}</b> | DS: <b>${formatVnd(p.doanhSo)}</b>\n`;
            msg += `▫️ Data: <b>${formatNumber(p.mess)} mess</b> | <b>${formatNumber(p.so)} số</b> (Giá mess: <b>${formatUnitCost(p.chiTieu, p.mess)}</b> | Giá số: <b>${formatUnitCost(p.chiTieu, p.so)}</b>)\n`;
            msg += `▫️ % Ads: <b>${formatTyLeAds(pTyLe, p.doanhSo, p.chiTieu)}</b>\n`;
        }

        const pUpper = p.projectName.trim().toUpperCase();
        const pLabel = pUpper.startsWith('DỰ ÁN') ? `TỔNG ${pUpper}` : `TỔNG DỰ ÁN ${pUpper}`;
        msg += `👉 <b>${escapeHtml(pLabel)}:</b>\n`;
        msg += `Chi: <b>${formatVnd(p.chiTieu)}</b> | DS: <b>${formatVnd(p.doanhSo)}</b>\n`;
        msg += `Data: <b>${formatNumber(p.mess)} mess</b> | <b>${formatNumber(p.so)} số</b> | % Ads: <b>${formatTyLeAds(pTyLe, p.doanhSo, p.chiTieu)}</b>\n\n`;
        msg += `━━━━━━━━━━━━━━━━\n`;
    });

    msg += `🎯 <b>TỔNG CỘNG TOÀN TEAM:</b>\n`;
    msg += `• Chi tiêu: <b>${formatVnd(teamTotals.chiTieu)}</b>\n`;
    msg += `• Doanh số: <b>${formatVnd(teamTotals.doanhSo)}</b>\n`;
    msg += `• Data: <b>${formatNumber(teamTotals.mess)} mess</b> | <b>${formatNumber(teamTotals.so)} số</b>\n`;
    msg += `• Giá mess TB: <b>${formatUnitCost(teamTotals.chiTieu, teamTotals.mess)}</b> | Giá số TB: <b>${formatUnitCost(teamTotals.chiTieu, teamTotals.so)}</b>\n`;
    msg += `• % Ads toàn team: <b>${formatTyLeAds(teamTotals.tyLeAds, teamTotals.doanhSo, teamTotals.chiTieu)}</b>`;

    return msg.trimEnd();
}

/**
 * TIN NHẮN 2: Báo cáo Ads theo Nhân sự (Bóc tách từng người).
 */
export function buildMonthlyTeamSummaryByEmployeeMessage({
    fromDate,
    toDate,
    groupName = '',
    summaryData
}) {
    const formatDisplayDate = (dStr) => {
        if (!dStr) return '';
        const parts = dStr.split('-');
        return parts.length === 3 ? `${parts[2]}/${parts[1]}` : dStr;
    };

    const fromFormatted = formatDisplayDate(fromDate);
    const toFormatted = formatDisplayDate(toDate);
    const dateRange = fromFormatted === toFormatted ? fromFormatted : `${fromFormatted} – ${toFormatted}`;

    const formatNumber = (num) => new Intl.NumberFormat('vi-VN').format(Math.round(num || 0));

    const formatTyLeAds = (tyLe, doanhSo, chiTieu) => {
        if (doanhSo > 0) {
            const val = typeof tyLe === 'number' ? tyLe : (chiTieu > 0 ? (chiTieu / doanhSo) * 100 : 0);
            const formatted = `${val.toFixed(1)}%`;
            if (val >= 30) return `${formatted} ⚠️`;
            if (val <= 15) return `${formatted} 🌟`;
            return formatted;
        }
        return '0%';
    };

    let msg = `👤 <b>BÁO CÁO ADS THEO NHÂN SỰ (${dateRange})</b>\n`;
    if (groupName) {
        msg += `🏢 Nhóm: <b>${escapeHtml(groupName)}</b>\n`;
    }
    msg += `━━━━━━━━━━━━━━━━\n\n`;

    const employees = summaryData?.employees || [];
    const teamTotals = summaryData?.teamTotals || { chiTieu: 0, mess: 0, so: 0, doanhSo: 0, tyLeAds: null };

    if (employees.length === 0) {
        msg += `<i>Chưa có dữ liệu báo cáo Ads nào trong giai đoạn này.</i>`;
        return msg;
    }

    employees.forEach((emp, idx) => {
        const shortName = getShortEmployeeName(emp.employeeName);
        const projects = emp.projects || [];
        const eTotals = emp.totals || {};
        const empTyLe = eTotals.doanhSo > 0 ? (eTotals.chiTieu / eTotals.doanhSo) * 100 : 0;

        msg += `👤 <b>${idx + 1}. ${escapeHtml(emp.employeeName.toUpperCase())}</b>\n`;

        for (const p of projects) {
            let pName = p.projectName.trim();
            if (pName.toUpperCase() === 'DỰ ÁN NGOÀI' || pName.toLowerCase() === 'dự án ngoài' || pName.toLowerCase() === 'ngoài') {
                pName = 'ngoài';
            }
            const pHeader = pName.toLowerCase().startsWith('dự án') ? pName : `Dự án ${pName}`;
            msg += `🏢 <i>${escapeHtml(pHeader)}:</i>\n`;
            const svcs = p.services || [];
            if (svcs.length > 0) {
                for (const s of svcs) {
                    const sTyLe = s.doanhSo > 0 ? (s.chiTieu / s.doanhSo) * 100 : 0;
                    const star = (s.doanhSo > 0 && sTyLe <= 15) ? ' 🌟' : '';
                    msg += `• ${escapeHtml(s.serviceName)}: Chi <b>${formatVnd(s.chiTieu)}</b> | DS <b>${formatVnd(s.doanhSo)}</b> | <b>${formatNumber(s.mess)} mess</b> (<b>${formatNumber(s.so)} số</b>)${star}\n`;
                }
            } else {
                const pTyLe = p.doanhSo > 0 ? (p.chiTieu / p.doanhSo) * 100 : 0;
                const star = (p.doanhSo > 0 && pTyLe <= 15) ? ' 🌟' : '';
                msg += `• Chi <b>${formatVnd(p.chiTieu)}</b> | DS <b>${formatVnd(p.doanhSo)}</b> | <b>${formatNumber(p.mess)} mess</b> (<b>${formatNumber(p.so)} số</b>)${star}\n`;
            }
        }

        msg += `👉 <b>Tổng ${escapeHtml(shortName)}:</b> Chi <b>${formatVnd(eTotals.chiTieu)}</b> | DS <b>${formatVnd(eTotals.doanhSo)}</b> | <b>${formatNumber(eTotals.mess)} mess</b> (<b>${formatNumber(eTotals.so)} số</b>)\n`;
        msg += `💵 Giá mess: <b>${formatUnitCost(eTotals.chiTieu, eTotals.mess)}</b> | Giá số: <b>${formatUnitCost(eTotals.chiTieu, eTotals.so)}</b> | % Ads: <b>${formatTyLeAds(empTyLe, eTotals.doanhSo, eTotals.chiTieu)}</b>\n\n`;
    });

    msg += `━━━━━━━━━━━━━━━━\n`;
    msg += `🎯 <b>TỔNG TOÀN TEAM:</b>\n`;
    msg += `• Chi tiêu: <b>${formatVnd(teamTotals.chiTieu)}</b> | Doanh số: <b>${formatVnd(teamTotals.doanhSo)}</b>\n`;
    msg += `• Data: <b>${formatNumber(teamTotals.mess)} mess</b> | <b>${formatNumber(teamTotals.so)} số</b>\n`;
    msg += `• Giá mess TB: <b>${formatUnitCost(teamTotals.chiTieu, teamTotals.mess)}</b> | Giá số TB: <b>${formatUnitCost(teamTotals.chiTieu, teamTotals.so)}</b>\n`;
    msg += `• % Ads toàn team: <b>${formatTyLeAds(teamTotals.tyLeAds, teamTotals.doanhSo, teamTotals.chiTieu)}</b>`;

    return msg.trimEnd();
}

/**
 * Soạn tin nhắn báo cáo telesale tổng hợp theo nhóm cho NLU (Business/Truyền thống hoặc dạng 24H).
 */
export function buildTelesaleGroupBusinessReport({
    groupName = '',
    dateStr = '',
    reports = [],
    totals = {},
    members = [],
    fields = null
}) {
    let msg = `📊 <b>BÁO CÁO TELESALE — ${escapeHtml(groupName)}</b>\n`;
    if (dateStr) msg += `📅 Ngày: <b>${escapeHtml(dateStr)}</b>\n`;
    msg += `━━━━━━━━━━━━━━━━\n`;
    msg += `🎯 <b>TỔNG CẢ NHÓM (${reports.length} đã nộp)</b>\n`;

    const formatPct = val => (Number.isInteger(val) ? val.toFixed(0) : val.toFixed(1)) + '%';

    if (fields && Array.isArray(fields) && fields.length > 0) {
        const activeFields = fields.filter(f => !f.is_hidden);
        const inputFields = activeFields.filter(f => f.category === 'INPUT' && f.key !== 'ghi_chu');
        const calcFields = activeFields.filter(f => f.category !== 'INPUT');

        for (const f of inputFields) {
            let sum = 0;
            for (const r of reports) {
                const val = r.report_values?.[f.key] ?? r[f.key] ?? 0;
                sum += Number(val) || 0;
            }
            const valStr = (f.data_type === 'currency' || f.type === 'currency')
                ? formatVnd(sum)
                : new Intl.NumberFormat('vi-VN').format(sum);
            const label = (f.key === 'tong_ds_hnay' && f.label.toLowerCase().includes('ds')) ? 'Doanh số' : f.label;
            msg += `• ${escapeHtml(label)}: <b>${valStr}</b>\n`;
        }
        for (const f of calcFields) {
            let lastVal = 0;
            for (const r of reports) {
                const val = r.report_values?.[f.key] ?? r[f.key] ?? 0;
                if (val) lastVal = val;
            }
            let valStr = '';
            if (f.data_type === 'currency' || f.type === 'currency') {
                valStr = formatVnd(lastVal);
            } else if (f.data_type === 'percentage' || f.type === 'percentage') {
                valStr = `${Number(lastVal).toFixed(1)}%`;
            } else {
                valStr = new Intl.NumberFormat('vi-VN').format(lastVal);
            }
            msg += `• 🤖 ${escapeHtml(f.label)}: <b>${valStr}</b>\n`;
        }
    } else {
        const soNhan = Number(totals.so_nhan || 0);
        const tongVang = Number(totals.tong_vang || totals.so_trung_knc_vang || 0);
        const tongLich = Number(totals.tong_lich || 0);
        const tongToi = Number(totals.tong_toi || 0);
        const tongBong = Number(totals.tong_bong || 0);
        const lichMai = Number(totals.lich_ngay_mai || 0);
        const tongDs = Number(totals.tong_ds || 0);

        const lichPct = soNhan > 0 ? (tongLich / soNhan * 100) : 0;
        const toiPct = soNhan > 0 ? (tongToi / soNhan * 100) : 0;

        const lichBadge = lichPct < 25 ? '⚠️ (&lt;25%)' : '✅';
        const toiBadge = toiPct < 15 ? '⚠️ (&lt;15%)' : (toiPct > 19 ? '🌟 (&gt;19%)' : '✅');

        msg += `• Số nhận: <b>${new Intl.NumberFormat('vi-VN').format(soNhan)}</b>\n`;
        msg += `• Trùng / KNC / Văng: <b>${new Intl.NumberFormat('vi-VN').format(tongVang)}</b>\n`;
        msg += `• Lịch chốt: <b>${new Intl.NumberFormat('vi-VN').format(tongLich)}</b> (${formatPct(lichPct)} ${lichBadge})\n`;
        msg += `• Khách tới: <b>${new Intl.NumberFormat('vi-VN').format(tongToi)}</b> (${formatPct(toiPct)} ${toiBadge})\n`;
        msg += `• Khách bong: <b>${new Intl.NumberFormat('vi-VN').format(tongBong)}</b>\n`;
        msg += `• Lịch mai: <b>${new Intl.NumberFormat('vi-VN').format(lichMai)}</b>\n`;
        msg += `• Tổng doanh số: <b>${formatVnd(tongDs)}</b>\n`;
    }

    msg += `━━━━━━━━━━━━━━━━\n`;
    msg += `<b>Chi tiết từng nhân sự:</b>\n`;

    if (reports.length === 0) {
        msg += `<i>Chưa có ai nộp báo cáo trong ngày này.</i>\n`;
    } else {
        for (const r of reports) {
            const name = escapeHtml(r.full_name || 'Nhân sự');
            if (fields && Array.isArray(fields) && fields.length > 0) {
                msg += `• <b>${name}</b>:\n`;
                const activeFields = fields.filter(f => !f.is_hidden);
                for (const f of activeFields.filter(f => f.category === 'INPUT' && f.key !== 'ghi_chu')) {
                    const rawVal = r.report_values?.[f.key] ?? r[f.key] ?? 0;
                    const valStr = (f.data_type === 'currency' || f.type === 'currency') ? formatVnd(rawVal) : new Intl.NumberFormat('vi-VN').format(Number(rawVal) || 0);
                    msg += `  - ${escapeHtml(f.label)}: <b>${valStr}</b>\n`;
                }
                for (const f of activeFields.filter(f => f.category !== 'INPUT')) {
                    const rawVal = r.report_values?.[f.key] ?? r[f.key] ?? 0;
                    let valStr = '';
                    if (f.data_type === 'currency' || f.type === 'currency') {
                        valStr = formatVnd(rawVal);
                    } else if (f.data_type === 'percentage' || f.type === 'percentage') {
                        valStr = `${Number(rawVal).toFixed(1)}%`;
                    } else {
                        valStr = new Intl.NumberFormat('vi-VN').format(rawVal);
                    }
                    msg += `  - 🤖 ${escapeHtml(f.label)}: <b>${valStr}</b>\n`;
                }
            } else {
                const soNhan = Number(r.so_nhan || 0);
                const tongLich = Number(r.tong_lich || 0);
                const tongToi = Number(r.tong_toi_hnay || 0);
                const rLichPct = soNhan > 0 ? (tongLich / soNhan * 100) : 0;
                const rToiPct = soNhan > 0 ? (tongToi / soNhan * 100) : 0;
                const rLichBadge = rLichPct < 25 ? '⚠️ (&lt;25%)' : '✅';
                const rToiBadge = rToiPct < 15 ? '⚠️ (&lt;15%)' : (rToiPct > 19 ? '🌟 (&gt;19%)' : '✅');

                msg += `• <b>${name}</b>: ${soNhan} số | Lịch chốt: <b>${tongLich}</b> (${formatPct(rLichPct)} ${rLichBadge}) | Khách tới: <b>${tongToi}</b> (${formatPct(rToiPct)} ${rToiBadge})\n`;
            }
        }
    }

    const reportedIds = new Set(reports.map(r => String(r.employee_id)));
    const unreported = (members || []).filter(m => !reportedIds.has(String(m.id)));
    if (unreported.length > 0) {
        msg += `\n⚠️ <b>Chưa nộp báo cáo (${unreported.length}):</b> ${unreported.map(m => escapeHtml(m.full_name)).join(', ')}`;
    }

    return msg.trimEnd();
}

/**
 * Soạn tin nhắn báo cáo nhóm ADS theo form cấu hình (BY_SERVICE).
 */
export function buildTelesaleGroupAdsReport({
    groupName = '',
    dateStr = '',
    reports = [],
    members = [],
    fields = null,
    monthlySummary = null
}) {
    let msg = `📊 <b>BÁO CÁO ADS — ${escapeHtml(groupName)}</b>\n`;
    if (dateStr) msg += `📅 Ngày: <b>${escapeHtml(dateStr)}</b>\n`;
    msg += `━━━━━━━━━━━━━━━━\n`;

    const empMap = new Map();
    for (const r of reports) {
        const empId = String(r.employee_id || r.id);
        if (!empMap.has(empId)) {
            empMap.set(empId, {
                employee_id: empId,
                full_name: r.full_name || 'Nhân sự',
                service_name: r.service_name || '',
                slots: [],
                reports: []
            });
        }
        const cur = empMap.get(empId);
        if (r.report_slot && !cur.slots.includes(r.report_slot)) {
            cur.slots.push(r.report_slot);
        }
        cur.reports.push(r);
    }

    const uniqueEmps = Array.from(empMap.values());
    msg += `🎯 <b>TỔNG CẢ NHÓM (${uniqueEmps.length} đã nộp)</b>\n`;

    let totChiTieu = 0;
    let totMess = 0;
    let totSo = 0;
    let totDs = 0;
    let totChiTieuCongDon = 0;
    let totDsCongDon = 0;

    for (const r of reports) {
        const vals = r.report_values || {};
        totChiTieu += Number(vals.tong_chi_tieu || 0);
        totMess += Number(vals.tong_mess || 0);
        totSo += Number(vals.tong_so || 0);
        totDs += Number(vals.tong_ds || 0);
        totChiTieuCongDon += Number(vals.tong_chi_tieu_cong_don || 0);
        totDsCongDon += Number(vals.tong_ds_cong_don || 0);
    }
    const totTyLeAds = totDsCongDon > 0 ? Number(((totChiTieuCongDon / totDsCongDon) * 100).toFixed(1)) : 0;

    msg += `• Tổng chi tiêu: <b>${formatVnd(totChiTieu)}</b>\n`;
    msg += `• Tổng Mess: <b>${new Intl.NumberFormat('vi-VN').format(totMess)}</b>\n`;
    msg += `• Tổng chi tiêu cộng dồn: <b>${formatVnd(totChiTieuCongDon)}</b>\n`;
    msg += `• % Ads cộng dồn: <b>${totTyLeAds}%</b>\n\n`;

    const svcMap = new Map();
    for (const r of reports) {
        const sRaw = (r.service_name || 'Khác').trim();
        const sKey = sRaw.toLowerCase();
        if (!svcMap.has(sKey)) {
            svcMap.set(sKey, { serviceName: sRaw, chiTieu: 0, mess: 0, so: 0, ds: 0 });
        }
        const cur = svcMap.get(sKey);
        const vals = r.report_values || {};
        cur.chiTieu += Number(vals.tong_chi_tieu || 0);
        cur.mess += Number(vals.tong_mess || 0);
        cur.so += Number(vals.tong_so || 0);
        cur.ds += Number(vals.tong_ds || 0);
    }

    if (svcMap.size > 0) {
        msg += `<b>THEO DỊCH VỤ:</b>\n`;
        for (const s of svcMap.values()) {
            msg += `• <b>${escapeHtml(s.serviceName)}</b> — Tổng chi tiêu: <b>${formatVnd(s.chiTieu)}</b> | Tổng Mess: <b>${new Intl.NumberFormat('vi-VN').format(s.mess)}</b>\n`;
        }
        msg += `\n`;
    }

    msg += `━━━━━━━━━━━━━━━━\n`;
    msg += `<b>Chi tiết từng nhân sự:</b>\n`;

    uniqueEmps.forEach((emp, idx) => {
        let eChiTieu = 0;
        let eMess = 0;
        let eSo = 0;
        let eDs = 0;
        let eChiTieuCongDon = 0;
        let lastNote = '';

        for (const r of emp.reports) {
            const vals = r.report_values || {};
            eChiTieu += Number(vals.tong_chi_tieu || 0);
            eMess += Number(vals.tong_mess || 0);
            eSo += Number(vals.tong_so || 0);
            eDs += Number(vals.tong_ds || 0);
            if (vals.ghi_chu) lastNote = vals.ghi_chu;
        }

        const lastR = emp.reports[emp.reports.length - 1];
        const lastVals = lastR?.report_values || {};
        eChiTieuCongDon = Number(lastVals.tong_chi_tieu_cong_don || eChiTieu);

        const slotCountStr = `${emp.slots.length} mốc${emp.slots.length > 0 ? ': ' + emp.slots.join(', ') : ''}`;
        msg += `\n${idx + 1}. <b>${escapeHtml(emp.full_name)}</b> — ${escapeHtml(emp.service_name)} (${slotCountStr})\n`;
        msg += `• Tổng chi tiêu: <b>${formatVnd(eChiTieu)}</b>\n`;
        msg += `• Tổng chi tiêu cộng dồn: <b>${formatVnd(eChiTieuCongDon)}</b>\n`;
        if (lastNote) {
            msg += `• Ghi chú: <i>${escapeHtml(lastNote)}</i>\n`;
        }
    });

    const reportedIds = new Set(reports.map(r => String(r.employee_id)));
    const unreported = (members || []).filter(m => !reportedIds.has(String(m.id)));
    if (unreported.length > 0) {
        msg += `\n⚠️ <b>Chưa nộp báo cáo (${unreported.length}):</b> ${unreported.map(m => escapeHtml(m.full_name)).join(', ')}`;
    }

    return msg.trimEnd();
}

function formatCompactMoney(val) {
    const n = Math.round(Number(val) || 0);
    if (n >= 1_000_000) {
        const tr = (n / 1_000_000).toFixed(1).replace(/\.0$/, '');
        return `${tr}tr`;
    }
    if (n >= 1_000) {
        return `${Math.round(n / 1_000)}k`;
    }
    return String(n);
}

function shortTableName(name, maxLen = 10) {
    const clean = String(name || 'N/A').trim();
    if (clean.length <= maxLen) return clean;
    const parts = clean.split(/\s+/);
    if (parts.length >= 2) {
        const lastTwo = `${parts[parts.length - 2]} ${parts[parts.length - 1]}`;
        if (lastTwo.length <= maxLen) return lastTwo;
        const abbr = `${parts[parts.length - 2].charAt(0)}. ${parts[parts.length - 1]}`;
        if (abbr.length <= maxLen) return abbr;
    }
    return clean.slice(0, maxLen - 1) + '…';
}

function padRight(str, len) {
    const s = String(str ?? '');
    return s.length >= len ? s.slice(0, len) : s + ' '.repeat(len - s.length);
}

function padLeft(str, len) {
    const s = String(str ?? '');
    return s.length >= len ? s.slice(0, len) : ' '.repeat(len - s.length) + s;
}

function buildAsciiTeamTable(rows, totalRowLabel, totalObj, totalRate) {
    const wName = 10;
    const wNhan = 4;
    const wToi = 4;
    const wPct = 5;
    const wDs = 8;

    const top = `${padRight('Tên', wName)}│${padLeft('Nhận', wNhan)}│${padLeft('Tới', wToi)}│${padLeft('Tỉ lệ', wPct)}│${padLeft('DS', wDs)}`;
    const sep = `${'─'.repeat(wName)}┼${'─'.repeat(wNhan)}┼${'─'.repeat(wToi)}┼${'─'.repeat(wPct)}┼${'─'.repeat(wDs)}`;

    const lines = [top, sep];
    for (const r of rows) {
        const nameCol = padRight(shortTableName(r.name, wName), wName);
        const nhanCol = padLeft(String(r.soNhan), wNhan);
        const toiCol = padLeft(String(r.tongToi), wToi);
        const pctCol = padLeft(`${r.tyLeToi}%`, wPct);
        const dsCol = padLeft(formatCompactMoney(r.tongDs), wDs);
        lines.push(`${nameCol}│${nhanCol}│${toiCol}│${pctCol}│${dsCol}`);
    }
    lines.push(sep);
    lines.push(
        `${padRight(totalRowLabel, wName)}│${padLeft(String(totalObj.soNhan), wNhan)}│${padLeft(String(totalObj.tongToi), wToi)}│${padLeft(`${totalRate}%`, wPct)}│${padLeft(formatCompactMoney(totalObj.tongDs), wDs)}`
    );
    return `<pre>${escapeHtml(lines.join('\n'))}</pre>`;
}

export function prepareConsolidatedTeamData({ todayReports = [], monthlyReports = [] }) {
    const pct = (toi, nhan) => (nhan > 0 ? Number(((toi / nhan) * 100).toFixed(1)) : 0);

    const todayRows = (todayReports || []).map(r => {
        const v = r.report_values || {};
        const soNhan = Number(v.so_nhan ?? r.so_nhan ?? 0);
        const toiMoi = Number(v.toi_moi ?? 0);
        const toiCu = Number(v.toi_cu ?? 0);
        const tongToi = Number(v.tong_toi_hnay ?? r.tong_toi_hnay ?? 0) || (toiMoi + toiCu);
        const dsMoi = Number(v.ds_moi ?? 0);
        const dsCu = Number(v.ds_cu ?? 0);
        const tongDs = Number(v.tong_ds_hnay ?? r.tong_ds_hnay ?? 0) || (dsMoi + dsCu);
        const lichHen = Number(v.lich_hen_hom_nay ?? r.tong_lich ?? 0);
        const lichMai = Number(v.lich_ngay_mai ?? r.lich_ngay_mai ?? 0);
        const tongBong = Number(v.tong_bong_hnay ?? r.tong_bong_hnay ?? 0);
        const chatLuong = String(v.danh_gia_chat_luong_so || '').trim();
        return {
            name: r.full_name || r.employee_name || 'N/A',
            soNhan,
            toiMoi,
            toiCu,
            tongToi,
            lichHen,
            lichMai,
            tongBong,
            dsMoi,
            dsCu,
            tongDs,
            tyLeToi: pct(tongToi, soNhan),
            chatLuong
        };
    });

    const todayTotals = todayRows.reduce((acc, r) => ({
        soNhan: acc.soNhan + r.soNhan,
        toiMoi: acc.toiMoi + r.toiMoi,
        toiCu: acc.toiCu + r.toiCu,
        tongToi: acc.tongToi + r.tongToi,
        lichHen: acc.lichHen + r.lichHen,
        lichMai: acc.lichMai + r.lichMai,
        tongBong: acc.tongBong + r.tongBong,
        dsMoi: acc.dsMoi + r.dsMoi,
        dsCu: acc.dsCu + r.dsCu,
        tongDs: acc.tongDs + r.tongDs
    }), { soNhan: 0, toiMoi: 0, toiCu: 0, tongToi: 0, lichHen: 0, lichMai: 0, tongBong: 0, dsMoi: 0, dsCu: 0, tongDs: 0 });
    const todayTeamRate = pct(todayTotals.tongToi, todayTotals.soNhan);

    const monthRows = (monthlyReports || []).map(r => {
        const soNhan = Number(r.so_nhan || 0);
        const toiMoi = Number(r.toi_moi || 0);
        const toiCu = Number(r.toi_cu || 0);
        const tongToi = Number(r.tong_toi || 0) || (toiMoi + toiCu);
        const lichHen = Number(r.lich_hen || 0);
        const lichMai = Number(r.lich_ngay_mai || 0);
        const tongBong = Number(r.tong_bong || 0);
        const dsMoi = Number(r.ds_moi || 0);
        const dsCu = Number(r.ds_cu || 0);
        const tongDs = Number(r.tong_ds || 0) || (dsMoi + dsCu);
        return {
            name: r.full_name || 'N/A',
            soNhan,
            toiMoi,
            toiCu,
            tongToi,
            lichHen,
            lichMai,
            tongBong,
            dsMoi,
            dsCu,
            tongDs,
            tyLeToi: pct(tongToi, soNhan)
        };
    });

    const monthTotals = monthRows.reduce((acc, r) => ({
        soNhan: acc.soNhan + r.soNhan,
        toiMoi: acc.toiMoi + r.toiMoi,
        toiCu: acc.toiCu + r.toiCu,
        tongToi: acc.tongToi + r.tongToi,
        lichHen: acc.lichHen + r.lichHen,
        lichMai: acc.lichMai + r.lichMai,
        tongBong: acc.tongBong + r.tongBong,
        dsMoi: acc.dsMoi + r.dsMoi,
        dsCu: acc.dsCu + r.dsCu,
        tongDs: acc.tongDs + r.tongDs
    }), { soNhan: 0, toiMoi: 0, toiCu: 0, tongToi: 0, lichHen: 0, lichMai: 0, tongBong: 0, dsMoi: 0, dsCu: 0, tongDs: 0 });
    const monthTeamRate = pct(monthTotals.tongToi, monthTotals.soNhan);

    return { todayRows, todayTotals, todayTeamRate, monthRows, monthTotals, monthTeamRate };
}

/**
 * Báo cáo tổng hợp DUY NHẤT 1 tin nhắn dạng biểu bảng trực quan cho toàn team Telesale (00. BC TELESALE):
 * - Bảng 1: Báo cáo hôm nay theo từng cá nhân + dòng TỔNG (cộng đúng toàn bộ cá nhân)
 * - Bảng 2: Báo cáo cộng dồn cả tháng theo từng cá nhân + dòng TỔNG THÁNG
 * - Không kèm cảnh báo / khen thưởng.
 */
export function buildConsolidatedTelesaleTeamSummary({
    dateStr,
    monthLabel = '',
    todayReports = [],
    monthlyReports = [],
    sheetUrl = ''
}) {
    const {
        todayRows,
        todayTotals,
        todayTeamRate,
        monthRows,
        monthTotals,
        monthTeamRate
    } = prepareConsolidatedTeamData({ todayReports, monthlyReports });

    let msg = `📊 <b>BC TELESALE — ${escapeHtml(dateStr)}</b>\n\n`;

    msg += `<b>1. HÔM NAY (${todayRows.length})</b>\n`;
    msg += buildAsciiTeamTable(todayRows, 'TỔNG NGÀY', todayTotals, todayTeamRate) + '\n';

    const qualityNotes = todayRows.filter(r => r.chatLuong);
    if (qualityNotes.length > 0) {
        msg += `💬 <b>CL số:</b> ${qualityNotes.map(r => `${escapeHtml(shortTableName(r.name, 12))}: <i>${escapeHtml(r.chatLuong)}</i>`).join(' · ')}\n`;
    }

    msg += `\n<b>2. LŨY KẾ ${monthLabel ? escapeHtml(monthLabel) : 'THÁNG'}</b>\n`;
    msg += buildAsciiTeamTable(monthRows, 'TỔNG THÁNG', monthTotals, monthTeamRate);

    if (sheetUrl) {
        msg += `\n\n📄 <a href="${escapeHtml(sheetUrl)}">Google Sheet</a>`;
    }

    return msg.trimEnd();
}
