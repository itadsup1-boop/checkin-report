/**
 * Thành phần UI của màn hình tồn kho.
 * Mỗi hàm trả về HTMLElement thuần, không giữ state — state nằm ở tầng screens.
 */

import { h, cx } from '../../../shared-ui/core/dom.js';
import { icon } from '../../../shared-ui/ui/icons.js';
import { BRANCHES } from '../data/inventory-repo.js';

/* ---------- Tab chọn cơ sở ---------- */

export function branchTabs({ value, onChange }) {
    const options = [
        { code: 'all', label: 'Tất cả' },
        ...BRANCHES.map(branch => ({ code: branch.code, label: branch.short }))
    ];

    return h('div', { class: 'branch-tabs' },
        options.map(option => h('button', {
            class: cx('branch-tabs__item', value === option.code && 'branch-tabs__item--on'),
            type: 'button',
            onClick: () => onChange(option.code)
        }, option.label))
    );
}

/* ---------- Thẻ thống kê ---------- */

export function statCard({ iconName, label, value, hint }) {
    return h('div', { class: 'stat' },
        h('div', { class: 'stat__label' }, icon(iconName, { size: 13 }), label),
        h('div', { class: 'stat__value' }, String(value)),
        hint ? h('div', { class: 'stat__hint' }, hint) : null
    );
}

/** Thẻ "cần chú ý" bấm được để lọc nhanh. */
export function alertStatCard({ value, hint, active, onClick }) {
    return h('button', {
        class: cx('stat', active && 'stat--alert'),
        type: 'button',
        onClick
    },
        h('div', { class: 'stat__label' }, icon('trendingDown', { size: 13 }), 'Cần chú ý'),
        h('div', { class: 'stat__value' }, String(value)),
        h('div', { class: 'stat__hint' }, hint)
    );
}

/* ---------- Dải cảnh báo ---------- */

export function shortageBanner({ outOfStock, lowStock, onClick }) {
    return h('button', { class: 'banner', type: 'button', onClick },
        icon('alert', { size: 17, style: 'flex-shrink:0' }),
        h('div', { class: 'banner__text' },
            h('span', { class: 'strong' }, `${outOfStock} hết hàng, ${lowStock} sắp hết`),
            ' — bấm để lọc nhanh danh sách cần xử lý.'
        ),
        icon('chevronRight', { size: 16 })
    );
}

export function normalizeSearchText(str) {
    return String(str || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'd')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
}

export function matchAndScoreItem(item, rawQuery) {
    const q = normalizeSearchText(rawQuery);
    if (!q) return 0;
    const nameNorm = normalizeSearchText(item.name);
    const codeNorm = normalizeSearchText(item.barcode);
    const unitNorm = normalizeSearchText(`${item.baseUnit || ''} ${item.importUnit || ''}`);
    const combined = `${nameNorm} ${codeNorm} ${unitNorm}`;

    const tokens = q.split(' ').filter(Boolean);
    if (!tokens.every(tok => combined.includes(tok))) return -1;

    if (nameNorm === q || codeNorm === q) return 100;
    if (nameNorm.startsWith(q) || codeNorm.startsWith(q)) return 80;
    const words = nameNorm.split(/[\s\-_/().,]+/).filter(Boolean);
    if (words.some(w => w.startsWith(q))) return 60;
    if (tokens.every(tok => words.some(w => w.startsWith(tok)))) return 45;
    if (nameNorm.includes(q)) return 30;
    if (codeNorm.includes(q)) return 25;
    return 10;
}

function buildHighlightedNodes(text, rawQuery) {
    const str = String(text || '');
    const q = normalizeSearchText(rawQuery);
    if (!q) return [str];
    const tokens = q.split(' ').filter(Boolean);
    // Map normalized char index back to original string index
    const normChars = [];
    const origIdx = [];
    for (let i = 0; i < str.length; i++) {
        const ch = str[i].normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
        for (const c of ch) {
            normChars.push(c);
            origIdx.push(i);
        }
    }
    const normStr = normChars.join('');
    const hitMask = new Array(str.length).fill(false);
    for (const tok of tokens) {
        let pos = 0;
        while ((pos = normStr.indexOf(tok, pos)) !== -1) {
            for (let k = pos; k < pos + tok.length && k < origIdx.length; k++) {
                hitMask[origIdx[k]] = true;
            }
            pos += tok.length;
        }
    }
    const nodes = [];
    let i = 0;
    while (i < str.length) {
        const isHit = hitMask[i];
        let j = i + 1;
        while (j < str.length && hitMask[j] === isHit) j++;
        const slice = str.slice(i, j);
        nodes.push(isHit ? h('mark', { class: 'search-hit' }, slice) : slice);
        i = j;
    }
    return nodes;
}

/* ---------- Ô tìm kiếm + Gợi ý quét trùng nhanh ---------- */

export function searchBox({ value, onInput, onClear, onFocus, onEnter }) {
    const clearButton = h('button', {
        class: cx(!value && 'hidden'),
        type: 'button',
        'aria-label': 'Xóa tìm kiếm',
        onClick: onClear
    }, icon('x', { size: 15 }));

    const input = h('input', {
        class: 'search__input',
        value: value || '',
        placeholder: 'Gõ bất kỳ ký tự, tên hoặc mã để quét nhanh…',
        autocomplete: 'off',
        onFocus: () => onFocus?.(),
        onKeydown: event => {
            if (event.key === 'Enter') {
                event.preventDefault();
                onEnter?.();
            }
        },
        onInput: event => {
            clearButton.classList.toggle('hidden', event.target.value === '');
            onInput(event.target.value);
        }
    });

    const el = h('div', { class: 'search' },
        icon('search', { size: 16, class: 'text-muted' }),
        input,
        clearButton
    );
    el._input = input;
    el._clearButton = clearButton;
    return el;
}

export function searchSuggestions({ items, query, branch, stockOf, stockStatus, onSelect }) {
    if (!query || !query.trim() || !items.length) return null;
    const top = items.slice(0, 8);
    return h('div', { class: 'search-suggest' },
        h('div', { class: 'search-suggest__head' },
            `Gợi ý trùng khớp (${items.length}) — bấm để chọn nhanh`
        ),
        ...top.map(item => {
            const qty = stockOf(item, branch);
            const st = stockStatus(qty);
            const qtyText = formatDualStockDisplay(qty, item.baseUnit, item.importUnit, item.conversionRate);
            return h('button', {
                class: 'search-suggest__item',
                type: 'button',
                onMousedown: e => e.preventDefault(),
                onClick: () => onSelect(item)
            },
                h('div', { class: 'search-suggest__main' },
                    h('div', { class: 'search-suggest__name' }, ...buildHighlightedNodes(item.name, query)),
                    item.barcode
                        ? h('div', { class: 'search-suggest__code' }, ...buildHighlightedNodes(item.barcode, query))
                        : null
                ),
                h('div', { class: 'search-suggest__right' },
                    h('span', { class: 'search-suggest__qty' }, qtyText),
                    h('span', { class: `badge badge--${st.key}` }, st.label)
                )
            );
        })
    );
}

/* ---------- Nhãn tình trạng ---------- */

export function statusBadge(status) {
    return h('span', { class: `badge badge--${status.key}` }, status.label);
}

/* ---------- Dòng sản phẩm ---------- */

export function formatDualStockDisplay(qty, baseUnit = 'chiếc', importUnit = null, conversionRate = 1) {
    const cleanBase = baseUnit || 'chiếc';
    const cleanImport = importUnit && String(importUnit).trim();
    const rate = Number(conversionRate) || 1;
    const n = Number(qty) || 0;

    if (!cleanImport || rate <= 1 || cleanImport.toLowerCase() === cleanBase.toLowerCase()) {
        return `${n} ${cleanBase}`;
    }

    const fullPacks = Math.floor(n / rate);
    const rem = Number((n - (fullPacks * rate)).toFixed(1));

    if (fullPacks === 0) {
        return `${n} ${cleanBase}`;
    }
    if (rem === 0) {
        return `${n} ${cleanBase} (~${fullPacks} ${cleanImport})`;
    }
    return `${n} ${cleanBase} (~${fullPacks} ${cleanImport} + ${rem} ${cleanBase})`;
}

/**
 * @param {object} params
 * @param {boolean} params.showSplit hiện "US x / UK y" khi đang xem Tất cả
 */
export function productRow({ item, quantity, status, showSplit, onOpen, selectable = false, selected = false, onToggleSelect = null }) {
    const qtyText = formatDualStockDisplay(quantity, item.baseUnit, item.importUnit, item.conversionRate);
    return h('div', {
        class: cx('product', selected && 'product--selected'),
        onClick: () => {
            if (selectable && onToggleSelect) {
                onToggleSelect(item);
            } else {
                onOpen?.();
            }
        }
    },
        selectable
            ? h('button', {
                type: 'button',
                class: cx('chk', selected && 'chk--on'),
                'aria-label': selected ? 'Bỏ chọn' : 'Chọn mặt hàng',
                onClick: e => {
                    e.stopPropagation();
                    onToggleSelect?.(item);
                }
            }, selected ? '✓' : '')
            : h('div', { class: 'product__thumb' }, icon('package', { size: 17 })),
        h('div', { class: 'product__main' },
            h('div', { class: 'product__name' }, item.name),
            h('div', { class: 'product__meta' },
                item.barcode ? h('span', { class: 'product__code' }, item.barcode) : null,
                showSplit
                    ? h('span', { class: 'product__split' }, `· US ${item.stockUS} / UK ${item.stockUK} ${item.baseUnit || 'chiếc'}`)
                    : null
            )
        ),
        h('div', { class: 'product__right' },
            h('div', { class: 'product__qty' }, qtyText),
            statusBadge(status)
        ),
        selectable
            ? h('button', {
                type: 'button',
                class: 'product__detail-btn',
                'aria-label': 'Xem chi tiết',
                onClick: e => {
                    e.stopPropagation();
                    onOpen?.();
                }
            }, icon('chevronRight', { size: 15, class: 'text-muted' }))
            : icon('chevronRight', { size: 15, class: 'text-muted' })
    );
}

export function emptyState(message) {
    return h('div', { class: 'empty' }, message);
}

export function loadingScreen(message = 'Đang tải dữ liệu tồn kho…') {
    return h('div', { class: 'center' },
        h('div', { class: 'spinner', style: { marginBottom: '14px' } }),
        h('div', { class: 'strong' }, message)
    );
}

export function errorScreen({ message, onRetry }) {
    return h('div', { class: 'center' },
        h('div', {
            style: {
                width: '68px', height: '68px', borderRadius: '999px',
                background: 'var(--bad-soft)', color: 'var(--bad)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                marginBottom: '16px'
            }
        }, icon('alert', { size: 32 })),
        h('div', { style: { fontSize: '17px', fontWeight: '800', marginBottom: '6px' } },
            'Không tải được dữ liệu'),
        h('div', { class: 'text-muted', style: { fontSize: '14px', marginBottom: '18px' } }, message),
        onRetry
            ? h('button', {
                class: 'branch-tabs__item branch-tabs__item--on',
                type: 'button',
                style: { padding: '0 20px', height: '40px' },
                onClick: onRetry
            }, 'Thử lại')
            : null
    );
}
