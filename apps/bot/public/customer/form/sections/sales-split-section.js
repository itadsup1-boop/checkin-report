/**
 * Phần 3 (Compact) — Chi tiết mẫu 6/12:
 *   - Phễu, Bs thực hiện (gợi ý từ nhóm), Cam kết, Tiền xe đi-về (số), Hạn TT nợ
 *   - Tách thanh toán 4 ô gọn trên 1 hàng: Tiền mặt · Quẹt · CKCT · CK CN (ô số)
 *   - Chia doanh thu nhiều người (chọn từ list thành viên trong nhóm + ô số) + Ghi chú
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
    const mergedOpts = [...configuredOpts, ...extraOptions].filter(Boolean);
    if (mergedOpts.length > 0) {
        return comboSelect({ options: mergedOpts, placeholder: def?.label || fallbackPlaceholder });
    }
    return textInput({ placeholder: def?.label || fallbackPlaceholder });
}

export function createSalesSplitSection({ members = [], fieldOptions = {}, fieldDefs = {} } = {}) {
    const memberNames = members.map(m => m.name).filter(Boolean);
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

    const splitListNode = h('div', { class: 'split-list' });
    const splitSummary = h('div', { class: 'field-hint' }, 'Bỏ trống = 100% cho Người báo cáo.');
    const splitEntries = [];

    const updateSplitSummary = () => {
        const normalized = normalizeRevenueSplits(
            splitEntries.map(e => ({ name: e.nameInput.value, amountText: e.amountInput.value }))
        );
        const total = normalized.reduce((acc, item) => acc + item.amount, 0);
        splitSummary.textContent = normalized.length > 0
            ? `Chia ${normalized.length} người · Tổng: ${formatMoney(total)}đ`
            : 'Bỏ trống = 100% cho Người báo cáo.';
    };

    const addSplitRow = (initialName = '', initialAmount = '') => {
        const nameInput = memberNames.length > 0
            ? h('select', { class: 'form-control' },
                h('option', { value: '' }, '-- Chọn nhân sự --'),
                ...memberNames.map(n => h('option', { value: n }, n))
            )
            : textInput({ placeholder: 'Tên nhân sự' });
        const amountInput = numInput('Số tiền');
        if (initialName) nameInput.value = initialName;
        if (initialAmount) amountInput.value = initialAmount;

        const entry = { nameInput, amountInput, rowNode: null };
        const removeBtn = h('button', {
            type: 'button',
            class: 'split-remove-btn',
            onClick: () => {
                const idx = splitEntries.indexOf(entry);
                if (idx >= 0) splitEntries.splice(idx, 1);
                entry.rowNode.remove();
                updateSplitSummary();
            }
        }, '✕');

        nameInput.addEventListener('change', updateSplitSummary);
        nameInput.addEventListener('input', updateSplitSummary);
        amountInput.addEventListener('input', updateSplitSummary);

        entry.rowNode = h('div', { class: 'split-row' }, nameInput, amountInput, removeBtn);
        splitEntries.push(entry);
        splitListNode.appendChild(entry.rowNode);
        updateSplitSummary();
    };

    const addSplitBtn = h('button', {
        type: 'button',
        class: 'split-add-btn',
        onClick: () => addSplitRow()
    }, '+ Chia doanh thu nhiều người');

    const node = card(
        sectionTitle('3. Chi tiết & Thanh toán'),
        h('div', { class: 'form-grid-3' },
            field({ label: 'Phễu', input: funnel }),
            field({ label: 'Bs thực hiện', input: doctorName }),
            field({ label: 'Cam kết', input: commitment })
        ),
        h('div', { class: 'form-grid-3' },
            field({ label: 'Tiền xe đi-về', input: taxiFee }),
            field({ label: 'Hạn TT nợ', input: debtDueDate }),
            field({ label: 'TOUR', input: tourType })
        ),
        h('div', { class: 'form-grid-4' },
            field({ label: 'Tiền mặt', input: payInputs.cash }),
            field({ label: 'Quẹt', input: payInputs.card }),
            field({ label: 'CKCT', input: payInputs.transfer_company }),
            field({ label: 'CK CN', input: payInputs.transfer_personal })
        ),
        splitListNode,
        row(addSplitBtn, field({ label: 'Ghi chú', input: salesNote })),
        splitSummary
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

        // Nạp lại danh sách chia doanh số hiện có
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
                    addSplitRow(name, amt > 0 ? formatMoney(amt) : '');
                }
            }
        }
        updateSplitSummary();
    };

    return {
        node,
        inputs: { tourType, funnel, doctorName, commitment, taxiFee, debtDueDate, salesNote, payInputs },
        setValues,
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
                taxi_fee: parseMoney(taxiFee.value)
            };
            const revenueSplits = normalizeRevenueSplits(
                splitEntries.map(e => ({ name: e.nameInput.value, amountText: e.amountInput.value }))
            );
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
