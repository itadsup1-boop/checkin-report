/**
 * REST API Web Admin cho tab Báo Cáo Cơ Sở (trên Express port 3001).
 * Mọi route nằm dưới `/api/admin/branch-report/*` và tuân thủ phân quyền `allowedGroupIds`.
 */

import multer from 'multer';
import {
    aggregateBranchSummary,
    validateAndComputeReport,
    validateSupplementValues
} from '../../domain/branch-report-rules.js';
import { getTodayDateVN } from '../../application/branch-report-service.js';
import {
    buildHistoricalTemplateWorkbook,
    parseAndValidateImportBuffer
} from '../../infrastructure/excel/branch-report-excel.js';

const excelUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 }
});

export function registerBranchReportAdminRoutes({
    app,
    adminAuth,
    repository,
    branchReportService,
    botUrl = 'http://localhost:3009'
}) {
    if (!app) return;

    const getAuth = adminAuth?.getAdminAuthContext || (async () => ({ isSuperAdmin: true, allowedGroupIds: [] }));

    function canAccessGroup(auth, telegramGroupId) {
        if (auth.isSuperAdmin) return true;
        return (auth.allowedGroupIds || []).includes(String(telegramGroupId));
    }

    // 1. Danh sách các nhóm cơ sở (bot_role = 'branch_report') mà Admin được quản lý
    app.get('/api/admin/branch-report/groups', async (req, res) => {
        try {
            const auth = await getAuth(req);
            const allGroups = await repository.findActiveBranchReportGroups();
            const visible = auth.isSuperAdmin
                ? allGroups
                : allGroups.filter(g => (auth.allowedGroupIds || []).includes(String(g.telegram_group_id)));
            return res.json({ ok: true, groups: visible });
        } catch (err) {
            console.error('[BranchReport Admin] GET groups error:', err);
            return res.status(500).json({ error: err.message });
        }
    });

    // 1b. Tự động tổng hợp số liệu đón khách & doanh số đã duyệt từ Xét duyệt để đối soát với BCDS
    app.get('/api/admin/branch-report/auto-sales', async (req, res) => {
        try {
            const telegramGroupId = String(req.query.telegram_group_id || '').trim();
            const reportDate = String(req.query.date || getTodayDateVN()).trim();
            if (!telegramGroupId) return res.status(400).json({ error: 'Thiếu telegram_group_id' });
            const auth = await getAuth(req);
            if (!canAccessGroup(auth, telegramGroupId)) {
                return res.status(403).json({ error: 'Bạn không có quyền truy cập nhóm này' });
            }
            const data = await repository.aggregateApprovedSalesForBranch({ telegramGroupId, reportDate });
            return res.json({ ok: true, date: reportDate, ...data });
        } catch (err) {
            console.error('[BranchReport Admin] GET auto-sales error:', err);
            return res.status(500).json({ error: err.message });
        }
    });

    // 2. Lấy cấu hình form + giờ nhắc/chốt của 1 nhóm
    app.get('/api/admin/branch-report/config', async (req, res) => {
        try {
            const telegramGroupId = String(req.query.telegram_group_id || '').trim();
            if (!telegramGroupId) {
                return res.status(400).json({ error: 'Thiếu telegram_group_id' });
            }
            const auth = await getAuth(req);
            if (!canAccessGroup(auth, telegramGroupId)) {
                return res.status(403).json({ error: 'Bạn không có quyền truy cập nhóm này' });
            }
            const config = await repository.getConfig(telegramGroupId);
            return res.json({ ok: true, config });
        } catch (err) {
            console.error('[BranchReport Admin] GET config error:', err);
            return res.status(500).json({ error: err.message });
        }
    });

    // 3. Lưu cấu hình form (thêm/bớt/sửa trường nhân viên, trường bổ sung tổng team, giờ nhắc/chốt)
    app.put('/api/admin/branch-report/config', async (req, res) => {
        try {
            const { telegram_group_id, staff_fields, supplement_fields, positions, features } = req.body || {};
            const telegramGroupId = String(telegram_group_id || '').trim();
            if (!telegramGroupId) {
                return res.status(400).json({ error: 'Thiếu telegram_group_id' });
            }
            const auth = await getAuth(req);
            if (!canAccessGroup(auth, telegramGroupId)) {
                return res.status(403).json({ error: 'Bạn không có quyền chỉnh sửa nhóm này' });
            }

            const saved = await repository.saveConfig({
                telegramGroupId,
                staffFields: staff_fields,
                supplementFields: supplement_fields,
                positions,
                features,
                updatedBy: `admin:${req.admin?.id || 'system'}`
            });

            return res.json({ ok: true, config: saved });
        } catch (err) {
            console.error('[BranchReport Admin] PUT config error:', err);
            return res.status(500).json({ error: err.message });
        }
    });

    // 4. Sao chép cấu hình sang các nhóm cơ sở khác
    app.post('/api/admin/branch-report/config/copy', async (req, res) => {
        try {
            const { source_group_id, target_group_ids } = req.body || {};
            if (!source_group_id || !Array.isArray(target_group_ids) || target_group_ids.length === 0) {
                return res.status(400).json({ error: 'Thiếu nhóm nguồn hoặc danh sách nhóm đích' });
            }
            const auth = await getAuth(req);
            if (!canAccessGroup(auth, source_group_id)) {
                return res.status(403).json({ error: 'Không có quyền đọc cấu hình nhóm nguồn' });
            }

            const sourceConfig = await repository.getConfig(source_group_id);
            const copied = [];
            for (const targetId of target_group_ids) {
                if (!canAccessGroup(auth, targetId)) continue;
                await repository.saveConfig({
                    telegramGroupId: targetId,
                    staffFields: sourceConfig.staff_fields,
                    supplementFields: sourceConfig.supplement_fields,
                    positions: sourceConfig.positions,
                    features: sourceConfig.features,
                    updatedBy: `admin:${req.admin?.id || 'system'}`
                });
                copied.push(String(targetId));
            }

            return res.json({ ok: true, copied });
        } catch (err) {
            console.error('[BranchReport Admin] POST copy config error:', err);
            return res.status(500).json({ error: err.message });
        }
    });

    // 5. Tổng quan ngày / khoảng ngày (báo cáo nhân viên, tổng hợp team, dữ liệu bổ sung Admin, danh sách nghỉ/chưa nộp)
    app.get('/api/admin/branch-report/overview', async (req, res) => {
        res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        try {
            const telegramGroupId = String(req.query.telegram_group_id || '').trim();
            const reportDate = String(req.query.report_date || getTodayDateVN()).slice(0, 10);
            const startDate = req.query.start_date ? String(req.query.start_date).slice(0, 10) : null;
            const endDate = req.query.end_date ? String(req.query.end_date).slice(0, 10) : null;
            if (!telegramGroupId) {
                return res.status(400).json({ error: 'Thiếu telegram_group_id' });
            }
            const auth = await getAuth(req);
            if (!canAccessGroup(auth, telegramGroupId)) {
                return res.status(403).json({ error: 'Bạn không có quyền xem nhóm này' });
            }

            const overview = await branchReportService.getDailyOverview({
                telegramGroupId,
                reportDate: endDate || reportDate,
                startDate: startDate || reportDate,
                endDate: endDate || reportDate
            });

            return res.json({ ok: true, ...overview });
        } catch (err) {
            console.error('[BranchReport Admin] GET overview error:', err);
            return res.status(500).json({ error: err.message });
        }
    });

    // 6. Tra cứu danh sách báo cáo theo khoảng ngày
    app.get('/api/admin/branch-report/reports', async (req, res) => {
        try {
            const telegramGroupId = String(req.query.telegram_group_id || '').trim();
            const today = getTodayDateVN();
            const startDate = String(req.query.start_date || today).slice(0, 10);
            const endDate = String(req.query.end_date || today).slice(0, 10);
            if (!telegramGroupId) {
                return res.status(400).json({ error: 'Thiếu telegram_group_id' });
            }
            const auth = await getAuth(req);
            if (!canAccessGroup(auth, telegramGroupId)) {
                return res.status(403).json({ error: 'Bạn không có quyền xem nhóm này' });
            }

            const config = await repository.getConfig(telegramGroupId);
            const reports = await repository.findReportsByGroupAndRange({
                telegramGroupId,
                startDate,
                endDate
            });
            const phones = await repository.getBranchPhoneCounts?.(telegramGroupId, startDate, endDate);
            const aggregate = aggregateBranchSummary({
                phoneCounts: phones?.range,
                reports,
                supplement: null,
                staffFields: config.staff_fields,
                supplementFields: config.supplement_fields
            });

            return res.json({ ok: true, config, reports, aggregate });
        } catch (err) {
            console.error('[BranchReport Admin] GET reports error:', err);
            return res.status(500).json({ error: err.message });
        }
    });

    // 7. Admin sửa 1 báo cáo nhân viên
    app.put('/api/admin/branch-report/reports/:id', async (req, res) => {
        try {
            const existing = await repository.findReportById(req.params.id);
            if (!existing) {
                return res.status(404).json({ error: 'Không tìm thấy báo cáo' });
            }
            const auth = await getAuth(req);
            if (!canAccessGroup(auth, existing.telegram_group_id)) {
                return res.status(403).json({ error: 'Bạn không có quyền sửa báo cáo nhóm này' });
            }

            const config = await repository.getConfig(existing.telegram_group_id);
            const validation = validateAndComputeReport({
                staffName: req.body.staff_name ?? existing.staff_name,
                position: req.body.position ?? existing.position,
                rawValues: req.body.form_values || existing.form_values,
                staffFields: config.staff_fields,
                crossCheckMode: 'OFF',
                ignoreWarnings: true
            });
            if (!validation.ok) {
                return res.status(400).json({ error: validation.errors.join('; ') });
            }

            const updated = await repository.updateReportById({
                id: existing.id,
                staffName: validation.staffName,
                position: validation.position,
                formValues: validation.formValues,
                computedValues: validation.computedValues,
                fieldsSnapshot: validation.fieldsSnapshot,
                submittedBy: `admin:${req.admin?.id || 'system'}`
            });
            return res.json({ ok: true, report: updated });
        } catch (err) {
            console.error('[BranchReport Admin] PUT report error:', err);
            return res.status(500).json({ error: err.message });
        }
    });

    // 8. Admin xóa 1 báo cáo nhân viên
    app.delete('/api/admin/branch-report/reports/:id', async (req, res) => {
        try {
            const existing = await repository.findReportById(req.params.id);
            if (!existing) {
                return res.status(404).json({ error: 'Không tìm thấy báo cáo' });
            }
            const auth = await getAuth(req);
            if (!canAccessGroup(auth, existing.telegram_group_id)) {
                return res.status(403).json({ error: 'Bạn không có quyền xóa báo cáo nhóm này' });
            }
            await repository.deleteReportById(existing.id);
            return res.json({ ok: true });
        } catch (err) {
            console.error('[BranchReport Admin] DELETE report error:', err);
            return res.status(500).json({ error: err.message });
        }
    });

    // 9. Admin lưu dữ liệu bổ sung tổng team theo ngày
    app.put('/api/admin/branch-report/supplement', async (req, res) => {
        try {
            const { telegram_group_id, report_date, supplement_values, admin_note } = req.body || {};
            const telegramGroupId = String(telegram_group_id || '').trim();
            const reportDate = String(report_date || getTodayDateVN()).slice(0, 10);
            if (!telegramGroupId) {
                return res.status(400).json({ error: 'Thiếu telegram_group_id' });
            }
            const auth = await getAuth(req);
            if (!canAccessGroup(auth, telegramGroupId)) {
                return res.status(403).json({ error: 'Bạn không có quyền chỉnh sửa nhóm này' });
            }

            const config = await repository.getConfig(telegramGroupId);
            const validation = validateSupplementValues({
                rawValues: supplement_values || {},
                supplementFields: config.supplement_fields
            });
            if (!validation.ok) {
                return res.status(400).json({ error: validation.errors.join('; ') });
            }

            const saved = await repository.upsertSupplement({
                telegramGroupId,
                reportDate,
                supplementValues: validation.values,
                fieldsSnapshot: validation.fieldsSnapshot,
                adminNote: admin_note || '',
                updatedBy: `admin:${req.admin?.id || 'system'}`
            });

            if (typeof branchReportService.syncDayToSheet === 'function') {
                branchReportService.syncDayToSheet({ telegramGroupId, reportDate }).catch(err => {
                    console.error('[BranchReport Sheet] Lỗi đồng bộ sau lưu bổ sung team:', err.message || err);
                });
            }

            return res.json({ ok: true, supplement: saved });
        } catch (err) {
            console.error('[BranchReport Admin] PUT supplement error:', err);
            return res.status(500).json({ error: err.message });
        }
    });

    // 10. Quản lý phê duyệt nghỉ / miễn báo cáo riêng (KHÔNG tác động bảng timekeep)
    app.post('/api/admin/branch-report/exemptions', async (req, res) => {
        try {
            const { telegram_group_id, employee_id, telegram_id, staff_name, report_date, reason } = req.body || {};
            const telegramGroupId = String(telegram_group_id || '').trim();
            const reportDate = String(report_date || getTodayDateVN()).slice(0, 10);
            if (!telegramGroupId || !telegram_id) {
                return res.status(400).json({ error: 'Thiếu telegram_group_id hoặc telegram_id' });
            }
            const auth = await getAuth(req);
            if (!canAccessGroup(auth, telegramGroupId)) {
                return res.status(403).json({ error: 'Bạn không có quyền duyệt nghỉ nhóm này' });
            }

            const saved = await repository.upsertExemption({
                telegramGroupId,
                employeeId: employee_id || null,
                telegramId: String(telegram_id),
                staffName: staff_name || '',
                reportDate,
                reason: reason || 'Quản lý duyệt nghỉ',
                approvedBy: `admin:${req.admin?.id || 'system'}`
            });
            return res.json({ ok: true, exemption: saved });
        } catch (err) {
            console.error('[BranchReport Admin] POST exemption error:', err);
            return res.status(500).json({ error: err.message });
        }
    });

    // 11. Hủy phê duyệt miễn báo cáo
    app.delete('/api/admin/branch-report/exemptions/:id', async (req, res) => {
        try {
            const existing = await repository.findExemptionById(req.params.id);
            if (!existing) {
                return res.status(404).json({ error: 'Không tìm thấy bản ghi miễn báo cáo' });
            }
            const auth = await getAuth(req);
            if (!canAccessGroup(auth, existing.telegram_group_id)) {
                return res.status(403).json({ error: 'Bạn không có quyền hủy miễn báo cáo nhóm này' });
            }
            await repository.deleteExemptionById(existing.id);
            return res.json({ ok: true });
        } catch (err) {
            console.error('[BranchReport Admin] DELETE exemption error:', err);
            return res.status(500).json({ error: err.message });
        }
    });

    // 11b. Cập nhật KPI tháng của từng nhân viên (tách KPI Khách mới theo TBB * Khách tới & KPI Khách cũ theo DS tổng)
    app.put('/api/admin/branch-report/kpi', async (req, res) => {
        try {
            const {
                telegram_group_id,
                telegram_id,
                staff_name,
                month_key,
                monthly_kpi_target,
                new_customer_tbb_target,
                new_customer_visit_target,
                new_customer_ds_target,
                old_customer_ds_target,
                require_new_kpi,
                require_old_kpi
            } = req.body || {};
            const telegramGroupId = String(telegram_group_id || '').trim();
            const telegramId = String(telegram_id || '').trim();
            const monthKey = String(month_key || getTodayDateVN().slice(0, 7)).slice(0, 7);
            if (!telegramGroupId || !telegramId) {
                return res.status(400).json({ error: 'Thiếu telegram_group_id hoặc telegram_id' });
            }
            const auth = await getAuth(req);
            if (!canAccessGroup(auth, telegramGroupId)) {
                return res.status(403).json({ error: 'Bạn không có quyền chỉnh sửa KPI nhóm này' });
            }

            const tbb = Math.max(0, Number(new_customer_tbb_target) || 0);
            const visits = Math.max(0, Number(new_customer_visit_target) || 0);
            const oldDs = Math.max(0, Number(old_customer_ds_target) || 0);
            const reqNew = Boolean(require_new_kpi);
            const reqOld = Boolean(require_old_kpi);

            if (reqNew && (tbb <= 0 || visits <= 0)) {
                return res.status(400).json({
                    error: 'Đang bật điều kiện Bắt buộc KPI khách mới — vui lòng nhập cả TBB mục tiêu và Lượng khách tới (> 0).'
                });
            }
            if (reqOld && oldDs <= 0) {
                return res.status(400).json({
                    error: 'Đang bật điều kiện Bắt buộc KPI khách cũ — vui lòng nhập DS khách cũ mục tiêu (> 0).'
                });
            }

            const saved = await repository.upsertEmployeeKpi({
                telegramGroupId,
                telegramId,
                staffName: staff_name || '',
                monthKey,
                monthlyKpiTarget: Number(monthly_kpi_target) || 0,
                newCustomerTbbTarget: tbb,
                newCustomerVisitTarget: visits,
                newCustomerDsTarget: Number(new_customer_ds_target) || 0,
                oldCustomerDsTarget: oldDs,
                requireNewKpi: reqNew,
                requireOldKpi: reqOld,
                updatedBy: `admin:${req.admin?.id || 'system'}`
            });

            if (typeof branchReportService.syncDayToSheet === 'function') {
                branchReportService.syncDayToSheet({ telegramGroupId, reportDate: getTodayDateVN() }).catch(err => {
                    console.error('[BranchReport Sheet] Lỗi đồng bộ sau cập nhật KPI:', err.message || err);
                });
            }

            return res.json({ ok: true, kpi: saved });
        } catch (err) {
            console.error('[BranchReport Admin] PUT kpi error:', err);
            return res.status(500).json({ error: err.message });
        }
    });

    // 11c. Xóa KPI tháng của 1 nhân viên
    app.delete('/api/admin/branch-report/kpi', async (req, res) => {
        try {
            const src = { ...(req.query || {}), ...(req.body || {}) };
            const telegramGroupId = String(src.telegram_group_id || '').trim();
            const telegramId = String(src.telegram_id || '').trim();
            const monthKey = String(src.month_key || getTodayDateVN().slice(0, 7)).slice(0, 7);
            if (!telegramGroupId || !telegramId) {
                return res.status(400).json({ error: 'Thiếu telegram_group_id hoặc telegram_id' });
            }
            const auth = await getAuth(req);
            if (!canAccessGroup(auth, telegramGroupId)) {
                return res.status(403).json({ error: 'Bạn không có quyền xóa KPI nhóm này' });
            }

            await repository.deleteEmployeeKpi({ telegramGroupId, telegramId, monthKey });

            if (typeof branchReportService.syncDayToSheet === 'function') {
                branchReportService.syncDayToSheet({ telegramGroupId, reportDate: getTodayDateVN() }).catch(err => {
                    console.error('[BranchReport Sheet] Lỗi đồng bộ sau xóa KPI:', err.message || err);
                });
            }

            return res.json({ ok: true });
        } catch (err) {
            console.error('[BranchReport Admin] DELETE kpi error:', err);
            return res.status(500).json({ error: err.message });
        }
    });

    // 12. Gửi nhắc việc hoặc gửi tổng hợp cuối ngày thủ công lên Telegram
    app.post('/api/admin/branch-report/trigger', async (req, res) => {
        try {
            const { telegram_group_id, action, report_date } = req.body || {};
            const telegramGroupId = String(telegram_group_id || '').trim();
            if (!telegramGroupId || !['reminder', 'summary'].includes(action)) {
                return res.status(400).json({ error: 'Thiếu telegram_group_id hoặc action không hợp lệ' });
            }
            const auth = await getAuth(req);
            if (!canAccessGroup(auth, telegramGroupId)) {
                return res.status(403).json({ error: 'Bạn không có quyền gửi thông báo cho nhóm này' });
            }

            const response = await fetch(`${botUrl}/api/branch-report/internal/trigger`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action,
                    telegramGroupId,
                    reportDate: report_date || getTodayDateVN()
                })
            });
            const data = await response.json();
            if (!response.ok) {
                return res.status(response.status).json({ error: data.message || 'Lỗi khi gửi sang bot' });
            }
            return res.json(data);
        } catch (err) {
            console.error('[BranchReport Admin] POST trigger error:', err);
            return res.status(500).json({ error: err.message });
        }
    });

    // 13. Xuất / đồng bộ dữ liệu ngày & BC tổng tự động tháng lên Google Sheet của cơ sở
    app.post('/api/admin/branch-report/sync-sheet', async (req, res) => {
        try {
            const { telegram_group_id, report_date } = req.body || {};
            const telegramGroupId = String(telegram_group_id || '').trim();
            const reportDate = String(report_date || getTodayDateVN()).slice(0, 10);
            if (!telegramGroupId) {
                return res.status(400).json({ error: 'Thiếu telegram_group_id' });
            }
            const auth = await getAuth(req);
            if (!canAccessGroup(auth, telegramGroupId)) {
                return res.status(403).json({ error: 'Bạn không có quyền đồng bộ Sheet cho nhóm này' });
            }
            const result = await branchReportService.syncDayToSheet({ telegramGroupId, reportDate });
            if (!result?.ok) {
                return res.status(result?.status || 400).json({ error: result?.message || 'Không thể đồng bộ Google Sheet.' });
            }
            return res.json(result);
        } catch (err) {
            console.error('[BranchReport Admin] POST sync-sheet error:', err);
            return res.status(500).json({ error: err.message });
        }
    });

    // 14. Tải file Excel mẫu (.xlsx) nhập dữ liệu quá khứ theo đúng form của cơ sở
    app.get('/api/admin/branch-report/import/template', async (req, res) => {
        try {
            const telegramGroupId = String(req.query.telegram_group_id || '').trim();
            if (!telegramGroupId) {
                return res.status(400).json({ error: 'Thiếu telegram_group_id' });
            }
            const auth = await getAuth(req);
            if (!canAccessGroup(auth, telegramGroupId)) {
                return res.status(403).json({ error: 'Bạn không có quyền truy cập nhóm này' });
            }

            const group = await repository.findGroupByTelegramId(telegramGroupId);
            if (!group) {
                return res.status(404).json({ error: 'Không tìm thấy nhóm cơ sở' });
            }
            const config = await repository.getConfig(telegramGroupId);
            const members = await repository.findActiveGroupMembers(telegramGroupId);
            const buffer = await buildHistoricalTemplateWorkbook({
                groupName: group.group_name,
                config,
                members
            });

            const safeName = String(group.group_name || 'co_so')
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .replace(/[^a-zA-Z0-9]+/g, '_')
                .replace(/^_+|_+$/g, '')
                .slice(0, 40) || 'co_so';
            const filename = `Mau_Bao_Cao_Qua_Khu_${safeName}.xlsx`;

            res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
            return res.send(buffer);
        } catch (err) {
            console.error('[BranchReport Admin] GET import/template error:', err);
            return res.status(500).json({ error: err.message });
        }
    });

    // 15. Upload file Excel quá khứ để kiểm tra & xem trước (KHÔNG ghi DB)
    app.post('/api/admin/branch-report/import/preview', excelUpload.single('file'), async (req, res) => {
        try {
            const telegramGroupId = String(req.body?.telegram_group_id || req.query?.telegram_group_id || '').trim();
            if (!telegramGroupId) {
                return res.status(400).json({ error: 'Thiếu telegram_group_id' });
            }
            const auth = await getAuth(req);
            if (!canAccessGroup(auth, telegramGroupId)) {
                return res.status(403).json({ error: 'Bạn không có quyền tải file lên cho nhóm này' });
            }
            if (!req.file || !req.file.buffer) {
                return res.status(400).json({ error: 'Vui lòng chọn file Excel (.xlsx) để tải lên.' });
            }

            const config = await repository.getConfig(telegramGroupId);
            const members = await repository.findActiveGroupMembers(telegramGroupId);
            const todayDateVN = getTodayDateVN();

            // Lần đọc 1 để lấy tập ngày, sau đó truy vấn báo cáo trùng trong 1 query duy nhất
            const firstPass = await parseAndValidateImportBuffer({
                buffer: req.file.buffer,
                config,
                members,
                existingReports: [],
                todayDateVN
            });
            if (!firstPass.ok) {
                return res.status(400).json({ ok: false, error: firstPass.fileError });
            }

            const dates = firstPass.rows.map(r => r.reportDate).filter(Boolean);
            const existingReports = await repository.findReportsByGroupAndDates({ telegramGroupId, dates });

            const result = await parseAndValidateImportBuffer({
                buffer: req.file.buffer,
                config,
                members,
                existingReports,
                todayDateVN
            });

            return res.json({
                ok: true,
                fileName: req.file.originalname || 'import.xlsx',
                ...result
            });
        } catch (err) {
            console.error('[BranchReport Admin] POST import/preview error:', err);
            return res.status(500).json({ error: err.message });
        }
    });

    // 16. Đồng bộ chính thức dữ liệu quá khứ từ bản xem trước vào DB + Google Sheet
    app.post('/api/admin/branch-report/import/commit', async (req, res) => {
        try {
            const { telegram_group_id, rows = [], conflict_mode = 'skip_existing' } = req.body || {};
            const telegramGroupId = String(telegram_group_id || '').trim();
            if (!telegramGroupId) {
                return res.status(400).json({ error: 'Thiếu telegram_group_id' });
            }
            const auth = await getAuth(req);
            if (!canAccessGroup(auth, telegramGroupId)) {
                return res.status(403).json({ error: 'Bạn không có quyền đồng bộ dữ liệu nhóm này' });
            }
            if (!Array.isArray(rows) || rows.length === 0) {
                return res.status(400).json({ error: 'Không có dòng dữ liệu hợp lệ nào để đồng bộ.' });
            }

            const config = await repository.getConfig(telegramGroupId);
            const todayDateVN = getTodayDateVN();
            const overwrite = conflict_mode === 'overwrite';

            const candidateDates = rows.map(r => String(r.reportDate || '').slice(0, 10)).filter(Boolean);
            const existingReports = await repository.findReportsByGroupAndDates({
                telegramGroupId,
                dates: candidateDates
            });
            const existingKeys = new Set(
                existingReports.map(r => `${String(r.telegram_id)}::${String(r.report_date).slice(0, 10)}`)
            );

            let importedCount = 0;
            let overwrittenCount = 0;
            let skippedConflictCount = 0;
            let skippedErrorCount = 0;
            const syncedDatesSet = new Set();
            const importedItems = [];

            for (const row of rows) {
                const reportDate = String(row.reportDate || '').slice(0, 10);
                const telegramId = String(row.telegramId || '').trim();
                const staffName = String(row.staffName || '').trim();
                if (!reportDate || reportDate > todayDateVN || !telegramId || !staffName) {
                    skippedErrorCount += 1;
                    continue;
                }

                const validation = validateAndComputeReport({
                    staffName,
                    position: row.position || '',
                    rawValues: row.formValues || {},
                    staffFields: config.staff_fields,
                    crossCheckMode: config.features.cross_check_mode,
                    ignoreWarnings: true
                });
                if (!validation.ok) {
                    skippedErrorCount += 1;
                    continue;
                }

                const key = `${telegramId}::${reportDate}`;
                const alreadyExists = existingKeys.has(key);
                if (alreadyExists && !overwrite) {
                    skippedConflictCount += 1;
                    continue;
                }

                const saved = await repository.upsertDailyReport({
                    telegramGroupId,
                    employeeId: row.employeeId || null,
                    telegramId,
                    reportDate,
                    staffName: validation.staffName,
                    position: validation.position,
                    formValues: validation.formValues,
                    computedValues: validation.computedValues,
                    fieldsSnapshot: validation.fieldsSnapshot,
                    schemaVersion: config.schema_version || 1,
                    submittedBy: `admin:${req.admin?.id || 'system'}`,
                    source: 'IMPORT'
                });

                existingKeys.add(key);
                syncedDatesSet.add(reportDate);
                importedItems.push({
                    reportDate,
                    staffName: saved.staff_name,
                    tongDon: Number(saved.computed_values?.tong_don || 0),
                    tongDs: Number(saved.computed_values?.tong_ds || 0),
                    action: alreadyExists ? 'OVERWRITTEN' : 'INSERTED'
                });
                if (alreadyExists) overwrittenCount += 1;
                else importedCount += 1;
            }

            const syncedDates = Array.from(syncedDatesSet).sort();
            let sheetSyncResult = null;
            if (syncedDates.length > 0 && typeof branchReportService.syncDayToSheet === 'function') {
                // Đồng bộ từng ngày đã nhập lên Google Sheet (tối đa 31 ngày / 1 đợt để tránh nghẽn quota)
                const datesToSync = syncedDates.slice(-31);
                for (const d of datesToSync) {
                    try {
                        sheetSyncResult = await branchReportService.syncDayToSheet({ telegramGroupId, reportDate: d });
                    } catch (syncErr) {
                        console.error(`[BranchReport Import] Lỗi đồng bộ Sheet ngày ${d}:`, syncErr.message || syncErr);
                    }
                }
            }

            return res.json({
                ok: true,
                importedCount,
                overwrittenCount,
                skippedConflictCount,
                skippedErrorCount,
                syncedDates,
                latestDate: syncedDates[syncedDates.length - 1] || null,
                importedItems,
                sheetSync: sheetSyncResult?.ok ? {
                    sheetUrl: sheetSyncResult.sheetUrl,
                    sheetTitle: sheetSyncResult.sheetTitle
                } : null
            });
        } catch (err) {
            console.error('[BranchReport Admin] POST import/commit error:', err);
            return res.status(500).json({ error: err.message });
        }
    });
}
