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
    sheetUrl,
    updatedAtTime = ''
}) {
    const vnNow = new Date(Date.now() + 7 * 3600 * 1000);
    const timeLabel = updatedAtTime
        || `${String(vnNow.getUTCHours()).padStart(2, '0')}:${String(vnNow.getUTCMinutes()).padStart(2, '0')}`;

    const lines = [
        `📢 <b>THÔNG BÁO CHIA SỐ NGÀY ${escapeHtml(dateLabel || '')}</b>`,
        `🕒 <i>Cập nhật lúc: ${escapeHtml(timeLabel)}${dateLabel ? ` — ${escapeHtml(dateLabel)}` : ''}</i>`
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

    /**
     * Đọc bất kỳ tab Google Sheet nào từ URL (dùng cho chia số, chia ca, lịch trực, thông báo nhóm...).
     */
    async function readGenericSheetNotification({
        sheetUrl,
        displayDate = '',
        title = '',
        mode = 'AUTO_TODAY_ROW'
    }) {
        const parsed = parseGoogleSheetUrl(sheetUrl);
        if (!parsed?.spreadsheetId) {
            throw new Error('Link Google Sheet không hợp lệ. Vui lòng dán link dạng https://docs.google.com/spreadsheets/d/.../edit?gid=...');
        }
        if (!getDocById) {
            throw new Error('Chưa kết nối tài khoản Google Service Account.');
        }

        const doc = await getDocById(parsed.spreadsheetId);
        if (!doc) throw new Error('Không thể kết nối tới file Google Sheet này.');
        await doc.loadInfo();

        const sheet = (parsed.gid !== null && doc.sheetsById[parsed.gid])
            ? doc.sheetsById[parsed.gid]
            : doc.sheetsByIndex[0];

        if (!sheet) {
            throw new Error('Không tìm thấy trang tính (tab) trong file Google Sheet.');
        }

        const maxRows = Math.min(60, sheet.rowCount);
        const maxCols = Math.min(16, sheet.columnCount);
        await sheet.loadCells({
            startRowIndex: 0,
            endRowIndex: maxRows,
            startColumnIndex: 0,
            endColumnIndex: maxCols
        });

        const getRowValues = (r) => {
            const arr = [];
            for (let c = 0; c < maxCols; c++) {
                arr.push(normText(sheet.getCell(r, c).formattedValue ?? sheet.getCell(r, c).value));
            }
            return arr;
        };

        // Tìm dòng tiêu đề (dòng đầu tiên có >= 2 ô khác rỗng)
        let headerRowIdx = -1;
        let headers = [];
        for (let r = 0; r < Math.min(15, maxRows); r++) {
            const vals = getRowValues(r);
            const nonEmpty = vals.filter(Boolean).length;
            if (nonEmpty >= 2) {
                headerRowIdx = r;
                headers = vals;
                break;
            }
        }

        const vnNow = new Date(Date.now() + 7 * 3600 * 1000);
        const timeLabel = `${String(vnNow.getUTCHours()).padStart(2, '0')}:${String(vnNow.getUTCMinutes()).padStart(2, '0')}`;
        const canonicalUrl = `https://docs.google.com/spreadsheets/d/${parsed.spreadsheetId}/edit?gid=${sheet.sheetId}#gid=${sheet.sheetId}`;
        const headerTitle = title || `📢 THÔNG BÁO — ${sheet.title}${displayDate ? ` (${displayDate})` : ''}`;
        const lines = [
            `<b>${escapeHtml(headerTitle)}</b>`,
            `🕒 <i>Cập nhật lúc: ${escapeHtml(timeLabel)}${displayDate ? ` — ${escapeHtml(displayDate)}` : ''}</i>`
        ];

        if (headerRowIdx < 0) {
            lines.push('', '<i>Trang tính chưa có dữ liệu.</i>', '', `📄 <a href="${canonicalUrl}">Xem file Google Sheet</a>`);
            return { tabTitle: sheet.title, message: lines.join('\n'), sheetUrl: canonicalUrl };
        }

        // Tạo các biến thể ngày hôm nay để khớp linh hoạt (07/12/2026, 7/12/2026, 07/12, 7/12)
        const dateVariants = new Set();
        if (displayDate) {
            dateVariants.add(displayDate);
            const p = displayDate.split('/');
            if (p.length === 3) {
                const d = Number(p[0]);
                const m = Number(p[1]);
                const y = p[2];
                dateVariants.add(`${d}/${m}/${y}`);
                dateVariants.add(`${p[0]}/${p[1]}`);
                dateVariants.add(`${d}/${m}`);
            }
        }

        if (mode === 'TABLE_RANGE') {
            lines.push('');
            let count = 0;
            for (let r = headerRowIdx + 1; r < maxRows && count < 25; r++) {
                const vals = getRowValues(r);
                const pairs = [];
                for (let c = 0; c < maxCols; c++) {
                    if (!vals[c]) continue;
                    const h = headers[c];
                    pairs.push(h ? `<b>${escapeHtml(h)}:</b> ${escapeHtml(vals[c])}` : escapeHtml(vals[c]));
                }
                if (pairs.length > 0) {
                    lines.push(`• ${pairs.join(' | ')}`);
                    count++;
                }
            }
            if (count === 0) lines.push('<i>Chưa có dòng dữ liệu nào.</i>');
        } else {
            // AUTO_TODAY_ROW: tìm dòng khớp ngày hôm nay, fallback dòng đầu tiên sau header
            let matchedRowIdx = -1;
            for (let r = headerRowIdx + 1; r < maxRows; r++) {
                const vals = getRowValues(r);
                if (vals.some(v => dateVariants.has(v))) {
                    matchedRowIdx = r;
                    break;
                }
            }
            if (matchedRowIdx < 0) {
                for (let r = headerRowIdx + 1; r < maxRows; r++) {
                    if (getRowValues(r).some(Boolean)) {
                        matchedRowIdx = r;
                        break;
                    }
                }
            }

            if (matchedRowIdx >= 0) {
                const vals = getRowValues(matchedRowIdx);
                lines.push('');
                for (let c = 0; c < maxCols; c++) {
                    if (!vals[c]) continue;
                    const h = headers[c] || `Cột ${c + 1}`;
                    if (vals[c].includes('\n')) {
                        lines.push(`<b>${escapeHtml(h)}:</b>\n${escapeHtml(vals[c])}`);
                    } else {
                        lines.push(`• <b>${escapeHtml(h)}:</b> ${escapeHtml(vals[c])}`);
                    }
                }
            } else {
                lines.push('', '<i>Chưa có dữ liệu cho ngày hôm nay.</i>');
            }
        }

        lines.push('', `📄 <a href="${canonicalUrl}">Xem file Google Sheet (${escapeHtml(sheet.title)})</a>`);
        return {
            tabTitle: sheet.title,
            message: lines.join('\n'),
            sheetUrl: canonicalUrl
        };
    }

    return {
        readTodayLeadShare,
        readGenericSheetNotification,
        buildLeadShareMessage
    };
}

export function parseGoogleSheetUrl(url) {
    const str = String(url || '').trim();
    if (!str) return null;
    const idMatch = str.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    const spreadsheetId = idMatch ? idMatch[1] : (/^[a-zA-Z0-9-_]{20,}$/.test(str) ? str : null);
    if (!spreadsheetId) return null;
    const gidMatch = str.match(/[?&#]gid=(\d+)/);
    const gid = gidMatch ? Number(gidMatch[1]) : null;
    return { spreadsheetId, gid };
}
