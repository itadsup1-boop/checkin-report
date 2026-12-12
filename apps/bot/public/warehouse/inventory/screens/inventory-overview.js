/**
 * Màn hình tổng quan tồn kho.
 *
 * Ba cách thu hẹp danh sách, kết hợp được với nhau:
 *   - Tab cơ sở: Tất cả / US / UK
 *   - Tìm theo tên hoặc mã vạch
 *   - Lọc "cần chú ý" (hết hàng hoặc sắp hết)
 *
 * Toàn bộ lọc chạy trên dữ liệu đã tải, không gọi lại máy chủ — danh mục chỉ vài
 * chục mặt hàng nên lọc tại máy vừa nhanh vừa đỡ tốn 3G của nhân sự.
 */

import { h, replaceChildren } from '../../../shared-ui/core/dom.js';
import { stockOf, stockStatus, summarize, branchName } from '../data/inventory-repo.js';
import {
    branchTabs, statCard, alertStatCard, shortageBanner,
    searchBox, searchSuggestions, matchAndScoreItem, productRow, emptyState
} from '../ui/components.js';
import { createProductDetailSheet } from './product-detail.js';
import { createReorderAlertSheet } from './reorder-alert-sheet.js';

export function createInventoryOverview({ items }) {
    const root = h('div', { style: { display: 'contents' } });

    const state = {
        branch: 'all',
        query: '',
        onlyShortage: false,
        selectMode: false,
        selectedIds: new Set(),
        openedProduct: null,
        showSuggest: false
    };

    /* ---------- Dữ liệu dẫn xuất ---------- */

    function visibleItems() {
        const rawQuery = state.query.trim();
        const filtered = [];
        for (const item of items) {
            if (state.onlyShortage) {
                const status = stockStatus(stockOf(item, state.branch));
                if (status.key === 'ok') continue;
            }
            if (rawQuery) {
                const score = matchAndScoreItem(item, rawQuery);
                if (score < 0) continue;
                filtered.push({ item, score });
            } else {
                filtered.push({ item, score: 0 });
            }
        }
        if (rawQuery) {
            filtered.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name, 'vi'));
        }
        return filtered.map(x => x.item);
    }

    /* ---------- Các vùng render riêng ---------- */

    // Tách vùng để khi gõ tìm kiếm chỉ vẽ lại danh sách, không vẽ lại ô input
    // (vẽ lại input sẽ làm mất con trỏ đang gõ trên điện thoại).
    const tabsSlot = h('div');
    const statsSlot = h('div');
    const bannerSlot = h('div');
    const suggestSlot = h('div');
    const listSlot = h('div');
    const actionBarSlot = h('div');
    const sheetSlot = h('div');
    let searchEl = null;

    function renderSuggestions() {
        if (!state.showSuggest || !state.query.trim()) {
            replaceChildren(suggestSlot);
            return;
        }
        const matched = visibleItems();
        replaceChildren(suggestSlot,
            searchSuggestions({
                items: matched,
                query: state.query,
                branch: state.branch,
                stockOf,
                stockStatus,
                onSelect: item => {
                    state.query = item.name;
                    state.showSuggest = false;
                    if (searchEl?._input) {
                        searchEl._input.value = item.name;
                        searchEl._clearButton?.classList.remove('hidden');
                    }
                    renderSuggestions();
                    renderList();
                    openProduct(item);
                }
            })
        );
    }

    function renderActionBar() {
        const count = state.selectedIds.size;
        if (count === 0) {
            replaceChildren(actionBarSlot);
            return;
        }
        replaceChildren(actionBarSlot,
            h('div', { class: 'select-bar' },
                h('div', { class: 'select-bar__info' },
                    h('div', { class: 'select-bar__count' }, `Đã chọn ${count} mặt hàng`),
                    h('button', {
                        type: 'button',
                        class: 'select-bar__clear',
                        onClick: () => {
                            state.selectedIds.clear();
                            renderList();
                            renderActionBar();
                        }
                    }, 'Bỏ chọn tất cả')
                ),
                h('button', {
                    type: 'button',
                    class: 'select-bar__send',
                    onClick: openReorderSheet
                }, 'Gửi Order / Warning')
            )
        );
    }

    function openReorderSheet() {
        const picked = items.filter(it => state.selectedIds.has(it.id));
        if (!picked.length) return;
        replaceChildren(sheetSlot, createReorderAlertSheet({
            selectedItems: picked,
            branch: state.branch,
            onClose: () => replaceChildren(sheetSlot),
            onSent: () => {
                state.selectedIds.clear();
                renderList();
                renderActionBar();
            }
        }));
    }

    /** Vẽ lại mọi vùng phụ thuộc cơ sở/lọc. Không vẽ lại ô tìm kiếm. */
    function refresh() {
        renderTabs();
        renderSubtitle();
        renderStats();
        renderBanner();
        renderSuggestions();
        renderList();
        renderActionBar();
    }

    // Tab phải vẽ lại theo state, không chỉ vẽ một lần lúc mở: nếu không, bấm US
    // thì số liệu đổi nhưng ô đang chọn vẫn nằm ở "Tất cả".
    function renderTabs() {
        replaceChildren(tabsSlot,
            branchTabs({
                value: state.branch,
                onChange: code => {
                    state.branch = code;
                    refresh();
                }
            })
        );
    }

    function renderStats() {
        const summary = summarize(items, state.branch);

        replaceChildren(statsSlot,
            h('div', { class: 'stats' },
                statCard({
                    iconName: 'barChart',
                    label: 'Tổng số lượng',
                    value: summary.totalQuantity,
                    hint: `${summary.productCount} mặt hàng`
                }),
                alertStatCard({
                    value: summary.needAttention,
                    hint: `${summary.outOfStock} hết · ${summary.lowStock} sắp hết`,
                    active: state.onlyShortage,
                    onClick: () => {
                        state.onlyShortage = !state.onlyShortage;
                        if (state.onlyShortage) state.selectMode = true;
                        refresh();
                    }
                })
            )
        );
    }

    function renderBanner() {
        const summary = summarize(items, state.branch);
        const canDisplay = summary.needAttention > 0 && !state.onlyShortage;

        replaceChildren(bannerSlot,
            canDisplay
                ? shortageBanner({
                    outOfStock: summary.outOfStock,
                    lowStock: summary.lowStock,
                    onClick: () => {
                        state.onlyShortage = true;
                        state.selectMode = true;
                        refresh();
                    }
                })
                : null
        );
    }

    function renderList() {
        const visible = visibleItems();
        const isSelectActive = state.onlyShortage || state.selectMode;
        const allVisibleSelected = visible.length > 0 && visible.every(it => state.selectedIds.has(it.id));

        replaceChildren(listSlot,
            h('div', { class: 'list-toolbar' },
                state.onlyShortage
                    ? h('button', {
                        class: 'filter-off',
                        type: 'button',
                        onClick: () => {
                            state.onlyShortage = false;
                            state.selectMode = false;
                            refresh();
                        }
                    }, 'Bỏ lọc "cần chú ý"')
                    : h('button', {
                        class: `select-toggle ${isSelectActive ? 'select-toggle--on' : ''}`,
                        type: 'button',
                        onClick: () => {
                            state.selectMode = !state.selectMode;
                            if (!state.selectMode) state.selectedIds.clear();
                            renderList();
                            renderActionBar();
                        }
                    }, isSelectActive ? 'Tắt chế độ chọn' : 'Tích chọn gửi Order / Warning'),
                isSelectActive && visible.length > 0
                    ? h('button', {
                        class: 'select-all-btn',
                        type: 'button',
                        onClick: () => {
                            if (allVisibleSelected) {
                                visible.forEach(it => state.selectedIds.delete(it.id));
                            } else {
                                visible.forEach(it => state.selectedIds.add(it.id));
                            }
                            renderList();
                            renderActionBar();
                        }
                    }, allVisibleSelected ? 'Bỏ chọn tất cả' : `Chọn tất cả (${visible.length})`)
                    : null
            ),

            h('div', { class: 'section-label' },
                isSelectActive
                    ? `${visible.length} sản phẩm — tích chọn hàng cần đặt lại hoặc cảnh báo`
                    : `${visible.length} sản phẩm`
            ),

            visible.length === 0
                ? emptyState(items.length === 0
                    ? 'Chưa có sản phẩm nào trong kho'
                    : 'Không tìm thấy sản phẩm phù hợp')
                : h('div', { class: 'rows' },
                    visible.map(item => {
                        const quantity = stockOf(item, state.branch);
                        return productRow({
                            item,
                            quantity,
                            status: stockStatus(quantity),
                            showSplit: state.branch === 'all',
                            selectable: isSelectActive,
                            selected: state.selectedIds.has(item.id),
                            onToggleSelect: target => {
                                if (state.selectedIds.has(target.id)) {
                                    state.selectedIds.delete(target.id);
                                } else {
                                    state.selectedIds.add(target.id);
                                }
                                renderList();
                                renderActionBar();
                            },
                            onOpen: () => openProduct(item)
                        });
                    })
                )
        );
    }

    function openProduct(item) {
        state.openedProduct = item;
        replaceChildren(sheetSlot, createProductDetailSheet({
            item,
            onClose: () => {
                state.openedProduct = null;
                replaceChildren(sheetSlot);
            }
        }));
    }

    /* ---------- Khung màn hình ---------- */

    const subtitleSlot = h('div', { class: 'topbar__sub' });

    function renderSubtitle() {
        replaceChildren(subtitleSlot,
            state.branch === 'all' ? 'Toàn hệ thống' : branchName(state.branch)
        );
    }

    function render() {
        searchEl = searchBox({
            value: state.query,
            onFocus: () => {
                if (state.query.trim()) {
                    state.showSuggest = true;
                    renderSuggestions();
                }
            },
            onEnter: () => {
                const top = visibleItems()[0];
                if (top) {
                    state.query = top.name;
                    state.showSuggest = false;
                    if (searchEl?._input) {
                        searchEl._input.value = top.name;
                        searchEl._clearButton?.classList.remove('hidden');
                    }
                    renderSuggestions();
                    renderList();
                    openProduct(top);
                }
            },
            onInput: value => {
                state.query = value;
                state.showSuggest = Boolean(value.trim());
                renderSuggestions();
                renderList();
            },
            // Bấm nút xóa: dựng lại cả khung để ô tìm kiếm nhận value mới.
            onClear: () => {
                state.query = '';
                state.showSuggest = false;
                render();
            }
        });

        replaceChildren(root,
            h('div', { class: 'topbar' },
                h('div', { class: 'topbar__title' }, 'Tồn kho'),
                subtitleSlot,
                tabsSlot
            ),
            h('div', { class: 'body' },
                statsSlot,
                bannerSlot,
                h('div', { class: 'search-wrap' }, searchEl, suggestSlot),
                listSlot
            ),
            actionBarSlot,
            sheetSlot
        );

        refresh();
    }

    render();
    return root;
}
