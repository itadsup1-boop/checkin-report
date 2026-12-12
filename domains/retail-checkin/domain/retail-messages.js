/**
 * Soạn thảo nội dung tin nhắn Telegram gửi vào nhóm cho module Retail Check-in.
 */

export function buildCheckinSuccessMessage({
    employeeName,
    storeName,
    storeAddress,
    timeStr,
    currentPoints,
    targetPoints = 15,
    remainingPoints,
    completed
}) {
    let statusText = '';
    if (completed) {
        if (currentPoints === targetPoints) {
            statusText = `<b>HOÀN THÀNH 100% KPI HÔM NAY (${currentPoints}/${targetPoints})</b>`;
        } else {
            statusText = `<b>VƯỢT CHỈ TIÊU (${currentPoints}/${targetPoints})</b>`;
        }
    } else {
        statusText = `<b>Tiến độ hôm nay:</b> <code>${currentPoints}/${targetPoints}</code> điểm · Còn thiếu: <b>${remainingPoints} điểm</b>`;
    }

    return (
        `<b>XÁC NHẬN CHECK-IN ĐIỂM BÁN HỢP LỆ</b>\n` +
        `<b>Nhân viên:</b> ${employeeName}\n` +
        `<b>Điểm bán:</b> ${storeName}\n` +
        `<b>Địa chỉ:</b> ${storeAddress}\n` +
        `<b>Thời gian:</b> ${timeStr}\n` +
        `${statusText}`
    );
}

export function buildCheckinErrorMessage({ employeeName, reason, formatHelp = true }) {
    let msg = `<b>CHECK-IN CHƯA ĐƯỢC GHI NHẬN</b>\n` +
              `<b>Nhân sự:</b> ${employeeName || 'Bạn'}\n` +
              `<b>Lý do:</b> ${reason}\n\n`;

    if (formatHelp) {
        msg += `<b>Cú pháp chuẩn:</b> <code>[Tên điểm bán] - [Địa chỉ chi tiết]</code>\n` +
               `<i>(Ví dụ: Tạp hóa Minh Phát - 123 Nguyễn Trãi)</i> kèm ảnh điểm bán.`;
    }

    return msg;
}

export function buildSpamIntervalWarningMessage({ employeeName, waitSeconds }) {
    return (
        `<b>CẢNH BÁO GỬI CHECK-IN QUÁ NHANH</b>\n` +
        `<b>Nhân sự:</b> ${employeeName}\n` +
        `Vui lòng đợi ít nhất <b>${waitSeconds} giây</b> trước khi gửi điểm tiếp theo.`
    );
}

export function buildDuplicatePhotoWarningMessage({ employeeName }) {
    return (
        `<b>PHÁT HIỆN ẢNH TRÙNG LẶP</b>\n` +
        `<b>Nhân sự:</b> ${employeeName}\n` +
        `Ảnh vừa gửi trùng với ảnh đã sử dụng trước đó. Vui lòng chụp ảnh mới tại điểm bán.`
    );
}

export function buildDailySummaryMessage({ dateStr, results, targetPoints = 15 }) {
    let text = `<b>BÁO CÁO CHỐT SỔ KPI ĐI TUYẾN NGÀY ${dateStr} (CHỐT 20:00)</b>\n\n`;

    const completedList = results.filter(r => r.isCompleted);
    const incompleteList = results.filter(r => !r.isCompleted);

    text += `<b>CHƯA ĐỦ CHỈ TIÊU (${incompleteList.length} nhân sự):</b>\n`;
    if (incompleteList.length > 0) {
        incompleteList.forEach((item, index) => {
            const missing = Math.max(0, targetPoints - item.validPoints);
            text += `${index + 1}. ${item.employeeName}: ${item.validPoints}/${targetPoints} điểm (Thiếu ${missing}) — <b>CHƯA ĐỦ</b>\n`;
        });
    } else {
        text += `<i>(Toàn bộ nhân sự đều hoàn thành đủ chỉ tiêu hôm nay)</i>\n`;
    }

    text += `\n<b>ĐÃ GỬI ĐỦ CHỈ TIÊU (${completedList.length} nhân sự):</b>\n`;
    if (completedList.length > 0) {
        completedList.forEach((item, index) => {
            text += `${index + 1}. ${item.employeeName}: <b>${item.validPoints}/${targetPoints} điểm</b> — <b>GỬI ĐỦ</b>\n`;
        });
    } else {
        text += `<i>(Chưa có nhân sự nào hoàn thành)</i>\n`;
    }

    return text.trimEnd();
}

export function buildFinalClosingMessage({ dateStr, reminders, targetPoints = 15 }) {
    let text = `<b>CHỐT SỔ KPI NGÀY ${dateStr} — 18:01</b>\n\n` +
               `Danh sách nhân sự <b>CHƯA HOÀN THÀNH chỉ tiêu</b> hôm nay:\n`;

    reminders.forEach((r, idx) => {
        const missing = Math.max(0, targetPoints - r.validPoints);
        text += `${idx + 1}. ${r.employeeName}: <b>${r.validPoints}/${targetPoints} điểm</b> — Thiếu <b>${missing} điểm</b>\n`;
    });

    return text.trimEnd();
}

export function buildAfternoonProgressReminderMessage({ dateStr, reminders, targetPoints = 15 }) {
    let text = `<b>NHẮC NHỞ TIẾN ĐỘ ĐIỂM BÁN (16:00 - ${dateStr})</b>\n` +
               `Còn <b>02 tiếng</b> (kết thúc lúc 18:00). Danh sách cần hoàn thành ${targetPoints} điểm:\n`;

    reminders.forEach((r, idx) => {
        text += `${idx + 1}. ${r.employeeName}: Đã đạt <b>${r.validPoints}/${targetPoints}</b> (Còn thiếu ${targetPoints - r.validPoints} điểm)\n`;
    });

    return text.trimEnd();
}

export function buildOneHourProgressReminderMessage({ dateStr, currentTime, shiftEndTime, progressList = [], targetPoints = 15 }) {
    const incomplete = progressList.filter(p => !p.isCompleted);
    const completed = progressList.filter(p => p.isCompleted);

    let text = `<b>THỐNG KÊ TIẾN ĐỘ CHECK-IN (CÒN 1 TIẾNG HẾT GIỜ LÀM)</b>\n` +
               `<b>Ngày:</b> ${dateStr}` +
               (currentTime ? ` | <b>Giờ:</b> ${currentTime} (Hết ca: ${shiftEndTime || '18:00'})` : '') +
               ` | <b>Mục tiêu:</b> ${targetPoints} điểm\n\n`;

    if (incomplete.length > 0) {
        text += `<b>CHƯA ĐỦ ĐIỂM (${incomplete.length}):</b>\n`;
        incomplete.forEach((item, index) => {
            const missing = Math.max(0, targetPoints - item.validPoints);
            text += `${index + 1}. <b>${item.employeeName}</b>: <b>${item.validPoints}/${targetPoints} điểm</b> (Còn thiếu: <b>${missing} điểm</b>)\n`;
        });
        text += `\n`;
    }

    if (completed.length > 0) {
        text += `<b>ĐÃ ĐẠT CHỈ TIÊU (${completed.length}):</b>\n`;
        completed.forEach((item) => {
            text += `• <b>${item.employeeName}</b>: <b>${item.validPoints}/${targetPoints} điểm</b> (Đạt 100%)\n`;
        });
    }

    return text.trimEnd();
}

