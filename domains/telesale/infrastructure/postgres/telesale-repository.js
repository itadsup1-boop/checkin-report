import { DEFAULT_TELESALE_FIELDS, DEFAULT_SCHEDULE_SETTINGS, DEFAULT_FEATURES } from '../../domain/safe-formula-engine.js';
import { normalizeServiceName } from '../../domain/telesale-rules.js';

export function createTelesaleRepository({ pool }) {
    /**
     * Lưu hoặc cập nhật báo cáo trong ngày của một nhân sự (hỗ trợ mốc giờ, dự án, dịch vụ).
     */
    async function upsertDailyReport({
        telegramGroupId,
        employeeId,
        telegramUserId,
        employeeName,
        reportDate,
        reportSlot = 'DAILY',
        projectName = '',
        serviceName = '',
        soNhan,
        soTrungKncVang,
        lichPvMoi,
        lichPvCu,
        lichNgayMai,
        tongToiHnay,
        tongBongHnay,
        tongDsHnay,
        tongLich,
        tongDsThang,
        tyLeKhachToiDs,
        tyLeLich,
        tyLeToi,
        rawPayload = {},
        reportValues = null
    }) {
        const query = `
            INSERT INTO telesale_daily_reports (
                telegram_group_id, employee_id, telegram_user_id, employee_name,
                report_date, report_slot, project_name, service_name,
                so_nhan, so_trung_knc_vang, lich_pv_moi, lich_pv_cu,
                lich_ngay_mai, tong_toi_hnay, tong_bong_hnay, tong_ds_hnay,
                tong_lich, tong_ds_thang, ty_le_khach_toi_ds, ty_le_lich, ty_le_toi,
                raw_payload, report_values, submitted_at, updated_at
            ) VALUES (
                $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, NOW(), NOW()
            )
            ON CONFLICT (telegram_group_id, employee_id, report_date, report_slot, project_name, service_name) DO UPDATE SET
                telegram_user_id = EXCLUDED.telegram_user_id,
                employee_name = EXCLUDED.employee_name,
                so_nhan = EXCLUDED.so_nhan,
                so_trung_knc_vang = EXCLUDED.so_trung_knc_vang,
                lich_pv_moi = EXCLUDED.lich_pv_moi,
                lich_pv_cu = EXCLUDED.lich_pv_cu,
                lich_ngay_mai = EXCLUDED.lich_ngay_mai,
                tong_toi_hnay = EXCLUDED.tong_toi_hnay,
                tong_bong_hnay = EXCLUDED.tong_bong_hnay,
                tong_ds_hnay = EXCLUDED.tong_ds_hnay,
                tong_lich = EXCLUDED.tong_lich,
                tong_ds_thang = EXCLUDED.tong_ds_thang,
                ty_le_khach_toi_ds = EXCLUDED.ty_le_khach_toi_ds,
                ty_le_lich = EXCLUDED.ty_le_lich,
                ty_le_toi = EXCLUDED.ty_le_toi,
                raw_payload = EXCLUDED.raw_payload,
                report_values = EXCLUDED.report_values,
                updated_at = NOW()
            RETURNING *;
        `;

        const cleanServiceName = normalizeServiceName(serviceName);

        const values = [
            String(telegramGroupId),
            employeeId,
            telegramUserId || null,
            employeeName || null,
            reportDate,
            reportSlot || 'DAILY',
            projectName || '',
            cleanServiceName || '',
            soNhan || 0,
            soTrungKncVang || 0,
            lichPvMoi || 0,
            lichPvCu || 0,
            lichNgayMai || 0,
            tongToiHnay || 0,
            tongBongHnay || 0,
            tongDsHnay || 0,
            tongLich || 0,
            tongDsThang || 0,
            tyLeKhachToiDs || 0,
            tyLeLich || 0,
            tyLeToi || 0,
            JSON.stringify(rawPayload),
            JSON.stringify(reportValues || rawPayload || {})
        ];

        const result = await pool.query(query, values);
        return result.rows[0];
    }

    /**
     * Lấy báo cáo trong ngày của một nhân sự theo mốc giờ, dự án, dịch vụ (nếu có).
     */
    async function getDailyReport(telegramGroupId, employeeId, reportDate, reportSlot = 'DAILY', projectName = '', serviceName = '') {
        const result = await pool.query(
            `SELECT * FROM telesale_daily_reports
             WHERE telegram_group_id = $1 
               AND employee_id = $2 
               AND report_date = $3 
               AND report_slot = $4 
               AND project_name = $5 
               AND service_name = $6 
             LIMIT 1`,
            [String(telegramGroupId), employeeId, reportDate, reportSlot || 'DAILY', projectName || '', serviceName || '']
        );
        return result.rows[0] || null;
    }

    /**
     * Lấy tất cả báo cáo trong ngày của một nhân sự (nhiều mốc giờ, nhiều dự án/dịch vụ).
     */
    async function getDailyReportsByEmployee(telegramGroupId, employeeId, reportDate) {
        const result = await pool.query(
            `SELECT * FROM telesale_daily_reports
             WHERE telegram_group_id = $1 AND employee_id = $2 AND report_date = $3
             ORDER BY submitted_at ASC`,
            [String(telegramGroupId), employeeId, reportDate]
        );
        return result.rows;
    }

    /**
     * Tính tổng lũy kế các mốc giờ trong ngày của 1 nhân sự theo mốc giờ trước đó.
     */
    async function getHourlyCumulativeValues({ telegramGroupId, employeeId, reportDate, projectName = '', serviceName = '', priorSlots = [] }) {
        if (!priorSlots || priorSlots.length === 0) {
            return {};
        }
        let queryStr = `SELECT report_values FROM telesale_daily_reports
             WHERE telegram_group_id = $1
               AND employee_id = $2
               AND report_date = $3
               AND report_slot = ANY($4)
               AND project_name = $5`;
        const params = [String(telegramGroupId), employeeId, reportDate, priorSlots, projectName];
        if (serviceName !== null && serviceName !== undefined && serviceName !== '') {
            queryStr += ` AND service_name = $6`;
            params.push(serviceName);
        }
        const result = await pool.query(queryStr, params);
        const cumulative = {};
        for (const row of result.rows) {
            const vals = row.report_values || {};
            for (const [k, v] of Object.entries(vals)) {
                const num = Number(v);
                if (!isNaN(num)) {
                    cumulative[k] = (cumulative[k] || 0) + num;
                }
            }
        }
        return cumulative;
    }

    /**
     * Xóa các báo cáo thuộc slot và project này mà không nằm trong danh sách keepServices.
     */
    async function deleteDailyReportsNotInServices({ telegramGroupId, employeeId, reportDate, reportSlot, projectName = '', keepServices = [] }) {
        if (!keepServices || keepServices.length === 0) return 0;
        const res = await pool.query(
            `DELETE FROM telesale_daily_reports
             WHERE telegram_group_id = $1
               AND employee_id = $2
               AND report_date = $3
               AND report_slot = $4
               AND project_name = $5
               AND NOT (service_name = ANY($6))`,
            [String(telegramGroupId), employeeId, reportDate, reportSlot, projectName, keepServices]
        );
        return res.rowCount;
    }

    /**
     * Xóa các báo cáo thuộc slot này mà không nằm trong danh sách (projectName, serviceName) mới nộp.
     */
    async function deleteDailyReportsNotInItems({ telegramGroupId, employeeId, reportDate, reportSlot, items = [] }) {
        if (!items || items.length === 0) return 0;
        const projectNames = items.map(i => (i.projectName || '').trim());
        const serviceNames = items.map(i => (i.serviceName || '').trim());
        const res = await pool.query(
            `DELETE FROM telesale_daily_reports
             WHERE telegram_group_id = $1
               AND employee_id = $2
               AND report_date = $3
               AND report_slot = $4
               AND NOT EXISTS (
                   SELECT 1 FROM unnest($5::text[], $6::text[]) AS k(prj, svc)
                   WHERE COALESCE(telesale_daily_reports.project_name, '') = k.prj
                     AND COALESCE(telesale_daily_reports.service_name, '') = k.svc
               )`,
            [String(telegramGroupId), employeeId, reportDate, reportSlot, projectNames, serviceNames]
        );
        return res.rowCount;
    }


    /**
     * Tính tổng doanh số của các ngày trước trong tháng (không tính ngày reportDate).
     */
    async function getMonthlyPreviousRevenue(telegramGroupId, employeeId, reportDate) {
        // Lấy ngày đầu tháng của reportDate
        const d = new Date(reportDate);
        const year = d.getFullYear();
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const startOfMonth = `${year}-${month}-01`;

        const result = await pool.query(
            `SELECT COALESCE(SUM(tong_ds_hnay), 0) AS prev_total
             FROM telesale_daily_reports
             WHERE telegram_group_id = $1
               AND employee_id = $2
               AND report_date >= $3
               AND report_date < $4`,
            [String(telegramGroupId), employeeId, startOfMonth, reportDate]
        );

        return Number(result.rows[0]?.prev_total || 0);
    }

    /**
     * Tính tổng lũy kế các ngày trước trong tháng (không gồm ngày reportDate).
     * Lấy bản ghi mới nhất của từng dịch vụ trong mỗi ngày trước đó để tránh cộng trùng slot.
     */
    async function getMonthlyCumulativeValues({ telegramGroupId, employeeId, employeeName = '', reportDate, projectName = '', serviceName = '', reportSlot = null }) {
        const d = new Date(reportDate);
        const year = d.getFullYear();
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const startOfMonth = `${year}-${month}-01`;
        const queryParams = [
            String(telegramGroupId),
            employeeId || null,
            startOfMonth,
            reportDate,
            projectName || '',
            serviceName || '',
            (employeeName || '').trim()
        ];

        // Mặc định hoặc mốc 09h: Chỉ lấy mốc 09h của các ngày trước (và các dòng nộp dồn 1/10-19/10),
        // loại bỏ các mốc nội bộ trong ngày (12h, 18h).
        // Đối với nhóm báo cáo 1 lần/ngày (slot DAILY/khác), vẫn lấy bình thường.
        const isNotAdsCumulative = reportSlot && !['09h', '9h'].includes(String(reportSlot).trim().toLowerCase());
        const cumulativeSlotFilter = isNotAdsCumulative
            ? ''
            : `
                  AND (
                      report_slot = '09h'
                      OR (
                          report_slot IN ('12h', '18h', '20h')
                          AND COALESCE(report_values->>'noi_dung', '') ILIKE $${queryParams.push('%1/10%19/10%')}
                      )
                      OR (
                          report_slot NOT IN ('09h', '12h', '18h', '20h')
                      )
                  )`;

        const queryStr = `
            WITH ranked_reports AS (
                SELECT 
                    report_date,
                    project_name,
                    service_name,
                    report_values,
                    tong_ds_hnay,
                    ROW_NUMBER() OVER (
                        PARTITION BY report_date, project_name, service_name 
                        ORDER BY submitted_at DESC, id DESC
                    ) as rn
                FROM telesale_daily_reports
                WHERE telegram_group_id = $1
                  AND (
                      ($2::uuid IS NOT NULL AND employee_id = $2)
                      OR (
                          $2::uuid IS NOT NULL AND LOWER(TRIM(employee_name)) = (
                              SELECT LOWER(TRIM(full_name)) FROM employees WHERE id = $2 LIMIT 1
                          )
                      )
                      OR ($7 <> '' AND LOWER(TRIM(employee_name)) = LOWER(TRIM($7)))
                  )
                  AND report_date >= $3
                  AND report_date < $4
                  AND ($5 = '' OR LOWER(TRIM(project_name)) = LOWER(TRIM($5)))
                  AND ($6 = '' OR LOWER(TRIM(service_name)) = LOWER(TRIM($6)))
                  ${cumulativeSlotFilter}
            )
            SELECT report_values, tong_ds_hnay
            FROM ranked_reports
            WHERE rn = 1
        `;

        const result = await pool.query(queryStr, queryParams);

        const cumulative = {
            tong_chi_tieu: 0,
            tong_ds: 0,
            tong_mess: 0,
            tong_so: 0
        };

        for (const row of result.rows) {
            const vals = row.report_values || {};
            cumulative.tong_chi_tieu += Number(vals.tong_chi_tieu || 0);
            cumulative.tong_ds += Number(vals.tong_ds || row.tong_ds_hnay || 0);
            cumulative.tong_mess += Number(vals.tong_mess || 0);
            cumulative.tong_so += Number(vals.tong_so || 0);
        }

        cumulative.tong_chi_tieu_cong_don = cumulative.tong_chi_tieu;
        cumulative.tong_ds_cong_don = cumulative.tong_ds;
        cumulative.tong_ds_thang = cumulative.tong_ds;

        return cumulative;
    }

    /**
     * Lấy báo cáo tổng hợp từ đầu tháng đến ngày hiện tại theo từng nhân viên và từng dự án của họ.
     * Mỗi ngày chỉ lấy bản ghi mới nhất của từng (employee, project, service) để tránh cộng trùng số liệu các mốc giờ.
     */
    async function getMonthlyTeamSummaryByProject({ telegramGroupId, fromDate, toDate, reportSlot = null }) {
        const queryParams = [String(telegramGroupId), fromDate, toDate];
        // Báo cáo cộng dồn lấy mốc 09h. Riêng các dòng được nhập nhầm mốc
        // nhưng có nội dung xác nhận là tổng lũy kế 1/10-19/10 cũng được lấy;
        // các báo cáo 12h/18h thông thường vẫn bị loại bỏ.
        const effectiveReportSlot = String(reportSlot || '09h').trim();
        const reportSlotFilter = ` AND (
            report_slot = $${queryParams.push(effectiveReportSlot)}
            OR (
                report_slot IN ('12h', '18h', '20h')
                AND COALESCE(report_values->>'noi_dung', '') ILIKE $${queryParams.push('%1/10%19/10%')}
            )
        )`;
        const query = `
            WITH ranked_reports AS (
                SELECT 
                    employee_id,
                    COALESCE(NULLIF(TRIM(employee_name), ''), 'Chưa rõ') as employee_name,
                    telegram_user_id,
                    COALESCE(NULLIF(TRIM(project_name), ''), 'Chung') as project_name,
                    service_name,
                    report_date,
                    report_slot,
                    report_values,
                    tong_ds_hnay,
                    ROW_NUMBER() OVER (
                        PARTITION BY COALESCE(employee_id::text, COALESCE(NULLIF(TRIM(employee_name), ''), 'Chưa rõ')), report_date, report_slot, COALESCE(NULLIF(TRIM(project_name), ''), 'Chung'), service_name
                        ORDER BY submitted_at DESC, id DESC
                    ) as rn
                FROM telesale_daily_reports
                WHERE telegram_group_id = $1
                  AND report_date >= $2
                  AND report_date <= $3
                  ${reportSlotFilter}
                  AND COALESCE(employee_name, '') NOT IN ('Boss', 'Longg', 'test', 'Boss Hỗ Trợ')
            )
            SELECT 
                employee_name,
                project_name,
                service_name,
                report_date,
                report_slot,
                report_values,
                tong_ds_hnay
            FROM ranked_reports
            WHERE rn = 1
            ORDER BY employee_name ASC, project_name ASC, service_name ASC, report_date ASC
        `;

        const res = await pool.query(query, queryParams);

        const byProjectMap = new Map();
        const employeesMap = new Map();
        const serviceTotalsMap = new Map();
        const teamTotals = {
            chiTieu: 0,
            mess: 0,
            so: 0,
            doanhSo: 0,
            tyLeAds: 0
        };

        const normalizeSvc = (raw) => {
            const s = (raw || '').trim();
            if (!s) return '';
            const low = s.normalize('NFC').toLowerCase();
            if (low === 'hàm' || low === 'hàm ' || low === 'ham' || low === 'thon gọn hàm') return 'Hàm';
            if (low === 'căng da') return 'Căng da';
            if (low === 'căng chỉ') return 'Căng chỉ';
            if (low === 'đính cơ') return 'Đính cơ';
            if (low === 'thắt cơ') return 'Thắt cơ';
            if (low === 'cắt sẹo') return 'Cắt sẹo';
            if (low === 'giảm béo') return 'Giảm béo';
            if (low === 'cổng') return 'Cổng';
            if (low === 'hera' || low === 'hẻa') return 'Hera';
            if (low === 'txc' || low === 'texa' || low === 'texas') return 'Texa (TXC)';
            if (low === 'log' || low === 'logistic' || low === 'logistics') return 'Logistic';
            return s;
        };

        const normalizePrj = (raw) => {
            const s = (raw || '').trim();
            if (!s) return 'Chung';
            const low = s.toLowerCase();
            if (low === 'us') return 'US';
            if (low.includes('ngoài') || low.includes('ngoai')) return 'DỰ ÁN NGOÀI';
            return s;
        };

        for (const row of res.rows) {
            const empName = row.employee_name.trim();
            const projName = normalizePrj(row.project_name);
            const svcName = normalizeSvc(row.service_name);

            const vals = row.report_values || {};
            const chiTieu = Number(vals.tong_chi_tieu || vals.chi_tieu || 0);
            const mess = Number(vals.tong_mess || vals.mess || vals.so_mess || 0);
            const so = Number(vals.tong_so || vals.so || vals.so_dien_thoai || 0);
            const doanhSo = Number(vals.tong_ds || vals.doanh_so || row.tong_ds_hnay || 0);

            // 1. Gom nhóm theo Dự án (cho Tin nhắn 1)
            const pKey = projName.toUpperCase();
            if (!byProjectMap.has(pKey)) {
                byProjectMap.set(pKey, {
                    projectName: projName,
                    chiTieu: 0,
                    mess: 0,
                    so: 0,
                    doanhSo: 0,
                    tyLeAds: 0,
                    servicesMap: new Map()
                });
            }
            const pObj = byProjectMap.get(pKey);
            pObj.chiTieu += chiTieu;
            pObj.mess += mess;
            pObj.so += so;
            pObj.doanhSo += doanhSo;

            if (svcName) {
                const sKey = svcName.toLowerCase();
                if (!pObj.servicesMap.has(sKey)) {
                    pObj.servicesMap.set(sKey, {
                        serviceName: svcName,
                        chiTieu: 0,
                        mess: 0,
                        so: 0,
                        doanhSo: 0,
                        tyLeAds: 0
                    });
                }
                const sObj = pObj.servicesMap.get(sKey);
                sObj.chiTieu += chiTieu;
                sObj.mess += mess;
                sObj.so += so;
                sObj.doanhSo += doanhSo;
            }

            // 2. Gom nhóm theo Nhân sự (cho Tin nhắn 2)
            if (!employeesMap.has(empName)) {
                employeesMap.set(empName, {
                    employeeName: empName,
                    projectsMap: new Map(),
                    totals: { chiTieu: 0, mess: 0, so: 0, doanhSo: 0, tyLeAds: 0 }
                });
            }
            const emp = employeesMap.get(empName);
            emp.totals.chiTieu += chiTieu;
            emp.totals.mess += mess;
            emp.totals.so += so;
            emp.totals.doanhSo += doanhSo;

            if (!emp.projectsMap.has(pKey)) {
                emp.projectsMap.set(pKey, {
                    projectName: projName,
                    chiTieu: 0,
                    mess: 0,
                    so: 0,
                    doanhSo: 0,
                    tyLeAds: 0,
                    servicesMap: new Map()
                });
            }
            const empPrj = emp.projectsMap.get(pKey);
            empPrj.chiTieu += chiTieu;
            empPrj.mess += mess;
            empPrj.so += so;
            empPrj.doanhSo += doanhSo;

            if (svcName) {
                const sKey = svcName.toLowerCase();
                if (!empPrj.servicesMap.has(sKey)) {
                    empPrj.servicesMap.set(sKey, {
                        serviceName: svcName,
                        chiTieu: 0,
                        mess: 0,
                        so: 0,
                        doanhSo: 0,
                        tyLeAds: 0
                    });
                }
                const empSvc = empPrj.servicesMap.get(sKey);
                empSvc.chiTieu += chiTieu;
                empSvc.mess += mess;
                empSvc.so += so;
                empSvc.doanhSo += doanhSo;
            }

            // 3. Gom nhóm toàn đội
            teamTotals.chiTieu += chiTieu;
            teamTotals.mess += mess;
            teamTotals.so += so;
            teamTotals.doanhSo += doanhSo;

            if (svcName) {
                const svcKey = svcName.normalize('NFC').toLocaleLowerCase('vi-VN');
                if (!serviceTotalsMap.has(svcKey)) {
                    serviceTotalsMap.set(svcKey, {
                        serviceName: svcName,
                        chiTieu: 0,
                        mess: 0,
                        so: 0,
                        doanhSo: 0,
                        tyLeAds: 0
                    });
                }
                const sTot = serviceTotalsMap.get(svcKey);
                sTot.chiTieu += chiTieu;
                sTot.mess += mess;
                sTot.so += so;
                sTot.doanhSo += doanhSo;
            }
        }

        // Hoàn thiện danh sách Projects
        const projects = [];
        for (const [_, p] of byProjectMap) {
            p.tyLeAds = p.doanhSo > 0 ? Number(((p.chiTieu / p.doanhSo) * 100).toFixed(1)) : null;
            const svcsList = Array.from(p.servicesMap.values());
            for (const s of svcsList) {
                s.tyLeAds = s.doanhSo > 0 ? Number(((s.chiTieu / s.doanhSo) * 100).toFixed(1)) : null;
            }
            svcsList.sort((a, b) => b.chiTieu - a.chiTieu);
            p.services = svcsList;
            delete p.servicesMap;
            projects.push(p);
        }
        projects.sort((a, b) => b.chiTieu - a.chiTieu);

        // Hoàn thiện danh sách Employees
        const employees = [];
        for (const [_, emp] of employeesMap) {
            const projectList = [];
            for (const [_, proj] of emp.projectsMap) {
                proj.tyLeAds = proj.doanhSo > 0 ? Number(((proj.chiTieu / proj.doanhSo) * 100).toFixed(1)) : null;
                const svcsList = Array.from(proj.servicesMap.values());
                for (const s of svcsList) {
                    s.tyLeAds = s.doanhSo > 0 ? Number(((s.chiTieu / s.doanhSo) * 100).toFixed(1)) : null;
                }
                svcsList.sort((a, b) => b.chiTieu - a.chiTieu);
                proj.services = svcsList;
                delete proj.servicesMap;
                projectList.push(proj);
            }
            projectList.sort((a, b) => b.chiTieu - a.chiTieu);

            emp.totals.tyLeAds = emp.totals.doanhSo > 0 ? Number(((emp.totals.chiTieu / emp.totals.doanhSo) * 100).toFixed(1)) : null;

            employees.push({
                employeeName: emp.employeeName,
                projects: projectList,
                totals: emp.totals
            });
        }
        employees.sort((a, b) => b.totals.chiTieu - a.totals.chiTieu);

        const byService = {};
        for (const [_, sTot] of serviceTotalsMap) {
            sTot.tyLeAds = sTot.doanhSo > 0 ? Number(((sTot.chiTieu / sTot.doanhSo) * 100).toFixed(1)) : 0;
            const { serviceName, ...serviceTotals } = sTot;
            byService[serviceName] = serviceTotals;
        }

        teamTotals.tyLeAds = teamTotals.doanhSo > 0 ? Number(((teamTotals.chiTieu / teamTotals.doanhSo) * 100).toFixed(1)) : null;

        return {
            projects,
            employees,
            teamTotals,
            byService,
            count: res.rows.length
        };
    }

    /**
     * Tìm nhân viên qua telegram_id.
     */
    async function findEmployeeByTelegramId(telegramId) {
        const result = await pool.query(
            `SELECT e.id, e.telegram_id, e.full_name, e.role, e.is_active, e.pending_telegram_id,
                    COALESCE(egm.telegram_group_id, e.telegram_group_id) AS telegram_group_id
             FROM employees e
             LEFT JOIN employee_group_memberships egm ON egm.employee_id = e.id AND egm.status = 'ACTIVE'
             WHERE e.telegram_id = $1 OR e.pending_telegram_id = $1
             ORDER BY (e.telegram_id = $1) DESC, (e.is_active = TRUE) DESC
             LIMIT 1`,
            [String(telegramId)]
        );
        return result.rows[0] || null;
    }

    /**
     * Tìm nhân viên qua họ tên (phục vụ báo cáo văn bản).
     * Hỗ trợ tìm kiếm theo tên gọi/tên rút gọn (ví dụ "Phương" -> "Trịnh Khánh Phương")
     * và ưu tiên thành viên trong nhóm Telesale (telegramGroupId).
     */
    async function findEmployeeByName(name, telegramGroupId = null) {
        if (!name || typeof name !== 'string') return null;
        const cleanName = name.trim();
        if (!cleanName) return null;
        const lowerName = cleanName.toLowerCase();

        // 1. Nếu có telegramGroupId, ưu tiên tìm trong danh sách thành viên của nhóm trước
        if (telegramGroupId) {
            try {
                const groupMembers = await pool.query(
                    `SELECT e.id, e.telegram_id, e.full_name, e.role, e.is_active, e.pending_telegram_id
                     FROM employee_group_memberships egm
                     JOIN employees e ON egm.employee_id = e.id
                     WHERE egm.telegram_group_id = $1
                       AND egm.status = 'ACTIVE'
                       AND e.is_active = TRUE`,
                    [String(telegramGroupId)]
                );

                if (groupMembers.rows.length > 0) {
                    let bestMatch = null;
                    let bestScore = -1;

                    for (const member of groupMembers.rows) {
                        const mName = (member.full_name || '').trim().toLowerCase();
                        let score = -1;

                        if (mName === lowerName) {
                            score = 100; // Khớp chính xác hoàn toàn
                        } else if (mName.endsWith(' ' + lowerName)) {
                            score = 80;  // Khớp tên gọi cuối (ví dụ "Trịnh Khánh Phương" kết thúc bằng " Phương")
                        } else if (lowerName.length >= 2 && mName.includes(lowerName)) {
                            score = 50;  // Chứa từ khóa
                        }

                        if (score > bestScore) {
                            bestScore = score;
                            bestMatch = member;
                        }
                    }

                    if (bestMatch && bestScore >= 50) {
                        return bestMatch;
                    }
                }
            } catch (err) {
                console.error('[Telesale] Lỗi tìm nhân sự theo nhóm:', err.message || err);
            }
        }

        // 2. Tìm kiếm trên toàn bộ bảng employees nếu không tìm thấy trong nhóm
        const result = await pool.query(
            `SELECT id, telegram_id, full_name, role, is_active, pending_telegram_id FROM employees
             WHERE is_active = TRUE
               AND (
                   LOWER(TRIM(full_name)) = LOWER(TRIM($1))
                   OR LOWER(TRIM(full_name)) LIKE '% ' || LOWER(TRIM($1))
                   OR (
                       LENGTH(TRIM($1)) >= 2 AND (
                           LOWER(TRIM(full_name)) LIKE '%' || LOWER(TRIM($1)) || '%'
                           OR LOWER(TRIM($1)) LIKE '%' || LOWER(TRIM(full_name)) || '%'
                       )
                   )
               )
             ORDER BY
                 (LOWER(TRIM(full_name)) = LOWER(TRIM($1))) DESC,
                 (LOWER(TRIM(full_name)) LIKE '% ' || LOWER(TRIM($1))) DESC,
                 (role = 'Telesale') DESC,
                 (is_active = TRUE) DESC
             LIMIT 1`,
            [cleanName]
        );
        return result.rows[0] || null;
    }

    /**
     * Tự động liên kết telegram_id vào hồ sơ nhân viên nếu đang để trống.
     */
    async function linkTelegramIdIfEmpty(employeeId, telegramId) {
        if (!employeeId || !telegramId) return;
        try {
            await pool.query(
                `UPDATE employees
                 SET telegram_id = $1, is_active = TRUE
                 WHERE id = $2 AND (telegram_id IS NULL OR telegram_id = '')`,
                [String(telegramId), employeeId]
            );
            // Cập nhật trạng thái yêu cầu đăng ký nếu có
            await pool.query(
                `UPDATE employee_registration_requests
                 SET status = 'ACTIVE', reviewed_at = NOW(), reviewed_by = 'system:auto_link'
                 WHERE (suggested_employee_id = $1 OR target_employee_id = $1 OR telegram_id = $2)
                   AND status = 'PENDING'`,
                [employeeId, String(telegramId)]
            );
        } catch (err) {
            console.error('[Telesale] Lỗi khi liên kết telegram_id vào hồ sơ:', err.message || err);
        }
    }

    /**
     * Tìm hoặc tự động tạo hồ sơ nhân viên Telesale nếu chưa có.
     * Ưu tiên Họ Tên nhân sự để phân biệt độc lập khi nhiều người dùng chung 1 tài khoản Telegram.
     */
    async function findOrCreateEmployee({ fullName, telegramId = null, telegramUsername = '', telegramGroupId = null }) {
        let emp = null;

        // 1. Nếu có họ tên: Tìm theo họ tên
        if (fullName && fullName.trim()) {
            emp = await findEmployeeByName(fullName, telegramGroupId);
            if (emp) {
                // Đảm bảo trạng thái active
                if (emp.is_active === false) {
                    try {
                        await pool.query('UPDATE employees SET is_active = TRUE WHERE id = $1', [emp.id]);
                        emp.is_active = true;
                    } catch (_) { }
                }
                // Đảm bảo membership trong nhóm Telesale
                if (telegramGroupId && emp.id) {
                    try {
                        await pool.query(
                            `INSERT INTO employee_group_memberships (employee_id, telegram_group_id, role, status)
                             VALUES ($1, $2, 'Telesale', 'ACTIVE')
                             ON CONFLICT (employee_id, telegram_group_id) DO NOTHING`,
                            [emp.id, String(telegramGroupId)]
                        );
                    } catch (_) { }
                }
                return emp;
            }
            // Nếu có fullName nhưng chưa có hồ sơ: KHÔNG fallback sang telegramId
            // để tránh nhận nhầm sang người khác khi nhiều nhân sự dùng chung 1 nick Telegram!
        } else if (telegramId) {
            // 2. Chỉ khi hoàn toàn KHÔNG có họ tên mới tìm theo telegramId
            emp = await findEmployeeByTelegramId(telegramId);
            if (emp) {
                if (emp.is_active === false) {
                    try {
                        await pool.query('UPDATE employees SET is_active = TRUE WHERE id = $1', [emp.id]);
                        emp.is_active = true;
                    } catch (_) { }
                }
                if (telegramGroupId && emp.id) {
                    try {
                        await pool.query(
                            `INSERT INTO employee_group_memberships (employee_id, telegram_group_id, role, status)
                             VALUES ($1, $2, 'Telesale', 'ACTIVE')
                             ON CONFLICT (employee_id, telegram_group_id) DO NOTHING`,
                            [emp.id, String(telegramGroupId)]
                        );
                    } catch (_) { }
                }
                return emp;
            }
        }

        // 3. Nếu chưa có trong hệ thống, tự động tạo hồ sơ active ngay theo Họ Tên
        const cleanName = (fullName && fullName.trim()) || `Telesale ${String(telegramId || '').slice(-4)}`;
        const empCode = `EMP-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

        let internalGroupId = null;
        if (telegramGroupId) {
            try {
                const groupRes = await pool.query(
                    'SELECT id FROM telegram_groups WHERE telegram_group_id = $1 LIMIT 1',
                    [String(telegramGroupId)]
                );
                internalGroupId = groupRes.rows[0]?.id || null;
            } catch (_) { }
        }

        // Kiểm tra xem telegramId này đã bị gắn cho một nhân sự khác trong nhóm chưa (dùng chung tài khoản)
        let insertTelegramId = telegramId ? String(telegramId) : null;
        if (insertTelegramId && internalGroupId) {
            try {
                const existingTg = await pool.query(
                    'SELECT id FROM employees WHERE group_id = $1 AND telegram_id = $2 LIMIT 1',
                    [internalGroupId, insertTelegramId]
                );
                if (existingTg.rows.length > 0) {
                    // Telegram ID này đã có nhân sự khác trong nhóm dùng (dùng chung Telegram)
                    // Đặt null để không vi phạm unique index idx_employees_group_telegram_unique
                    insertTelegramId = null;
                }
            } catch (_) { }
        }

        try {
            const insertRes = await pool.query(
                `INSERT INTO employees
                    (group_id, telegram_group_id, telegram_id, telegram_username,
                     full_name, role, employee_code, department, position, is_active)
                 VALUES ($1, $2, $3, $4, $5, 'Telesale', $6, 'Telesale', 'Nhân viên', TRUE)
                 RETURNING id, telegram_id, full_name, role, is_active`,
                [
                    internalGroupId,
                    telegramGroupId ? String(telegramGroupId) : null,
                    insertTelegramId,
                    telegramUsername || '',
                    cleanName,
                    empCode
                ]
            );
            const created = insertRes.rows[0];

            // Tự động thêm membership vào nhóm Telesale
            if (telegramGroupId && created?.id) {
                try {
                    await pool.query(
                        `INSERT INTO employee_group_memberships (employee_id, telegram_group_id, role, status)
                         VALUES ($1, $2, 'Telesale', 'ACTIVE')
                         ON CONFLICT (employee_id, telegram_group_id) DO NOTHING`,
                        [created.id, String(telegramGroupId)]
                    );
                } catch (_) { }
            }

            return created;
        } catch (insertErr) {
            console.error('[Telesale] Lỗi khi tạo nhanh hồ sơ nhân sự:', insertErr.message || insertErr);
            if (fullName) {
                const fallbackEmp = await findEmployeeByName(fullName, telegramGroupId);
                if (fallbackEmp) return fallbackEmp;
            }
            return {
                id: null,
                telegram_id: telegramId ? String(telegramId) : null,
                full_name: cleanName,
                role: 'Telesale',
                is_active: true
            };
        }
    }

    /**
     * Lấy danh sách dịch vụ đang hoạt động trong hệ thống.
     */
    async function getActiveServices() {
        try {
            const result = await pool.query(
                `SELECT service_code, service_name FROM tk_warehouse_services
                 WHERE is_active = true ORDER BY display_order ASC, service_name ASC`
            );
            return result.rows || [];
        } catch {
            return [];
        }
    }

    /**
     * Lấy danh sách dịch vụ theo từng dự án và dịch vụ gần đây của nhân sự trong nhóm.
     */
    async function getProjectServicesMapping({ telegramGroupId, employeeId = null, employeeName = null }) {
        try {
            const res = await pool.query(`
                SELECT DISTINCT
                    COALESCE(NULLIF(TRIM(project_name), ''), 'Chung') as project_name,
                    TRIM(service_name) as service_name
                FROM telesale_daily_reports
                WHERE telegram_group_id = $1 AND COALESCE(service_name, '') <> ''
                ORDER BY project_name, service_name
            `, [String(telegramGroupId)]);

            const projectServices = {};
            const allServicesSet = new Set();

            for (const r of res.rows) {
                const sName = normalizeServiceName(r.service_name);
                if (!sName) continue;
                if (!projectServices[r.project_name]) projectServices[r.project_name] = [];
                const normKey = sName.normalize('NFC').toLowerCase();
                if (!projectServices[r.project_name].some(s => s.normalize('NFC').toLowerCase() === normKey)) {
                    projectServices[r.project_name].push(sName);
                }
                allServicesSet.add(sName);
            }

            const employeeRecentServices = {};
            if (employeeId || employeeName) {
                const empRes = await pool.query(`
                    WITH ranked AS (
                        SELECT 
                            COALESCE(NULLIF(TRIM(project_name), ''), 'Chung') as project_name,
                            TRIM(service_name) as service_name,
                            report_date,
                            ROW_NUMBER() OVER (
                                PARTITION BY project_name, service_name 
                                ORDER BY report_date DESC, submitted_at DESC
                            ) as rn
                        FROM telesale_daily_reports
                        WHERE telegram_group_id = $1 
                          AND (
                              ($2::uuid IS NOT NULL AND employee_id = $2)
                              OR ($3 <> '' AND LOWER(TRIM(employee_name)) = LOWER(TRIM($3)))
                          )
                          AND COALESCE(service_name, '') <> ''
                    )
                    SELECT project_name, service_name
                    FROM ranked
                    WHERE rn = 1
                    ORDER BY project_name, service_name
                `, [String(telegramGroupId), employeeId || null, employeeName || '']);

                for (const r of empRes.rows) {
                    const sName = normalizeServiceName(r.service_name);
                    if (!sName) continue;
                    if (!employeeRecentServices[r.project_name]) employeeRecentServices[r.project_name] = [];
                    const normKey = sName.normalize('NFC').toLowerCase();
                    if (!employeeRecentServices[r.project_name].some(s => s.normalize('NFC').toLowerCase() === normKey)) {
                        employeeRecentServices[r.project_name].push(sName);
                    }
                }
            }

            return {
                projectServices,
                employeeRecentServices,
                allServices: Array.from(allServicesSet)
            };
        } catch (err) {
            console.warn('[getProjectServicesMapping Error]', err.message);
            return { projectServices: {}, employeeRecentServices: {}, allServices: [] };
        }
    }

    /**
     * Tìm tất cả các nhóm đang kích hoạt vai trò 'telesale'.
     */
    async function findActiveTelesaleGroups() {
        const result = await pool.query(
            `SELECT id, telegram_group_id, group_name, bot_role, customer_sheet_id, kpi_sheet_id
             FROM telegram_groups
             WHERE bot_role = 'telesale' AND is_active = TRUE AND COALESCE(is_deleted, FALSE) = FALSE`
        );
        return result.rows;
    }

    async function getTelesaleSheetSettings(telegramGroupId) {
        const result = await pool.query(
            `SELECT telegram_group_id, customer_sheet_id, kpi_sheet_id
             FROM telegram_groups
             WHERE telegram_group_id = $1
             LIMIT 1`,
            [String(telegramGroupId)]
        );
        return result.rows[0] || null;
    }

    /**
     * Lấy danh sách nhân viên đang hoạt động trong nhóm Telesale.
     */
    async function findMembersInTelesaleGroup(telegramGroupId) {
        // Ưu tiên tra cứu qua employee_group_memberships
        const membershipRes = await pool.query(
            `SELECT e.id, e.telegram_id, e.full_name, m.status AS membership_status,
                    m.linked_employee_id, m.linked_telegram_id, m.linked_notes,
                    le.full_name AS linked_employee_name,
                    leg.group_name AS linked_group_name,
                    le.telegram_id AS linked_employee_tg_id
             FROM employee_group_memberships m
             JOIN employees e ON e.id = m.employee_id
             LEFT JOIN employees le ON le.id = m.linked_employee_id
             LEFT JOIN telegram_groups leg ON leg.id = le.group_id
             WHERE m.telegram_group_id = $1
               AND m.status = 'ACTIVE'
               AND COALESCE(m.need_report, TRUE) = TRUE
               AND COALESCE(e.is_active, TRUE) = TRUE
               AND COALESCE(e.need_report, TRUE) = TRUE
               AND e.full_name NOT IN ('Boss', 'Longg', 'test', 'Boss Hỗ Trợ')
             ORDER BY e.full_name ASC`,
            [String(telegramGroupId)]
        );

        if (membershipRes.rows.length > 0) {
            return membershipRes.rows;
        }

        // Dự phòng: nhân viên có telegram_group_id trùng với nhóm
        const fallbackRes = await pool.query(
            `SELECT e.id, e.telegram_id, e.full_name, 'ACTIVE' AS membership_status,
                    NULL::uuid AS linked_employee_id, NULL::varchar AS linked_telegram_id,
                    NULL::text AS linked_notes, NULL::varchar AS linked_employee_name,
                    NULL::varchar AS linked_group_name, NULL::varchar AS linked_employee_tg_id
             FROM employees e
             WHERE e.telegram_group_id = $1 
               AND COALESCE(e.is_active, TRUE) = TRUE
               AND COALESCE(e.need_report, TRUE) = TRUE
               AND e.full_name NOT IN ('Boss', 'Longg', 'test', 'Boss Hỗ Trợ')
             ORDER BY e.full_name ASC`,
            [String(telegramGroupId)]
        );
        return fallbackRes.rows;
    }

    /**
     * Lấy danh sách ID nhân viên đã nộp báo cáo trong ngày (hỗ trợ lọc theo mốc giờ).
     */
    async function findReportedEmployeeIds(telegramGroupId, reportDate, reportSlot = null) {
        let query = `SELECT DISTINCT employee_id, telegram_user_id, employee_name FROM telesale_daily_reports
                     WHERE telegram_group_id = $1 AND report_date = $2`;
        const params = [String(telegramGroupId), reportDate];
        if (reportSlot && reportSlot !== 'ALL') {
            params.push(reportSlot);
            query += ` AND report_slot = $${params.length}`;
        }
        const result = await pool.query(query, params);
        const ids = [];
        for (const r of result.rows) {
            if (r.employee_id) ids.push(String(r.employee_id));
            if (r.telegram_user_id) ids.push(String(r.telegram_user_id));
            if (r.employee_name) ids.push(String(r.employee_name));
        }
        return ids;
    }

    /**
     * Đếm số lượng nhân sự duy nhất đã nộp báo cáo trong ngày theo mốc giờ.
     */
    async function countReportedEmployees(telegramGroupId, reportDate, reportSlot = null) {
        let query = `SELECT COUNT(DISTINCT COALESCE(employee_id::text, telegram_user_id::text, employee_name)) as count
                     FROM telesale_daily_reports
                     WHERE telegram_group_id = $1 AND report_date = $2`;
        const params = [String(telegramGroupId), reportDate];
        if (reportSlot && reportSlot !== 'ALL') {
            params.push(reportSlot);
            query += ` AND report_slot = $${params.length}`;
        }
        const result = await pool.query(query, params);
        return Number(result.rows[0]?.count || 0);
    }

    /**
     * Lấy danh sách telegram_id của nhân viên có lịch OFF trong ngày (từ tk_schedules).
     */
    async function findOffDutyEmployeeIds(dateStr) {
        const result = await pool.query(
            `SELECT user_id FROM tk_schedules
             WHERE date = $1 AND UPPER(shift_type) = 'OFF'`,
            [dateStr]
        );
        return result.rows.map(r => r.user_id);
    }

    /**
     * Lấy danh sách telegram_id của nhân viên có đơn nghỉ phép được duyệt trong ngày.
     */
    async function findOnLeaveEmployeeIds(dateStr) {
        const result = await pool.query(
            `SELECT user_id FROM tk_leave_requests
             WHERE date = $1 AND status IN ('approved', 'pending')`,
            [dateStr]
        );
        return result.rows.map(r => r.user_id);
    }

    /**
     * Kiểm tra xem một nhân sự (theo employeeId hoặc telegramId) hôm nay có đi làm không.
     * Quy tắc:
     * - Trả về false nếu có lịch OFF hoặc có đơn nghỉ phép (đã duyệt/chờ duyệt).
     * - Trả về true nếu có bản ghi điểm danh (tk_check_ins) trong ngày.
     * - Trả về false nếu không có lượt điểm danh nào.
     */
    async function hasEmployeeWorkedToday({ employeeId, telegramId = null, dateStr = null }) {
        if (!employeeId && !telegramId) return false;

        let targetDate = dateStr;
        if (!targetDate) {
            const now = new Date();
            const vnDateObj = new Date(now.getTime() + 7 * 3600 * 1000);
            targetDate = vnDateObj.toISOString().split('T')[0];
        }

        // 1. Kiểm tra lịch OFF
        const offRes = await pool.query(
            `SELECT 1 FROM tk_schedules s
             WHERE (s.user_id = $1 OR ($2::text IS NOT NULL AND EXISTS (
                 SELECT 1 FROM employees e WHERE e.id = s.user_id AND e.telegram_id = $2
             )))
             AND s.date = $3::date AND UPPER(s.shift_type) = 'OFF'
             LIMIT 1`,
            [employeeId || null, telegramId ? String(telegramId) : null, targetDate]
        );
        if (offRes.rows.length > 0) return false;

        // 2. Kiểm tra đơn xin nghỉ phép
        const leaveRes = await pool.query(
            `SELECT 1 FROM tk_leave_requests lr
             WHERE (lr.user_id = $1 OR ($2::text IS NOT NULL AND EXISTS (
                 SELECT 1 FROM employees e WHERE e.id = lr.user_id AND e.telegram_id = $2
             )))
             AND lr.date = $3::date AND UPPER(lr.status) IN ('APPROVED', 'PENDING')
             LIMIT 1`,
            [employeeId || null, telegramId ? String(telegramId) : null, targetDate]
        );
        if (leaveRes.rows.length > 0) return false;

        // 3. Kiểm tra bản ghi điểm danh tk_check_ins
        const checkinRes = await pool.query(
            `SELECT 1 FROM tk_check_ins ci
             WHERE (ci.user_id = $1 OR ($2::text IS NOT NULL AND EXISTS (
                 SELECT 1 FROM employees e WHERE e.id = ci.user_id AND e.telegram_id = $2
             )))
             AND ci.date = $3::date
             LIMIT 1`,
            [employeeId || null, telegramId ? String(telegramId) : null, targetDate]
        );
        return checkinRes.rows.length > 0;
    }

    /**
     * Lấy chi tiết trạng thái điểm danh hôm nay của một nhân sự.
     */
    async function getEmployeeAttendanceStatus({ employeeId, telegramId = null, dateStr = null }) {
        if (!employeeId && !telegramId) {
            return {
                workedToday: false,
                checkInTime: null,
                shiftType: null,
                isOff: false,
                isOnLeave: false,
                statusBadge: 'NO_ACCOUNT',
                statusLabel: 'Chưa đấu nối tài khoản cá nhân'
            };
        }

        let targetDate = dateStr;
        if (!targetDate) {
            const now = new Date();
            const vnDateObj = new Date(now.getTime() + 7 * 3600 * 1000);
            targetDate = vnDateObj.toISOString().split('T')[0];
        }

        // Lịch làm việc
        const scheduleRes = await pool.query(
            `SELECT shift_type FROM tk_schedules s
             WHERE (s.user_id = $1 OR ($2::text IS NOT NULL AND EXISTS (
                 SELECT 1 FROM employees e WHERE e.id = s.user_id AND e.telegram_id = $2
             )))
             AND s.date = $3::date
             LIMIT 1`,
            [employeeId || null, telegramId ? String(telegramId) : null, targetDate]
        );
        const shiftType = scheduleRes.rows[0]?.shift_type || null;
        const isOff = Boolean(shiftType && shiftType.toUpperCase() === 'OFF');

        // Đơn nghỉ phép
        const leaveRes = await pool.query(
            `SELECT status, reason FROM tk_leave_requests lr
             WHERE (lr.user_id = $1 OR ($2::text IS NOT NULL AND EXISTS (
                 SELECT 1 FROM employees e WHERE e.id = lr.user_id AND e.telegram_id = $2
             )))
             AND lr.date = $3::date AND UPPER(lr.status) IN ('APPROVED', 'PENDING')
             LIMIT 1`,
            [employeeId || null, telegramId ? String(telegramId) : null, targetDate]
        );
        const isOnLeave = leaveRes.rows.length > 0;

        // Điểm danh
        const checkinRes = await pool.query(
            `SELECT TO_CHAR(MIN(ci.check_in_time) AT TIME ZONE 'Asia/Bangkok', 'HH24:MI:SS') AS first_checkin,
                    TO_CHAR(MAX(ci.checkout_time) AT TIME ZONE 'Asia/Bangkok', 'HH24:MI:SS') AS last_checkout,
                    COUNT(*)::int AS count
             FROM tk_check_ins ci
             WHERE (ci.user_id = $1 OR ($2::text IS NOT NULL AND EXISTS (
                 SELECT 1 FROM employees e WHERE e.id = ci.user_id AND e.telegram_id = $2
             )))
             AND ci.date = $3::date`,
            [employeeId || null, telegramId ? String(telegramId) : null, targetDate]
        );

        const checkInTime = checkinRes.rows[0]?.first_checkin || null;
        const checkOutTime = checkinRes.rows[0]?.last_checkout || null;
        const workedToday = Boolean(checkInTime) && !isOff && !isOnLeave;
        const checkedOutToday = Boolean(checkOutTime);

        let statusBadge = 'NOT_CHECKED_IN';
        let statusLabel = '⚪ Chưa check-in';

        if (isOnLeave) {
            statusBadge = 'ON_LEAVE';
            statusLabel = '🏖 Đang nghỉ phép';
        } else if (isOff) {
            statusBadge = 'OFF';
            statusLabel = '🏖 Lịch nghỉ ca OFF';
        } else if (workedToday) {
            statusBadge = 'CHECKED_IN';
            statusLabel = `🟢 Đã check-in (${checkInTime.slice(0, 5)})`;
        }

        return {
            workedToday,
            checkInTime,
            checkOutTime,
            checkedOutToday,
            shiftType,
            isOff,
            isOnLeave,
            statusBadge,
            statusLabel
        };
    }

    /**
     * Lấy toàn bộ danh sách thành viên Telesale kèm trạng thái đấu nối và điểm danh hôm nay.
     */
    async function getTelesaleMappings(telegramGroupId, dateStr = null) {
        let targetDate = dateStr;
        if (!targetDate) {
            const now = new Date();
            const vnDateObj = new Date(now.getTime() + 7 * 3600 * 1000);
            targetDate = vnDateObj.toISOString().split('T')[0];
        }

        const members = await findMembersInTelesaleGroup(telegramGroupId);
        const reportedIds = new Set(await findReportedEmployeeIds(telegramGroupId, targetDate));

        const reportsRes = await pool.query(
            `SELECT employee_id, tong_ds_hnay, tong_lich, tong_toi_hnay, submitted_at
             FROM telesale_daily_reports
             WHERE telegram_group_id = $1 AND report_date = $2`,
            [String(telegramGroupId), targetDate]
        );
        const reportMap = new Map();
        for (const r of reportsRes.rows) {
            reportMap.set(r.employee_id, r);
        }

        const enrichedMembers = [];
        for (const m of members) {
            // Xác định tài khoản kiểm tra điểm danh: ưu tiên tài khoản đã được đấu nối
            const effectiveEmpId = m.linked_employee_id || m.id;
            const effectiveTgId = m.linked_telegram_id || m.telegram_id;

            const attendance = await getEmployeeAttendanceStatus({
                employeeId: effectiveEmpId,
                telegramId: effectiveTgId,
                dateStr: targetDate
            });

            const hasReportedToday = reportedIds.has(m.id);
            const reportData = reportMap.get(m.id) || null;

            enrichedMembers.push({
                employee_id: m.id,
                full_name: m.full_name,
                telegram_id: m.telegram_id,
                membership_status: m.membership_status,
                linked_employee_id: m.linked_employee_id || null,
                linked_telegram_id: m.linked_telegram_id || null,
                linked_employee_name: m.linked_employee_name || null,
                linked_group_name: m.linked_group_name || null,
                linked_notes: m.linked_notes || '',
                attendance,
                hasReportedToday,
                reportData: reportData ? {
                    tong_ds_hnay: Number(reportData.tong_ds_hnay || 0),
                    tong_lich: Number(reportData.tong_lich || 0),
                    tong_toi_hnay: Number(reportData.tong_toi_hnay || 0),
                    submitted_at: reportData.submitted_at
                } : null
            });
        }

        return enrichedMembers;
    }

    /**
     * Lấy danh sách toàn bộ nhân sự đang hoạt động trong hệ thống để phục vụ đấu nối.
     */
    async function getAvailableCheckinEmployees() {
        const result = await pool.query(
            `SELECT e.id, e.full_name, e.telegram_id, e.employee_code, e.department, e.role,
                    g.group_name, g.telegram_group_id
             FROM employees e
             LEFT JOIN telegram_groups g ON g.id = e.group_id
             WHERE e.is_active = TRUE
               AND e.full_name NOT IN ('Boss', 'Longg', 'test', 'Boss Hỗ Trợ')
             ORDER BY e.full_name ASC`
        );
        return result.rows;
    }

    /**
     * Cập nhật đấu nối tài khoản điểm danh thủ công trên Web Admin.
     */
    async function updateTelesaleMapping({ telegramGroupId, employeeId, linkedEmployeeId, linkedTelegramId = null, notes = '' }) {
        let finalTgId = linkedTelegramId;
        if (linkedEmployeeId && !finalTgId) {
            const empRes = await pool.query(
                `SELECT telegram_id FROM employees WHERE id = $1 LIMIT 1`,
                [linkedEmployeeId]
            );
            finalTgId = empRes.rows[0]?.telegram_id || null;
        }

        const updateRes = await pool.query(
            `UPDATE employee_group_memberships
             SET linked_employee_id = $1,
                 linked_telegram_id = $2,
                 linked_notes = $3,
                 updated_at = NOW()
             WHERE employee_id = $4 AND telegram_group_id = $5
             RETURNING *`,
            [linkedEmployeeId || null, finalTgId, notes || null, employeeId, String(telegramGroupId)]
        );

        if (updateRes.rows.length === 0) {
            const insertRes = await pool.query(
                `INSERT INTO employee_group_memberships (
                    employee_id, telegram_group_id, role, status,
                    linked_employee_id, linked_telegram_id, linked_notes,
                    created_at, updated_at
                 ) VALUES ($1, $2, 'Telesale', 'ACTIVE', $3, $4, $5, NOW(), NOW())
                 RETURNING *`,
                [employeeId, String(telegramGroupId), linkedEmployeeId || null, finalTgId, notes || null]
            );
            return insertRes.rows[0];
        }

        return updateRes.rows[0];
    }

    /**
     * Tự động khớp đấu nối theo tên trùng hoặc tên gọi gần giống.
     */
    async function autoMatchTelesaleMappings(telegramGroupId) {
        const members = await findMembersInTelesaleGroup(telegramGroupId);
        const available = await getAvailableCheckinEmployees();
        let matchedCount = 0;

        for (const m of members) {
            if (m.linked_employee_id) continue; // Đã đấu nối rồi -> giữ nguyên

            const mNameClean = (m.full_name || '').trim().toLowerCase();
            if (!mNameClean) continue;

            // Tìm nhân sự có tên trùng hoặc tên gọi khớp
            let best = null;
            for (const cand of available) {
                // Không tự map vào chính hồ sơ Telesale không có điểm danh
                if (cand.id === m.id && !cand.telegram_id) continue;

                const cNameClean = (cand.full_name || '').trim().toLowerCase();
                if (cNameClean === mNameClean) {
                    best = cand;
                    break;
                }
                if (cNameClean.endsWith(' ' + mNameClean)) {
                    best = cand;
                }
            }

            if (best) {
                await updateTelesaleMapping({
                    telegramGroupId,
                    employeeId: m.id,
                    linkedEmployeeId: best.id,
                    linkedTelegramId: best.telegram_id,
                    notes: 'Hệ thống tự động đấu nối theo tên'
                });
                matchedCount++;
            }
        }

        return matchedCount;
    }

    /**
     * Ghi nhận phạt vi phạm muộn nộp báo cáo vào bảng tk_penalties.
     */
    async function createPenalty({ telegramGroupId, employeeId, dateStr, amount = 50000, reason }) {
        // Tìm UUID của nhóm trong telegram_groups
        const groupRes = await pool.query(
            `SELECT id FROM telegram_groups WHERE telegram_group_id = $1 LIMIT 1`,
            [String(telegramGroupId)]
        );
        const internalGroupId = groupRes.rows[0]?.id || null;

        // Tránh ghi phạt trùng cho cùng 1 ngày (hoặc cùng 1 lý do/mốc báo cáo)
        const existRes = await pool.query(
            `SELECT id FROM tk_penalties
             WHERE user_id = $1 AND date = $2 AND violation_type = 'LATE_REPORT'
               AND ($3::text IS NULL OR reason = $3)
             LIMIT 1`,
            [employeeId, dateStr, reason || null]
        );

        if (existRes.rows.length > 0) {
            return { ...existRes.rows[0], isNew: false };
        }

        const insertRes = await pool.query(
            `INSERT INTO tk_penalties (group_id, user_id, date, violation_type, amount, reason, is_paid)
             VALUES ($1, $2, $3, 'LATE_REPORT', $4, $5, FALSE)
             RETURNING *;`,
            [internalGroupId, employeeId, dateStr, amount, reason || 'Chậm nộp báo cáo Telesale sau 19:00']
        );
        return { ...insertRes.rows[0], isNew: true };
    }

    /**
     * Khóa chống trùng lặp tin nhắn cron telesale (nhắc nhở 18:00, phạt 19:00, tổng kết 19:01).
     * Trả về true nếu lock thành công (lần đầu gửi), false nếu đã được gửi trước đó.
     */
    async function acquireNotificationLock(dedupKey) {
        try {
            const res = await pool.query(
                `INSERT INTO telesale_cron_dedup (dedup_key)
                 VALUES ($1)
                 ON CONFLICT (dedup_key) DO NOTHING
                 RETURNING dedup_key;`,
                [dedupKey]
            );
            return res.rowCount > 0;
        } catch (e) {
            console.error('[Telesale Dedup Error]:', e.message);
            return true;
        }
    }

    /**
     * Kiểm tra xem khóa dedup đã tồn tại chưa (không cố tình chèn thêm).
     */
    async function hasNotificationLock(dedupKey) {
        try {
            const res = await pool.query(
                `SELECT 1 FROM telesale_cron_dedup WHERE dedup_key = $1 LIMIT 1;`,
                [dedupKey]
            );
            return res.rowCount > 0;
        } catch (e) {
            return false;
        }
    }

    /**
     * Lấy tổng kết các báo cáo trong ngày của cả nhóm (hỗ trợ lọc theo mốc giờ và gom nhóm dịch vụ/dự án).
     */
    async function getDailyGroupSummary(telegramGroupId, reportDate, reportSlot = null) {
        let query = `
            SELECT r.*, e.full_name
            FROM telesale_daily_reports r
            JOIN employees e ON e.id = r.employee_id
            WHERE r.telegram_group_id = $1 AND r.report_date = $2
        `;
        const params = [String(telegramGroupId), reportDate];
        if (reportSlot && reportSlot !== 'ALL') {
            params.push(reportSlot);
            query += ` AND r.report_slot = $${params.length}`;
        }
        query += ` ORDER BY r.tong_ds_hnay DESC, r.submitted_at ASC`;

        const result = await pool.query(query, params);

        const rows = result.rows;
        const dynamicTotals = {};
        const byService = {};
        const byProject = {};

        const totals = rows.reduce((acc, row) => {
            acc.so_nhan += Number(row.so_nhan || 0);
            acc.tong_vang += Number(row.so_trung_knc_vang || 0);
            acc.so_trung_knc_vang = acc.tong_vang;
            acc.tong_lich += Number(row.tong_lich || 0);
            acc.tong_toi += Number(row.tong_toi_hnay || 0);
            acc.tong_bong += Number(row.tong_bong_hnay || 0);
            acc.lich_ngay_mai += Number(row.lich_ngay_mai || 0);
            acc.tong_ds += Number(row.tong_ds_hnay || 0);

            const vals = row.report_values || {};
            for (const [k, v] of Object.entries(vals)) {
                const num = Number(v);
                if (!isNaN(num)) {
                    dynamicTotals[k] = (dynamicTotals[k] || 0) + num;
                }
            }

            // Gom nhóm theo Dịch vụ (phục vụ mẫu tổng hợp theo dịch vụ)
            const svcName = normalizeServiceName(row.service_name);
            if (svcName) {
                if (!byService[svcName]) {
                    byService[svcName] = { service_name: svcName, reports: [], totals: {} };
                }
                byService[svcName].reports.push(row);
                for (const [k, v] of Object.entries(vals)) {
                    const num = Number(v);
                    if (!isNaN(num)) {
                        byService[svcName].totals[k] = (byService[svcName].totals[k] || 0) + num;
                    }
                }
            }

            // Gom nhóm theo Dự án (nếu có)
            const prjName = (row.project_name || '').trim();
            if (prjName) {
                if (!byProject[prjName]) {
                    byProject[prjName] = { project_name: prjName, reports: [], totals: {} };
                }
                byProject[prjName].reports.push(row);
                for (const [k, v] of Object.entries(vals)) {
                    const num = Number(v);
                    if (!isNaN(num)) {
                        byProject[prjName].totals[k] = (byProject[prjName].totals[k] || 0) + num;
                    }
                }
            }

            return acc;
        }, { so_nhan: 0, tong_vang: 0, so_trung_knc_vang: 0, tong_lich: 0, tong_toi: 0, tong_bong: 0, lich_ngay_mai: 0, tong_ds: 0 });

        if (dynamicTotals['so_trung_knc_vang'] === undefined) {
            dynamicTotals['so_trung_knc_vang'] = totals.tong_vang;
        }

        return {
            reports: rows,
            totals,
            dynamicTotals,
            byService,
            byProject
        };
    }

    /**
     * Lấy cấu hình form động và lịch trình của nhóm Telesale.
     */
    async function getFormConfig(telegramGroupId) {
        const res = await pool.query(
            `SELECT * FROM telesale_form_configs WHERE telegram_group_id = $1`,
            [String(telegramGroupId)]
        );
        if (res.rows.length > 0) {
            const config = res.rows[0];
            let needsUpdate = false;
            let fields = config.fields;
            let scheduleSettings = config.schedule_settings;

            if (!fields || (Array.isArray(fields) && fields.length === 0)) {
                fields = DEFAULT_TELESALE_FIELDS;
                config.fields = DEFAULT_TELESALE_FIELDS;
                needsUpdate = true;
            }
            if (!scheduleSettings || (typeof scheduleSettings === 'object' && Object.keys(scheduleSettings).length === 0)) {
                scheduleSettings = DEFAULT_SCHEDULE_SETTINGS;
                config.schedule_settings = DEFAULT_SCHEDULE_SETTINGS;
                needsUpdate = true;
            }
            if (!config.features || (typeof config.features === 'object' && Object.keys(config.features).length === 0)) {
                config.features = DEFAULT_FEATURES;
            }
            if (!config.projects || !Array.isArray(config.projects)) {
                config.projects = [];
            }
            if (!config.services || !Array.isArray(config.services)) {
                config.services = [];
            }

            if (needsUpdate) {
                await pool.query(
                    `UPDATE telesale_form_configs
                     SET fields = $1, schedule_settings = $2, updated_at = NOW()
                     WHERE telegram_group_id = $3`,
                    [JSON.stringify(fields), JSON.stringify(scheduleSettings), String(telegramGroupId)]
                );
            }

            // Hỗ trợ ghi đè lịch trình theo ngày cụ thể (daily_overrides[YYYY-MM-DD])
            if (config.schedule_settings?.daily_overrides && typeof config.schedule_settings.daily_overrides === 'object') {
                const vnNow = new Date(Date.now() + 7 * 3600 * 1000);
                const todayStr = vnNow.toISOString().split('T')[0];
                const todayOverride = config.schedule_settings.daily_overrides[todayStr];
                if (todayOverride && typeof todayOverride === 'object') {
                    config.schedule_settings = {
                        ...config.schedule_settings,
                        ...todayOverride
                    };
                }
            }

            return config;
        }

        const groupRes = await pool.query(
            `SELECT group_name FROM telegram_groups WHERE telegram_group_id = $1`,
            [String(telegramGroupId)]
        );
        const groupName = groupRes.rows[0]?.group_name || 'Nhóm Telesale';

        const insertRes = await pool.query(
            `INSERT INTO telesale_form_configs (telegram_group_id, group_name, fields, schedule_settings, features, projects, services)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (telegram_group_id) DO UPDATE
             SET group_name = EXCLUDED.group_name
             RETURNING *`,
            [
                String(telegramGroupId),
                groupName,
                JSON.stringify(DEFAULT_TELESALE_FIELDS),
                JSON.stringify(DEFAULT_SCHEDULE_SETTINGS),
                JSON.stringify(DEFAULT_FEATURES),
                JSON.stringify([]),
                JSON.stringify([])
            ]
        );
        return insertRes.rows[0];
    }

    /**
     * Lưu/Cập nhật cấu hình form động, lịch trình, cài đặt Sheet hoặc tính năng phân loại (dự án/dịch vụ).
     */
    async function saveFormConfig({ telegramGroupId, groupName, fields, scheduleSettings, sheetSettings, features, projects, services }) {
        const res = await pool.query(
            `INSERT INTO telesale_form_configs (telegram_group_id, group_name, fields, schedule_settings, sheet_settings, features, projects, services, updated_at)
             VALUES ($1, $2, COALESCE($3, '[]'::jsonb), COALESCE($4, '{}'::jsonb), COALESCE($5, '{"auto_sync_headers": true}'::jsonb), COALESCE($6, $9::jsonb), COALESCE($7, '[]'::jsonb), COALESCE($8, '[]'::jsonb), NOW())
             ON CONFLICT (telegram_group_id) DO UPDATE SET
                group_name = COALESCE(EXCLUDED.group_name, telesale_form_configs.group_name),
                fields = CASE WHEN $3 IS NOT NULL THEN EXCLUDED.fields ELSE telesale_form_configs.fields END,
                schedule_settings = CASE WHEN $4 IS NOT NULL THEN EXCLUDED.schedule_settings ELSE telesale_form_configs.schedule_settings END,
                sheet_settings = CASE WHEN $5 IS NOT NULL THEN EXCLUDED.sheet_settings ELSE telesale_form_configs.sheet_settings END,
                features = CASE WHEN $6 IS NOT NULL THEN EXCLUDED.features ELSE telesale_form_configs.features END,
                projects = CASE WHEN $7 IS NOT NULL THEN EXCLUDED.projects ELSE telesale_form_configs.projects END,
                services = CASE WHEN $8 IS NOT NULL THEN EXCLUDED.services ELSE telesale_form_configs.services END,
                updated_at = NOW()
             RETURNING *`,
            [
                String(telegramGroupId),
                groupName || null,
                fields !== undefined ? JSON.stringify(fields) : null,
                scheduleSettings !== undefined ? JSON.stringify(scheduleSettings) : null,
                sheetSettings !== undefined ? JSON.stringify(sheetSettings) : null,
                features !== undefined ? JSON.stringify(features) : null,
                projects !== undefined ? JSON.stringify(projects) : null,
                services !== undefined ? JSON.stringify(services) : null,
                JSON.stringify(DEFAULT_FEATURES)
            ]
        );
        return res.rows[0];
    }

    /**
     * Tổng hợp cộng dồn cả tháng theo từng nhân sự (kèm telegram_id để lọc chính xác theo nick nộp báo cáo).
     */
    async function getMonthlyEmployeeSummary({ telegramGroupId, fromDate, toDate }) {
        const res = await pool.query(
            `SELECT
                COALESCE(e.full_name, r.employee_name, 'Nhân sự') AS full_name,
                MAX(e.id::text) AS employee_id,
                ARRAY_REMOVE(ARRAY_AGG(DISTINCT NULLIF(TRIM(e.telegram_id), '')), NULL) AS telegram_ids,
                COUNT(DISTINCT r.report_date)::int AS report_days,
                COALESCE(SUM(COALESCE(NULLIF((r.report_values->>'so_nhan'), '')::numeric, r.so_nhan, 0)), 0)::numeric AS so_nhan,
                COALESCE(SUM(COALESCE(NULLIF((r.report_values->>'toi_moi'), '')::numeric, 0)), 0)::numeric AS toi_moi,
                COALESCE(SUM(COALESCE(NULLIF((r.report_values->>'toi_cu'), '')::numeric, 0)), 0)::numeric AS toi_cu,
                COALESCE(SUM(COALESCE(NULLIF((r.report_values->>'tong_toi_hnay'), '')::numeric, r.tong_toi_hnay, 0)), 0)::numeric AS tong_toi,
                COALESCE(SUM(COALESCE(NULLIF((r.report_values->>'lich_hen_hom_nay'), '')::numeric, r.tong_lich, 0)), 0)::numeric AS lich_hen,
                COALESCE(SUM(COALESCE(NULLIF((r.report_values->>'lich_ngay_mai'), '')::numeric, r.lich_ngay_mai, 0)), 0)::numeric AS lich_ngay_mai,
                COALESCE(SUM(COALESCE(NULLIF((r.report_values->>'tong_bong_hnay'), '')::numeric, r.tong_bong_hnay, 0)), 0)::numeric AS tong_bong,
                COALESCE(SUM(COALESCE(NULLIF((r.report_values->>'ds_moi'), '')::numeric, 0)), 0)::numeric AS ds_moi,
                COALESCE(SUM(COALESCE(NULLIF((r.report_values->>'ds_cu'), '')::numeric, 0)), 0)::numeric AS ds_cu,
                COALESCE(SUM(COALESCE(NULLIF((r.report_values->>'tong_ds_hnay'), '')::numeric, r.tong_ds_hnay, 0)), 0)::numeric AS tong_ds
             FROM telesale_daily_reports r
             LEFT JOIN employees e ON r.employee_id = e.id
             WHERE r.telegram_group_id = $1
               AND r.report_date >= $2::date
               AND r.report_date <= $3::date
             GROUP BY COALESCE(e.full_name, r.employee_name, 'Nhân sự')
             ORDER BY tong_ds DESC, tong_toi DESC, full_name ASC`,
            [String(telegramGroupId), fromDate, toDate]
        );
        return res.rows.map(row => {
            const soNhan = Number(row.so_nhan || 0);
            const toiMoi = Number(row.toi_moi || 0);
            const toiCu = Number(row.toi_cu || 0);
            const tongToi = Number(row.tong_toi || 0) || (toiMoi + toiCu);
            const dsMoi = Number(row.ds_moi || 0);
            const dsCu = Number(row.ds_cu || 0);
            const tongDs = Number(row.tong_ds || 0) || (dsMoi + dsCu);
            const tgIds = [];
            for (const raw of (row.telegram_ids || [])) {
                String(raw || '').replace(/\s+/g, '').split(',').filter(Boolean).forEach(t => tgIds.push(t));
            }
            return {
                employee_id: row.employee_id || null,
                telegram_ids: Array.from(new Set(tgIds)),
                full_name: row.full_name,
                report_days: Number(row.report_days || 0),
                so_nhan: soNhan,
                toi_moi: toiMoi,
                toi_cu: toiCu,
                tong_toi: tongToi,
                lich_hen: Number(row.lich_hen || 0),
                lich_ngay_mai: Number(row.lich_ngay_mai || 0),
                tong_bong: Number(row.tong_bong || 0),
                ds_moi: dsMoi,
                ds_cu: dsCu,
                tong_ds: tongDs
            };
        });
    }

    return {
        upsertDailyReport,
        getDailyReport,
        getDailyReportsByEmployee,
        getHourlyCumulativeValues,
        getMonthlyCumulativeValues,
        getMonthlyTeamSummaryByProject,
        getMonthlyEmployeeSummary,
        getMonthlyPreviousRevenue,
        findEmployeeByTelegramId,
        findEmployeeByName,
        getTelesaleSheetSettings,
        findOrCreateEmployee,
        linkTelegramIdIfEmpty,
        findActiveTelesaleGroups,
        findMembersInTelesaleGroup,
        findReportedEmployeeIds,
        countReportedEmployees,
        findOffDutyEmployeeIds,
        findOnLeaveEmployeeIds,
        createPenalty,
        getDailyGroupSummary,
        getActiveServices,
        hasEmployeeWorkedToday,
        getEmployeeAttendanceStatus,
        getTelesaleMappings,
        getAvailableCheckinEmployees,
        updateTelesaleMapping,
        autoMatchTelesaleMappings,
        getFormConfig,
        saveFormConfig,
        acquireNotificationLock,
        hasNotificationLock,
        deleteDailyReportsNotInServices,
        deleteDailyReportsNotInItems,
        getProjectServicesMapping
    };
}
