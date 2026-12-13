import { runGatedWrite } from '../../packages/shared/sheet-write-gate.js';
import { getDocById } from './sheetManager.js';
import pool from '../../packages/database/index.js';
import { computeRowsHash, createSheetSyncState } from './sheet-sync-state.js';
import { isExcludedSheetEmployee } from '../../packages/shared/excluded-employees.js';
import moment from 'moment';


const HEADERS = ['STT', 'Họ và tên', 'Nhóm / Chi nhánh', 'Chức vụ', 'Ngày', 'Giờ Check-in', 'Trạng thái', 'Ghi chú Admin', 'Tổng Tiền Phạt', 'Lý do Phạt', 'Giờ Check-out'];

const syncState = createSheetSyncState({ pool });

// Gộp các lần gọi trùng nhau.
//
// syncAllTimekeepSheets() được gọi từ 8 chỗ (check-in, admin sửa giờ, thêm
// check-in tay...). Mỗi lượt lại ghi lại sheet của TOÀN BỘ nhân sự, nên vài
// người check-in liền nhau là vượt hạn mức 60 lệnh ghi/phút của Google và
// nhận lỗi 429.
//
// Vì mỗi lượt đều ghi lại toàn bộ nên chạy một lượt là đủ cho mọi thay đổi
// đang chờ. Ở đây: đang chạy thì các lời gọi mới dùng chung lượt đó và chỉ
// đặt lịch chạy thêm đúng MỘT lượt nữa để bắt dữ liệu mới nhất.
let inFlightSync = null;
let rerunRequested = false;

export async function syncAllTimekeepSheets() {
    if (inFlightSync) {
        rerunRequested = true;
        return inFlightSync;
    }

    inFlightSync = (async () => {
        try {
            let result = await runTimekeepSync();
            while (rerunRequested) {
                rerunRequested = false;
                result = await runTimekeepSync();
            }
            return result;
        } finally {
            inFlightSync = null;
            rerunRequested = false;
        }
    })();

    return inFlightSync;
}

async function runTimekeepSync() {
    let failures = 0;
    const spreadsheetId = process.env.TIMEKEEP_SPREADSHEET_ID;
    const todayStr = moment().utcOffset(7).format('YYYY-MM-DD');

    // 1. Đồng bộ Sheet Tổng hệ thống (nếu có cấu hình trong .env)
    if (spreadsheetId && spreadsheetId !== 'SPREADSHEET_ID_CHUA_CAI_DAT') {
        try {
            const doc = await getDocById(spreadsheetId);
            if (doc) {
                await doc.loadInfo();
                await syncMasterSheet(doc, todayStr);
                failures += await syncIndividualSheets(doc, todayStr);
                console.log('[SHEET SYNC] Đồng bộ Master Sheet thành công!');
            }
        } catch (e) {
            failures++; console.error('[SHEET SYNC Master Err]:', e.message);
        }
    }

    // 2. Đồng bộ các Google Sheet riêng của từng nhóm (cấu hình qua kpi_sheet_id trên Web Admin)
    try {
        const customGroups = await pool.query(
            `SELECT DISTINCT telegram_group_id, group_name, kpi_sheet_id
             FROM telegram_groups
             WHERE (bot_role = 'timekeep' OR bot_role IS NULL)
               AND is_deleted = false
               AND kpi_sheet_id IS NOT NULL
               AND kpi_sheet_id != ''
               AND kpi_sheet_id != $1`,
            [spreadsheetId || '']
        );

        for (const g of customGroups.rows) {
            try {
                const groupDoc = await getDocById(g.kpi_sheet_id);
                if (!groupDoc) continue;
                await groupDoc.loadInfo();
                await syncMasterSheet(groupDoc, todayStr, g.telegram_group_id);
                failures += await syncIndividualSheets(groupDoc, todayStr, g.telegram_group_id);
                console.log(`[SHEET SYNC] Đã đồng bộ Google Sheet riêng cho nhóm ${g.group_name} (${g.kpi_sheet_id})`);
            } catch (err) {
                failures++; console.error(`[SHEET SYNC Group Err - ${g.group_name}]:`, err.message);
            }
        }
    } catch (err) {
        failures++; console.error('[SHEET SYNC Custom Groups Query Err]:', err.message);
    }

    if (failures) return { success: false, message: 'Chưa đồng bộ đủ bảng chấm công' };
    return { success: true, message: 'Đã hoàn tất đồng bộ Google Sheets' };
}

// Ghi một lần vào các dòng thay đổi. Chỉ quản lý A:K của các tab chấm công có sẵn.
export async function writeAttendanceRows(doc, sheet, rows) {
    const before = await sheet.getCellsInRange('A1:K', { valueRenderOption: 'FORMULA' }) || [];
    const header = before[0] || [];
    if (HEADERS.slice(0, 10).some((h,i) => header[i] !== h) ||
        (header[10] && header[10] !== HEADERS[10]) ||
        (!header[10] && before.some(row => row[10])) ||
        before.some(row => row.some(v => typeof v === 'string' && v.startsWith('=')))) {
        throw Error('Không ghi đè bảng có tiêu đề khác hoặc công thức trong A:K');
    }
    const next = [HEADERS, ...rows.map(r => HEADERS.map(h => r[h] ?? ''))];
    if (next.length === 1 && before.length > 1) throw Error('Tạm ngừng ghi bảng chấm công rỗng');
    if (next.length > sheet.rowCount) await sheet.resize({ rowCount: next.length + 200, columnCount: sheet.columnCount });
    const data = [];
    let block;
    for (let i = 0; i < Math.max(before.length, next.length); i++) {
        const values = next[i] || HEADERS.map(() => '');
        if (values.every((v,c) => String(v) === String(before[i]?.[c] ?? ''))) {
            block = null;
            continue;
        }
        if (!block) {
            block = { range: "'" + sheet.title.replaceAll("'", "''") + "'!A" + (i+1), values: [] };
            data.push(block);
        }
        block.values.push(values);
    }
    if (data.length) await runGatedWrite(() => doc.sheetsApi.post('values:batchUpdate', {
        json: { valueInputOption: 'RAW', data }
    }).then(res => res.json()));
}

function parseAttendanceRow(shift_type, check_in_time, checkin_status, attendanceResult) {
    if (shift_type === 'OFF') {
        return {
            checkinTimeStr: '—',
            statusStr: '🌴 Nghỉ (OFF)'
        };
    }

    if (attendanceResult === 'ABSENT') {
        return {
            checkinTimeStr: 'Chưa check-in',
            statusStr: '🚫 Không check-in / Tự ý nghỉ'
        };
    }

    // LATE: đã check-in sau giờ vào ca. LATE_NOTIFIED: quá giờ nhưng vẫn chưa
    // check-in. Cả hai đều phải hiện là đi muộn trên Sheet thay vì bị rơi về
    // "Đã Check-in" hoặc "Quên check-in".
    if (['LATE', 'LATE_NOTIFIED'].includes(attendanceResult)) {
        let checkinTimeStr = 'Chưa check-in';
        if (check_in_time) {
            const d = new Date(check_in_time);
            const pad = (n) => String(n).padStart(2, '0');
            checkinTimeStr = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
        }
        return {
            checkinTimeStr,
            statusStr: '⏰ Đi muộn'
        };
    }

    if (check_in_time) {
        const d = new Date(check_in_time);
        const pad = (n) => String(n).padStart(2, '0');
        const timeVal = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
        return {
            checkinTimeStr: timeVal,
            statusStr: '✅ Đã Check-in'
        };
    }

    if (!shift_type) {
        return {
            checkinTimeStr: '—',
            statusStr: 'Không đăng ký lịch'
        };
    }

    return {
        checkinTimeStr: 'Chưa check-in',
        statusStr: '❌ Quên check-in'
    };
}

// 1. Đồng bộ Sheet Tổng Hợp (Hỗ trợ lọc theo từng nhóm nếu có targetGroupId)
async function syncMasterSheet(doc, todayStr, targetGroupId = null) {
    const query = `
        SELECT 
            e.full_name,
            e.role,
            e.need_report,
            e.is_exempt_checkin,
            g.group_name,
            d.date::date::text AS date,
            s.shift_type,
            s.updated_by,
            c.check_in_time, c.checkout_time,
            c.status AS checkin_status,
            c.admin_note,
            ds.result AS attendance_result,
            COALESCE(SUM(p.amount), 0) AS total_penalty,
            STRING_AGG(p.reason, ' | ') AS penalty_reasons
        FROM employees e
        LEFT JOIN telegram_groups g ON e.telegram_group_id = g.telegram_group_id
        CROSS JOIN generate_series('2026-07-23'::date, $1::date, '1 day'::interval) d(date)
        LEFT JOIN tk_schedules s ON e.id = s.user_id AND s.date = d.date::date
        LEFT JOIN tk_check_ins c ON e.id = c.user_id AND c.date = d.date::date
        LEFT JOIN tk_penalties p ON e.id = p.user_id AND p.date = d.date::date
        LEFT JOIN tk_attendance_daily_status ds
          ON ds.group_id = e.group_id AND ds.user_id = e.id AND ds.date = d.date::date
        LEFT JOIN employee_group_memberships gm
          ON gm.employee_id = e.id AND gm.telegram_group_id = e.telegram_group_id
        WHERE e.is_active = true 
          AND e.full_name NOT LIKE '/%' 
          AND LOWER(TRIM(e.full_name)) NOT IN ('boss', 'longg', 'test', 'tester', 'boss hỗ trợ', 'boss ho tro', 'bot test')
          AND (g.bot_role = 'timekeep' OR g.bot_role IS NULL)
          AND ($2::text IS NULL OR g.telegram_group_id = $2::text)
          AND d.date >= COALESCE(e.created_at::date, '2026-07-22'::date)
          AND (
              COALESCE(gm.status, 'ACTIVE') <> 'PAUSED'
              OR d.date::date < COALESCE(gm.paused_at::date, CURRENT_DATE)
          )
        GROUP BY e.id, e.full_name, e.role, e.need_report, e.is_exempt_checkin, g.group_name, d.date, s.shift_type, s.updated_by, c.check_in_time, c.checkout_time, c.status, c.admin_note, ds.result
        ORDER BY d.date::date ASC, g.group_name ASC, e.full_name ASC
    `;
    const res = await pool.query(query, [todayStr, targetGroupId]);

    let sheetMaster = doc.sheetsByTitle['Tổng Hợp Chấm Công'] || doc.sheetsByTitle['Lịch Tổng'];
    if (!sheetMaster) throw Error('Thiếu tab tổng hợp chấm công');

    const masterRows = res.rows.reduce((acc, r) => {
        // Lọc nhân sự loại trừ khỏi sheet
        if (isExcludedSheetEmployee(r.full_name)) {
            return acc;
        }

        // Lọc người được miễn điểm danh (chỉ in lên sheet khi có check_in_time)
        if (r.is_exempt_checkin === true && !r.check_in_time && !r.checkout_time) {
            return acc;
        }


        const { checkinTimeStr, statusStr } = parseAttendanceRow(
            r.shift_type,
            r.check_in_time,
            r.checkin_status,
            r.attendance_result
        );
        let note = r.admin_note || (r.updated_by ? `Đổi bởi ${r.updated_by}` : '');

        acc.push({
            'STT': acc.length + 1,
            'Họ và tên': r.full_name || '',
            'Nhóm / Chi nhánh': r.group_name || 'Chưa xếp nhóm',
            'Chức vụ': r.role || '',
            'Ngày': r.date || '',
            'Giờ Check-in': checkinTimeStr,
            'Giờ Check-out': r.checkout_time ? moment(r.checkout_time).utcOffset(7).format('HH:mm:ss') : '',
            'Trạng thái': statusStr,
            'Ghi chú Admin': note,
            'Tổng Tiền Phạt': r.total_penalty > 0 ? r.total_penalty : '',
            'Lý do Phạt': r.penalty_reasons || ''
        });

        return acc;
    }, []);

    // Chỉ ghi khi nội dung thực sự thay đổi — tránh tốn lệnh ghi (quota Google)
    // cho những lượt sync không có dữ liệu mới.
    const masterKey = `${doc.spreadsheetId}:master:${targetGroupId || 'all'}`;
    const masterHash = computeRowsHash(masterRows);
    if (!(await syncState.hasSameContent(masterKey, masterHash))) {
        await writeAttendanceRows(doc, sheetMaster, masterRows);
        await syncState.saveContent(masterKey, masterHash);
    }
}

// 2. Đồng bộ các Sheet cá nhân từng người (Chỉ thuộc các nhóm Chấm công - bot_role = 'timekeep')
async function syncIndividualSheets(doc, todayStr, targetGroupId = null) {
    const empQuery = `
        SELECT e.id, e.full_name, e.role, e.need_report, e.is_exempt_checkin, g.group_name
        FROM employees e
        LEFT JOIN telegram_groups g ON e.telegram_group_id = g.telegram_group_id
        WHERE e.is_active = true 
          AND e.full_name IS NOT NULL 
          AND e.full_name != '' 
          AND e.full_name NOT LIKE '/%' 
          AND LOWER(TRIM(e.full_name)) NOT IN ('boss', 'longg', 'test', 'tester', 'boss hỗ trợ', 'boss ho tro', 'bot test')
          AND (g.bot_role = 'timekeep' OR g.bot_role IS NULL)
          AND ($1::text IS NULL OR g.telegram_group_id = $1::text)
        ORDER BY g.group_name ASC, e.full_name ASC
    `;
    const empRes = await pool.query(empQuery, [targetGroupId]);

    let incomplete = 0;
    const seen = new Set();
    const ambiguous = new Set();
    for (const emp of empRes.rows) {
        const name = emp.full_name.replace(/[\/*?:\[\]]/g, '').trim().substring(0,80).toLowerCase();
        if (seen.has(name)) ambiguous.add(name);
        seen.add(name);
    }
    for (const emp of empRes.rows) {
        if (isExcludedSheetEmployee(emp.full_name)) continue;

        let cleanName = emp.full_name.replace(/[\/*?:\[\]]/g, '').trim().substring(0, 80);
        if (!cleanName) continue;


        try {
            // Check case-insensitive to avoid Google API 400 error
            let sheetEmp = Object.values(doc.sheetsByTitle).find(s => s.title.toLowerCase() === cleanName.toLowerCase());
            if (!sheetEmp || ambiguous.has(cleanName.toLowerCase())) {
                incomplete++;
                continue;
            }

            const detailQuery = `
                SELECT 
                    d.date::date::text AS date,
                    s.shift_type, 
                    s.updated_by,
                    c.check_in_time, c.checkout_time, 
                    c.status AS checkin_status, 
                    c.admin_note,
                    ds.result AS attendance_result,
                    COALESCE(SUM(p.amount), 0) AS total_penalty,
                    STRING_AGG(p.reason, ' | ') AS penalty_reasons
                FROM employees e
                CROSS JOIN generate_series('2026-07-23'::date, $2::date, '1 day'::interval) d(date)
                LEFT JOIN tk_schedules s ON e.id = s.user_id AND s.date = d.date::date
                LEFT JOIN tk_check_ins c ON e.id = c.user_id AND c.date = d.date::date
                LEFT JOIN tk_penalties p ON e.id = p.user_id AND p.date = d.date::date
                LEFT JOIN tk_attendance_daily_status ds
                  ON ds.group_id = e.group_id AND ds.user_id = e.id AND ds.date = d.date::date
                LEFT JOIN employee_group_memberships gm
                  ON gm.employee_id = e.id AND gm.telegram_group_id = e.telegram_group_id
                WHERE e.id = $1
                  AND d.date >= COALESCE(e.created_at::date, '2026-07-22'::date)
                  AND (
                      COALESCE(gm.status, 'ACTIVE') <> 'PAUSED'
                      OR d.date::date < COALESCE(gm.paused_at::date, CURRENT_DATE)
                  )
                GROUP BY d.date, s.shift_type, s.updated_by, c.check_in_time, c.checkout_time, c.status, c.admin_note, ds.result
                ORDER BY d.date::date ASC
            `;
            const detailRes = await pool.query(detailQuery, [emp.id, todayStr]);

            const empRows = detailRes.rows.reduce((acc, r) => {
                // Lọc người được miễn điểm danh (chỉ in lên sheet khi có check_in_time)
                if (emp.is_exempt_checkin === true && !r.check_in_time && !r.checkout_time) {
                    return acc;
                }

                const { checkinTimeStr, statusStr } = parseAttendanceRow(
                    r.shift_type,
                    r.check_in_time,
                    r.checkin_status,
                    r.attendance_result
                );
                let note = r.admin_note || (r.updated_by ? `Đổi bởi ${r.updated_by}` : '');

                acc.push({
                    'STT': acc.length + 1,
                    'Họ và tên': emp.full_name || '',
                    'Nhóm / Chi nhánh': emp.group_name || 'Chưa xếp nhóm',
                    'Chức vụ': emp.role || '',
                    'Ngày': r.date || '',
                    'Giờ Check-in': checkinTimeStr,
                    'Giờ Check-out': r.checkout_time ? moment(r.checkout_time).utcOffset(7).format('HH:mm:ss') : '',
                    'Trạng thái': statusStr,
                    'Ghi chú Admin': note,
                    'Tổng Tiền Phạt': r.total_penalty > 0 ? r.total_penalty : '',
                    'Lý do Phạt': r.penalty_reasons || ''
                });

                return acc;
            }, []);

            // Chỉ ghi khi nội dung thay đổi (xem chú thích ở syncMasterSheet).
            const empKey = `${doc.spreadsheetId}:emp:${emp.id}`;
            const empHash = computeRowsHash(empRows);
            if (!(await syncState.hasSameContent(empKey, empHash))) {
                await writeAttendanceRows(doc, sheetEmp, empRows);
                await syncState.saveContent(empKey, empHash);
            }


        } catch (err) {
            incomplete++; console.error('[SHEET SYNC] Lỗi bảng cá nhân', err.code || err.name);
        }
    }
    return incomplete;
}
