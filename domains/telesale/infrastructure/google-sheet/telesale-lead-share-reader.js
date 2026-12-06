/**
 * Đọc tab "Thông báo chia số" (mặc định gid=20261203) từ Google Sheet
 * và tạo tin nhắn Thông báo chia số hàng ngày (07:00 sáng) gửi vào nhóm Team Page.
 */

import { escapeHtml } from '../../domain/telesale-messages.js';

function normText(val) {
    return String(val ?? '').trim();
}

export function buildLeadShareMessage({
    dateLabel,
    cycleLabel,
    teamAvgRate,
    todayShareList,
    limitNotes,
    sheetUrl
}) {
    const lines = [
        `📢 <b>THÔNG BÁO CHIA SỐ NGÀY ${escapeHtml(dateLabel || '')}</b>`
    ];

    const metaParts = [];
    if (cycleLabel) metaParts.push(`🗓 <b>${escapeHtml(cycleLabel)}</b>`);
    if (teamAvgRate) metaParts.push(`📊 TB đội: <b>${escapeHtml(teamAvgRate)}</b>`);
    if (metaParts.length > 0) {
        lines.push(metaParts.join(' · '));
    }

    lines.push('');
    lines.push('✅ <b>DANH SÁCH CHIA SỐ HÔM NAY:</b>');
    if (todayShareList) {
        lines.push(escapeHtml(todayShareList));
    } else {
        lines.push('<i>Chưa có dữ liệu chia số hôm nay.</i>');
    }

    if (limitNotes) {
        lines.push('');
        lines.push('⛔️ <b>GHI CHÚ ĐẶT GIỚI HẠN / CẮT SỐ:</b>');
        const noteLines = String(limitNotes)
            .split(/\r?\n/)
            .map(s => s.trim())
            .filter(Boolean)
            .map(s => `• ${escapeHtml(s)}`);
        lines.push(...noteLines);
    }

    if (sheetUrl) {
        lines.push('');
        lines.push(`📄 <a href="${sheetUrl}">Xem bảng Thông báo chia số</a>`);
    }

    return lines.join('\n');
}

export function createTelesaleLeadShareReader({ getDocById } = {}) {
    async function readTodayLeadShare({
        spreadsheetId,
        tabGid = 20261203,
        tabName = 'Thông báo chia số',
        displayDate = ''
    }) {
        if (!getDocById || !spreadsheetId) {
            throw new Error('Thiếu cấu hình Google Sheet cho Thông báo chia số');
        }

        const doc = await getDocById(spreadsheetId);
        if (!doc) {
            throw new Error(`Không thể kết nối Google Sheet: ${spreadsheetId}`);
        }
        await doc.loadInfo();

        const sheet = (tabGid ? doc.sheetsById[Number(tabGid)] : null)
            || doc.sheetsByTitle[tabName]
            || doc.sheetsByIndex.find(s => String(s.title || '').toLowerCase().includes('chia số'))
            || null;

        if (!sheet) {
            throw new Error(`Không tìm thấy tab "${tabName}" trong file Sheet ${spreadsheetId}`);
        }

        const maxRows = Math.min(25, sheet.rowCount);
        const maxCols = Math.min(10, sheet.columnCount);
        await sheet.loadCells({
            startRowIndex: 0,
            endRowIndex: maxRows,
            startColumnIndex: 0,
            endColumnIndex: maxCols
        });

        // Tìm dòng header "Ngày" | "Chu kỳ 3 ngày" | "Nhân sự chia số trong ngày"
        let headerRow = -1;
        for (let r = 0; r < maxRows; r++) {
            const b = normText(sheet.getCell(r, 1).formattedValue ?? sheet.getCell(r, 1).value).toLowerCase();
            const d = normText(sheet.getCell(r, 3).formattedValue ?? sheet.getCell(r, 3).value).toLowerCase();
            if (b === 'ngày' && d.includes('chia số')) {
                headerRow = r;
                break;
            }
        }

        const dataStartRow = headerRow >= 0 ? headerRow + 1 : 5; // mặc định R6 (index 5)
        let targetRow = dataStartRow;

        // Ưu tiên dòng khớp đúng ngày hôm nay (dd/mm/yyyy), nếu không thì lấy dòng đầu tiên (=TODAY())
        if (displayDate) {
            for (let r = dataStartRow; r < maxRows; r++) {
                const cellDate = normText(sheet.getCell(r, 1).formattedValue ?? sheet.getCell(r, 1).value);
                if (cellDate === displayDate) {
                    targetRow = r;
                    break;
                }
            }
        }

        const dateLabel = normText(sheet.getCell(targetRow, 1).formattedValue ?? sheet.getCell(targetRow, 1).value) || displayDate;
        const cycleLabel = normText(sheet.getCell(targetRow, 2).formattedValue ?? sheet.getCell(targetRow, 2).value);
        const todayShareList = normText(sheet.getCell(targetRow, 3).formattedValue ?? sheet.getCell(targetRow, 3).value);
        const teamAvgRate = normText(sheet.getCell(targetRow, 4).formattedValue ?? sheet.getCell(targetRow, 4).value);
        const limitNotes = normText(sheet.getCell(targetRow, 5).formattedValue ?? sheet.getCell(targetRow, 5).value);
        const tomorrowShareList = normText(sheet.getCell(targetRow, 6).formattedValue ?? sheet.getCell(targetRow, 6).value);

        const sheetUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit?gid=${sheet.sheetId}#gid=${sheet.sheetId}`;

        return {
            tabTitle: sheet.title,
            dateLabel,
            cycleLabel,
            todayShareList,
            teamAvgRate,
            limitNotes,
            tomorrowShareList,
            sheetUrl
        };
    }

    return {
        readTodayLeadShare,
        buildLeadShareMessage
    };
}
