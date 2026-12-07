/**
 * Use case: Xử lý nộp báo cáo Telesale từ Mini App hoặc Telegram.
 */

import { calculateTelesaleStats, normalizeServiceName } from '../domain/telesale-rules.js';
import { buildTelesaleReportMessage } from '../domain/telesale-messages.js';
import { calculateDynamicForm } from '../domain/safe-formula-engine.js';
import { renderPersonalTelesaleReportImage } from '../infrastructure/image/telesale-report-card-image.js';

export function createSubmitTelesaleReport({
    telesaleRepository,
    telesaleSheetSync,
    bot,
    sendMonthlyAdsSummary = null,
    sendEveningAdsSummary = null,
    now = () => new Date()
}) {
    return async function submitTelesaleReport({
        telegramGroupId,
        telegramUserId,
        employeeId = null,
        reportSlot: reportSlotArg = null,
        payload = {},
        replyToMessageId = null
    }) {
        if (!telegramGroupId) {
            throw new Error('Thiếu telegramGroupId');
        }

        // Tìm nhân viên: Ưu tiên gắn cố định theo nick Telegram (telegramUserId) để nick nào nộp thì thống kê đúng nhân sự đó
        let emp = null;
        if (telegramUserId && telesaleRepository.findEmployeeByTelegramId) {
            emp = await telesaleRepository.findEmployeeByTelegramId(telegramUserId);
        }
        if (!emp && payload.employee_name) {
            if (telesaleRepository.findOrCreateEmployee) {
                emp = await telesaleRepository.findOrCreateEmployee({
                    fullName: payload.employee_name,
                    telegramId: telegramUserId,
                    telegramGroupId
                });
            } else if (telesaleRepository.findEmployeeByName) {
                emp = await telesaleRepository.findEmployeeByName(payload.employee_name, telegramGroupId);
            }
        }
        if (!emp && employeeId) {
            emp = { id: employeeId };
        }
        if (emp?.id && telegramUserId && telesaleRepository.linkTelegramIdIfEmpty) {
            await telesaleRepository.linkTelegramIdIfEmpty(emp.id, telegramUserId).catch(() => {});
        }

        if (!emp) {
            emp = {
                id: null,
                telegram_id: telegramUserId,
                full_name: payload.employee_name || 'Nhân sự',
                role: 'Telesale'
            };
        }

        const employeeName = emp.full_name || payload.employee_name || 'Nhân sự';

        // Xác định ngày và giờ nộp (Giờ VN - UTC+7)
        const currentDate = now();
        const vnDateObj = new Date(currentDate.getTime() + 7 * 3600 * 1000);
        let dateStr = vnDateObj.toISOString().split('T')[0];
        if (payload.report_date && /^\d{4}-\d{2}-\d{2}$/.test(payload.report_date)) {
            dateStr = payload.report_date;
        }
        const timeStr = `${String(vnDateObj.getUTCHours()).padStart(2, '0')}:${String(vnDateObj.getUTCMinutes()).padStart(2, '0')}`;
        const dParts = dateStr.split('-');
        const displayDate = dParts.length === 3 ? `${dParts[2]}/${dParts[1]}/${dParts[0]}` : dateStr;

        let reportSlot = payload.report_slot || reportSlotArg || null;
        if (!reportSlot && payload.raw_text) {
            const m = payload.raw_text.match(/\b(09h|9h|12h|18h|20h)\b/i);
            if (m) {
                const s = m[1].toLowerCase();
                reportSlot = s === '9h' ? '09h' : s;
            }
        }
        const projectName = payload.project_name || '';
        const serviceName = normalizeServiceName(payload.service_name || '');

        // Lấy doanh số luỹ kế của các ngày trước trong tháng
        const monthlyPrevRevenue = await telesaleRepository.getMonthlyPreviousRevenue(telegramGroupId, emp.id, dateStr);

        // Tính toán toàn bộ chỉ số theo quy tắc chuẩn
        const stats = calculateTelesaleStats(payload, monthlyPrevRevenue);

        // Tính toán theo form động (nếu nhóm có cấu hình)
        let formConfig = null;
        let dynamicResult = null;
        if (telesaleRepository.getFormConfig) {
            try {
                formConfig = await telesaleRepository.getFormConfig(telegramGroupId);

                // Chuẩn hóa danh sách dịch vụ / dự án nộp
                const isMultiServices = Boolean(
                    (payload.services && Array.isArray(payload.services) && payload.services.length > 0) ||
                    (payload.projects && Array.isArray(payload.projects) && payload.projects.length > 0)
                );

                const normalizedServices = [];
                if (Array.isArray(payload.projects) && payload.projects.length > 0) {
                    for (const p of payload.projects) {
                        const pName = (p.project_name || p.name || '').trim();
                        for (const s of (p.services || [])) {
                            normalizedServices.push({
                                project_name: (s.project_name || pName || projectName || '').trim(),
                                service_name: normalizeServiceName(s.service_name || s.name || ''),
                                report_values: s.report_values || s
                            });
                        }
                    }
                } else if (Array.isArray(payload.services) && payload.services.length > 0) {
                    for (const s of payload.services) {
                        normalizedServices.push({
                            project_name: (s.project_name || projectName || '').trim(),
                            service_name: normalizeServiceName(s.service_name || s.name || ''),
                            report_values: s.report_values || s
                        });
                    }
                }

                // Tự động bổ sung Dự án mới vào cấu hình nhóm nếu chưa có
                if (formConfig && formConfig.features?.has_projects) {
                    const currentProjects = Array.isArray(formConfig.projects) ? [...formConfig.projects] : [];
                    let hasNewPrj = false;
                    const projectsToCheck = [
                        projectName,
                        ...normalizedServices.map(s => s.project_name)
                    ].filter(Boolean);
                    for (const pName of projectsToCheck) {
                        if (!currentProjects.includes(pName)) {
                            currentProjects.push(pName);
                            hasNewPrj = true;
                        }
                    }
                    if (hasNewPrj) {
                        formConfig.projects = currentProjects;
                        try {
                            await telesaleRepository.saveFormConfig({
                                telegramGroupId,
                                projects: currentProjects
                            });
                        } catch (prjErr) {
                            console.warn('[Submit Telesale] Tự động bổ sung dự án mới thất bại:', prjErr.message);
                        }
                    }
                }

                // Tự động bổ sung Dịch vụ mới vào cấu hình nhóm nếu chưa có
                if (formConfig && formConfig.features?.has_services) {
                    const currentServices = Array.isArray(formConfig.services) ? [...formConfig.services] : [];
                    let hasNewSvc = false;
                    const servicesToCheck = [
                        serviceName,
                        ...normalizedServices.map(s => s.service_name)
                    ].filter(Boolean);
                    for (const sName of servicesToCheck) {
                        if (!currentServices.includes(sName)) {
                            currentServices.push(sName);
                            hasNewSvc = true;
                        }
                    }
                    if (hasNewSvc) {
                        formConfig.services = currentServices;
                        try {
                            await telesaleRepository.saveFormConfig({
                                telegramGroupId,
                                services: currentServices
                            });
                        } catch (svcErr) {
                            console.warn('[Submit Telesale] Tự động bổ sung dịch vụ mới thất bại:', svcErr.message);
                        }
                    }
                }

                if (formConfig && formConfig.fields && Array.isArray(formConfig.fields) && formConfig.fields.length > 0) {
                    // Kiểm tra bắt buộc tất cả các trường INPUT có required = true
                    const rawValsForValidation = payload.report_values || payload || {};
                    for (const f of formConfig.fields) {
                        if (f.category === 'INPUT' && f.required) {
                            const rawVal = rawValsForValidation[f.key];
                            const isEmpty = rawVal === undefined || rawVal === null || String(rawVal).trim() === '';
                            if (isEmpty) {
                                throw new Error(`Vui lòng điền đầy đủ "${f.label}" (bắt buộc)!`);
                            }
                        }
                    }

                    const isMultiSlotMode = formConfig.features?.schedule_mode === 'MULTI_SLOT';
                    const configuredSlots = formConfig.schedule_settings?.slots || [];
                    if (!reportSlot && isMultiSlotMode) {
                        const vnHour = vnDateObj.getUTCHours();
                        if (vnHour < 11) {
                            reportSlot = configuredSlots[0]?.id || '09h';
                        } else if (vnHour < 15) {
                            reportSlot = configuredSlots[1]?.id || '12h';
                        } else {
                            reportSlot = configuredSlots[2]?.id || '18h';
                        }
                    } else if (reportSlot && isMultiSlotMode && configuredSlots.length > 0) {
                        const lowerSlotIds = configuredSlots.map(s => String(s.id || s).toLowerCase());
                        if (String(reportSlot).toLowerCase() === '18h' && !lowerSlotIds.includes('18h') && lowerSlotIds.includes('20h')) {
                            reportSlot = configuredSlots.find(s => String(s.id || s).toLowerCase() === '20h')?.id || '20h';
                        }
                    }

                    // Lũy kế tháng của các ngày trước: Chỉ áp dụng cho mốc 09h (hoặc báo cáo ngày tổng)
                    // Mốc 12h và 18h chỉ là báo cáo trong ngày, không cộng dồn gì cả
                    const slotClean = String(reportSlot || '').toLowerCase().trim();
                    const isCumulativeSlot = isMultiSlotMode
                        ? (slotClean === '09h' || slotClean === '9h')
                        : (!reportSlot || slotClean === 'daily');

                    let monthlyCumulative = {};
                    if (isCumulativeSlot && telesaleRepository.getMonthlyCumulativeValues && emp.id) {
                        try {
                            monthlyCumulative = await telesaleRepository.getMonthlyCumulativeValues({
                                telegramGroupId,
                                employeeId: emp.id,
                                employeeName,
                                reportDate: dateStr,
                                projectName,
                                serviceName: isMultiServices ? null : serviceName,
                                reportSlot
                            });
                        } catch (mErr) {
                            console.warn('[Submit Telesale Warning] Lỗi tính monthlyCumulative:', mErr.message);
                        }
                    }

                    const monthlyPrevObj = {
                        tong_ds_thang: isCumulativeSlot ? monthlyPrevRevenue : 0,
                        ...monthlyCumulative
                    };

                    // Lũy kế các mốc giờ trước trong ngày
                    let hourlyCumulative = {};
                    const isHourlyCumulativeEnabled = formConfig.features?.cumulative_mode !== 'NONE' &&
                        (!formConfig.fields || formConfig.fields.some(f => f.is_hourly_cumulative));
                    if (isHourlyCumulativeEnabled && reportSlot && configuredSlots.length > 0 && emp.id && telesaleRepository.getHourlyCumulativeValues) {
                        const slotIdx = configuredSlots.findIndex(s => (s.id || s) === reportSlot);
                        if (slotIdx > 0) {
                            const priorSlots = configuredSlots.slice(0, slotIdx).map(s => s.id || s);
                            try {
                                hourlyCumulative = await telesaleRepository.getHourlyCumulativeValues({
                                    telegramGroupId,
                                    employeeId: emp.id,
                                    reportDate: dateStr,
                                    projectName,
                                    serviceName: isMultiServices ? null : serviceName,
                                    priorSlots
                                });
                            } catch (hErr) {
                                console.warn('[Submit Telesale Warning] Lỗi tính hourlyCumulative:', hErr.message);
                            }
                        }
                    }

                    if (isMultiServices) {
                        // Tính tổng tất cả dịch vụ người dùng nhập
                        const combinedReportValues = {};
                        for (const s of normalizedServices) {
                            const sVals = s.report_values || s;
                            for (const f of formConfig.fields) {
                                if (f.category === 'INPUT') {
                                    if (f.type === 'currency' || f.type === 'number' || f.data_type === 'currency' || f.data_type === 'number') {
                                        combinedReportValues[f.key] = (combinedReportValues[f.key] || 0) + Number(sVals[f.key] || 0);
                                    }
                                }
                            }
                        }
                        if (payload.ghi_chu) {
                            combinedReportValues.ghi_chu = payload.ghi_chu;
                        }
                        dynamicResult = calculateDynamicForm(formConfig.fields, combinedReportValues, monthlyPrevObj, hourlyCumulative);
                    } else {
                        dynamicResult = calculateDynamicForm(formConfig.fields, payload.report_values || payload, monthlyPrevObj, hourlyCumulative);
                    }
                }
            } catch (cfgErr) {
                console.warn('[Submit Telesale Warning] Không lấy được formConfig:', cfgErr.message);
            }
        }

        // Lưu vào cơ sở dữ liệu
        let savedReport = null;
        const isMultiServices = Boolean(
            (payload.services && Array.isArray(payload.services) && payload.services.length > 0) ||
            (payload.projects && Array.isArray(payload.projects) && payload.projects.length > 0)
        );

        const normalizedServices = [];
        if (Array.isArray(payload.projects) && payload.projects.length > 0) {
            for (const p of payload.projects) {
                const pName = (p.project_name || p.name || '').trim();
                for (const s of (p.services || [])) {
                    normalizedServices.push({
                        project_name: (s.project_name || pName || projectName || '').trim(),
                        service_name: normalizeServiceName(s.service_name || s.name || ''),
                        report_values: s.report_values || s
                    });
                }
            }
        } else if (Array.isArray(payload.services) && payload.services.length > 0) {
            for (const s of payload.services) {
                normalizedServices.push({
                    project_name: (s.project_name || projectName || '').trim(),
                    service_name: normalizeServiceName(s.service_name || s.name || ''),
                    report_values: s.report_values || s
                });
            }
        }

        if (isMultiServices && normalizedServices.length > 0) {
            if (telesaleRepository.deleteDailyReportsNotInItems) {
                try {
                    await telesaleRepository.deleteDailyReportsNotInItems({
                        telegramGroupId,
                        employeeId: emp.id,
                        reportDate: dateStr,
                        reportSlot,
                        items: normalizedServices.map(s => ({
                            projectName: s.project_name || projectName || '',
                            serviceName: s.service_name || ''
                        }))
                    });
                } catch (delErr) {
                    console.warn('[Submit Telesale Warning] Lỗi dọn dẹp dịch vụ cũ:', delErr.message);
                }
            } else if (telesaleRepository.deleteDailyReportsNotInServices) {
                const keepServices = normalizedServices.map(s => s.service_name).filter(Boolean);
                try {
                    await telesaleRepository.deleteDailyReportsNotInServices({
                        telegramGroupId,
                        employeeId: emp.id,
                        reportDate: dateStr,
                        reportSlot,
                        projectName,
                        keepServices
                    });
                } catch (delErr) {
                    console.warn('[Submit Telesale Warning] Lỗi dọn dẹp dịch vụ cũ:', delErr.message);
                }
            }

            for (const s of normalizedServices) {
                const sProj = (s.project_name || projectName || '').trim();
                const sName = (s.service_name || '').trim();
                const sVals = s.report_values || s;
                const sStats = calculateTelesaleStats(sVals, monthlyPrevRevenue);
                savedReport = await telesaleRepository.upsertDailyReport({
                    telegramGroupId,
                    employeeId: emp.id,
                    telegramUserId: telegramUserId || emp.telegram_id,
                    employeeName,
                    reportDate: dateStr,
                    reportSlot,
                    projectName: sProj,
                    serviceName: sName,
                    soNhan: sStats.so_nhan,
                    soTrungKncVang: sStats.so_trung_knc_vang,
                    lichPvMoi: sStats.lich_pv_moi,
                    lichPvCu: sStats.lich_pv_cu,
                    lichNgayMai: sStats.lich_ngay_mai,
                    tongToiHnay: sStats.tong_toi_hnay,
                    tongBongHnay: sStats.tong_bong_hnay,
                    tongDsHnay: sStats.tong_ds_hnay,
                    tongLich: sStats.tong_lich,
                    tongDsThang: sStats.tong_ds_thang,
                    tyLeKhachToiDs: sStats.ty_le_khach_toi_ds,
                    tyLeLich: sStats.ty_le_lich,
                    tyLeToi: sStats.ty_le_toi,
                    rawPayload: s,
                    reportValues: sVals
                });
            }
        } else {
            savedReport = await telesaleRepository.upsertDailyReport({
                telegramGroupId,
                employeeId: emp.id,
                telegramUserId: telegramUserId || emp.telegram_id,
                employeeName,
                reportDate: dateStr,
                reportSlot,
                projectName,
                serviceName,
                soNhan: stats.so_nhan,
                soTrungKncVang: stats.so_trung_knc_vang,
                lichPvMoi: stats.lich_pv_moi,
                lichPvCu: stats.lich_pv_cu,
                lichNgayMai: stats.lich_ngay_mai,
                tongToiHnay: stats.tong_toi_hnay,
                tongBongHnay: stats.tong_bong_hnay,
                tongDsHnay: stats.tong_ds_hnay,
                tongLich: stats.tong_lich,
                tongDsThang: stats.tong_ds_thang,
                tyLeKhachToiDs: stats.ty_le_khach_toi_ds,
                tyLeLich: stats.ty_le_lich,
                tyLeToi: stats.ty_le_toi,
                rawPayload: payload,
                reportValues: dynamicResult ? dynamicResult.values : (payload.report_values || null)
            });
        }

        // Đồng bộ sang Google Sheet
        let sheetUrl = null;
        if (telesaleSheetSync) {
            let spreadsheetId = null;
            try {
                const sheetSettings = telesaleRepository.getTelesaleSheetSettings
                    ? await telesaleRepository.getTelesaleSheetSettings(telegramGroupId)
                    : null;
                spreadsheetId = sheetSettings?.customer_sheet_id || sheetSettings?.kpi_sheet_id || null;
            } catch (sheetConfigErr) {
                console.warn('[Submit Telesale] Không lấy được Sheet của nhóm:', sheetConfigErr.message || sheetConfigErr);
            }

            if (isMultiServices && normalizedServices.length > 0) {
                for (const s of normalizedServices) {
                    const sProj = (s.project_name || projectName || '').trim();
                    const sName = (s.service_name || '').trim();
                    const sVals = s.report_values || s;
                    const itemStats = {
                        ...stats,
                        ...sVals,
                        values: sVals
                    };
                    sheetUrl = await telesaleSheetSync.syncDailyReport({
                        spreadsheetId: spreadsheetId || payload.spreadsheetId,
                        dateStr: displayDate,
                        timeStr,
                        employeeName,
                        stats: itemStats,
                        fields: formConfig?.fields || null,
                        reportSlot,
                        projectName: sProj,
                        serviceName: sName
                    });
                }
            } else {
                const sheetStats = {
                    ...stats,
                    values: dynamicResult?.values || payload.report_values || payload
                };
                sheetUrl = await telesaleSheetSync.syncDailyReport({
                    spreadsheetId: spreadsheetId || payload.spreadsheetId,
                    dateStr: displayDate,
                    timeStr,
                    employeeName,
                    stats: sheetStats,
                    fields: formConfig?.fields || null,
                    reportSlot,
                    projectName,
                    serviceName: isMultiServices ? '' : serviceName
                });
            }
        }

        // Gửi báo cáo cá nhân lên nhóm Telegram:
        // - Nếu bật personal_image_report: gửi 1 ảnh PNG sắc nét gồm Báo cáo cá nhân hôm nay + Cộng dồn tháng của nhân sự đó.
        // - Nếu không bật và không suppress: gửi tin nhắn text chuẩn như cũ.
        const usePersonalImageReport = Boolean(formConfig?.features?.personal_image_report);
        const suppressIndividualMessage = Boolean(formConfig?.features?.suppress_individual_message);

        if (bot && usePersonalImageReport && typeof bot?.telegram?.sendPhoto === 'function') {
            let sentPersonalPhoto = false;
            try {
                const fromDate = dParts.length === 3 ? `${dParts[0]}-${dParts[1]}-01` : dateStr;
                const monthLabel = dParts.length === 3 ? `T${dParts[1]}/${dParts[0]}` : '';
                const vals = dynamicResult?.values || payload.report_values || payload || {};

                const dNhan = Number(vals.so_nhan ?? stats.so_nhan ?? 0);
                const dTM = Number(vals.toi_moi ?? 0);
                const dTC = Number(vals.toi_cu ?? 0);
                const dToi = Number(vals.tong_toi_hnay ?? stats.tong_toi_hnay ?? 0) || (dTM + dTC);
                const dLich = Number(vals.lich_hen_hom_nay ?? vals.lich_pv_moi ?? stats.tong_lich ?? 0);
                const dMai = Number(vals.lich_ngay_mai ?? stats.lich_ngay_mai ?? 0);
                const dBong = Number(vals.tong_bong_hnay ?? 0);
                const dDs = Number(vals.tong_ds_hnay ?? stats.tong_ds_hnay ?? 0);

                let monthRow = null;
                if (typeof telesaleRepository.getMonthlyEmployeeSummary === 'function') {
                    const monthlyRows = await telesaleRepository.getMonthlyEmployeeSummary({
                        telegramGroupId,
                        fromDate,
                        toDate: dateStr
                    });
                    const normName = String(employeeName || '').trim().toLowerCase();
                    monthRow = (monthlyRows || []).find(r =>
                        (emp.id && String(r.employee_id) === String(emp.id))
                        || (telegramUserId && Array.isArray(r.telegram_ids) && r.telegram_ids.includes(String(telegramUserId)))
                        || String(r.full_name || '').trim().toLowerCase() === normName
                    ) || null;
                }

                const mNhan = monthRow ? Number(monthRow.so_nhan || 0) : dNhan;
                const mTM = monthRow ? Number(monthRow.toi_moi || 0) : dTM;
                const mTC = monthRow ? Number(monthRow.toi_cu || 0) : dTC;
                const mToi = monthRow ? (Number(monthRow.tong_toi || 0) || (mTM + mTC)) : dToi;
                const mLich = monthRow ? Number(monthRow.lich_hen || 0) : dLich;
                const mMai = monthRow ? Number(monthRow.lich_ngay_mai || 0) : dMai;
                const mBong = monthRow ? Number(monthRow.tong_bong || 0) : dBong;
                const mDs = monthRow ? (Number(monthRow.tong_ds || 0) || (Number(monthRow.ds_moi || 0) + Number(monthRow.ds_cu || 0))) : Number(stats.tong_ds_thang || dDs);
                const reportDays = monthRow ? Number(monthRow.report_days || 1) : 1;

                const pngBuffer = await renderPersonalTelesaleReportImage({
                    displayName: employeeName,
                    dateStr: displayDate,
                    monthLabel,
                    hasToday: true,
                    today: {
                        soNhan: dNhan,
                        toiMoi: dTM,
                        toiCu: dTC,
                        tongToi: dToi,
                        lichHen: dLich,
                        lichMai: dMai,
                        tongBong: dBong,
                        tongDs: dDs
                    },
                    month: {
                        soNhan: mNhan,
                        toiMoi: mTM,
                        toiCu: mTC,
                        tongToi: mToi,
                        lichHen: mLich,
                        lichMai: mMai,
                        tongBong: mBong,
                        tongDs: mDs
                    },
                    reportDays
                });

                const caption = `👤 <b>BÁO CÁO CÁ NHÂN — ${employeeName}</b> (${displayDate})${sheetUrl ? `\n📄 <a href="${sheetUrl}">Google Sheet</a>` : ''}`;
                const photoOpts = {
                    caption,
                    parse_mode: 'HTML',
                    ...(replyToMessageId ? { reply_to_message_id: replyToMessageId } : {})
                };
                await bot.telegram.sendPhoto(telegramGroupId, { source: pngBuffer }, photoOpts);
                sentPersonalPhoto = true;
            } catch (photoErr) {
                console.warn('[Submit Telesale] Lỗi gửi ảnh báo cáo cá nhân, chuyển sang text:', photoErr.message || photoErr);
            }

            if (sentPersonalPhoto) {
                // Đã gửi ảnh cá nhân thành công, không gửi thêm tin nhắn text trùng
            } else if (!suppressIndividualMessage) {
                const fallbackMsg = buildTelesaleReportMessage({
                    employeeName,
                    dateStr: displayDate,
                    stats,
                    sheetUrl,
                    fields: formConfig?.fields || null,
                    dynamicResult,
                    reportSlot,
                    projectName,
                    serviceName: isMultiServices ? '' : serviceName,
                    services: isMultiServices ? normalizedServices : (payload.services || [])
                });
                await bot.telegram.sendMessage(telegramGroupId, fallbackMsg, {
                    parse_mode: 'HTML',
                    disable_web_page_preview: true
                }).catch(err => console.error('[Telesale] Lỗi gửi fallback text:', err.message || err));
            }
        } else if (bot && !suppressIndividualMessage) {
            const message = buildTelesaleReportMessage({
                employeeName,
                dateStr: displayDate,
                stats,
                sheetUrl,
                fields: formConfig?.fields || null,
                dynamicResult,
                reportSlot,
                projectName,
                serviceName: isMultiServices ? '' : serviceName,
                services: isMultiServices ? normalizedServices : (payload.services || [])
            });


            try {
                const sendOptions = {
                    parse_mode: 'HTML',
                    disable_web_page_preview: true
                };
                if (replyToMessageId) {
                    sendOptions.reply_parameters = { message_id: replyToMessageId };
                }
                await bot.telegram.sendMessage(telegramGroupId, message, sendOptions);
            } catch (tgErr) {
                // Fallback nếu reply_parameters không được hỗ trợ ở phiên bản Telegraf cũ
                try {
                    const fallbackOptions = {
                        parse_mode: 'HTML',
                        disable_web_page_preview: true
                    };
                    if (replyToMessageId) {
                        fallbackOptions.reply_to_message_id = replyToMessageId;
                    }
                    await bot.telegram.sendMessage(telegramGroupId, message, fallbackOptions);
                } catch (fallbackErr) {
                    // Fallback gửi plain-text nếu parse_mode HTML bị lỗi entities
                    try {
                        const plainText = message
                            .replace(/<[^>]*>/g, '')
                            .replace(/&lt;/g, '<')
                            .replace(/&gt;/g, '>')
                            .replace(/&amp;/g, '&');
                        const plainOptions = {
                            disable_web_page_preview: true
                        };
                        if (replyToMessageId) {
                            plainOptions.reply_to_message_id = replyToMessageId;
                        }
                        await bot.telegram.sendMessage(telegramGroupId, plainText, plainOptions);
                    } catch (finalErr) {
                        console.error('[Telesale] Lỗi khi gửi tin Telegram lên nhóm:', finalErr.message || finalErr);
                    }
                }
            }
        }

        // Tự động kiểm tra và gửi luôn báo cáo lũy kế nếu đã đủ 3 người nộp mốc 09h
        if (typeof sendMonthlyAdsSummary === 'function' && reportSlot === '09h') {
            try {
                await sendMonthlyAdsSummary(telegramGroupId, { force: false, slotId: '09h' });
            } catch (summaryErr) {
                console.error('[Submit Telesale] Lỗi tự động gửi báo cáo lũy kế ngay sau nộp:', summaryErr.message || summaryErr);
            }
        }

        // Tự động kiểm tra và gửi báo cáo cuối ngày nếu tất cả Ads đã nộp đủ (trước 19h hoặc bổ sung sau 19h)
        if (typeof sendEveningAdsSummary === 'function') {
            const slotClean = String(reportSlot || '').toLowerCase().trim();
            const isEveningSlot = slotClean === '18h' || slotClean === '18:00' || slotClean === '20h' || slotClean === '20:00';
            if (isEveningSlot) {
                try {
                    await sendEveningAdsSummary(telegramGroupId, { force: false, slotId: reportSlot, dateStr });
                } catch (summaryErr) {
                    console.error('[Submit Telesale] Lỗi tự động gửi báo cáo cuối ngày Ads ngay sau nộp:', summaryErr.message || summaryErr);
                }
            }
        }

        return {
            success: true,
            report: savedReport,
            stats,
            sheetUrl,
            employeeId: emp.id,
            employeeName
        };
    };
}
