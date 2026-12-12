/**
 * Bottom sheet: gửi danh sách hàng sắp hết/hết hàng đã tích chọn
 * vào nhóm Order và/hoặc gửi cảnh báo (Warning) riêng cho cá nhân.
 */

import { h, replaceChildren } from '../../../shared-ui/core/dom.js';
import { icon } from '../../../shared-ui/ui/icons.js';
import { loadReorderTargets, sendReorderAlert, stockOf } from '../data/inventory-repo.js';
import { normalizeSearchText } from '../ui/components.js';

export function createReorderAlertSheet({ selectedItems, branch, onClose, onSent }) {
    const state = {
        loading: true,
        sending: false,
        error: '',
        resultMsg: '',
        groups: [],
        recipients: [],
        sendToGroup: true,
        targetGroupId: '',
        selectedRecipients: new Set(),
        recipientSearch: '',
        note: '',
        orderQtys: new Map(selectedItems.map(it => [it.id, '']))
    };

    const overlay = h('div', {
        class: 'sheet-backdrop',
        onClick: e => { if (e.target === overlay && !state.sending) onClose(); }
    });
    const bodySlot = h('div', { class: 'reorder-sheet__body' });

    function renderRecipientsList(container) {
        const q = normalizeSearchText(state.recipientSearch);
        const filtered = state.recipients.filter(r => {
            if (!q) return true;
            return normalizeSearchText(`${r.name} ${r.role}`).includes(q);
        });
        replaceChildren(container,
            filtered.length === 0
                ? h('div', { class: 'reorder-empty' }, 'Không tìm thấy nhân sự phù hợp')
                : h('div', { class: 'reorder-people' },
                    filtered.map(person => {
                        const checked = state.selectedRecipients.has(person.telegramId);
                        return h('button', {
                            type: 'button',
                            class: `reorder-person ${checked ? 'reorder-person--on' : ''}`,
                            onClick: () => {
                                if (state.selectedRecipients.has(person.telegramId)) {
                                    state.selectedRecipients.delete(person.telegramId);
                                } else {
                                    state.selectedRecipients.add(person.telegramId);
                                }
                                renderRecipientsList(container);
                                updateSendButton();
                            }
                        },
                            h('span', { class: `chk ${checked ? 'chk--on' : ''}` }, checked ? '✓' : ''),
                            h('span', { class: 'reorder-person__name' }, person.name),
                            person.role ? h('span', { class: 'reorder-person__role' }, person.role) : null
                        );
                    })
                )
        );
    }

    let sendBtn = null;
    function updateSendButton() {
        if (!sendBtn) return;
        const dmCount = state.selectedRecipients.size;
        const canSend = !state.sending && ((state.sendToGroup && state.targetGroupId) || dmCount > 0);
        sendBtn.disabled = !canSend;
        if (state.sending) {
            sendBtn.textContent = 'Đang gửi…';
        } else {
            const parts = [];
            if (state.sendToGroup && state.targetGroupId) parts.push('nhóm Order');
            if (dmCount > 0) parts.push(`Warning ${dmCount} người`);
            sendBtn.textContent = parts.length ? `Gửi ${parts.join(' + ')}` : 'Chọn nhóm hoặc cá nhân để gửi';
        }
    }

    async function handleSend() {
        state.sending = true;
        state.error = '';
        updateSendButton();
        try {
            const payload = {
                sendToGroup: state.sendToGroup,
                targetGroupId: state.sendToGroup ? state.targetGroupId : '',
                recipientTelegramIds: Array.from(state.selectedRecipients),
                branch,
                note: state.note,
                items: selectedItems.map(it => ({
                    id: it.id,
                    name: it.name,
                    barcode: it.barcode,
                    stockUS: it.stockUS,
                    stockUK: it.stockUK,
                    baseUnit: it.baseUnit,
                    orderQty: Number(state.orderQtys.get(it.id) || 0) || 0
                }))
            };
            const res = await sendReorderAlert(payload);
            state.resultMsg = res.message || 'Đã gửi yêu cầu đặt hàng thành công!';
            renderBody();
            setTimeout(() => {
                onSent?.();
                onClose();
            }, 1300);
        } catch (err) {
            state.error = err.message || 'Không gửi được thông báo.';
            state.sending = false;
            renderBody();
        }
    }

    function renderBody() {
        if (state.loading) {
            replaceChildren(bodySlot,
                h('div', { class: 'reorder-loading' },
                    h('div', { class: 'spinner' }),
                    h('div', {}, 'Đang tải danh sách nhóm & nhân sự…')
                )
            );
            return;
        }

        if (state.resultMsg) {
            replaceChildren(bodySlot,
                h('div', { class: 'reorder-success' },
                    h('div', { class: 'reorder-success__title' }, 'Đã gửi thành công'),
                    h('div', { class: 'reorder-success__msg' }, state.resultMsg)
                )
            );
            return;
        }

        const peopleContainer = h('div');
        renderRecipientsList(peopleContainer);

        sendBtn = h('button', {
            type: 'button',
            class: 'reorder-submit',
            onClick: handleSend
        }, 'Gửi');
        updateSendButton();

        replaceChildren(bodySlot,
            state.error ? h('div', { class: 'reorder-error' }, state.error) : null,

            h('div', { class: 'reorder-sec' },
                h('div', { class: 'reorder-sec__title' }, `1. Danh sách hàng cần đặt (${selectedItems.length} mã)`),
                h('div', { class: 'reorder-items' },
                    selectedItems.map(it => {
                        const qty = stockOf(it, branch);
                        return h('div', { class: 'reorder-item' },
                            h('div', { class: 'reorder-item__info' },
                                h('div', { class: 'reorder-item__name' }, it.name),
                                h('div', { class: 'reorder-item__meta' }, `Tồn hiện tại: ${qty} ${it.baseUnit || 'chiếc'}`)
                            ),
                            h('input', {
                                type: 'number',
                                inputmode: 'decimal',
                                min: '0',
                                step: 'any',
                                class: 'reorder-item__qty',
                                placeholder: 'SL đặt',
                                value: state.orderQtys.get(it.id) || '',
                                onInput: e => state.orderQtys.set(it.id, e.target.value)
                            })
                        );
                    })
                )
            ),

            h('div', { class: 'reorder-sec' },
                h('label', { class: 'reorder-toggle' },
                    h('input', {
                        type: 'checkbox',
                        checked: state.sendToGroup,
                        onChange: e => {
                            state.sendToGroup = e.target.checked;
                            renderBody();
                        }
                    }),
                    h('span', { class: 'reorder-sec__title', style: { marginBottom: 0 } }, '2. Gửi phiếu đặt hàng vào nhóm Order')
                ),
                state.sendToGroup
                    ? h('select', {
                        class: 'reorder-select',
                        value: state.targetGroupId,
                        onChange: e => {
                            state.targetGroupId = e.target.value;
                            updateSendButton();
                        }
                    },
                        state.groups.map(g => h('option', {
                            value: g.id,
                            selected: g.id === state.targetGroupId
                        }, g.name))
                    )
                    : null
            ),

            h('div', { class: 'reorder-sec' },
                h('div', { class: 'reorder-sec__title' }, '3. Gửi cảnh báo riêng (Warning) cho cá nhân'),
                h('input', {
                    class: 'reorder-input',
                    placeholder: 'Tìm tên hoặc vai trò nhân sự…',
                    value: state.recipientSearch,
                    onInput: e => {
                        state.recipientSearch = e.target.value;
                        renderRecipientsList(peopleContainer);
                    }
                }),
                peopleContainer
            ),

            h('div', { class: 'reorder-sec' },
                h('div', { class: 'reorder-sec__title' }, '4. Ghi chú thêm (không bắt buộc)'),
                h('textarea', {
                    class: 'reorder-textarea',
                    rows: 2,
                    placeholder: 'Ví dụ: Cần nhập gấp trước thứ 6…',
                    value: state.note,
                    onInput: e => { state.note = e.target.value; }
                })
            ),

            h('div', { class: 'reorder-actions' },
                h('button', {
                    type: 'button',
                    class: 'reorder-cancel',
                    onClick: onClose
                }, 'Hủy'),
                sendBtn
            )
        );
    }

    const sheet = h('div', { class: 'reorder-sheet' },
        h('div', { class: 'reorder-sheet__head' },
            h('div', {},
                h('div', { class: 'reorder-sheet__title' }, 'Gửi Order & Cảnh báo tồn kho'),
                h('div', { class: 'reorder-sheet__sub' }, 'Chọn nhóm đặt hàng và cá nhân nhận cảnh báo')
            ),
            h('button', {
                type: 'button',
                class: 'reorder-sheet__close',
                'aria-label': 'Đóng',
                onClick: onClose
            }, icon('x', { size: 18 }))
        ),
        bodySlot
    );
    overlay.appendChild(sheet);

    renderBody();
    loadReorderTargets()
        .then(data => {
            state.loading = false;
            state.groups = data.groups || [];
            state.recipients = data.recipients || [];
            state.targetGroupId = data.currentGroupId || state.groups[0]?.id || '';
            renderBody();
        })
        .catch(err => {
            state.loading = false;
            state.error = err.message || 'Không tải được danh sách nhóm và nhân sự.';
            renderBody();
        });

    return overlay;
}
