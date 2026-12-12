import { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  CircleDollarSign,
  Filter,
  Layers,
  RefreshCw,
  Search,
  Users,
  X
} from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || '/api';

const api = axios.create({ baseURL: API_URL });
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('admin_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

function getCurrentMonthVN() {
  const nowVN = new Date(Date.now() + 7 * 3600 * 1000);
  return nowVN.toISOString().slice(0, 7);
}

function getTodayVN() {
  const nowVN = new Date(Date.now() + 7 * 3600 * 1000);
  return nowVN.toISOString().slice(0, 10);
}

function getMonthBounds(monthStr) {
  const [y, m] = monthStr.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    start: `${monthStr}-01`,
    end: `${monthStr}-${String(lastDay).padStart(2, '0')}`
  };
}

function formatClockVN(date = new Date()) {
  const vn = new Date(date.getTime() + 7 * 3600 * 1000);
  return vn.toISOString().slice(11, 19);
}

function formatMoney(v) {
  return `${Math.round(Number(v) || 0).toLocaleString('vi-VN')}đ`;
}

function formatDateVN(iso) {
  if (!iso) return '—';
  const parts = String(iso).slice(0, 10).split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : iso;
}

const AMOUNT_PRESETS = [
  { id: 'ALL', label: 'Mọi mức tiền', min: '', max: '' },
  { id: 'UNDER_50K', label: '≤ 50.000đ', min: '0', max: '50000' },
  { id: '50K_100K', label: '50.000đ – 100.000đ', min: '50000', max: '100000' },
  { id: 'OVER_100K', label: '> 100.000đ', min: '100001', max: '' }
];

export default function PenaltyManagement() {
  const initialMonth = getCurrentMonthVN();
  const initialBounds = getMonthBounds(initialMonth);

  // 1. Tổng hợp vs 2. Nhóm Telegram (Loại nhóm)
  const [groupTypeFilter, setGroupTypeFilter] = useState('ALL');
  // 3. Thời gian
  const [startDate, setStartDate] = useState(initialBounds.start);
  const [endDate, setEndDate] = useState(initialBounds.end);
  const [timePreset, setTimePreset] = useState('THIS_MONTH');
  // 4. Nhân sự
  const [staffSearch, setStaffSearch] = useState('');
  // 5. Lỗi phạt
  const [violationFilter, setViolationFilter] = useState('ALL');
  // 6. Cơ sở / Nhóm cụ thể
  const [groupFilter, setGroupFilter] = useState('ALL');
  // 7. Số tiền phạt
  const [amountPreset, setAmountPreset] = useState('ALL');
  const [minAmount, setMinAmount] = useState('');
  const [maxAmount, setMaxAmount] = useState('');
  // 8. Hạng mục bổ sung theo nhóm (Vị trí, Trạng thái đóng phạt, Nguồn ghi nhận)
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [paidFilter, setPaidFilter] = useState('ALL'); // ALL | UNPAID | PAID
  const [sourceFilter, setSourceFilter] = useState('ALL'); // ALL | tk | kpi | auto_kpi

  const [realtimeEnabled, setRealtimeEnabled] = useState(true);
  const [lastUpdatedAt, setLastUpdatedAt] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState({
    monthLabel: '',
    items: [],
    filterOptions: { groupTypes: [], groups: [], roles: [], violationTypes: [] }
  });
  const [togglingId, setTogglingId] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    api.get('/admin/penalties/overview', {
      params: { startDate, endDate, month: startDate.slice(0, 7) }
    })
      .then((res) => {
        if (!cancelled) {
          setData(res.data);
          setError('');
          setLastUpdatedAt(formatClockVN());
          setLoading(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err.response?.data?.error || err.message || 'Không tải được dữ liệu danh mục phạt.');
          setLoading(false);
        }
      });
    return () => { cancelled = true; };
  }, [startDate, endDate, refreshTick]);

  // Tự động cập nhật theo thời gian thực mỗi 15 giây
  useEffect(() => {
    if (!realtimeEnabled) return undefined;
    const timer = window.setInterval(() => {
      setRefreshTick(t => t + 1);
    }, 15000);
    return () => window.clearInterval(timer);
  }, [realtimeEnabled]);

  const applyTimePreset = (preset) => {
    setTimePreset(preset);
    setLoading(true);
    const today = getTodayVN();
    if (preset === 'TODAY') {
      setStartDate(today);
      setEndDate(today);
    } else if (preset === 'LAST_7_DAYS') {
      const d = new Date(`${today}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - 6);
      setStartDate(d.toISOString().slice(0, 10));
      setEndDate(today);
    } else if (preset === 'THIS_MONTH') {
      const b = getMonthBounds(today.slice(0, 7));
      setStartDate(b.start);
      setEndDate(b.end);
    } else if (preset === 'LAST_MONTH') {
      const [y, m] = today.slice(0, 7).split('-').map(Number);
      const prevY = m === 1 ? y - 1 : y;
      const prevM = m === 1 ? 12 : m - 1;
      const b = getMonthBounds(`${prevY}-${String(prevM).padStart(2, '0')}`);
      setStartDate(b.start);
      setEndDate(b.end);
    } else if (preset === 'ALL_TIME') {
      setStartDate('2025-01-01');
      setEndDate(today);
    }
  };

  // Thống kê theo loại nhóm Telegram (trên tập dữ liệu thời gian hiện tại)
  const groupTypeStats = useMemo(() => {
    const map = new Map();
    for (const item of (data.items || [])) {
      const cur = map.get(item.botRole) || {
        code: item.botRole,
        label: item.botRoleLabel,
        count: 0,
        amount: 0
      };
      cur.count += 1;
      cur.amount += item.amount;
      map.set(item.botRole, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.amount - a.amount);
  }, [data.items]);

  // Tùy chọn Cơ sở & Lỗi phạt tự co giãn theo Loại nhóm Tele đang chọn
  const scopedItemsForOptions = useMemo(() => {
    if (groupTypeFilter === 'ALL') return data.items || [];
    return (data.items || []).filter(i => i.botRole === groupTypeFilter);
  }, [data.items, groupTypeFilter]);

  const scopedGroups = useMemo(() => {
    const m = new Map();
    for (const i of scopedItemsForOptions) {
      if (i.groupId) m.set(i.groupId, i.groupName);
    }
    return Array.from(m.entries()).map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }, [scopedItemsForOptions]);

  const scopedViolations = useMemo(() => {
    const m = new Map();
    for (const i of scopedItemsForOptions) {
      m.set(i.violationCode, i.violationLabel);
    }
    return Array.from(m.entries()).map(([code, label]) => ({ code, label })).sort((a, b) => a.label.localeCompare(b.label, 'vi'));
  }, [scopedItemsForOptions]);

  const scopedRoles = useMemo(() => {
    const s = new Set();
    for (const i of scopedItemsForOptions) {
      if (i.role) s.add(i.role);
    }
    return Array.from(s).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [scopedItemsForOptions]);

  // Áp dụng toàn bộ 8 tầng filter theo đúng thứ tự
  const filteredItems = useMemo(() => {
    const q = staffSearch.trim().toLowerCase();
    const minVal = minAmount !== '' ? Number(minAmount) : null;
    const maxVal = maxAmount !== '' ? Number(maxAmount) : null;

    return (data.items || []).filter((item) => {
      if (groupTypeFilter !== 'ALL' && item.botRole !== groupTypeFilter) return false;
      if (q && !String(item.employeeName || '').toLowerCase().includes(q)) return false;
      if (violationFilter !== 'ALL' && item.violationCode !== violationFilter) return false;
      if (groupFilter !== 'ALL' && String(item.groupId) !== String(groupFilter)) return false;
      if (minVal !== null && Number.isFinite(minVal) && item.amount < minVal) return false;
      if (maxVal !== null && Number.isFinite(maxVal) && item.amount > maxVal) return false;
      if (roleFilter !== 'ALL' && item.role !== roleFilter) return false;
      if (paidFilter === 'PAID' && !item.isPaid) return false;
      if (paidFilter === 'UNPAID' && item.isPaid) return false;
      if (sourceFilter !== 'ALL' && item.source !== sourceFilter) return false;
      return true;
    });
  }, [
    data.items,
    groupTypeFilter,
    staffSearch,
    violationFilter,
    groupFilter,
    minAmount,
    maxAmount,
    roleFilter,
    paidFilter,
    sourceFilter
  ]);

  const summary = useMemo(() => {
    const totalAmount = filteredItems.reduce((s, i) => s + i.amount, 0);
    const unpaidAmount = filteredItems.filter(i => !i.isPaid).reduce((s, i) => s + i.amount, 0);
    const paidAmount = totalAmount - unpaidAmount;
    const uniqueStaff = new Set(filteredItems.map(i => i.employeeId || i.employeeName)).size;
    return {
      totalCount: filteredItems.length,
      totalAmount,
      unpaidAmount,
      paidAmount,
      uniqueStaff
    };
  }, [filteredItems]);

  const categoryStats = useMemo(() => {
    const map = new Map();
    for (const item of filteredItems) {
      const cur = map.get(item.violationCode) || {
        code: item.violationCode,
        label: item.violationLabel,
        count: 0,
        amount: 0
      };
      cur.count += 1;
      cur.amount += item.amount;
      map.set(item.violationCode, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.amount - a.amount);
  }, [filteredItems]);

  const applyAmountPreset = (presetId) => {
    setAmountPreset(presetId);
    const found = AMOUNT_PRESETS.find(p => p.id === presetId);
    if (found) {
      setMinAmount(found.min);
      setMaxAmount(found.max);
    }
  };

  const selectGroupType = (code) => {
    setGroupTypeFilter(code);
    setGroupFilter('ALL');
    setViolationFilter('ALL');
    setRoleFilter('ALL');
  };

  const resetFilters = () => {
    setGroupTypeFilter('ALL');
    setStaffSearch('');
    setViolationFilter('ALL');
    setGroupFilter('ALL');
    setAmountPreset('ALL');
    setMinAmount('');
    setMaxAmount('');
    setRoleFilter('ALL');
    setPaidFilter('ALL');
    setSourceFilter('ALL');
  };

  const hasActiveFilters = groupTypeFilter !== 'ALL'
    || staffSearch.trim() !== ''
    || violationFilter !== 'ALL'
    || groupFilter !== 'ALL'
    || minAmount !== ''
    || maxAmount !== ''
    || roleFilter !== 'ALL'
    || paidFilter !== 'ALL'
    || sourceFilter !== 'ALL';

  const togglePaid = async (item) => {
    const key = `${item.source}_${item.id}`;
    setTogglingId(key);
    try {
      await api.patch(`/admin/penalties/${item.source}/${item.id}/paid`, {
        is_paid: !item.isPaid
      });
      setRefreshTick(t => t + 1);
    } catch (err) {
      setError(err.response?.data?.error || err.message);
    } finally {
      setTogglingId('');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900">
            <AlertTriangle className="h-6 w-6 text-rose-600" />
            Danh mục phạt & Thống kê vi phạm
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Quét realtime toàn bộ nhóm từ <b>{formatDateVN(startDate)}</b> đến <b>{formatDateVN(endDate)}</b> — lọc theo thứ tự chuẩn 8 tầng.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setRealtimeEnabled(v => !v)}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
              realtimeEnabled
                ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                : 'border-slate-200 bg-white text-slate-500'
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${realtimeEnabled ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'}`} />
            {realtimeEnabled ? `Realtime${lastUpdatedAt ? ` · ${lastUpdatedAt}` : ''}` : 'Tạm dừng Realtime'}
          </button>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              setRefreshTick(t => t + 1);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Tải lại
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
          {error}
        </div>
      )}

      {/* BỘ LỌC THEO THỨ TỰ CHUẨN 1 → 8 */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700">
            <Filter className="h-4 w-4 text-blue-600" />
            Bộ lọc theo thứ tự danh mục (1 → 8)
          </h2>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-bold text-rose-700 hover:bg-rose-100"
            >
              <X className="h-3 w-3" />Xóa tất cả bộ lọc
            </button>
          )}
        </div>

        {/* 1. TỔNG HỢP & 2. NHÓM TELE (LOẠI NHÓM) */}
        <div className="space-y-2 border-b border-slate-100 pb-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2 py-0.5 text-[10px] font-bold text-white">
              <Layers className="h-3 w-3" />1. Tổng hợp / 2. Loại nhóm Tele
            </span>
            <button
              type="button"
              onClick={() => selectGroupType('ALL')}
              className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                groupTypeFilter === 'ALL'
                  ? 'border-blue-600 bg-blue-600 text-white shadow-2xs'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              📊 Tổng hợp tất cả ({(data.items || []).length})
            </button>
            {groupTypeStats.map((gt) => {
              const active = groupTypeFilter === gt.code;
              return (
                <button
                  key={gt.code}
                  type="button"
                  onClick={() => selectGroupType(active ? 'ALL' : gt.code)}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                    active
                      ? 'border-indigo-600 bg-indigo-600 text-white shadow-2xs'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:bg-indigo-50/50'
                  }`}
                >
                  {gt.label} ({gt.count} · {formatMoney(gt.amount)})
                </button>
              );
            })}
          </div>
        </div>

        {/* 3. THỜI GIAN */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 pb-3.5">
          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">3. Thời gian</span>
          {[
            { id: 'TODAY', label: 'Hôm nay' },
            { id: 'LAST_7_DAYS', label: '7 ngày qua' },
            { id: 'THIS_MONTH', label: 'Tháng này' },
            { id: 'LAST_MONTH', label: 'Tháng trước' },
            { id: 'ALL_TIME', label: 'Toàn thời gian' }
          ].map(p => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyTimePreset(p.id)}
              className={`rounded-lg px-2.5 py-1 text-xs font-bold transition ${
                timePreset === p.id
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {p.label}
            </button>
          ))}
          <div className="flex items-center gap-1.5 sm:ml-auto">
            <input
              type="date"
              value={startDate}
              onChange={(e) => {
                setTimePreset('CUSTOM');
                setLoading(true);
                setStartDate(e.target.value);
              }}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-800 outline-none focus:border-blue-500 focus:bg-white"
            />
            <span className="text-xs text-slate-400">→</span>
            <input
              type="date"
              value={endDate}
              onChange={(e) => {
                setTimePreset('CUSTOM');
                setLoading(true);
                setEndDate(e.target.value);
              }}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-800 outline-none focus:border-blue-500 focus:bg-white"
            />
          </div>
        </div>

        {/* 4. NHÂN SỰ | 5. LỖI PHẠT | 6. CƠ SỞ | 7. SỐ TIỀN PHẠT */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {/* 4. Nhân sự */}
          <div>
            <label className="mb-1 block text-[11px] font-bold text-slate-600">4. Nhân sự</label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={staffSearch}
                onChange={(e) => setStaffSearch(e.target.value)}
                placeholder="Tìm tên nhân viên..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-8 pr-3 text-xs text-slate-800 outline-none focus:border-blue-500 focus:bg-white"
              />
            </div>
          </div>

          {/* 5. Lỗi phạt */}
          <div>
            <label className="mb-1 block text-[11px] font-bold text-slate-600">5. Lỗi phạt</label>
            <select
              value={violationFilter}
              onChange={(e) => setViolationFilter(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-blue-500 focus:bg-white"
            >
              <option value="ALL">Tất cả lỗi phạt ({scopedViolations.length})</option>
              {scopedViolations.map(v => (
                <option key={v.code} value={v.code}>{v.label}</option>
              ))}
            </select>
          </div>

          {/* 6. Cơ sở / Nhóm cụ thể */}
          <div>
            <label className="mb-1 block text-[11px] font-bold text-slate-600">6. Cơ sở / Nhóm cụ thể</label>
            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-blue-500 focus:bg-white"
            >
              <option value="ALL">Tất cả cơ sở ({scopedGroups.length})</option>
              {scopedGroups.map(g => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </select>
          </div>

          {/* 7. Số tiền phạt */}
          <div>
            <label className="mb-1 block text-[11px] font-bold text-slate-600">7. Số tiền phạt</label>
            <select
              value={amountPreset}
              onChange={(e) => applyAmountPreset(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-blue-500 focus:bg-white"
            >
              {AMOUNT_PRESETS.map(p => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
          </div>
        </div>

        {/* 7b. Khoảng tiền tùy chỉnh & 8. Hạng mục bổ sung theo nhóm */}
        <div className="grid grid-cols-1 gap-3 border-t border-slate-100 pt-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {/* 7b. Khoảng tiền tùy chỉnh */}
          <div>
            <label className="mb-1 block text-[11px] font-bold text-slate-500">Khoảng tiền phạt (Từ → Đến VNĐ)</label>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min="0"
                step="10000"
                value={minAmount}
                onChange={(e) => { setAmountPreset('CUSTOM'); setMinAmount(e.target.value); }}
                placeholder="Từ"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs outline-none focus:border-blue-500 focus:bg-white"
              />
              <span className="text-slate-400">–</span>
              <input
                type="number"
                min="0"
                step="10000"
                value={maxAmount}
                onChange={(e) => { setAmountPreset('CUSTOM'); setMaxAmount(e.target.value); }}
                placeholder="Đến"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs outline-none focus:border-blue-500 focus:bg-white"
              />
            </div>
          </div>

          {/* 8a. Vị trí / Chức vụ */}
          <div>
            <label className="mb-1 block text-[11px] font-bold text-slate-500">8. Bổ sung — Vị trí / Chức vụ</label>
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:border-blue-500 focus:bg-white"
            >
              <option value="ALL">Tất cả vị trí ({scopedRoles.length})</option>
              {scopedRoles.map(r => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>

          {/* 8b. Trạng thái đóng phạt */}
          <div>
            <label className="mb-1 block text-[11px] font-bold text-slate-500">8. Bổ sung — Trạng thái đóng phạt</label>
            <select
              value={paidFilter}
              onChange={(e) => setPaidFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:border-blue-500 focus:bg-white"
            >
              <option value="ALL">Tất cả trạng thái</option>
              <option value="UNPAID">⏳ Chưa đóng phạt</option>
              <option value="PAID">✅ Đã đóng phạt</option>
            </select>
          </div>

          {/* 8c. Nguồn ghi nhận theo nhóm */}
          <div>
            <label className="mb-1 block text-[11px] font-bold text-slate-500">8. Bổ sung — Nguồn ghi nhận</label>
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:border-blue-500 focus:bg-white"
            >
              <option value="ALL">Tất cả nguồn</option>
              <option value="tk">Chấm công / Quy định / Telesale</option>
              <option value="kpi">Sổ phạt Báo cáo KPI (DB)</option>
              <option value="auto_kpi">Thiếu báo cáo KPI (Quét realtime)</option>
            </select>
          </div>
        </div>
      </div>

      {/* THỐNG KÊ TỔNG */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-3.5 sm:p-4 min-w-0">
          <div className="flex items-center justify-between text-[11px] sm:text-xs font-semibold text-rose-700">
            <span className="truncate">Tổng tiền phạt</span>
            <CircleDollarSign className="h-4 w-4 shrink-0" />
          </div>
          <p className="mt-1.5 sm:mt-2 truncate text-lg sm:text-2xl font-extrabold text-rose-700">{formatMoney(summary.totalAmount)}</p>
          <p className="mt-1 text-[10px] sm:text-[11px] text-rose-600/80">Theo bộ lọc hiện tại</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 min-w-0">
          <div className="flex items-center justify-between text-[11px] sm:text-xs font-semibold text-slate-500">
            <span className="truncate">Tổng lượt vi phạm</span>
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
          </div>
          <p className="mt-1.5 sm:mt-2 truncate text-lg sm:text-2xl font-extrabold text-slate-900">{summary.totalCount}</p>
          <p className="mt-1 truncate text-[10px] sm:text-[11px] text-slate-400">{formatDateVN(startDate)} – {formatDateVN(endDate)}</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 min-w-0">
          <div className="flex items-center justify-between text-[11px] sm:text-xs font-semibold text-slate-500">
            <span className="truncate">Nhân sự vi phạm</span>
            <Users className="h-4 w-4 shrink-0 text-blue-500" />
          </div>
          <p className="mt-1.5 sm:mt-2 truncate text-lg sm:text-2xl font-extrabold text-slate-900">{summary.uniqueStaff}</p>
          <p className="mt-1 text-[10px] sm:text-[11px] text-slate-400">Nhân viên có khoản phạt</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 min-w-0">
          <div className="flex items-center justify-between text-[11px] sm:text-xs font-semibold text-slate-500">
            <span className="truncate">Chưa / Đã đóng</span>
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
          </div>
          <p className="mt-1.5 sm:mt-2 truncate text-base sm:text-lg font-extrabold text-amber-700">{formatMoney(summary.unpaidAmount)}</p>
          <p className="mt-0.5 truncate text-[10px] sm:text-[11px] text-emerald-700 font-semibold">Đã đóng: {formatMoney(summary.paidAmount)}</p>
        </div>
      </div>

      {/* THỐNG KÊ THEO DANH MỤC LỖI PHẠT */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">📊 Thống kê theo danh mục lỗi phạt</h2>
          {violationFilter !== 'ALL' && (
            <button
              type="button"
              onClick={() => setViolationFilter('ALL')}
              className="text-xs font-semibold text-blue-600 hover:underline"
            >
              Xem tất cả danh mục
            </button>
          )}
        </div>

        {categoryStats.length === 0 ? (
          <p className="text-xs text-slate-400 py-2">Không có dữ liệu phạt nào khớp bộ lọc hiện tại.</p>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {categoryStats.map((cat) => {
              const active = violationFilter === cat.code;
              return (
                <button
                  key={cat.code}
                  type="button"
                  onClick={() => setViolationFilter(active ? 'ALL' : cat.code)}
                  className={`rounded-xl border p-3 text-left transition ${
                    active
                      ? 'border-blue-500 bg-blue-50 ring-2 ring-blue-500/20'
                      : 'border-slate-200 bg-slate-50/70 hover:border-blue-300 hover:bg-white'
                  }`}
                >
                  <p className="truncate text-xs font-bold text-slate-800">{cat.label}</p>
                  <div className="mt-1.5 flex items-baseline justify-between gap-2">
                    <span className="text-sm font-extrabold text-rose-700">{formatMoney(cat.amount)}</span>
                    <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-slate-600 border border-slate-200">
                      {cat.count} lượt
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* BẢNG CHI TIẾT DANH SÁCH PHẠT */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3.5 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">
            Chi tiết khoản phạt ({filteredItems.length} bản ghi)
          </h3>
          <span className="text-xs font-bold text-rose-700">
            Tổng: {formatMoney(summary.totalAmount)}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Ngày</th>
                <th className="px-4 py-3">Loại nhóm</th>
                <th className="px-4 py-3">Nhân sự</th>
                <th className="px-4 py-3">Vị trí</th>
                <th className="px-4 py-3">Cơ sở / Nhóm</th>
                <th className="px-4 py-3">Lỗi phạt</th>
                <th className="px-4 py-3">Chi tiết vi phạm</th>
                <th className="px-4 py-3 text-right">Số tiền phạt</th>
                <th className="px-4 py-3 text-center">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-400">
                    Đang tải danh sách phạt...
                  </td>
                </tr>
              ) : filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-400">
                    Không có khoản phạt nào khớp điều kiện lọc.
                  </td>
                </tr>
              ) : (
                filteredItems.map((item) => {
                  const key = `${item.source}_${item.id}`;
                  return (
                    <tr key={key} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-semibold text-slate-800 whitespace-nowrap">
                        {formatDateVN(item.date)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700">
                          {item.botRoleLabel}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-bold text-slate-900 whitespace-nowrap">
                        {item.employeeName}
                      </td>
                      <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          {item.role}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <Building2 className="h-3 w-3 text-slate-400 shrink-0" />
                          {item.groupName}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-[11px] font-bold text-rose-700">
                          {item.violationLabel}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-slate-600 max-w-xs">
                        {item.reason}
                      </td>
                      <td className="px-4 py-3 text-right font-extrabold text-rose-700 whitespace-nowrap">
                        -{formatMoney(item.amount)}
                      </td>
                      <td className="px-4 py-3 text-center whitespace-nowrap">
                        {item.source === 'auto_kpi' ? (
                          <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-800">
                            ⏳ Chưa đóng
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={togglingId === key}
                            onClick={() => togglePaid(item)}
                            className={`rounded-full px-2.5 py-1 text-[11px] font-bold transition disabled:opacity-50 ${
                              item.isPaid
                                ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200'
                                : 'bg-amber-100 text-amber-800 hover:bg-amber-200'
                            }`}
                            title="Bấm để đổi trạng thái đóng phạt"
                          >
                            {item.isPaid ? '✅ Đã đóng' : '⏳ Chưa đóng'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
