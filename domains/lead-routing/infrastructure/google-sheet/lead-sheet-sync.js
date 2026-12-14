/**
 * Đồng bộ 2 chiều Google Sheet lấy số của Team Page <-> Telegram Chia Số Tele.
 *
 * - Tự đọc các dòng mới trên Google Sheet của Team Page (mỗi 1 phút hoặc bấm "Quét ngay").
 * - Tự động nhận diện cột SĐT, Tên KH, Cơ sở, Nguồn Page, Dịch vụ, Ghi chú.
 * - Gọi `leadService.intakeLead` để chống trùng, check khách cũ, chia xoay vòng Tele ON ca, gửi thẻ Telegram.
 * - Ghi ngược lại `Mã Lead (Bot)`, `Tele phụ trách (Bot)`, `Trạng thái (Bot)` vào đúng dòng Sheet.
 */
import { normalizeBranchCode, normalizePhoneDigits } from '../../domain/lead-rules.js';

const STATUS_VI = {
    NEW: 'Chờ chia Tele',
    ASSIGNED: 'Đã chia (chờ nhận)',
    CLAIMED: 'Tele đã nhận',
    CALLED: 'Đã gọi',
    BOOKED: 'Đã chốt lịch hẹn',
    ARRIVED: 'Khách đã đến cơ sở',
    CONVERTED: 'Đã chốt bill',
    BONG: 'Khách bong',
    NO_ANSWER: 'K nghe máy',
    JUNK: 'Số rác'
};

export function extractSheetId(raw) {
    if (!raw) return '';
    const text = String(raw).trim();
    const match = text.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    return match ? match[1] : text;
}

function normHeader(h) {
    return String(h || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/gi, 'd')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

function findCol(headers, patterns) {
    for (const pat of patterns) {
        const idx = headers.findIndex(h => pat.test(normHeader(h)));
        if (idx >= 0) return headers[idx];
    }
    return null;
}

export function createLeadSheetSync({ getDocById, repository, leadService }) {
    async function pollRuleSheet(rule) {
        const sheetId = extractSheetId(rule?.source_sheet_id);
        if (!sheetId || !getDocById) return { scanned: 0, imported: 0, updated: 0 };

        const doc = await getDocById(sheetId);
        await doc.loadInfo();
        const tabName = String(rule.source_sheet_tab || '').trim();
        const sheet = (tabName && doc.sheetsByTitle[tabName]) || doc.sheetsByIndex[0];
        if (!sheet) return { scanned: 0, imported: 0, updated: 0 };

        await sheet.loadHeaderRow();
        let headers = [...(sheet.headerValues || [])];

        const colPhone = findCol(headers, [/^sdt$/, /so dien thoai/, /dien thoai/, /phone/, /so dt/]);
        if (!colPhone) {
            throw new Error(`Không tìm thấy cột SĐT trong tab "${sheet.title}"`);
        }
        const colName = findCol(headers, [/ho.*ten/, /ten kh/, /khach hang/, /^ten$/, /name/]);
        const colBranch = findCol(headers, [/co so/, /chi nhanh/, /branch/]);
        const colSource = findCol(headers, [/nguon/, /page/, /kenh/, /source/, /ads/]);
        const colService = findCol(headers, [/dich vu/, /nhu cau/, /san pham/, /service/]);
        const colNote = findCol(headers, [/ghi chu/, /note/]);
        const colPageStaff = findCol(headers, [/nv page/, /nhan vien page/, /nguoi lay/, /page staff/, /^page$/]);
        const colDropTime = findCol(headers, [/gio.*tha/, /thoi gian.*tha/, /gio.*khach/, /drop.*time/]);

        const BOT_CODE_COL = 'Mã Lead (Bot)';
        const BOT_TELE_COL = 'Tele phụ trách (Bot)';
        const BOT_STATUS_COL = 'Trạng thái (Bot)';
        const missingBotCols = [BOT_CODE_COL, BOT_TELE_COL, BOT_STATUS_COL].filter(c => !headers.includes(c));
        if (missingBotCols.length > 0) {
            const nextHeaders = [...headers, ...missingBotCols];
            if (nextHeaders.length > sheet.columnCount) {
                await sheet.resize({ rowCount: sheet.rowCount, columnCount: nextHeaders.length });
            }
            await sheet.setHeaderRow(nextHeaders);
            headers = nextHeaders;
        }

        const rows = await sheet.getRows();
        const recentLeads = await repository.listRecentLeads({ limit: 200 });
        const leadByCode = new Map(recentLeads.map(l => [l.lead_code, l]));

        let imported = 0;
        let updated = 0;

        for (const row of rows) {
            const rawPhone = row.get(colPhone);
            const digits = normalizePhoneDigits(rawPhone);
            if (digits.length < 8 || digits.length > 12) continue;

            const existingCode = String(row.get(BOT_CODE_COL) || '').trim();
            if (existingCode) {
                // Ghi ngược trạng thái mới nhất từ Telegram/DB về Sheet nếu thay đổi
                const lead = leadByCode.get(existingCode);
                if (lead) {
                    const nextTele = lead.assigned_tele_name || '';
                    const nextStatus = STATUS_VI[lead.status] || lead.status;
                    if (String(row.get(BOT_TELE_COL) || '') !== nextTele || String(row.get(BOT_STATUS_COL) || '') !== nextStatus) {
                        row.set(BOT_TELE_COL, nextTele);
                        row.set(BOT_STATUS_COL, nextStatus);
                        await row.save();
                        updated += 1;
                    }
                }
                continue;
            }

            const rawName = colName ? String(row.get(colName) || '').trim() : '';
            const sourcePage = (colSource && String(row.get(colSource) || '').trim()) || `Sheet ${sheet.title}`;
            const serviceInterest = (colService && String(row.get(colService) || '').trim()) || '';
            const rawNote = (colNote && String(row.get(colNote) || '').trim()) || '';
            const pageStaffName = (colPageStaff && String(row.get(colPageStaff) || '').trim()) || 'Google Sheet';

            // Chống quét nhầm dòng Page đang gõ dở (nếu Sheet có cột Tên hoặc Dịch vụ thì chờ điền ít nhất 1 trong 2)
            if ((colName || colService) && !rawName && !serviceInterest) continue;

            // Kiểm tra Rule 3 phút của Team Page nếu có cột Giờ khách thả số (VD: "13:05")
            let pageSlaFlag = '';
            if (colDropTime && row.get(colDropTime)) {
                const m = String(row.get(colDropTime)).trim().match(/^(\d{1,2}):(\d{2})/);
                if (m) {
                    const nowVN = new Date(Date.now() + 7 * 3600000);
                    const dropMin = Number(m[1]) * 60 + Number(m[2]);
                    const nowMin = nowVN.getUTCHours() * 60 + nowVN.getUTCMinutes();
                    const diffMin = nowMin - dropMin;
                    if (diffMin > 5 && diffMin < 180) {
                        pageSlaFlag = `⚠️ Page chậm SLA (${diffMin}p > 5p)`;
                    }
                }
            }

            const rowBranch = colBranch && row.get(colBranch)
                ? normalizeBranchCode(row.get(colBranch))
                : rule.branch_code;
            const customerName = rawName || `Khách ${digits.slice(-5)}`;
            const notes = [pageSlaFlag, rawNote].filter(Boolean).join(' · ');

            const res = await leadService.intakeLead({
                phone: digits,
                customerName,
                branchCode: rowBranch,
                sourcePage,
                serviceInterest,
                notes,
                createdByName: pageStaffName
            });

            if (res.ok && res.lead) {
                row.set(BOT_CODE_COL, res.lead.lead_code);
                row.set(BOT_TELE_COL, res.lead.assigned_tele_name || 'Chờ gán');
                row.set(BOT_STATUS_COL, STATUS_VI[res.lead.status] || res.lead.status);
                await row.save();
                imported += 1;
            } else if (res.code === 'DUPLICATE_ACTIVE_LEAD' && res.existing) {
                row.set(BOT_CODE_COL, res.existing.lead_code);
                row.set(BOT_TELE_COL, res.existing.assigned_tele_name || '');
                row.set(BOT_STATUS_COL, `Trùng (${STATUS_VI[res.existing.status] || res.existing.status})`);
                await row.save();
                updated += 1;
            }
        }

        return { scanned: rows.length, imported, updated, sheetTitle: sheet.title };
    }

    async function pollAllConfiguredSheets() {
        const rules = await repository.listRules();
        const seen = new Set();
        const summary = [];
        for (const rule of rules) {
            if (!rule.enabled || !rule.source_sheet_id) continue;
            const key = `${extractSheetId(rule.source_sheet_id)}::${rule.source_sheet_tab || ''}`;
            if (seen.has(key)) continue;
            seen.add(key);
            try {
                const res = await pollRuleSheet(rule);
                summary.push({ branch: rule.branch_code, ok: true, ...res });
            } catch (err) {
                console.error(`[LeadSheetSync] Lỗi quét sheet cơ sở ${rule.branch_code}:`, err?.message || err);
                summary.push({ branch: rule.branch_code, ok: false, error: err?.message || String(err) });
            }
        }
        return summary;
    }

    return { pollRuleSheet, pollAllConfiguredSheets };
}
