import pool from '../packages/database/index.js';
import { createTelesaleRepository } from '../domains/telesale/infrastructure/postgres/telesale-repository.js';
import { getDocById } from '../apps/bot/sheetManager.js';
import { formatFieldValue } from '../domains/telesale/domain/safe-formula-engine.js';
import { isExcludedSheetEmployee } from '../packages/shared/excluded-employees.js';

const GROUP_ID = process.argv[2] || '-5492969929';

const BASE_HEADERS = [
    'Ngày', 'Mốc báo cáo', 'Thời gian nộp', 'Nhân sự', 'Dự án', 'Dịch vụ'
];
const TAIL_HEADERS = ['Đánh giá', 'Chi tiết dịch vụ'];

function displayDate(value) {
    if (!value) return '';
    if (value instanceof Date) {
        return new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Ho_Chi_Minh',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).format(value);
    }
    const raw = String(value || '').slice(0, 10);
    const [year, month, day] = raw.split('-');
    return year && month && day ? `${day}/${month}/${year}` : raw;
}

function displayTime(value) {
    if (!value) return '';
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    const vn = new Date(date.getTime() + 7 * 3600 * 1000);
    return `${String(vn.getUTCHours()).padStart(2, '0')}:${String(vn.getUTCMinutes()).padStart(2, '0')}`;
}

function sanitizeTabTitle(name) {
    const clean = String(name || 'Nhân viên').replace(/[\\/?*:[\]]/g, '_').trim();
    return (clean.replace(/^'+|'+$/g, '').slice(0, 100) || 'Nhân viên');
}

async function ensureSheet(doc, title, headers) {
    let sheet = doc.sheetsByTitle[title];
    if (!sheet) {
        sheet = await doc.addSheet({ title, headerValues: headers });
    } else {
        await sheet.loadHeaderRow();
        if (!sheet.headerValues?.length || !sheet.headerValues.includes('Mốc báo cáo')) {
            await sheet.setHeaderRow(headers);
        }
    }
    return sheet;
}

async function replaceSheetRows(sheet, rows) {
    await sheet.clearRows();
    if (rows.length > 0) {
        await sheet.addRows(rows);
    }
    return { written: rows.length };
}

try {
    const repository = createTelesaleRepository({ pool });
    const settings = await repository.getTelesaleSheetSettings(GROUP_ID);
    const spreadsheetId = settings?.customer_sheet_id || settings?.kpi_sheet_id;
    if (!spreadsheetId) throw new Error(`Nhóm ${GROUP_ID} chưa cấu hình customer_sheet_id/kpi_sheet_id.`);

    const config = await repository.getFormConfig(GROUP_ID);
    const fields = (config?.fields || [])
        .filter(field => !field.is_hidden)
        .sort((a, b) => (a.order_index || 0) - (b.order_index || 0));
    const headers = [...BASE_HEADERS, ...fields.map(field => field.label), ...TAIL_HEADERS];

    const result = await pool.query(
        `SELECT employee_name, TO_CHAR(report_date, 'YYYY-MM-DD') AS report_date, report_slot, project_name, service_name,
                report_values, submitted_at
         FROM telesale_daily_reports
         WHERE telegram_group_id = $1
         ORDER BY report_date ASC, employee_name ASC, report_slot ASC, submitted_at ASC`,
        [GROUP_ID]
    );

    const reportRows = result.rows
        .filter(row => !isExcludedSheetEmployee(row.employee_name))
        .map(row => {
            const values = row.report_values || {};
            const rowData = {
                'Ngày': displayDate(row.report_date),
                'Mốc báo cáo': row.report_slot || '',
                'Thời gian nộp': displayTime(row.submitted_at),
                'Nhân sự': row.employee_name || 'Chưa rõ',
                'Dự án': row.project_name || '',
                'Dịch vụ': row.service_name || '',
                'Đánh giá': 'Đã ghi nhận',
                'Chi tiết dịch vụ': ''
            };

            for (const field of fields) {
                const rawValue = values[field.key] !== undefined && values[field.key] !== null
                    ? values[field.key]
                    : (field.type === 'text' ? '' : 0);
                rowData[field.label] = field.type === 'currency'
                    ? formatFieldValue(rawValue, 'currency')
                    : field.type === 'percentage'
                        ? formatFieldValue(rawValue, 'percentage')
                        : rawValue;
            }
            return rowData;
        });

    const doc = await getDocById(spreadsheetId);
    if (!doc) throw new Error('Không thể kết nối Google Spreadsheet.');
    await doc.loadInfo();

    const master = await ensureSheet(doc, 'TỔNG HỢP', headers);
    const masterResult = await replaceSheetRows(master, reportRows);

    const byEmployee = new Map();
    for (const row of reportRows) {
        const name = row['Nhân sự'];
        if (!byEmployee.has(name)) byEmployee.set(name, []);
        byEmployee.get(name).push(row);
    }

    const employeeResults = [];
    for (const [employeeName, rows] of byEmployee) {
        const sheet = await ensureSheet(doc, sanitizeTabTitle(employeeName), headers);
        const result = await replaceSheetRows(sheet, rows);
        employeeResults.push({ employeeName, ...result });
    }

    console.log(JSON.stringify({
        success: true,
        groupId: GROUP_ID,
        spreadsheetId,
        reportRows: reportRows.length,
        master: masterResult,
        employees: employeeResults,
        url: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`
    }, null, 2));
} finally {
    await pool.end();
}
