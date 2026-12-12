import { h, replaceChildren } from '../../../shared-ui/core/dom.js';
import { loadMonthlyTours } from '../data/schedule-repo.js';
import { card, sectionTitle, field, loader, emptyText } from '../ui/components.js';

const format = value => value.toLocaleString('vi-VN', { maximumFractionDigits: 2 });
const nick = value => value ? '@' + value.replace(/^@/, '') : '';
const reporterKey = row => row.reporter_id || row.reported_by || 'unknown';
const reporterLabel = row => nick(row.telegram_username) || row.reported_by || row.reporter_id || 'Chưa rõ nick';

export function createMonthlyTab() {
    const month = h('input', { type: 'month', class: 'form-control',
        value: new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7), onChange: load });
    const staff = h('select', { class: 'form-control', onChange: render });
    const reporter = h('select', { class: 'form-control', onChange: render });
    const output = h('div');
    let rows = [];
    let aliases = {};
    let sequence = 0;
    const label = name => [name, nick(aliases[name])].filter(Boolean).join(' · ');

    function options(select, title, values) {
        const previous = select.value;
        replaceChildren(select, h('option', { value: '' }, title),
            ...Array.from(values, ([key, text]) => h('option', { value: key }, text)));
        if (values.has(previous)) select.value = previous;
    }

    function render() {
        const totals = new Map();
        const details = [];
        let total = 0;
        for (const row of rows) {
            if (reporter.value && reporterKey(row) !== reporter.value) continue;
            const names = (row.ktv_names || []).filter(name => name?.trim() && (!staff.value || staff.value === name));
            if (!names.length) continue;
            for (const name of names) {
                totals.set(name, (totals.get(name) || 0) + row.credit);
                total += row.credit;
            }
            details.push(h('div', { class: 'monthly-tour-row' },
                h('strong', null, row.day.slice(5).split('-').reverse().join('/') + ' · ' + (row.service || 'Tour')),
                h('div', null, names.join(', ') + ' · ' + format(row.credit * names.length) + ' công'),
                h('small', null, 'Người báo: ' + reporterLabel(row))));
        }
        if (!details.length) return replaceChildren(output, emptyText('Không có tour hợp lệ theo bộ lọc này.'));
        const summary = [...totals].sort((a, b) => b[1] - a[1]).map(([name, credit]) =>
            h('button', { type: 'button', class: 'monthly-tour-row monthly-tour-person',
                onClick: () => { staff.value = name; render(); } },
                h('span', null, label(name)), h('strong', null, format(credit) + ' công')));
        replaceChildren(output,
            card(sectionTitle(format(total) + ' công · ' + details.length + ' báo cáo hợp lệ'), ...summary),
            card(sectionTitle('Chi tiết theo ngày'), ...details));
    }

    async function load() {
        const current = ++sequence;
        rows = [];
        staff.disabled = reporter.disabled = true;
        replaceChildren(output, loader());
        try {
            const data = await loadMonthlyTours(month.value);
            if (current !== sequence) return;
            rows = data.rows;
            aliases = data.aliases;
            const names = new Set(rows.flatMap(row => row.ktv_names || []).filter(name => name?.trim()));
            options(staff, 'Tất cả KTV', new Map([...names].sort().map(name => [name, label(name)])));
            options(reporter, 'Tất cả người báo', new Map(rows.map(row => [reporterKey(row), reporterLabel(row)])));
            staff.disabled = reporter.disabled = false;
            render();
        } catch (error) {
            if (current === sequence) replaceChildren(output, emptyText(error.message));
        }
    }

    return {
        node: h('div', { class: 'tab-inner' },
            card(sectionTitle('Tổng hợp công tour tháng'),
                field({ label: 'Tháng báo cáo', input: month }),
                field({ label: 'KTV được tính công', input: staff }),
                field({ label: 'Nick Telegram gửi báo cáo', input: reporter }),
                h('button', { type: 'button', class: 'btn btn-primary', onClick: load }, 'Làm mới')),
            output),
        onOpen: load
    };
}
