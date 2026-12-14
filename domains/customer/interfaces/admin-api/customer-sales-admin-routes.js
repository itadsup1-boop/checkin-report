/**
 * REST API trên Web Admin cho:
 *   - Quản lý Form báo cáo tuỳ biến theo từng nhóm Telegram (Thêm / Sửa / Xóa)
 *   - Quản lý & Xét duyệt Báo cáo doanh số (Thêm / Sửa / Xóa / Duyệt & Đồng bộ Sheet / Từ chối)
 */

import ExcelJS from 'exceljs';
import {
    canViewFullCustomerPhone,
    isMaskedPhone,
    maskCustomerPhone
} from '../../../../packages/shared/mask-phone.js';
import {
    DEFAULT_APPROVAL_FORM_FIELDS,
    DEFAULT_EFFECTIVE_NOTE,
    DEFAULT_FORM_NAME
} from '../../domain/default-approval-form.js';
import {
    extractSpreadsheetId,
    parsePaymentBreakdown,
    parseRevenueSplits,
    computeNetRevenueAfterVat,
    resolveTourType
} from '../../domain/sales-rules.js';

function normalizeRecordPayload(body) {
    const billAmount = Number(body.bill_amount) || 0;
    const paidAmount = Number(body.paid_amount) || 0;
    const debtAmount = body.debt_amount !== undefined ? Math.max(0, Number(body.debt_amount) || 0) : Math.max(0, billAmount - paidAmount);
    const customerType = String(body.customer_type || 'NEW').toUpperCase() === 'OLD' ? 'OLD' : 'NEW';
    const tourType = resolveTourType(body.tour_type, customerType);
    const paymentBreakdown = parsePaymentBreakdown(body.payment_breakdown, paidAmount);
    const revenueSplits = parseRevenueSplits(body.revenue_splits, body.consultant, computeNetRevenueAfterVat(paidAmount, paymentBreakdown));

    return {
        groupId: body.group_id,
        recordDate: body.record_date || new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10),
        consultant: String(body.consultant || revenueSplits[0]?.name || '').trim(),
        customerType,
        customerName: String(body.customer_name || '').trim(),
        address: String(body.address || '').trim(),
        phone: String(body.phone || '').trim(),
        service: String(body.service || '').trim(),
        gift: String(body.gift || '').trim(),
        billAmount,
        paidAmount,
        debtAmount,
        operator: String(body.operator || body.nurse_ktv || '').trim(),
        warranty: String(body.warranty || '').trim(),
        invoiceCode: String(body.invoice_code || '').trim(),
        tourType,
        doctorName: String(body.doctor_name || '').trim(),
        nurseKtv: String(body.nurse_ktv || '').trim(),
        teleName: String(body.tele_name || '').trim(),
        courseDetail: String(body.course_detail || '').trim(),
        funnel: String(body.funnel || '').trim(),
        commitment: String(body.commitment || '').trim(),
        debtDueDate: String(body.debt_due_date || '').trim(),
        paymentBreakdown,
        revenueSplits,
        salesNote: String(body.sales_note || '').trim(),
        customFields: body.custom_fields && typeof body.custom_fields === 'object' ? body.custom_fields : {}
    };
}

export function registerCustomerSalesAdminRoutes({ app, formRepository, staffRepository, reviewCustomerSales, salesSheet = null, refreshLiveSales = null }) {
    app.get('/api/admin/sales-forms/groups', async (req, res) => {
        try {
            const groups = await formRepository.listTelegramGroups();
            res.json({ success: true, groups, default_fields: DEFAULT_APPROVAL_FORM_FIELDS });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.put('/api/admin/sales-forms/group-sheet/:groupId', async (req, res) => {
        try {
            const sheetId = extractSpreadsheetId(req.body?.sales_sheet_id || '');
            const group = await formRepository.updateGroupSalesSheetById(req.params.groupId, sheetId);
            if (!group) return res.status(404).json({ success: false, message: 'Không tìm thấy nhóm Telegram.' });
            res.json({ success: true, group });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.put('/api/admin/sales-forms/group-routing/:groupId', async (req, res) => {
        try {
            const routing = req.body?.sync_routing && typeof req.body.sync_routing === 'object' ? req.body.sync_routing : {};
            const group = await formRepository.updateGroupSyncRoutingById(req.params.groupId, routing);
            if (!group) return res.status(404).json({ success: false, message: 'Không tìm thấy nhóm Telegram.' });
            res.json({ success: true, group });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.get('/api/admin/sales-forms', async (req, res) => {
        try {
            const forms = await formRepository.listForms({ groupId: req.query.group_id || null });
            res.json({
                success: true,
                forms,
                defaults: {
                    form_name: DEFAULT_FORM_NAME,
                    effective_note: DEFAULT_EFFECTIVE_NOTE,
                    require_invoice_media: false,
                    fields: DEFAULT_APPROVAL_FORM_FIELDS
                }
            });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.post('/api/admin/sales-forms', async (req, res) => {
        try {
            const { group_id, form_name, effective_note, require_invoice_media, fields } = req.body || {};
            if (!group_id) return res.status(400).json({ success: false, message: 'Vui lòng chọn nhóm Telegram.' });
            const created = await formRepository.createForm({
                groupId: group_id,
                formName: String(form_name || DEFAULT_FORM_NAME).trim(),
                effectiveNote: String(effective_note ?? DEFAULT_EFFECTIVE_NOTE).trim(),
                requireInvoiceMedia: Boolean(require_invoice_media),
                fields: Array.isArray(fields) && fields.length > 0 ? fields : DEFAULT_APPROVAL_FORM_FIELDS
            });
            res.json({ success: true, form: created });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.put('/api/admin/sales-forms/:id', async (req, res) => {
        try {
            const { form_name, effective_note, require_invoice_media, fields, is_active } = req.body || {};
            const updated = await formRepository.updateForm(req.params.id, {
                formName: form_name,
                effectiveNote: effective_note,
                requireInvoiceMedia: require_invoice_media,
                fields,
                isActive: is_active
            });
            if (!updated) return res.status(404).json({ success: false, message: 'Không tìm thấy form.' });
            res.json({ success: true, form: updated });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.delete('/api/admin/sales-forms/:id', async (req, res) => {
        try {
            const deleted = await formRepository.deleteForm(req.params.id);
            if (!deleted) return res.status(404).json({ success: false, message: 'Không tìm thấy form.' });
            res.json({ success: true });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.post('/api/admin/sales-forms/:id/push-telegram', async (req, res) => {
        try {
            const forms = await formRepository.listForms({});
            const form = forms.find(f => f.id === req.params.id);
            if (!form) return res.status(404).json({ success: false, message: 'Không tìm thấy form.' });
            const token = process.env.TELEGRAM_BOT_TOKEN;
            if (!token) return res.status(500).json({ success: false, message: 'Thiếu TELEGRAM_BOT_TOKEN.' });

            const meRes = await fetch(`https://api.telegram.org/bot${token}/getMe`);
            const meData = await meRes.json();
            const botUsername = meData?.result?.username || 'baocao_kpi_adsup_bot';
            const crypto = await import('node:crypto');
            const ts = Math.floor(Date.now() / 1000);
            const sig = crypto.createHmac('sha256', token).update(`customer:${form.telegram_group_id}:${ts}`).digest('hex');
            const customerUrl = `https://t.me/${botUsername}/app?startapp=customer_${form.telegram_group_id}_${ts}_${sig}`;

            const sendRes = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    chat_id: form.telegram_group_id,
                    parse_mode: 'HTML',
                    text: `☘️ <b>${form.form_name || 'FORM BÁO CÁO XÉT DUYỆT'}</b>${form.effective_note ? ` (${form.effective_note})` : ''}\nVui lòng chọn chức năng bên dưới:`,
                    reply_markup: {
                        inline_keyboard: [
                            [{ text: `☘️ ${form.form_name || 'Báo Cáo Xét Duyệt'}`, url: customerUrl }],
                            [{ text: '✏️ Sửa Báo Cáo Xét Duyệt', callback_data: 'cust_sales_edit_list' }]
                        ]
                    }
                })
            });
            const sendData = await sendRes.json();
            if (!sendData.ok) {
                return res.status(400).json({ success: false, message: sendData.description || 'Telegram từ chối gửi tin.' });
            }
            res.json({ success: true, message: 'Đã đồng bộ nút Form vào nhóm Telegram!' });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    /* ---------- CRUD hồ sơ xét duyệt doanh số ---------- */

    app.get('/api/admin/sales-records', async (req, res) => {
        try {
            const canViewFull = canViewFullCustomerPhone(req.admin);
            const rawRecords = await formRepository.listSalesRecords({
                groupId: req.query.group_id || null,
                month: req.query.month || null,
                status: req.query.status || 'ALL'
            });
            const records = canViewFull
                ? rawRecords
                : rawRecords.map(r => ({ ...r, phone: maskCustomerPhone(r.phone) }));
            const summary = records.reduce((acc, r) => {
                const paid = Number(r.paid_amount) || 0;
                const debt = Number(r.debt_amount) || 0;
                const tour = resolveTourType(r.tour_type, r.customer_type);
                acc.total_revenue += paid;
                acc.total_debt += debt;
                if (tour === 'KC') acc.old_revenue += paid;
                else if (tour === 'KM') acc.new_revenue += paid;
                return acc;
            }, { total_revenue: 0, new_revenue: 0, old_revenue: 0, total_debt: 0, count: records.length });
            res.json({ success: true, records, summary, can_view_full_phone: canViewFull });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    // Xuất Excel FULL thông tin khách hàng (bao gồm SĐT đầy đủ) — CHỈ Super Admin hoặc nick có quyền `customer-phone-view-all`
    app.get('/api/admin/sales-records/export-full', async (req, res) => {
        try {
            if (!canViewFullCustomerPhone(req.admin)) {
                return res.status(403).json({
                    success: false,
                    message: 'Bạn chưa được cấp quyền View All để xem & xuất toàn bộ thông tin SĐT khách hàng.'
                });
            }
            const records = await formRepository.listSalesRecords({
                groupId: req.query.group_id || null,
                month: req.query.month || null,
                status: req.query.status || 'ALL'
            });
            const wb = new ExcelJS.Workbook();
            const ws = wb.addWorksheet('THONG_TIN_KHACH_HANG');
            ws.columns = [
                { header: 'STT', key: 'stt', width: 6 },
                { header: 'Ngày', key: 'record_date', width: 13 },
                { header: 'Họ và tên KH', key: 'customer_name', width: 24 },
                { header: 'Số điện thoại (Full)', key: 'phone', width: 16 },
                { header: 'CCCD', key: 'cccd', width: 16 },
                { header: 'Ngày sinh', key: 'dob', width: 13 },
                { header: 'Giới tính', key: 'gender', width: 10 },
                { header: 'Loại khách', key: 'customer_type', width: 12 },
                { header: 'Địa chỉ', key: 'address', width: 20 },
                { header: 'Nghề nghiệp', key: 'occupation', width: 18 },
                { header: 'Tư vấn', key: 'consultant', width: 18 },
                { header: 'Tele', key: 'tele_name', width: 14 },
                { header: 'Nguồn khách', key: 'funnel', width: 14 },
                { header: 'Bác sĩ', key: 'doctor_name', width: 16 },
                { header: 'KTV', key: 'nurse_ktv', width: 16 },
                { header: 'Dịch vụ', key: 'service', width: 22 },
                { header: 'Tổng Bill', key: 'bill_amount', width: 15 },
                { header: 'Thực thu', key: 'paid_amount', width: 15 },
                { header: 'Còn nợ', key: 'debt_amount', width: 15 },
                { header: 'Bảo hành', key: 'warranty', width: 16 },
                { header: 'Ghi chú', key: 'sales_note', width: 32 }
            ];
            ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
            ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
            records.forEach((r, idx) => {
                ws.addRow({
                    stt: idx + 1,
                    record_date: r.record_date instanceof Date
                        ? new Date(r.record_date.getTime() + 7 * 3600 * 1000).toISOString().slice(0, 10)
                        : String(r.record_date || '').slice(0, 10),
                    customer_name: r.customer_name || '',
                    phone: r.phone || '',
                    cccd: r.cccd || '',
                    dob: r.dob || '',
                    gender: r.gender || '',
                    customer_type: r.customer_type === 'OLD' ? 'Khách cũ' : 'Khách mới',
                    address: r.address || '',
                    occupation: r.occupation || '',
                    consultant: r.consultant || '',
                    tele_name: r.tele_name || '',
                    funnel: r.funnel || '',
                    doctor_name: r.doctor_name || '',
                    nurse_ktv: r.nurse_ktv || r.operator || '',
                    service: r.service || '',
                    bill_amount: Number(r.bill_amount) || 0,
                    paid_amount: Number(r.paid_amount) || 0,
                    debt_amount: Number(r.debt_amount) || 0,
                    warranty: r.warranty || '',
                    sales_note: r.sales_note || ''
                });
            });
            const filename = `ThongTinKhachHang_Full_${new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10)}.xlsx`;
            res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
            await wb.xlsx.write(res);
            res.end();
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.post('/api/admin/sales-records', async (req, res) => {
        try {
            const payload = normalizeRecordPayload(req.body || {});
            if (!payload.groupId || !payload.customerName) {
                return res.status(400).json({ success: false, message: 'Thiếu nhóm cơ sở hoặc tên khách hàng.' });
            }
            const created = await formRepository.createSalesRecord(payload);
            let approval = null;
            if (req.body?.auto_approve && reviewCustomerSales) {
                approval = await reviewCustomerSales.approveRecord({
                    recordId: created.id,
                    approverTelegramId: req.headers['x-admin-id'] || 'web-admin',
                    approverName: req.body?.approver_name || 'Web Admin'
                });
            }
            res.json({ success: true, record: created, approval });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.put('/api/admin/sales-records/:id', async (req, res) => {
        try {
            const payload = normalizeRecordPayload(req.body || {});
            if (isMaskedPhone(payload.phone)) payload.phone = '';
            const updated = await formRepository.updateSalesRecord(req.params.id, payload);
            if (!updated) return res.status(404).json({ success: false, message: 'Không tìm thấy hồ sơ.' });
            res.json({ success: true, record: updated });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.delete('/api/admin/sales-records/:id', async (req, res) => {
        try {
            const deleted = await formRepository.deleteSalesRecord(req.params.id);
            if (!deleted) return res.status(404).json({ success: false, message: 'Không tìm thấy hồ sơ.' });
            // Xóa dòng trên Google Sheet DT TỰ ĐỘNG (BOT) & cập nhật lại bảng tổng hợp để trừ doanh số ngay lập tức
            if (deleted.sales_sheet_id && deleted.sales_sheet_row_number && salesSheet?.clearSyncedRow) {
                await salesSheet.clearSyncedRow(deleted.sales_sheet_id, deleted.sales_sheet_row_number, deleted).catch(err => {
                    console.error('[Admin Delete ClearSheet Error]:', err?.message || err);
                });
            }
            if (deleted.sales_sheet_id && typeof refreshLiveSales === 'function') {
                refreshLiveSales(deleted.sales_sheet_id).catch(err => {
                    console.error('[Admin Delete RefreshLiveSales Error]:', err?.message || err);
                });
            }
            res.json({ success: true });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.post('/api/admin/sales-records/:id/approve', async (req, res) => {
        try {
            const outcome = await reviewCustomerSales.approveRecord({
                recordId: req.params.id,
                approverTelegramId: req.headers['x-admin-id'] || 'web-admin',
                approverName: req.body?.approver_name || 'Web Admin'
            });
            if (!outcome.ok) return res.status(400).json({ success: false, message: outcome.message });
            res.json({ success: true, record: outcome.record, sync: outcome.syncResult });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.post('/api/admin/sales-records/:id/reject', async (req, res) => {
        try {
            const outcome = await reviewCustomerSales.rejectRecord({
                recordId: req.params.id,
                approverTelegramId: req.headers['x-admin-id'] || 'web-admin',
                approverName: req.body?.approver_name || 'Web Admin',
                reason: req.body?.reason || ''
            });
            if (!outcome.ok) return res.status(400).json({ success: false, message: outcome.message });
            res.json({ success: true, record: outcome.record });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    /* ---------- Đăng ký / Sửa / Xóa nhân sự hộ trên Web Admin ---------- */

    app.get('/api/admin/sales-staff', async (req, res) => {
        try {
            const employees = await staffRepository.listEmployees({ groupId: req.query.group_id || null });
            res.json({ success: true, employees });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.post('/api/admin/sales-staff', async (req, res) => {
        try {
            const { group_id, full_name, telegram_id, employee_code, department, position } = req.body || {};
            if (!String(full_name || '').trim()) {
                return res.status(400).json({ success: false, message: 'Vui lòng nhập họ tên nhân viên.' });
            }
            const employee = await staffRepository.createEmployee({
                groupId: group_id || null,
                fullName: String(full_name).trim(),
                telegramId: telegram_id,
                employeeCode: employee_code,
                department,
                position
            });
            res.json({ success: true, employee });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.put('/api/admin/sales-staff/:id', async (req, res) => {
        try {
            const { group_id, full_name, telegram_id, employee_code, department, position } = req.body || {};
            const employee = await staffRepository.updateEmployee(req.params.id, {
                groupId: group_id || null,
                fullName: full_name,
                telegramId: telegram_id,
                employeeCode: employee_code,
                department,
                position
            });
            if (!employee) return res.status(404).json({ success: false, message: 'Không tìm thấy nhân sự.' });
            res.json({ success: true, employee });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.delete('/api/admin/sales-staff/:id', async (req, res) => {
        try {
            const removed = await staffRepository.deactivateEmployee(req.params.id);
            if (!removed) return res.status(404).json({ success: false, message: 'Không tìm thấy nhân sự.' });
            res.json({ success: true });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.get('/api/admin/sales-staff/group-members', async (req, res) => {
        try {
            if (!req.query.group_id) return res.json({ success: true, members: [] });
            const members = await staffRepository.listGroupMembersWithRoles(req.query.group_id);
            res.json({ success: true, members });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.put('/api/admin/sales-staff/group-members/role', async (req, res) => {
        try {
            const { group_id, telegram_id, username, full_name, display_name, position, role } = req.body || {};
            if (!group_id || !telegram_id) {
                return res.status(400).json({ success: false, message: 'Thiếu group_id hoặc telegram_id.' });
            }
            const saved = await staffRepository.upsertMemberRole({
                groupId: group_id,
                telegramId: telegram_id,
                username,
                fullName: full_name,
                displayName: display_name,
                position,
                role
            });
            res.json({ success: true, member: saved });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.post('/api/admin/sales-staff/group-members/bulk', async (req, res) => {
        try {
            const { group_id, members, role, position } = req.body || {};
            if (!group_id || !Array.isArray(members) || members.length === 0) {
                return res.status(400).json({ success: false, message: 'Vui lòng tích chọn ít nhất 1 thành viên.' });
            }
            for (const m of members) {
                await staffRepository.upsertMemberRole({
                    groupId: group_id,
                    telegramId: m.telegram_id,
                    username: m.username,
                    fullName: m.full_name,
                    displayName: m.display_name || m.full_name,
                    position: position || m.position || 'Nhân viên',
                    role: role || m.role || 'REPORTER'
                });
            }
            res.json({ success: true, count: members.length });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.post('/api/admin/sales-staff/group-members/scan', async (req, res) => {
        try {
            const { group_id } = req.body || {};
            if (!group_id) return res.status(400).json({ success: false, message: 'Thiếu group_id.' });
            const stats = await staffRepository.scanRealGroupMembers(group_id);
            const members = await staffRepository.listGroupMembersWithRoles(group_id);
            res.json({ success: true, ...stats, members });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });

    app.delete('/api/admin/sales-staff/group-members', async (req, res) => {
        try {
            const { group_id, telegram_ids } = req.body || {};
            const ids = Array.isArray(telegram_ids) ? telegram_ids : [];
            if (!group_id || ids.length === 0) {
                return res.status(400).json({ success: false, message: 'Thiếu group_id hoặc danh sách thành viên cần xóa.' });
            }
            for (const tgId of ids) {
                await staffRepository.removeGroupMember({ groupId: group_id, telegramId: tgId });
            }
            res.json({ success: true, count: ids.length });
        } catch (err) {
            res.status(500).json({ success: false, message: err.message });
        }
    });
}
