/**
 * Use case: ghi nhận một hồ sơ khách hàng từ Mini App.
 *
 * Chia làm hai nửa có chủ đích:
 *   1. Nửa đồng bộ  — kiểm tra, INSERT, (nếu chế độ reply) đăng tin đích.
 *      Xong là Mini App được trả lời ngay, nhân viên đóng form.
 *   2. Nửa nền     — tạo thư mục Drive, tải ảnh, đăng tin nhóm, ghi Sheet.
 *      Chậm cỡ nào cũng không giữ chân nhân viên.
 *
 * Tin đích của chế độ reply PHẢI đăng ở nửa đồng bộ: nếu đăng hụt thì hồ sơ bị
 * gỡ và nhân viên nhập lại, còn hơn để họ đi tìm một tin nhắn không tồn tại.
 */

import {
    CustomerError,
    buildRecordNotification,
    isUsableCustomerGroup
} from '../domain/record-rules.js';
import {
    APPROVAL_STATUS,
    buildApprovalCardHtml,
    computeNetRevenueAfterVat,
    parsePaymentBreakdown,
    parseRevenueSplits,
    resolveTourType
} from '../domain/sales-rules.js';
import crypto from 'node:crypto';
import { fanOutCustomerRecord } from './fanout-customer-record.js';
import { isHandoverChat } from '../domain/handover-group.js';

export function createCustomerRecordUseCase({
    repository, staffRepository, salesRepository, salesSheet, bot, pool, drive, sheet, notifier, moment, fs, escapeHtml, initializationJobs
}) {
    return async function createCustomerRecord({ telegramId, chatId, files = [], mediaMode, form }) {
        const useTelegramReply = mediaMode === 'telegram_reply';

        if (!telegramId) throw new CustomerError('Thiếu thông tin Telegram ID!', 400);

        let user = await repository.findEmployeeByTelegramId(telegramId);
        const tgGroupId = chatId || user?.telegram_group_id;
        const groupRecord = tgGroupId ? await repository.findGroup(tgGroupId) : null;
        const isAllowedGroup = isUsableCustomerGroup(groupRecord)
            || Boolean(groupRecord && groupRecord.is_active === true && groupRecord.is_deleted !== true && groupRecord.has_custom_form);
        if (!isAllowedGroup) {
            throw new CustomerError('Chức năng hồ sơ khách hàng không được bật trong nhóm này.', 403);
        }
        if (staffRepository?.getMemberRole) {
            const memberRole = await staffRepository.getMemberRole(tgGroupId, telegramId).catch(() => null);
            if (memberRole === 'BLOCKED') {
                throw new CustomerError('⛔ Tài khoản của bạn đang bị khóa trong nhóm này.', 403);
            }
            if (memberRole === 'VIEWER') {
                throw new CustomerError('👁️ Tài khoản của bạn đang được phân quyền Chỉ xem trong nhóm này.', 403);
            }
            if (memberRole === 'PENDING') {
                throw new CustomerError('⏳ Tài khoản của bạn đang chờ Quản trị viên phân quyền & gán vị trí trong nhóm.', 403);
            }
        }
        if (!user) {
            if (typeof repository.ensureEmployeeForTelegram === 'function') {
                user = await repository.ensureEmployeeForTelegram({
                    telegramId,
                    fullName: form.telegram_name || form.consultant || '',
                    telegramGroupId: tgGroupId,
                    groupId: groupRecord.id
                });
            } else {
                throw new CustomerError('Nhân sự chưa đăng ký tài khoản trên hệ thống!', 404);
            }
        }

        const billVal = parseFloat(form.bill_amount) || 0;
        const paidVal = parseFloat(form.paid_amount) || 0;
        const debtVal = parseFloat(form.debt_amount) || 0;
        const tourType = resolveTourType(form.tour_type, form.customer_type);
        const paymentBreakdown = parsePaymentBreakdown(form.payment_breakdown, paidVal);
        const revenueSplits = parseRevenueSplits(form.revenue_splits, form.consultant, computeNetRevenueAfterVat(paidVal, paymentBreakdown));
        const recordDate = moment().utcOffset(7).format('YYYY-MM-DD');

        let customFields = {};
        if (form.custom_fields) {
            try {
                customFields = typeof form.custom_fields === 'string'
                    ? JSON.parse(form.custom_fields)
                    : form.custom_fields;
            } catch { customFields = {}; }
        }

        const autoHandover = isHandoverChat(tgGroupId, groupRecord.sync_routing);
        const recordId = await repository.insertRecord({
            autoHandover,
            groupId: groupRecord.id,
            employeeId: user.id,
            recordDate,
            consultant: form.consultant,
            customerType: form.customer_type,
            customerName: form.customer_name,
            address: form.address,
            phone: form.phone,
            service: form.service,
            gift: form.gift,
            billAmount: billVal,
            paidAmount: paidVal,
            debtAmount: debtVal,
            operator: form.operator,
            warranty: form.warranty,
            invoiceCode: form.invoice_code,
            tourType,
            doctorName: form.doctor_name,
            nurseKtv: form.nurse_ktv,
            teleName: form.tele_name,
            courseDetail: form.course_detail,
            funnel: form.funnel,
            commitment: form.commitment,
            debtDueDate: form.debt_due_date,
            paymentBreakdown,
            revenueSplits,
            salesNote: form.sales_note,
            customFields
        });

        const notificationData = {
            employeeName: user.full_name,
            consultant: form.consultant,
            customerType: form.customer_type,
            customerName: form.customer_name,
            phone: form.phone,
            address: form.address,
            service: form.service,
            gift: form.gift,
            billAmount: billVal,
            paidAmount: paidVal,
            debtAmount: debtVal,
            operator: form.operator,
            warranty: form.warranty
        };

        const renderNotification = replyMode => buildRecordNotification(notificationData, recordId, {
            replyMode,
            escapeHtml,
            displayDate: moment().utcOffset(7).format('DD/MM/YYYY HH:mm')
        });

        if (useTelegramReply) {
            try {
                await notifier.sendHtml(tgGroupId, renderNotification(true));
            } catch (telegramError) {
                await repository.deleteRecord(recordId);
                console.error('[Customer Reply Mode] Không thể tạo tin nhắn nhận media:', telegramError);
                throw new CustomerError('Không thể tạo tin nhắn nhận ảnh/video trong nhóm. Vui lòng thử lại.', 502);
            }
        }

        /** Chạy sau khi đã trả lời Mini App. Không throw ra ngoài. */
        function runBackground() {
            const job = (async () => {
                const customerFolder = await drive.folderForCustomer(
                    groupRecord.customer_drive_folder_id, form.phone
                );
                const driveFolderLink = customerFolder.webViewLink;

                const mediaUrls = [];
                for (const file of files) {
                    try {
                        const buffer = fs.readFileSync(file.path);
                        const uploaded = await drive.upload(
                            buffer, file.originalname, file.mimetype, customerFolder.id
                        );
                        mediaUrls.push(uploaded.webViewLink);
                    } catch (driveErr) {
                        console.error('[Customer Save Drive Upload Error]:', driveErr);
                    }
                }

                if (useTelegramReply) {
                    await repository.attachDriveFolder(recordId, driveFolderLink, { keepExistingMedia: true });
                } else {
                    await repository.setMediaUrls(recordId, driveFolderLink, mediaUrls);
                }

                try {
                    // Chế độ reply đã đăng tin đích ở nửa đồng bộ; không đăng lặp.
                    if (tgGroupId && !useTelegramReply) {
                        const notifyMsg = renderNotification(false);
                        if (files.length > 0) {
                            try {
                                await notifier.sendAlbum(tgGroupId, files, notifyMsg);
                            } catch (tgErr) {
                                console.error('[Customer Save Telegram Media Error] Thất bại khi gửi media group, gửi tin nhắn text dự phòng:', tgErr);
                                await notifier.sendHtml(tgGroupId, notifyMsg);
                            }
                        } else {
                            await notifier.sendHtml(tgGroupId, notifyMsg);
                        }
                    }

                    try {
                        await sheet.syncRecord(tgGroupId, {
                            date: moment().utcOffset(7).format('DD/MM/YYYY'),
                            employeeName: user.full_name,
                            employeeCode: user.employee_code || '',
                            consultant: form.consultant,
                            customerType: form.customer_type === 'NEW' ? 'Khách mới' : 'Khách cũ',
                            customerName: form.customer_name,
                            address: form.address,
                            phone: form.phone,
                            service: form.service,
                            gift: form.gift,
                            billAmount: billVal,
                            paidAmount: paidVal,
                            debtAmount: debtVal,
                            operator: form.operator,
                            warranty: form.warranty,
                            driveFolderLink
                        });
                    } catch (sheetErr) {
                        console.error('[Sheet Sync Error] Lỗi khi đồng bộ khách hàng lên Google Sheet:', sheetErr);
                    }

                    // Đồng bộ REALTIME ngay lập tức lên Google Sheet Doanh số + gửi thẻ xét duyệt
                    if (tgGroupId && (groupRecord.sales_sheet_id || autoHandover)) {
                        const isSalesAutoApprove = autoHandover || groupRecord?.approval_settings?.sales_approval !== 'MANUAL';
                        const initialStatus = isSalesAutoApprove
                            ? APPROVAL_STATUS.APPROVED
                            : APPROVAL_STATUS.PENDING;
                        const autoApproverName = user.full_name || 'Tự động duyệt';
                        if (!autoHandover && isSalesAutoApprove && typeof salesRepository?.markApproved === 'function') {
                            await salesRepository.markApproved(recordId, {
                                approverTelegramId: telegramId,
                                approverName: autoApproverName
                            }).catch(() => null);
                        }
                        const salesPayload = {
                            id: recordId,
                            record_date: recordDate,
                            group_name: groupRecord.group_name,
                            customer_name: form.customer_name,
                            phone: form.phone,
                            address: form.address,
                            service: form.service,
                            consultant: form.consultant,
                            customer_type: form.customer_type,
                            bill_amount: billVal,
                            paid_amount: paidVal,
                            debt_amount: debtVal,
                            invoice_code: form.invoice_code,
                            tour_type: tourType,
                            doctor_name: form.doctor_name,
                            nurse_ktv: form.nurse_ktv,
                            operator: form.operator,
                            tele_name: form.tele_name,
                            funnel: form.funnel,
                            commitment: form.commitment,
                            debt_due_date: form.debt_due_date,
                            warranty: form.warranty,
                            gift: form.gift,
                            sales_note: form.sales_note,
                            payment_breakdown: paymentBreakdown,
                            revenue_splits: revenueSplits,
                            approval_status: initialStatus,
                            approved_by_name: isSalesAutoApprove ? autoApproverName : null
                        };
                        let syncRowNumber = null;
                        let syncedSheetTitle = '';
                        if (salesSheet?.syncApprovedRecord && salesRepository?.markSalesSheetSynced) {
                            try {
                                const syncRes = await salesSheet.syncApprovedRecord(groupRecord.sales_sheet_id, salesPayload);
                                if (syncRes?.synced) {
                                    syncRowNumber = syncRes.rowNumber || null;
                                    syncedSheetTitle = syncRes.sheetTitle || 'DT chi tiết ngày';
                                    await salesRepository.markSalesSheetSynced(recordId, syncRes.rowNumber);
                                }
                            } catch (rtErr) {
                                console.error('[Realtime Sales Sheet Sync Error]:', rtErr);
                            }
                        }
                        if (isSalesAutoApprove && (typeof notifier.sendHtml === 'function' || bot?.telegram?.sendMessage)) {
                            try {
                                const cardHtml = buildApprovalCardHtml(salesPayload, {
                                    escapeHtml,
                                    status: APPROVAL_STATUS.APPROVED,
                                    actorName: autoApproverName,
                                    rowNumber: syncRowNumber
                                });
                                const syncSuffix = syncRowNumber
                                    ? `\nĐã tự động xét duyệt & đồng bộ tab <b>${escapeHtml(syncedSheetTitle)}</b> (dòng ${syncRowNumber}).`
                                    : '\nĐã tự động xét duyệt.';
                                const token = process.env.TELEGRAM_BOT_TOKEN || '';
                                const editUrl = token && tgGroupId
                                    ? (() => {
                                        const ts = Date.now();
                                        const sig = crypto.createHmac('sha256', token).update(`customeredit:${String(tgGroupId)}:${ts}`).digest('hex');
                                        const user = bot?.botInfo?.username || process.env.BOT_USERNAME || 'baocao_kpi_adsup_bot';
                                        const shortName = process.env.TELEGRAM_MINI_APP_SHORT_NAME || 'app';
                                        return `https://t.me/${user}/${shortName}?startapp=customeredit_${String(tgGroupId)}_${ts}_${sig}`;
                                    })()
                                    : '';
                                if (bot?.telegram?.sendMessage && editUrl) {
                                    await bot.telegram.sendMessage(tgGroupId, cardHtml + syncSuffix, {
                                        parse_mode: 'HTML',
                                        disable_web_page_preview: true,
                                        reply_markup: {
                                            inline_keyboard: [[{ text: 'Sửa xét duyệt', url: editUrl }]]
                                        }
                                    });
                                } else if (typeof notifier.sendHtml === 'function') {
                                    await notifier.sendHtml(tgGroupId, cardHtml + syncSuffix);
                                }
                            } catch (approvalErr) {
                                console.error('[Customer Sales Auto-Approve Card Error]:', approvalErr);
                            }
                        } else if (typeof notifier.sendApprovalCard === 'function') {
                            try {
                                const cardHtml = buildApprovalCardHtml(salesPayload, { escapeHtml, status: APPROVAL_STATUS.PENDING });
                                await notifier.sendApprovalCard(tgGroupId, cardHtml, recordId);
                            } catch (approvalErr) {
                                console.error('[Customer Sales Approval Card Error]:', approvalErr);
                            }
                        }
                        // Đồng bộ liên nhóm (Hồ sơ KH / Xét duyệt / Doanh số / Kho) kèm ảnh trực quan nếu nhóm đã bật sync_routing
                        if (groupRecord.sync_routing?.enabled) {
                            await fanOutCustomerRecord({
                                recordId,
                                record: { ...salesPayload, sales_sheet_row_number: syncRowNumber },
                                sourceGroupId: tgGroupId,
                                routing: groupRecord.sync_routing,
                                bot,
                                notifier,
                                pool,
                                escapeHtml,
                                driveFolderLink,
                                files,
                                alreadyPostedInSourceGroup: true,
                                alreadySentApprovalInSourceGroup: true,
                                salesAutoApprove: autoHandover ? true : null,
                                salesSheetRowNumber: syncRowNumber
                            }).catch(err => console.error('[FanOut Direct Save Error]:', err?.message || err));
                        }
                    }
                } finally {
                    for (const file of files) {
                        try { fs.unlinkSync(file.path); } catch { /* file tạm, mất cũng không sao */ }
                    }
                }
            })();

            // Ảnh reply có thể về TRƯỚC khi thư mục Drive kịp tạo; worker media
            // chờ đúng job này rồi mới tải, nên không tạo hai thư mục cho một khách.
            initializationJobs.set(recordId, job);
            job.catch(err => {
                console.error('[Customer Save Background Error]:', err);
            }).finally(() => {
                if (initializationJobs.get(recordId) === job) initializationJobs.delete(recordId);
            });
            return job;
        }

        return {
            recordId,
            mediaMode: useTelegramReply ? 'telegram_reply' : 'mini_app',
            message: useTelegramReply
                ? 'Đã tạo hồ sơ. Vui lòng quay lại nhóm và reply ảnh/video vào tin nhắn Bot vừa gửi.'
                : 'Ghi nhận thông tin khách hàng thành công!',
            runBackground
        };
    };
}
