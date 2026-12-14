/**
 * Phần 2 (Compact) — Thanh toán & Công nợ: ô số bật bàn phím số (inputMode="numeric")
 * và tự động định dạng dấu chấm hàng nghìn (VD: 4.000.000) khi gõ.
 */

import { h } from '../../../shared-ui/core/dom.js';
import { parseMoney, computeDebt, formatMoney } from '../domain/record-rules.js';
import { card, sectionTitle, field, textInput, comboSelect } from '../ui/components.js';

function attachNumericFormat(input) {
    input.addEventListener('input', () => {
        const raw = input.value;
        // Nếu người dùng chỉ gõ số thuần, tự format 4.000.000 để dễ đọc; vẫn cho phép gõ tắt 4tr/500k
        if (/^[\d.,\s]+$/.test(raw)) {
            const digits = raw.replace(/\D/g, '');
            input.value = digits ? Number(digits).toLocaleString('vi-VN') : '';
        }
    });
}

export function createMoneySection({ members = [], fieldOptions = {}, fieldDefs = {} } = {}) {
    const bill = textInput({ type: 'tel', placeholder: '0', inputMode: 'numeric', pattern: '[0-9.,]*' });
    const paid = textInput({ type: 'tel', placeholder: '0', inputMode: 'numeric', pattern: '[0-9.,]*' });
    const debt = textInput({ placeholder: '0', disabled: true });
    attachNumericFormat(bill);
    attachNumericFormat(paid);

    const recalc = () => { debt.value = formatMoney(computeDebt(bill.value, paid.value)); };
    bill.addEventListener('input', recalc);
    paid.addEventListener('input', recalc);
    recalc();

    const ktvMembers = members.filter(m => /ktv|kỹ thuật|điều dưỡng/i.test(m.position || '')).map(m => m.name);
    const ktvOpts = [...(fieldOptions.nurse_ktv || []), ...(ktvMembers.length > 0 ? ktvMembers : members.map(m => m.name))];

    const warrantyDef = fieldDefs.warranty;
    const warranty = warrantyDef?.type === 'currency'
        ? (() => { const i = textInput({ placeholder: '0', inputMode: 'numeric' }); attachNumericFormat(i); return i; })()
        : (Array.isArray(warrantyDef?.options) && warrantyDef.options.length > 0)
            ? comboSelect({ options: warrantyDef.options, placeholder: warrantyDef.label || 'Bảo hành' })
            : textInput({ placeholder: warrantyDef?.label || 'Bảo hành' });

    const ktvDef = fieldDefs.nurse_ktv;
    const operator = ktvDef?.type === 'currency'
        ? (() => { const i = textInput({ placeholder: '0', inputMode: 'numeric' }); attachNumericFormat(i); return i; })()
        : comboSelect({ options: ktvOpts, placeholder: ktvDef?.label || 'KTV thực hiện' });

    const fullPaidBtn = h('button', {
        type: 'button',
        class: 'quick-pill',
        onClick: () => {
            if (bill.value.trim()) {
                paid.value = bill.value;
                paid.dispatchEvent(new Event('input', { bubbles: true }));
            }
        }
    }, '⚡ Thu đủ 100%');

    const node = card(
        h('div', { class: 'section-header-row' },
            sectionTitle('2. Tổng bill & Thực thu'),
            fullPaidBtn
        ),
        h('div', { class: 'form-grid-2' },
            field({ label: 'Tổng bill', required: true, input: bill }),
            field({ label: 'Thực thu', required: true, input: paid })
        ),
        h('div', { class: 'form-grid-2' },
            field({ label: 'Còn nợ (tự tính)', input: debt }),
            field({ label: 'KTV thực hiện', input: operator })
        ),
        field({ label: 'Bảo hành', input: warranty })
    );

    return {
        node,
        inputs: { bill, paid, debt, operator, warranty },
        read: () => ({
            bill_amount: parseMoney(bill.value),
            paid_amount: parseMoney(paid.value),
            debt_amount: computeDebt(bill.value, paid.value),
            operator: operator.value.trim(),
            warranty: warranty.value.trim()
        })
    };
}
