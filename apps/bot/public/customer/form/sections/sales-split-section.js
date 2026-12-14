/**
 * Phần 3 (UX tối ưu 1 chạm trên mobile Telegram):
 *   - Hình thức thanh toán: 4 nút điền nhanh 100% (Tiền mặt / CK CN / CK CTY / Quẹt thẻ) + lưới 2×2 rộng rãi
 *   - Chia doanh số cá nhân: hiển thị sẵn 1 dòng gọn gàng (để trống = tự bỏ qua),
 *     nút "Điền 100%" / "Chia đều", dịch vụ thu gọn thành 1 dòng chạm để đổi, cảnh báo khớp tiền realtime.
 *   - Thông tin bổ sung bố cục 2 cột thoáng, không cắt chữ.
 */

import { h } from '../../../shared-ui/core/dom.js';
import {
    TOUR_TYPES,
    formatMoney,
    normalizeRevenueSplits,
    parseMoney
} from '../domain/record-rules.js';
import { card, sectionTitle, field, textInput, selectInput, comboSelect, row } from '../ui/components.js';

function numInput(placeholder = '0') {
    const inp = textInput({ type: 'tel', placeholder, inputMode: 'numeric', pattern: '[0-9.,]*' });
    inp.addEventListener('input', () => {
        if (/^[\d.,\s]+$/.test(inp.value)) {
            const d = inp.value.replace(/\D/g, '');
            inp.value = d ? Number(d).toLocaleString('vi-VN') : '';
        }
    });
    return inp;
}

function buildConfiguredControl(def, fallbackPlaceholder, extraOptions = []) {
    if (def?.type === 'currency') {
        return numInput('0');
    }
    const configuredOpts = Array.isArray(def?.options) ? def.options : [];
    const mergedOpts = [...new Set([...configuredOpts, ...extraOptions].filter(Boolean))];
    if (mergedOpts.length > 0) {
        return comboSelect({ options: mergedOpts, placeholder: def?.label || fallbackPlaceholder });
    }
    return textInput({ placeholder: def?.label || fallbackPlaceholder });
}

export function createSalesSplitSection({ members = [], fieldOptions = {}, fieldDefs = {}, serviceInput, paidInput, approvalForm = false, consultantInput } = {}) {
    const memberNames = [...new Set([...members.map(m => m.name), ...(fieldOptions.consultant || [])].filter(Boolean))];
    const doctorMembers = members.filter(m => /bác sĩ|bs/i.test(m.position || '')).map(m => m.name);
    const doctorFallback = doctorMembers.length > 0 ? doctorMembers : memberNames;

    const tourType = selectInput({ options: TOUR_TYPES, value: 'KM' });
    const funnel = buildConfiguredControl(fieldDefs.funnel, 'Phễu');
    const doctorName = buildConfiguredControl(fieldDefs.doctor_name, 'Bs thực hiện', fieldDefs.doctor_name?.type === 'currency' ? [] : doctorFallback);
    const commitment = buildConfiguredControl(fieldDefs.commitment, 'Cam kết');
    const taxiFee = numInput('0');
    const debtDueDate = textInput({ placeholder: 'Hạn TT nợ' });
    const salesNote = textInput({ placeholder: 'Ghi chú bổ sung...' });

    const payInputs = {
        cash: numInput('0'),
        card: numInput('0'),
        transfer_company: numInput('0'),
        transfer_personal: numInput('0')
    };
    const vatAmount = numInput('0');
    const vatNote = textInput({ placeholder: 'Ghi chú VAT (VD: Xuất HĐ 8%, CK công ty...)' });
    const netAfterVatBadge = h('div', { class: 'split-status split-status--idle', style: { marginTop: '4px' } }, '💎 Doanh số sau trừ VAT: 0đ');

    const getNetPaid = () => {
        const rawPaid = parseMoney(paidInput?.value || '');
        const vat = parseMoney(vatAmount.value || '');
        return Math.max(0, rawPaid - vat);
    };

    const updateVatBadge = () => {
        const rawPaid = parseMoney(paidInput?.value || '');
        const vat = parseMoney(vatAmount.value || '');
        const net = Math.max(0, rawPaid - vat);
        if (vat > 0) {
            netAfterVatBadge.className = 'split-status split-status--ok';
            netAfterVatBadge.textContent = `💎 Thực thu: ${formatMoney(net)}đ (${vatNote.value.trim() || 'Đã bao gồm VAT'}: ${formatMoney(vat)}đ)`;
        } else {
            netAfterVatBadge.className = 'split-status split-status--idle';
            netAfterVatBadge.textContent = `💎 Thực thu: ${formatMoney(net)}đ`;
        }
    };

    const applyVatPercent = (pct) => {
        const rawPaid = parseMoney(paidInput?.value || '');
        if (rawPaid <= 0) return;
        const computed = Math.round((rawPaid * pct) / 100);
        vatAmount.value = formatMoney(computed);
        vatNote.value = `Đã bao gồm VAT ${pct}%`;
        updateVatBadge();
        updateSplitSummary();
    };

    const clearVat = () => {
        vatAmount.value = '';
        vatNote.value = '';
        updateVatBadge();
        updateSplitSummary();
    };

    const fillAllPayment = (targetKey) => {
        const paidAmt = parseMoney(paidInput?.value || '');
        if (paidAmt <= 0) return;
        const formatted = formatMoney(paidAmt);
        for (const [k, inp] of Object.entries(payInputs)) {
            inp.value = k === targetKey ? formatted : '';
        }
    };

    const quickPayBar = h('div', { class: 'quick-pay-bar' },
        h('button', { type: 'button', class: 'quick-pill', onClick: () => fillAllPayment('cash') }, '💵 100% TM'),
        h('button', { type: 'button', class: 'quick-pill', onClick: () => fillAllPayment('transfer_personal') }, '🏦 100% CK CN'),
        h('button', { type: 'button', class: 'quick-pill', onClick: () => fillAllPayment('transfer_company') }, '🏢 100% CKCT'),
        h('button', { type: 'button', class: 'quick-pill', onClick: () => fillAllPayment('card') }, '💳 100% Quẹt')
    );

    const splitListNode = h('div', { class: 'split-list' });
    const splitSummary = h('div', { class: 'split-status split-status--idle' }, 'Để trống = tự tính 100% cho người báo cáo / TV.');
    const splitEntries = [];

    const singleService = () => {
        const v = String(serviceInput?.value || '').trim();
        return /[+,;|\/\n&]/.test(v) ? '' : v;
    };

    const readRows = () => normalizeRevenueSplits(splitEntries.map(e => ({
        name: e.nameInput.value, amountText: e.amountInput.value, service: e.service.value
    })));

    const updateSplitSummary = () => {
        const normalized = readRows();
        const total = normalized.reduce((acc, item) => acc + item.amount, 0);
        const sums = new Map();
        for (const item of normalized) sums.set(item.name, (sums.get(item.name) || 0) + item.amount);
        const paidVal = getNetPaid();
        const diff = paidVal - total;

        splitSummary.innerHTML = '';
        if (!normalized.length) {
            splitSummary.className = 'split-status split-status--idle';
            splitSummary.textContent = approvalForm ? 'Chọn nhân sự hưởng doanh số. Hai người cùng hưởng thì chọn cả hai rồi bấm Chia đều hoặc nhập số tiền từng người.' : 'Để trống = tự tính 100% cho người báo cáo / TV.';
            return;
        }
        const detailText = [...sums].map(([name, amount]) => `${name}: ${formatMoney(amount)}đ`).join(' · ');
        if (diff === 0) {
            splitSummary.className = 'split-status split-status--ok';
            splitSummary.textContent = `✓ Khớp doanh số sau VAT (${formatMoney(total)}đ) — ${detailText}`;
        } else {
            splitSummary.className = 'split-status split-status--warn';
            splitSummary.append(
                h('span', {}, `${diff > 0 ? '⚠️ Thiếu' : '⚠️ Vượt'} ${formatMoney(Math.abs(diff))}đ (${detailText})`)
            );
            if (diff > 0) {
                splitSummary.append(
                    h('button', {
                        type: 'button',
                        class: 'quick-pill',
                        onClick: () => {
                            const emptyRow = splitEntries.find(e => !parseMoney(e.amountInput.value));
                            if (emptyRow) {
                                emptyRow.amountInput.value = formatMoney(diff);
                            } else {
                                addSplitRow('', formatMoney(diff));
                            }
                            updateSplitSummary();
                        }
                    }, `+ Bù ${formatMoney(diff)}đ`)
                );
            }
        }
    };

    paidInput?.addEventListener('input', () => { updateVatBadge(); updateSplitSummary(); });
    vatAmount.addEventListener('input', () => { updateVatBadge(); updateSplitSummary(); });
    serviceInput?.addEventListener('change', () => {
        const sv = singleService();
        for (const e of splitEntries) {
            if (e.follow) {
                e.service.value = sv;
                e.syncServicePill?.();
            }
        }
        updateSplitSummary();
    });

    const addSplitRow = (initialName = '', initialAmount = '', initialService = '', legacy = false, forceExpandService = false) => {
        const nameInput = memberNames.length > 0
            ? h('select', { class: 'form-control' },
                h('option', { value: '' }, '— Chọn nhân sự —'),
                ...memberNames.map(n => h('option', { value: n }, n))
            )
            : textInput({ placeholder: 'Tên nhân sự' });
        const amountInput = numInput('Số tiền');
        if (initialName) nameInput.value = initialName;
        if (initialAmount) amountInput.value = initialAmount;

        const service = comboSelect({ options: fieldOptions.service || [], placeholder: 'Chọn / nhập dịch vụ' });
        service.value = initialService || singleService();

        const serviceWrap = h('div', { class: 'split-service-wrap' },
            field({ label: legacy && !service.value ? 'Dịch vụ · Phiếu cũ chưa tách' : 'Dịch vụ hưởng doanh số', input: service })
        );
        const servicePillText = h('span', {});
        const servicePill = h('button', {
            type: 'button',
            class: 'split-service-pill',
            onClick: () => {
                serviceWrap.classList.remove('hidden');
                servicePill.classList.add('hidden');
            }
        }, servicePillText, h('span', { class: 'split-service-pill__edit' }, 'Đổi DV'));

        const syncServicePill = () => {
            const cur = String(service.value || '').trim();
            if (cur && !forceExpandService) {
                servicePillText.textContent = `🏷️ DV: ${cur}`;
                serviceWrap.classList.add('hidden');
                servicePill.classList.remove('hidden');
            } else {
                serviceWrap.classList.remove('hidden');
                servicePill.classList.add('hidden');
            }
        };
        syncServicePill();

        const entry = { nameInput, amountInput, service, follow: !initialService, legacy, rowNode: null, syncServicePill };
        service.addEventListener('input', () => { entry.follow = false; entry.legacy = false; updateSplitSummary(); });
        service.addEventListener('change', () => { entry.follow = false; entry.legacy = false; updateSplitSummary(); });

        const removeBtn = h('button', {
            type: 'button',
            class: 'split-remove-btn',
            title: 'Xóa dòng này',
            onClick: () => {
                if (splitEntries.length === 1) {
                    nameInput.value = '';
                    amountInput.value = '';
                    updateSplitSummary();
                    return;
                }
                const idx = splitEntries.indexOf(entry);
                if (idx >= 0) splitEntries.splice(idx, 1);
                entry.rowNode.remove();
                updateSplitSummary();
            }
        }, '✕');

        nameInput.addEventListener('change', updateSplitSummary);
        nameInput.addEventListener('input', updateSplitSummary);
        amountInput.addEventListener('input', updateSplitSummary);

        entry.rowNode = h('div', { class: 'split-card' },
            h('div', { class: 'split-row' }, nameInput, amountInput, removeBtn),
            servicePill,
            serviceWrap
        );
        splitEntries.push(entry);
        splitListNode.appendChild(entry.rowNode);
        updateSplitSummary();
    };

    const fillSplit100 = () => {
        const paidVal = getNetPaid();
        if (paidVal <= 0) return;
        if (splitEntries.length === 0) addSplitRow();
        const active = splitEntries.filter(e => e.nameInput.value.trim() || parseMoney(e.amountInput.value));
        if (active.length > 1) {
            splitSummary.textContent = 'Đã có nhiều phần chia. Dùng Chia đều hoặc chỉnh số tiền của từng người.';
            return;
        }
        const target = active[0] || splitEntries[0];
        if (!target.nameInput.value && consultantInput?.value) target.nameInput.value = consultantInput.value;
        target.amountInput.value = formatMoney(paidVal);
        updateSplitSummary();
    };

    const splitEvenly = () => {
        const paidVal = getNetPaid();
        if (paidVal <= 0 || splitEntries.length === 0) return;
        const active = splitEntries.filter(e => e.nameInput.value.trim());
        const targets = active.length > 0 ? active : splitEntries;
        const base = Math.floor(paidVal / targets.length);
        const rem = paidVal - base * targets.length;
        targets.forEach((e, i) => { e.amountInput.value = formatMoney(base + (i === 0 ? rem : 0)); });
        updateSplitSummary();
    };

    const addSplitBtn = h('button', {
        type: 'button',
        class: 'split-add-btn',
        onClick: () => addSplitRow()
    }, '+ Thêm người chia DS');

    const addServiceBtn = h('button', {
        type: 'button',
        class: 'split-add-btn',
        onClick: () => {
            const previous = splitEntries.at(-1);
            addSplitRow(previous?.nameInput.value || '', '', '', false, true);
            const added = splitEntries.at(-1);
            if (added) {
                added.follow = false;
                added.service.value = '';
            }
        }
    }, '+ Tách theo dịch vụ');

    const node = card(
        sectionTitle('3. Thanh toán & Chia doanh số'),
        h('div', { class: 'sub-label-row' },
            h('span', { class: 'sub-label' }, 'Hình thức thanh toán (chạm 1 nút để điền nhanh)')
        ),
        quickPayBar,
        h('div', { class: 'form-grid-2' },
            field({ label: '💵 Tiền mặt', input: payInputs.cash }),
            field({ label: '🏦 CK Cá nhân (CK CN)', input: payInputs.transfer_personal })
        ),
        h('div', { class: 'form-grid-2' },
            field({ label: '🏢 CK Công ty (CKCT)', input: payInputs.transfer_company }),
            field({ label: '💳 Quẹt thẻ', input: payInputs.card })
        ),

        h('div', { class: 'split-box', style: { marginTop: '8px' } },
            h('div', { class: 'sub-label-row' },
                h('span', { class: 'sub-label' }, '🧾 VAT (để trống = Thực thu)'),
                h('div', { class: 'quick-actions' },
                    h('button', { type: 'button', class: 'quick-pill', onClick: () => applyVatPercent(10) }, 'Đã gồm VAT 10%'),
                    h('button', { type: 'button', class: 'quick-pill', onClick: () => applyVatPercent(8) }, '8%'),
                    h('button', { type: 'button', class: 'quick-pill', onClick: clearVat }, 'Bỏ VAT')
                )
            ),
            h('div', { class: 'form-grid-2' },
                field({ label: 'Tiền VAT (VNĐ)', input: vatAmount }),
                field({ label: 'Ghi chú VAT', input: vatNote })
            ),
            netAfterVatBadge
        ),

        h('div', { class: 'split-box' },
            h('div', { class: 'sub-label-row' },
                h('span', { class: 'sub-label' }, '💰 Chia doanh số cá nhân'),
                h('div', { class: 'quick-actions' },
                    h('button', { type: 'button', class: 'quick-pill', onClick: fillSplit100 }, '⚡ 100%'),
                    h('button', { type: 'button', class: 'quick-pill', onClick: splitEvenly }, '➗ Chia đều')
                )
            ),
            splitListNode,
            row(addSplitBtn, addServiceBtn),
            splitSummary
        ),

        h('div', { class: 'sub-label-row', style: { marginTop: '10px' } },
            h('span', { class: 'sub-label' }, '📋 Thông tin bổ sung')
        ),
        h('div', { class: 'form-grid-2' },
            field({ label: 'Bác sĩ thực hiện', input: doctorName }),
            field({ label: 'Phễu / Nguồn', input: funnel })
        ),
        h('div', { class: 'form-grid-2' },
            field({ label: 'Phân loại (TOUR)', input: tourType }),
            field({ label: 'Cam kết', input: commitment })
        ),
        h('div', { class: 'form-grid-2' },
            field({ label: 'Tiền xe đi-về', input: taxiFee }),
            field({ label: 'Hạn TT nợ', input: debtDueDate })
        ),
        field({ label: 'Ghi chú', input: salesNote })
    );

    const setControlVal = (el, val) => {
        if (!el) return;
        const v = val === undefined || val === null ? '' : String(val).trim();
        if (el.tagName === 'SELECT' && v) {
            const exists = Array.from(el.options).some(o => o.value === v);
            if (!exists) el.appendChild(h('option', { value: v }, v));
        }
        el.value = v;
    };

    const setValues = (rec = {}) => {
        setControlVal(tourType, rec.tour_type || (rec.customer_type === 'OLD' ? 'KC' : 'KM'));
        setControlVal(funnel, rec.funnel || '');
        setControlVal(doctorName, rec.doctor_name || '');
        setControlVal(commitment, rec.commitment || '');
        setControlVal(debtDueDate, rec.debt_due_date || '');
        setControlVal(salesNote, rec.sales_note || '');

        let pb = rec.payment_breakdown;
        if (typeof pb === 'string') {
            try { pb = JSON.parse(pb); } catch { pb = {}; }
        }
        pb = pb && typeof pb === 'object' ? pb : {};
        payInputs.cash.value = Number(pb.cash) > 0 ? formatMoney(pb.cash) : '';
        payInputs.card.value = Number(pb.card) > 0 ? formatMoney(pb.card) : '';
        payInputs.transfer_company.value = Number(pb.transfer_company) > 0 ? formatMoney(pb.transfer_company) : '';
        payInputs.transfer_personal.value = Number(pb.transfer_personal) > 0 ? formatMoney(pb.transfer_personal) : '';
        taxiFee.value = Number(pb.taxi_fee) > 0 ? formatMoney(pb.taxi_fee) : '';
        vatAmount.value = Number(pb.vat_amount) > 0 ? formatMoney(pb.vat_amount) : '';
        vatNote.value = pb.vat_note || '';
        updateVatBadge();

        while (splitEntries.length > 0) {
            const old = splitEntries.pop();
            old.rowNode?.remove();
        }
        let splits = rec.revenue_splits;
        if (typeof splits === 'string') {
            try { splits = JSON.parse(splits); } catch { splits = []; }
        }
        if (Array.isArray(splits)) {
            for (const s of splits) {
                const name = String(s?.name || '').trim();
                const amt = Number(s?.amount) || 0;
                if (name || amt > 0) {
                    if (name && memberNames.length > 0 && !memberNames.includes(name)) {
                        memberNames.push(name);
                    }
                    addSplitRow(name, amt > 0 ? formatMoney(amt) : '', s.service || '', !s.service);
                }
            }
        }
        if (splitEntries.length === 0) addSplitRow();
        updateSplitSummary();
    };

    // Hiển thị sẵn 1 dòng chia DS gọn gàng ngay khi mở form (nếu để trống tự động bỏ qua)
    addSplitRow();

    return {
        node,
        inputs: { tourType, funnel, doctorName, commitment, taxiFee, debtDueDate, salesNote, payInputs },
        setValues,
        missingAllocation: () => getNetPaid() > 0 && readRows().length === 0,
        validate: () => splitEntries.every(e => {
            const hasName = Boolean(e.nameInput.value.trim());
            const hasAmount = parseMoney(e.amountInput.value) > 0;
            if (!hasName && !hasAmount) return true;
            return hasName && hasAmount && (e.service.value.trim() || e.legacy);
        }),
        syncTourFromCustomerType: customerType => {
            if (tourType.value !== 'FAIL') {
                tourType.value = customerType === 'OLD' ? 'KC' : 'KM';
            }
        },
        read: () => {
            const paymentBreakdown = {
                cash: parseMoney(payInputs.cash.value),
                card: parseMoney(payInputs.card.value),
                transfer_company: parseMoney(payInputs.transfer_company.value),
                transfer_personal: parseMoney(payInputs.transfer_personal.value),
                taxi_fee: parseMoney(taxiFee.value),
                vat_amount: parseMoney(vatAmount.value),
                vat_note: vatNote.value.trim()
            };
            const revenueSplits = readRows();
            return {
                tour_type: tourType.value,
                funnel: funnel.value.trim(),
                doctor_name: doctorName.value.trim(),
                commitment: commitment.value.trim(),
                debt_due_date: debtDueDate.value.trim(),
                sales_note: salesNote.value.trim(),
                payment_breakdown: JSON.stringify(paymentBreakdown),
                revenue_splits: JSON.stringify(revenueSplits)
            };
        }
    };
}
