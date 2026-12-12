import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  BarChart3,
  Clock3,
  Filter,
  Package,
  RefreshCw,
  Search,
  X
} from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || '/api';
const REFRESH_INTERVAL_MS = 15 * 1000;

function adminHeaders() {
  const token = localStorage.getItem('admin_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function todayInVietnam() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const byType = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return `${byType.year}-${byType.month}-${byType.day}`;
}

function computePresetRange(preset) {
  const today = todayInVietnam();
  const [y, m, d] = today.split('-').map(Number);
  if (preset === 'TODAY') return { start: today, end: today };
  if (preset === 'LAST_7_DAYS') {
    const dt = new Date(Date.UTC(y, m - 1, d - 6));
    return { start: dt.toISOString().slice(0, 10), end: today };
  }
  if (preset === 'LAST_MONTH') {
    const s = new Date(Date.UTC(y, m - 2, 1));
    const e = new Date(Date.UTC(y, m - 1, 0));
    return { start: s.toISOString().slice(0, 10), end: e.toISOString().slice(0, 10) };
  }
  if (preset === 'ALL_TIME') return { start: '2020-01-01', end: '2099-12-31' };
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    start: `${y}-${String(m).padStart(2, '0')}-01`,
    end: `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`
  };
}

function fmtNum(v) {
  return (Math.round((Number(v) || 0) * 100) / 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
}

const DEFAULT_EVENT_TYPES = [
  'Nhập kho',
  'Xuất cho khách',
  'Nhận chuyển kho',
  'Xuất chuyển kho',
  'Nhận chuyển dùng ngay',
  'Điều chỉnh tăng',
  'Điều chỉnh giảm',
  'Hoàn tác / Hủy'
];

const BADGE_STYLES = {
  emerald: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  amber: 'border-amber-200 bg-amber-50 text-amber-700',
  rose: 'border-rose-200 bg-rose-50 text-rose-700',
  cyan: 'border-blue-200 bg-blue-50 text-blue-700'
};

export default function WarehouseReportTab({ groups = [] }) {
  const [selectedWarehouseId, setSelectedWarehouseId] = useState('ALL');
  const [timePreset, setTimePreset] = useState('THIS_MONTH');
  const [startDate, setStartDate] = useState(() => computePresetRange('THIS_MONTH').start);
  const [endDate, setEndDate] = useState(() => computePresetRange('THIS_MONTH').end);
  const [searchText, setSearchText] = useState('');
  const [filters, setFilters] = useState({});
  const [showAll, setShowAll] = useState(false);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState(null);
  const [reportData, setReportData] = useState({
    items: [],
    sideItems: [],
    totalCurrentStock: 0,
    positiveProducts: 0,
    lowStockCount: 0,
    pendingCount: 0,
    totalAllTimeCount: 0
  });
  const timerRef = useRef(null);

  const loadReport = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const targetGroups = selectedWarehouseId === 'ALL'
        ? groups
        : groups.filter(g => String(g.telegram_group_id) === String(selectedWarehouseId));

      if (targetGroups.length === 0) {
        setReportData({
          items: [],
          sideItems: [],
          totalCurrentStock: 0,
          positiveProducts: 0,
          lowStockCount: 0,
          pendingCount: 0,
          totalAllTimeCount: 0
        });
        setLastUpdated(new Date());
        return;
      }

      const results = await Promise.all(
        targetGroups.map(async g => {
          const qs = new URLSearchParams({
            groupId: g.telegram_group_id,
            startDate,
            endDate
          });
          const res = await fetch(`${API_URL}/admin/dashboard/group-overview?${qs.toString()}`, {
            headers: adminHeaders()
          });
          if (!res.ok) throw new Error(`Không tải được báo cáo kho (${res.status})`);
          return res.json();
        })
      );

      const seenItemIds = new Set();
      const mergedItems = [];
      const mergedSide = [];
      let totalCurrentStock = 0;
      let positiveProducts = 0;
      let lowStockCount = 0;
      let pendingCount = 0;
      let totalAllTimeCount = 0;

      for (const r of results) {
        if (!r || r.mode !== 'role_specific') continue;
        const wm = r.warehouseMeta || {};
        totalCurrentStock += Number(wm.totalCurrentStock || 0);
        positiveProducts += Number(wm.positiveProducts || 0);
        lowStockCount += Number(wm.lowStockCount || 0);
        pendingCount += Number(wm.pendingCount || 0);
        totalAllTimeCount += Number(r.totalAllTimeCount || 0);

        for (const item of r.recentItems || []) {
          if (!seenItemIds.has(item.id)) {
            seenItemIds.add(item.id);
            mergedItems.push(item);
          }
        }
        for (const s of r.sideItems || []) {
          mergedSide.push({ ...s, id: `${r.group?.telegram_group_id}-${s.id}` });
        }
      }

      mergedItems.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

      setReportData({
        items: mergedItems,
        sideItems: mergedSide.slice(0, 20),
        totalCurrentStock,
        positiveProducts,
        lowStockCount,
        pendingCount,
        totalAllTimeCount
      });
      setLastUpdated(new Date());
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [groups, selectedWarehouseId, startDate, endDate]);

  useEffect(() => {
    const id = window.setTimeout(() => loadReport(false), 0);
    return () => window.clearTimeout(id);
  }, [loadReport]);

  useEffect(() => {
    timerRef.current = setInterval(() => loadReport(true), REFRESH_INTERVAL_MS);
    return () => clearInterval(timerRef.current);
  }, [loadReport]);

  const filterDefs = useMemo(() => ([
    { key: 'product', label: 'Sản phẩm' },
    { key: 'eventType', label: 'Loại biến động', defaultOptions: DEFAULT_EVENT_TYPES },
    { key: 'staff', label: 'Nhân sự' },
    { key: 'customer', label: 'Khách hàng / Phiếu' },
    { key: 'branch', label: 'Cơ sở kho', defaultOptions: ['UK', 'US'] }
  ]), []);

  const filterOptions = useMemo(() => {
    const map = {};
    for (const def of filterDefs) {
      const counts = new Map();
      if (Array.isArray(def.defaultOptions)) {
        for (const opt of def.defaultOptions) counts.set(opt, 0);
      }
      for (const item of reportData.items) {
        const val = String(item.filters?.[def.key] || '').trim();
        if (val) counts.set(val, (counts.get(val) || 0) + 1);
      }
      const list = Array.from(counts.entries()).map(([value, count]) => ({ value, count }));
      if (!Array.isArray(def.defaultOptions)) {
        list.sort((a, b) => a.value.localeCompare(b.value, 'vi'));
      }
      map[def.key] = list;
    }
    return map;
  }, [filterDefs, reportData.items]);

  const filteredItems = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const activeEntries = Object.entries(filters).filter(([, v]) => v && v !== 'ALL');
    return reportData.items.filter(item => {
      for (const [k, v] of activeEntries) {
        if (String(item.filters?.[k] || '').trim() !== v) return false;
      }
      if (q) {
        const hay = `${item.title || ''} ${item.subtitle || ''} ${Object.values(item.filters || {}).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [reportData.items, searchText, filters]);

  const stats = useMemo(() => {
    const inQty = filteredItems.reduce((s, i) => s + Number(i.metrics?.inQty || 0), 0);
    const outQty = filteredItems.reduce((s, i) => s + Number(i.metrics?.outQty || 0), 0);
    const inCount = filteredItems.reduce((s, i) => s + Number(i.metrics?.inCount || 0), 0);
    const outCount = filteredItems.reduce((s, i) => s + Number(i.metrics?.outCount || 0), 0);
    const uniqueProds = new Set(filteredItems.map(i => i.filters?.product).filter(Boolean)).size;
    return { inQty, outQty, inCount, outCount, uniqueProds };
  }, [filteredItems]);

  const applyPreset = (preset) => {
    const range = computePresetRange(preset);
    setTimePreset(preset);
    setStartDate(range.start);
    setEndDate(range.end);
    setShowAll(false);
  };

  const resetFilters = () => {
    const range = computePresetRange('THIS_MONTH');
    setTimePreset('THIS_MONTH');
    setStartDate(range.start);
    setEndDate(range.end);
    setSearchText('');
    setFilters({});
    setShowAll(false);
  };

  const hasActiveFilters = Boolean(
    searchText.trim()
    || Object.values(filters).some(v => v && v !== 'ALL')
    || timePreset !== 'THIS_MONTH'
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <div className="shrink-0 rounded-xl bg-blue-100 p-2 sm:p-2.5 text-blue-700">
            <BarChart3 className="h-5 w-5 sm:h-6 sm:w-6" />
          </div>
          <div className="min-w-0">
            <h1 className="truncate text-lg sm:text-2xl font-bold text-slate-900">Báo cáo Xuất / Nhập / Tồn Kho</h1>
            <p className="text-xs sm:text-sm text-slate-500">Tổng hợp sổ cái kho theo thời gian thực, lọc đầy đủ theo sản phẩm & cơ sở.</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedWarehouseId}
            onChange={(e) => setSelectedWarehouseId(e.target.value)}
            className="min-w-0 flex-1 sm:flex-none rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 sm:px-3 sm:py-2 text-xs font-semibold text-slate-700 focus:border-blue-500 focus:outline-none"
          >
            <option value="ALL">Tất cả kho ({groups.length})</option>
            {groups.map(g => (
              <option key={g.telegram_group_id} value={g.telegram_group_id}>
                {g.group_name}
              </option>
            ))}
          </select>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] sm:text-xs font-semibold text-emerald-700">
            <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
            Realtime{lastUpdated ? ` · ${lastUpdated.toLocaleTimeString('vi-VN')}` : ''}
          </span>
          <button
            type="button"
            onClick={() => loadReport(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 sm:px-3.5 sm:py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Làm mới
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5 shadow-sm min-w-0">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-xs sm:text-sm font-medium text-slate-500">SL Nhập / Nhận kho</p>
              <p className="mt-1.5 sm:mt-2 truncate text-xl sm:text-3xl font-bold text-emerald-700">+{fmtNum(stats.inQty)}</p>
              <p className="mt-1 sm:mt-2 text-[11px] sm:text-xs text-slate-500">{stats.inCount} lượt nhập</p>
            </div>
            <div className="shrink-0 rounded-xl bg-emerald-50 p-2 sm:p-3 text-emerald-600"><ArrowDownCircle className="h-4 w-4 sm:h-[22px] sm:w-[22px]" /></div>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5 shadow-sm min-w-0">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-xs sm:text-sm font-medium text-slate-500">SL Xuất kho</p>
              <p className="mt-1.5 sm:mt-2 truncate text-xl sm:text-3xl font-bold text-amber-700">-{fmtNum(stats.outQty)}</p>
              <p className="mt-1 sm:mt-2 text-[11px] sm:text-xs text-slate-500">{stats.outCount} lượt · {stats.uniqueProds} SP</p>
            </div>
            <div className="shrink-0 rounded-xl bg-amber-50 p-2 sm:p-3 text-amber-600"><ArrowUpCircle className="h-4 w-4 sm:h-[22px] sm:w-[22px]" /></div>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5 shadow-sm min-w-0">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-xs sm:text-sm font-medium text-slate-500">Tồn kho hiện tại</p>
              <p className="mt-1.5 sm:mt-2 truncate text-xl sm:text-3xl font-bold text-slate-900">{fmtNum(reportData.totalCurrentStock)}</p>
              <p className="mt-1 sm:mt-2 text-[11px] sm:text-xs text-slate-500">{reportData.positiveProducts} SP · {reportData.lowStockCount} sắp hết</p>
            </div>
            <div className="shrink-0 rounded-xl bg-blue-50 p-2 sm:p-3 text-blue-600"><Package className="h-4 w-4 sm:h-[22px] sm:w-[22px]" /></div>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5 shadow-sm min-w-0">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-xs sm:text-sm font-medium text-slate-500">Biến động / Duyệt</p>
              <p className="mt-1.5 sm:mt-2 truncate text-xl sm:text-3xl font-bold text-slate-900">{filteredItems.length}</p>
              <p className="mt-1 sm:mt-2 text-[11px] sm:text-xs text-slate-500">
                {reportData.pendingCount > 0 ? `${reportData.pendingCount} chờ duyệt` : 'Đã duyệt hết'}
              </p>
            </div>
            <div className={`shrink-0 rounded-xl p-2 sm:p-3 ${reportData.pendingCount > 0 ? 'bg-rose-50 text-rose-600' : 'bg-emerald-50 text-emerald-600'}`}>
              <AlertTriangle className="h-4 w-4 sm:h-[22px] sm:w-[22px]" />
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5">
            <span className="inline-flex shrink-0 items-center gap-1 text-xs font-bold uppercase tracking-wide text-slate-600 mr-1">
              <Filter className="h-3.5 w-3.5 text-blue-600" />
              Lọc
            </span>
            {[
              { key: 'TODAY', label: 'Hôm nay' },
              { key: 'LAST_7_DAYS', label: '7 ngày' },
              { key: 'THIS_MONTH', label: 'Tháng này' },
              { key: 'LAST_MONTH', label: 'Tháng trước' },
              { key: 'ALL_TIME', label: 'Tất cả' }
            ].map(p => (
              <button
                key={p.key}
                type="button"
                onClick={() => applyPreset(p.key)}
                className={`shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                  timePreset === p.key ? 'bg-blue-600 text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              value={startDate}
              onChange={(e) => { setTimePreset('CUSTOM'); setStartDate(e.target.value); }}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700"
            />
            <span className="text-xs text-slate-400">→</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => { setTimePreset('CUSTOM'); setEndDate(e.target.value); }}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700"
            />
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-100"
              >
                <X className="h-3 w-3" />Xóa lọc
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Tìm sản phẩm / nhân sự / khách hàng / mã phiếu..."
              className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-3 text-xs text-slate-700 focus:border-blue-500 focus:outline-none"
            />
          </div>

          {filterDefs.map(def => {
            const opts = filterOptions[def.key] || [];
            return (
              <select
                key={def.key}
                value={filters[def.key] || 'ALL'}
                onChange={(e) => setFilters(prev => ({ ...prev, [def.key]: e.target.value }))}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
              >
                <option value="ALL">Tất cả {def.label} ({opts.length})</option>
                {opts.map(opt => (
                  <option key={opt.value} value={opt.value}>{opt.value} ({opt.count})</option>
                ))}
              </select>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex h-14 items-center justify-between border-b border-slate-100 px-5">
            <h2 className="text-sm font-bold text-slate-900">Sổ cái Xuất / Nhập / Chuyển kho ({filteredItems.length})</h2>
            <span className="text-xs font-semibold text-blue-700">
              Nhập: +{fmtNum(stats.inQty)} · Xuất: -{fmtNum(stats.outQty)}
            </span>
          </div>
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-400">Đang tải dữ liệu sổ cái kho…</div>
          ) : filteredItems.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-sm text-slate-400">
              <Clock3 className="mb-2 h-7 w-7 text-slate-300" />
              Không có biến động kho nào khớp bộ lọc hiện tại.
            </div>
          ) : (
            <div>
              <div className="divide-y divide-slate-100">
                {(showAll ? filteredItems : filteredItems.slice(0, 100)).map(item => (
                  <div key={item.id} className="flex items-center justify-between gap-3 px-5 py-3.5 hover:bg-slate-50/70">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-slate-900">{item.title}</p>
                      <p className="truncate text-xs text-slate-500">{item.subtitle}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      {item.metric && <span className="text-xs font-extrabold text-slate-800">{item.metric}</span>}
                      {item.badge && (
                        <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${BADGE_STYLES[item.badgeTone] || BADGE_STYLES.cyan}`}>
                          {item.badge}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              {filteredItems.length > 100 && (
                <div className="border-t border-slate-100 p-3 text-center">
                  <button
                    type="button"
                    onClick={() => setShowAll(v => !v)}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    {showAll ? 'Thu gọn về 100 dòng mới nhất' : `Hiển thị toàn bộ ${filteredItems.length} dòng`}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex h-14 items-center justify-between border-b border-slate-100 px-5">
            <h2 className="text-sm font-bold text-slate-900">
              Chờ duyệt ({reportData.pendingCount}) & Tồn thấp ≤ 5 ({reportData.lowStockCount})
            </h2>
          </div>
          {reportData.sideItems.length === 0 ? (
            <div className="py-12 px-4 text-center text-sm text-slate-400">
              Tất cả sản phẩm đều còn tồn an toàn.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {reportData.sideItems.map(item => (
                <div key={item.id} className="flex items-center justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-800">{item.title}</p>
                    <p className="truncate text-xs text-slate-500">{item.subtitle}</p>
                  </div>
                  {item.badge && (
                    <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${BADGE_STYLES[item.badgeTone] || BADGE_STYLES.amber}`}>
                      {item.badge}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
