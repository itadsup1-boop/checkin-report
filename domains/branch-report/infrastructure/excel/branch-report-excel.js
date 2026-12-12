/**
 * Sinh file Excel mẫu (.xlsx) và đọc/kiểm tra dữ liệu quá khứ Báo Cáo Cơ Sở.
 */

import ExcelJS from 'exceljs';
import {
    slugifyFieldKey,
    validateAndComputeReport
} from '../../domain/branch-report-rules.js';

const INPUT_SHEET_NAME = 'NHẬP BÁO CÁO QUÁ KHỨ';
const STAFF_SHEET_NAME = 'DANH SÁCH NHÂN SỰ';

function normalizeHeader(text) {
    return String(text || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

function normalizeName(text) {
    return String(text || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

function cellToPrimitive(value) {
    if (value === null || value === undefined) return '';
    if (value instanceof Date) return value;
    if (typeof value === 'object') {
        if (value.result !== undefined && value.result !== null) return value.result;
        if (Array.isArray(value.richText)) return value.richText.map(p => p.text || '').join('');
        if (value.text !== undefined) return value.text;
    }
    return value;
}

export function parseReportDateCell(raw) {
    const val = cellToPrimitive(raw);
    if (val === '' || val === null || val === undefined) {
        return { ok: false, error: 'Thiếu ngày báo cáo' };
    }

    if (val instanceof Date && !Number.isNaN(val.getTime())) {
        // ExcelJS trả Date theo UTC cho ô date thuần
        const yyyy = val.getUTCFullYear();
        const mm = String(val.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(val.getUTCDate()).padStart(2, '0');
        return { ok: true, isoDate: `${yyyy}-${mm}-${dd}` };
    }

    const str = String(val).trim();
    if (!str) return { ok: false, error: 'Thiếu ngày báo cáo' };

    // YYYY-MM-DD hoặc YYYY/MM/DD
    let m = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    if (m) {
        const yyyy = Number(m[1]);
        const mm = Number(m[2]);
        const dd = Number(m[3]);
        return validateCalendarDate(yyyy, mm, dd);
    }

    // DD/MM/YYYY hoặc DD-MM-YYYY
    m = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (m) {
        const dd = Number(m[1]);
        const mm = Number(m[2]);
        const yyyy = Number(m[3]);
        return validateCalendarDate(yyyy, mm, dd);
    }

    return { ok: false, error: `Sai định dạng ngày "${str}" (dùng DD/MM/YYYY, VD: 01/12/2026)` };
}

function validateCalendarDate(yyyy, mm, dd) {
    if (yyyy < 2020 || yyyy > 2100 || mm < 1 || mm > 12 || dd < 1 || dd > 31) {
        return { ok: false, error: `Ngày không hợp lệ (${dd}/${mm}/${yyyy})` };
    }
    const probe = new Date(Date.UTC(yyyy, mm - 1, dd));
    if (
        probe.getUTCFullYear() !== yyyy
        || probe.getUTCMonth() !== mm - 1
        || probe.getUTCDate() !== dd
    ) {
        return { ok: false, error: `Ngày không tồn tại trên lịch (${dd}/${mm}/${yyyy})` };
    }
    return {
        ok: true,
        isoDate: `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`
    };
}

/**
 * Tạo file Excel mẫu (.xlsx) theo cấu hình trường hiện tại của nhóm cơ sở.
 */
export async function buildHistoricalTemplateWorkbook({ groupName = 'Cơ sở', config, members = [] }) {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'TelegramReport Admin';
    workbook.created = new Date();

    const activeFields = (config?.staff_fields || []).filter(f => f.visible !== false);

    // Sheet 1: NHẬP BÁO CÁO QUÁ KHỨ
    const ws = workbook.addWorksheet(INPUT_SHEET_NAME, {
        views: [{ state: 'frozen', ySplit: 1 }]
    });

    const headers = [
        'Ngày (DD/MM/YYYY)',
        'Tên nhân viên',
        'Telegram ID (tùy chọn)',
        'Vị trí',
        ...activeFields.map(f => f.label)
    ];

    const headerRow = ws.addRow(headers);
    headerRow.height = 28;
    headerRow.eachCell((cell) => {
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        cell.border = {
            top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
            bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
            left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
            right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
        };
    });

    // Dòng ví dụ mẫu (hệ thống tự bỏ qua khi đọc)
    const sampleMember = members[0];
    const exampleValues = [
        'VD: 01/12/2026',
        sampleMember?.full_name ? `${sampleMember.full_name} (Dòng ví dụ - hệ thống tự bỏ qua)` : 'Nguyễn Văn A (Dòng ví dụ - hệ thống tự bỏ qua)',
        sampleMember?.telegram_id ? String(sampleMember.telegram_id).split(',')[0].trim() : '',
        sampleMember?.position || sampleMember?.role || 'Nhân viên',
        ...activeFields.map(f => {
            if (f.type === 'integer') return 2;
            if (f.type === 'currency') return 5000000;
            if (f.type === 'select') return (f.options || [])[0] || '';
            return '';
        })
    ];
    const sampleRow = ws.addRow(exampleValues);
    sampleRow.eachCell((cell) => {
        cell.font = { italic: true, color: { argb: 'FF64748B' }, size: 10 };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    });

    ws.columns.forEach((col, idx) => {
        if (idx === 0) col.width = 20;
        else if (idx === 1) col.width = 28;
        else if (idx === 2) col.width = 22;
        else if (idx === 3) col.width = 18;
        else col.width = 20;
    });

    // Sheet 2: DANH SÁCH NHÂN SỰ & HƯỚNG DẪN
    const wsStaff = workbook.addWorksheet(STAFF_SHEET_NAME, {
        views: [{ state: 'frozen', ySplit: 5 }]
    });

    wsStaff.addRow([`HƯỚNG DẪN NHẬP BÁO CÁO QUÁ KHỨ — ${groupName}`]).font = { bold: true, size: 13, color: { argb: 'FF1E3A8A' } };
    wsStaff.addRow(['1. Điền dữ liệu vào sheet "NHẬP BÁO CÁO QUÁ KHỨ" từ dòng số 3 trở đi (dòng số 2 có chữ "Dòng ví dụ" sẽ tự bỏ qua).']);
    wsStaff.addRow(['2. Copy đúng "Họ và tên" hoặc "Telegram ID" bên dưới để dữ liệu quá khứ ghép chuẩn với báo cáo realtime của nhân viên.']);
    wsStaff.addRow(['3. Định dạng ngày: DD/MM/YYYY (VD: 01/12/2026). Không nhập số âm hoặc chữ vào các cột số/tiền.']);

    const staffHeader = wsStaff.addRow(['Họ và tên', 'Telegram ID', 'Vị trí / Chức vụ']);
    staffHeader.height = 24;
    staffHeader.eachCell((cell) => {
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
    });

    for (const m of members) {
        const tgId = String(m.telegram_id || '').split(',')[0].trim();
        wsStaff.addRow([m.full_name || '', tgId, m.position || m.role || '']);
    }

    wsStaff.getColumn(1).width = 30;
    wsStaff.getColumn(2).width = 22;
    wsStaff.getColumn(3).width = 24;

    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer);
}

/**
 * Đọc file Excel upload, chuẩn hóa và kiểm tra từng dòng (KHÔNG ghi DB).
 */
export async function parseAndValidateImportBuffer({
    buffer,
    config,
    members = [],
    existingReports = [],
    todayDateVN
}) {
    const workbook = new ExcelJS.Workbook();
    try {
        await workbook.xlsx.load(buffer);
    } catch (err) {
        return {
            ok: false,
            fileError: 'File không đúng định dạng Excel (.xlsx) hoặc bị hỏng. Vui lòng dùng đúng form mẫu tải từ hệ thống.'
        };
    }

    const ws = workbook.getWorksheet(INPUT_SHEET_NAME) || workbook.worksheets[0];
    if (!ws || ws.rowCount < 1) {
        return {
            ok: false,
            fileError: 'File Excel trống, không có dữ liệu.'
        };
    }

    const activeFields = (config?.staff_fields || []).filter(f => f.visible !== false);

    // Đọc hàng tiêu đề (row 1)
    const headerRow = ws.getRow(1);
    const colIndexByRole = {
        date: -1,
        staffName: -1,
        telegramId: -1,
        position: -1
    };
    const fieldColByKey = new Map();

    headerRow.eachCell((cell, colNumber) => {
        const h = normalizeHeader(cellToPrimitive(cell.value));
        if (!h) return;
        if (colIndexByRole.date === -1 && (h.startsWith('ngay') || h === 'date' || h === 'report_date')) {
            colIndexByRole.date = colNumber;
            return;
        }
        if (colIndexByRole.staffName === -1 && (h.includes('ten nhan vien') || h === 'nhan vien' || h === 'ho va ten' || h === 'staff_name')) {
            colIndexByRole.staffName = colNumber;
            return;
        }
        if (colIndexByRole.telegramId === -1 && (h.includes('telegram') || h === 'tg_id' || h === 'telegram_id')) {
            colIndexByRole.telegramId = colNumber;
            return;
        }
        if (colIndexByRole.position === -1 && (h === 'vi tri' || h.includes('chuc vu') || h === 'position')) {
            colIndexByRole.position = colNumber;
            return;
        }

        for (const field of activeFields) {
            if (fieldColByKey.has(field.key)) continue;
            if (h === normalizeHeader(field.label) || h === normalizeHeader(field.key)) {
                fieldColByKey.set(field.key, colNumber);
                break;
            }
        }
    });

    if (colIndexByRole.date === -1 || colIndexByRole.staffName === -1) {
        return {
            ok: false,
            fileError: 'Thiếu cột bắt buộc "Ngày (DD/MM/YYYY)" hoặc "Tên nhân viên" ở dòng tiêu đề. Vui lòng tải lại form mẫu mới nhất.'
        };
    }

    const missingFieldLabels = activeFields
        .filter(f => f.required !== false && !fieldColByKey.has(f.key))
        .map(f => f.label);
    if (missingFieldLabels.length > 0) {
        return {
            ok: false,
            fileError: `File thiếu các cột bắt buộc theo cấu hình form hiện tại: ${missingFieldLabels.join(', ')}. Vui lòng tải lại form mẫu mới nhất.`
        };
    }

    // Index danh sách nhân sự để đối chiếu Telegram ID / tên
    const memberByTg = new Map();
    const memberByName = new Map();
    for (const m of members) {
        const tokens = String(m.telegram_id || '').replace(/\s+/g, '').split(',').filter(Boolean);
        for (const t of tokens) {
            memberByTg.set(t, { ...m, primaryTgId: tokens[0] });
        }
        const nName = normalizeName(m.full_name);
        if (nName && !memberByName.has(nName)) {
            memberByName.set(nName, { ...m, primaryTgId: tokens[0] || '' });
        }
    }

    // Index báo cáo đã tồn tại trong DB theo (telegram_id::report_date)
    const existingMap = new Map();
    for (const r of existingReports) {
        const d = String(r.report_date || '').slice(0, 10);
        existingMap.set(`${String(r.telegram_id)}::${d}`, r);
    }

    const seenInFile = new Set();
    const parsedRows = [];

    for (let rIdx = 2; rIdx <= ws.rowCount; rIdx++) {
        const row = ws.getRow(rIdx);
        const rawDate = cellToPrimitive(row.getCell(colIndexByRole.date).value);
        const rawName = String(cellToPrimitive(row.getCell(colIndexByRole.staffName).value) ?? '').trim();
        const rawTgId = colIndexByRole.telegramId !== -1
            ? String(cellToPrimitive(row.getCell(colIndexByRole.telegramId).value) ?? '').trim()
            : '';
        const rawPos = colIndexByRole.position !== -1
            ? String(cellToPrimitive(row.getCell(colIndexByRole.position).value) ?? '').trim()
            : '';

        const rawValues = {};
        let hasAnyFieldValue = false;
        for (const field of activeFields) {
            const cIdx = fieldColByKey.get(field.key);
            const v = cIdx ? cellToPrimitive(row.getCell(cIdx).value) : '';
            rawValues[field.key] = v;
            if (v !== '' && v !== null && v !== undefined) hasAnyFieldValue = true;
        }

        // Bỏ qua dòng trống hoàn toàn
        if (rawDate === '' && !rawName && !rawTgId && !hasAnyFieldValue) {
            continue;
        }

        // Bỏ qua dòng ví dụ mẫu
        if (
            String(rawDate).trim().toUpperCase().startsWith('VD:')
            || rawName.toLowerCase().includes('dòng ví dụ')
        ) {
            continue;
        }

        const errors = [];
        const warnings = [];

        // 1. Kiểm tra ngày
        const dateRes = parseReportDateCell(rawDate);
        let isoDate = '';
        if (!dateRes.ok) {
            errors.push(dateRes.error);
        } else {
            isoDate = dateRes.isoDate;
            if (todayDateVN && isoDate > todayDateVN) {
                errors.push(`Ngày ${isoDate} nằm ở tương lai (chỉ được nhập từ hôm nay ${todayDateVN} trở về trước)`);
            }
        }

        // 2. Đối chiếu nhân sự
        let matchedMember = null;
        if (rawTgId && memberByTg.has(rawTgId)) {
            matchedMember = memberByTg.get(rawTgId);
        } else if (rawName && memberByName.has(normalizeName(rawName))) {
            matchedMember = memberByName.get(normalizeName(rawName));
        }

        const resolvedStaffName = rawName || matchedMember?.full_name || '';
        const resolvedTgId = matchedMember?.primaryTgId
            || rawTgId
            || (resolvedStaffName ? `import_${slugifyFieldKey(resolvedStaffName) || rIdx}` : '');
        const resolvedPosition = rawPos || matchedMember?.position || matchedMember?.role || '';

        if (!matchedMember && resolvedStaffName) {
            warnings.push('Tên nhân viên chưa khớp danh sách Telegram trong nhóm (sẽ lưu tách theo tên nhập tay)');
        }

        // 3. Validate số liệu & kiểm tra chéo theo đúng rule domain
        const validation = validateAndComputeReport({
            staffName: resolvedStaffName,
            position: resolvedPosition,
            rawValues,
            staffFields: activeFields,
            crossCheckMode: config?.features?.cross_check_mode || 'OFF',
            ignoreWarnings: true
        });

        errors.push(...validation.errors);
        warnings.push(...validation.warnings);

        // 4. Kiểm tra trùng trong chính file Excel
        if (isoDate && resolvedTgId) {
            const fileKey = `${resolvedTgId}::${isoDate}`;
            if (seenInFile.has(fileKey)) {
                errors.push(`Bị trùng trong file Excel (nhân viên "${resolvedStaffName}" ngày ${isoDate} xuất hiện hơn 1 lần)`);
            } else {
                seenInFile.add(fileKey);
            }
        }

        // 5. Kiểm tra trùng với dữ liệu realtime/đã có trong DB
        let conflict = null;
        if (isoDate && resolvedTgId) {
            const existing = existingMap.get(`${resolvedTgId}::${isoDate}`);
            if (existing) {
                conflict = {
                    existingId: existing.id,
                    existingSource: existing.source || 'MINIAPP',
                    existingTotalDs: Number(existing.computed_values?.tong_ds || 0),
                    existingTotalDon: Number(existing.computed_values?.tong_don || 0)
                };
                warnings.push(
                    `Đã có báo cáo (${conflict.existingSource === 'IMPORT' ? 'Nhập Excel' : 'Realtime Telegram'}, Tổng DS ${conflict.existingTotalDs.toLocaleString('vi-VN')}đ) — mặc định sẽ bỏ qua để giữ dữ liệu hiện có`
                );
            }
        }

        let status = 'VALID';
        if (errors.length > 0) status = 'ERROR';
        else if (conflict) status = 'CONFLICT';
        else if (warnings.length > 0) status = 'WARNING';

        parsedRows.push({
            rowNumber: rIdx,
            status,
            reportDate: isoDate,
            employeeId: matchedMember?.id || null,
            telegramId: resolvedTgId,
            staffName: resolvedStaffName,
            position: resolvedPosition,
            matchedTelegram: Boolean(matchedMember),
            formValues: validation.formValues,
            computedValues: validation.computedValues,
            fieldsSnapshot: validation.fieldsSnapshot,
            errors,
            warnings,
            conflict
        });
    }

    if (parsedRows.length === 0) {
        return {
            ok: false,
            fileError: 'Không tìm thấy dòng dữ liệu nào để nhập (các dòng trống và dòng ví dụ đã được bỏ qua).'
        };
    }

    const summary = {
        totalRows: parsedRows.length,
        validCount: parsedRows.filter(r => r.status === 'VALID').length,
        warningCount: parsedRows.filter(r => r.status === 'WARNING').length,
        conflictCount: parsedRows.filter(r => r.status === 'CONFLICT').length,
        errorCount: parsedRows.filter(r => r.status === 'ERROR').length
    };

    return {
        ok: true,
        summary,
        rows: parsedRows
    };
}
