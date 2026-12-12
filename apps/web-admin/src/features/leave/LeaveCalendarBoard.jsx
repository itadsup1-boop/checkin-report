import { useCallback, useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Building2,
  Briefcase,
  Check,
  X,
  RefreshCw,
  Search,
  Image as ImageIcon,
  Clock,
  Users,
  AlertCircle,
  AlertTriangle,
  UserCheck,
  UserX
} from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || '/api';

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

const SHIFT_LABELS = {
  CA_SANG: 'Ca 8:30',
  CA_1: 'Ca 8:30',
  CA_CHIEU: 'Ca 9:30',
  CA_2: 'Ca 9:30',
  FULL_DAY: 'Cả ngày',
  HALF_DAY_AM_WORK: 'Làm sáng (Nghỉ chiều)',
  HALF_DAY_PM_WORK: 'Làm chiều (Nghỉ sáng)'
};

function getCurrentMonthStr() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function getTodayStr() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function shiftMonth(monthStr, delta) {
  const [y, m] = monthStr.split('-').map(Number);
  const dt = new Date(y, m - 1 + delta, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

function buildMonthGrid(monthStr) {
  const [y, m] = monthStr.split('-').map(Number);
  const firstDay = new Date(y, m - 1, 1);
  const lastDate = new Date(y, m, 0).getDate();
  const startOffset = (firstDay.getDay() + 6) % 7;

  const cells = [];
  for (let i = 0; i < startOffset; i++) {
    cells.push(null);
  }
  for (let d = 1; d <= lastDate; d++) {
    const dateStr = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    cells.push({ day: d, dateStr });
  }
  while (cells.length % 7 !== 0) {
    cells.push(null);
  }
  return cells;
}

function shortName(fullName) {
  const parts = String(fullName || '').trim().split(/\s+/);
  if (parts.length <= 2) return fullName || 'N/A';
  return `${parts[parts.length - 2]} ${parts[parts.length - 1]}`;
}

function getTypeLabel(type, lateMinutes) {
  if (type === 'FULL_DAY') return 'Nghỉ cả ngày';
  if (type === 'HALF_DAY_AM') return 'Nghỉ sáng';
  if (type === 'HALF_DAY_PM') return 'Nghỉ chiều';
  if (type === 'SCHEDULE_OFF') return 'Lịch tuần OFF';
  if (type === 'LATE') return lateMinutes ? `Đi muộn ${lateMinutes}p` : 'Đi muộn';
  return type || 'Nghỉ';
}

function getStatusStyle(status) {
  if (status === 'APPROVED') {
    return {
      label: 'Đã duyệt',
      chip: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      dot: 'bg-emerald-500',
      badge: 'bg-emerald-500/10 text-emerald-700 border-emerald-200'
    };
  }
  if (status === 'PENDING') {
    return {
      label: 'Chờ duyệt',
      chip: 'bg-amber-50 text-amber-800 border-amber-200',
      dot: 'bg-amber-500',
      badge: 'bg-amber-500/10 text-amber-700 border-amber-200'
    };
  }
  if (status === 'SCHEDULE_OFF') {
    return {
      label: 'Lịch tuần OFF',
      chip: 'bg-rose-50 text-rose-700 border-rose-200',
      dot: 'bg-rose-500',
      badge: 'bg-rose-500/10 text-rose-700 border-rose-200'
    };
  }
  return {
    label: 'Từ chối',
    chip: 'bg-slate-100 text-slate-500 border-slate-200 line-through',
    dot: 'bg-slate-400',
    badge: 'bg-slate-100 text-slate-600 border-slate-200'
  };
}

export default function LeaveCalendarBoard({
  selectedGroupId = 'ALL',
  onRequestUpdated,
  onPreviewProof
}) {
  const [month, setMonth] = useState(getCurrentMonthStr);
  const [groupOverride, setGroupOverride] = useState(null);
  const [prevSelectedGroupId, setPrevSelectedGroupId] = useState(selectedGroupId);
  if (selectedGroupId !== prevSelectedGroupId) {
    setPrevSelectedGroupId(selectedGroupId);
    setGroupOverride(null);
  }
  const groupFilter = groupOverride ?? (selectedGroupId || 'ALL');
  const setGroupFilter = (val) => setGroupOverride(val);

  const [deptFilter, setDeptFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL'); // 'ALL' | 'UNREGISTERED' | 'OFF' | 'ON' | 'PENDING'
  const [detailTab, setDetailTab] = useState('ALL'); // 'ALL' | 'UNREGISTERED' | 'OFF' | 'ON'
  const [searchQuery, setSearchQuery] = useState('');
  const [data, setData] = useState({
    entries: [],
    work_entries: [],
    active_employees: [],
    groups: [],
    departments: []
  });
  const [loading, setLoading] = useState(true);
  const [selectedDate, setSelectedDate] = useState(getTodayStr);
  const [actionMsg, setActionMsg] = useState(null);
  const [processingId, setProcessingId] = useState(null);

  const showNotice = useCallback((msg) => {
    setActionMsg(msg);
    window.setTimeout(() => setActionMsg(null), 4000);
  }, []);

  const fetchCalendar = useCallback(async () => {
    setLoading(true);
    try {
      const params = { month };
      if (groupFilter && groupFilter !== 'ALL') {
        params.group_id = groupFilter;
      }
      const res = await axios.get(`${API_URL}/admin/leave-calendar`, { params });
      setData({
        entries: res.data?.entries || [],
        work_entries: res.data?.work_entries || [],
        active_employees: res.data?.active_employees || [],
        groups: res.data?.groups || [],
        departments: res.data?.departments || []
      });
    } catch (err) {
      console.error('Lỗi tải lịch nghỉ phép:', err);
      showNotice('❌ Không thể tải dữ liệu lịch làm việc & nghỉ phép');
    } finally {
      setLoading(false);
    }
  }, [month, groupFilter, showNotice]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      fetchCalendar();
    }, 0);
    return () => window.clearTimeout(t);
  }, [fetchCalendar]);

  const cells = useMemo(() => buildMonthGrid(month), [month]);
  const todayStr = getTodayStr();
  const [yearNum, monthNum] = month.split('-').map(Number);

  // Nhân sự đang hoạt động khớp bộ lọc bộ phận & tìm kiếm
  const filteredEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (data.active_employees || []).filter((emp) => {
      if (deptFilter !== 'ALL' && emp.role !== deptFilter) return false;
      if (q) {
        const hay = `${emp.full_name} ${emp.role} ${emp.group_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data.active_employees, deptFilter, searchQuery]);

  // Lọc đơn nghỉ/OFF khớp bộ phận & tìm kiếm
  const filteredOffEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (data.entries || []).filter((item) => {
      if (item.status === 'REJECTED') return false;
      if (deptFilter !== 'ALL' && item.role !== deptFilter) return false;
      if (q) {
        const hay = `${item.full_name} ${item.role} ${item.group_name} ${item.reason}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data.entries, deptFilter, searchQuery]);

  // Lọc ca đi làm (ON) khớp bộ phận & tìm kiếm
  const filteredWorkEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (data.work_entries || []).filter((item) => {
      if (deptFilter !== 'ALL' && item.role !== deptFilter) return false;
      if (q) {
        const hay = `${item.full_name} ${item.role} ${item.group_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data.work_entries, deptFilter, searchQuery]);

  // Tổng hợp theo từng ngày: ON, OFF, và CHƯA ĐĂNG KÝ
  const daySummaryMap = useMemo(() => {
    const map = {};
    for (const cell of cells) {
      if (!cell) continue;
      map[cell.dateStr] = { onList: [], offList: [], unregisteredList: [], registeredUserIds: new Set() };
    }

    for (const item of filteredOffEntries) {
      const dateKey = String(item.date || '').slice(0, 10);
      if (!map[dateKey]) continue;
      map[dateKey].offList.push(item);
      if (item.user_id) map[dateKey].registeredUserIds.add(item.user_id);
    }

    for (const item of filteredWorkEntries) {
      const dateKey = String(item.date || '').slice(0, 10);
      if (!map[dateKey]) continue;
      map[dateKey].onList.push(item);
      if (item.user_id) map[dateKey].registeredUserIds.add(item.user_id);
    }

    for (const dateKey of Object.keys(map)) {
      const bucket = map[dateKey];
      bucket.unregisteredList = filteredEmployees.filter((emp) => !bucket.registeredUserIds.has(emp.user_id));
    }

    return map;
  }, [cells, filteredOffEntries, filteredWorkEntries, filteredEmployees]);

  const selectedDayData = daySummaryMap[selectedDate] || {
    onList: [],
    offList: [],
    unregisteredList: []
  };

  const pendingMonthCount = useMemo(
    () => filteredOffEntries.filter((e) => e.status === 'PENDING').length,
    [filteredOffEntries]
  );

  // Mobile agenda: hiển thị các ngày có dữ liệu hoặc ngày hôm nay / ngày đang chọn
  const mobileDates = useMemo(() => {
    return cells
      .filter(Boolean)
      .map((c) => c.dateStr)
      .filter((dateStr) => {
        const d = daySummaryMap[dateStr];
        if (!d) return false;
        if (dateStr === selectedDate || dateStr === todayStr) return true;
        if (statusFilter === 'UNREGISTERED') return d.unregisteredList.length > 0;
        if (statusFilter === 'OFF') return d.offList.length > 0;
        if (statusFilter === 'ON') return d.onList.length > 0;
        if (statusFilter === 'PENDING') return d.offList.some((x) => x.status === 'PENDING');
        return d.onList.length > 0 || d.offList.length > 0;
      });
  }, [cells, daySummaryMap, selectedDate, todayStr, statusFilter]);

  const handleReviewLeave = async (entry, nextStatus) => {
    if (!entry.leave_id) return;
    let rejectReason = '';
    if (nextStatus === 'REJECTED') {
      const input = window.prompt(
        `Nhập lý do từ chối đơn của ${entry.full_name} (sẽ gửi trực tiếp qua Telegram cá nhân):`,
        ''
      );
      if (input === null) return;
      rejectReason = input.trim();
    }

    setProcessingId(entry.leave_id);
    try {
      await axios.put(`${API_URL}/admin/leave-requests/${entry.leave_id}`, {
        status: nextStatus,
        approved_by: 'Admin (Dashboard)',
        reject_reason: rejectReason
      });
      showNotice(
        nextStatus === 'APPROVED'
          ? `✅ Đã duyệt đơn của ${entry.full_name} & đồng bộ sang lịch làm việc!`
          : `✅ Đã từ chối đơn của ${entry.full_name} & gửi thông báo Telegram cá nhân!`
      );
      await fetchCalendar();
      if (typeof onRequestUpdated === 'function') onRequestUpdated();
    } catch (err) {
      const msg = err.response?.data?.message || err.message;
      showNotice(`⚠️ ${msg}`);
    } finally {
      setProcessingId(null);
    }
  };

  const formattedSelectedDate = selectedDate
    ? new Date(`${selectedDate}T00:00:00`).toLocaleDateString('vi-VN', {
        weekday: 'short',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
      })
    : '—';

  return (
    <div className="space-y-4">
      {/* Notice Banner */}
      {actionMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm font-medium text-blue-900">
          <AlertCircle className="w-4 h-4 text-blue-600 shrink-0" />
          <span>{actionMsg}</span>
        </div>
      )}

      {/* Cảnh báo nhân sự chưa đăng ký lịch cho ngày đang chọn */}
      {!loading && selectedDayData.unregisteredList.length > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50/90 px-4 py-3.5 shadow-sm">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold text-amber-900">
                Cảnh báo ngày {formattedSelectedDate}: Có {selectedDayData.unregisteredList.length} nhân sự chưa đăng ký lịch (ON/OFF)!
              </p>
              <p className="text-xs text-amber-800 mt-0.5 line-clamp-2">
                {selectedDayData.unregisteredList
                  .slice(0, 8)
                  .map((e) => `${e.full_name} (${e.role})`)
                  .join(' · ')}
                {selectedDayData.unregisteredList.length > 8
                  ? ` và +${selectedDayData.unregisteredList.length - 8} người khác`
                  : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setDetailTab('UNREGISTERED')}
            className="shrink-0 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold transition-colors"
          >
            Xem DS chưa ĐK ({selectedDayData.unregisteredList.length})
          </button>
        </div>
      )}

      {/* Top Controls: Month + Office + Department + Search */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Month Nav */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMonth((m) => shiftMonth(m, -1))}
              className="p-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 transition-colors"
              title="Tháng trước"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-200 bg-white font-bold text-sm text-slate-900">
              <CalendarDays className="w-4 h-4 text-blue-600" />
              <span>Tháng {String(monthNum).padStart(2, '0')} / {yearNum}</span>
            </div>
            <button
              type="button"
              onClick={() => setMonth((m) => shiftMonth(m, 1))}
              className="p-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 transition-colors"
              title="Tháng sau"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            {month !== getCurrentMonthStr() && (
              <button
                type="button"
                onClick={() => {
                  setMonth(getCurrentMonthStr());
                  setSelectedDate(getTodayStr());
                }}
                className="px-3 py-2 rounded-xl bg-blue-50 text-blue-600 text-xs font-semibold border border-blue-200 hover:bg-blue-100"
              >
                Tháng này
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={fetchCalendar}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Đồng bộ lịch
          </button>
        </div>

        {/* Filters Row */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="relative">
            <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value)}
              className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm font-medium text-slate-800 focus:outline-none focus:border-blue-500"
            >
              <option value="ALL">🏢 Tất cả Văn phòng / Cơ sở</option>
              {(data.groups || []).map((g) => (
                <option key={g.id} value={g.telegram_group_id || String(g.id)}>
                  {g.group_name}
                </option>
              ))}
            </select>
          </div>

          <div className="relative">
            <Briefcase className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm font-medium text-slate-800 focus:outline-none focus:border-blue-500"
            >
              <option value="ALL">👥 Tất cả Bộ phận ({data.departments?.length || 0})</option>
              {(data.departments || []).map((dept) => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
            </select>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm nhân viên, lý do..."
              className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 focus:outline-none focus:border-blue-500"
            />
          </div>
        </div>

        {/* Status Quick Pills */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {[
            { key: 'ALL', label: 'Tất cả ON / OFF / Chưa ĐK' },
            { key: 'UNREGISTERED', label: '⚠️ Chỉ xem Chưa đăng ký' },
            { key: 'OFF', label: '🔴 Chỉ xem OFF / Nghỉ' },
            { key: 'ON', label: '🟢 Chỉ xem ON / Đi làm' },
            { key: 'PENDING', label: '🟡 Đơn chờ duyệt' }
          ].map((pill) => (
            <button
              key={pill.key}
              type="button"
              onClick={() => {
                setStatusFilter(pill.key);
                if (pill.key === 'UNREGISTERED' || pill.key === 'OFF' || pill.key === 'ON') {
                  setDetailTab(pill.key);
                } else {
                  setDetailTab('ALL');
                }
              }}
              className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                statusFilter === pill.key
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {/* KPI Strip for Selected Day (2x2 on mobile, 4-col on desktop) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setDetailTab('ON')}
          className="text-left bg-emerald-50/70 hover:bg-emerald-50 rounded-2xl border border-emerald-200/80 p-3.5 shadow-sm transition-colors"
        >
          <p className="text-xs text-emerald-700 font-semibold flex items-center gap-1.5">
            <UserCheck className="w-3.5 h-3.5" /> Đi làm (ON) · {selectedDate.slice(8, 10)}/{selectedDate.slice(5, 7)}
          </p>
          <p className="text-2xl font-bold text-emerald-800 mt-1">{selectedDayData.onList.length}</p>
        </button>

        <button
          type="button"
          onClick={() => setDetailTab('OFF')}
          className="text-left bg-rose-50/70 hover:bg-rose-50 rounded-2xl border border-rose-200/80 p-3.5 shadow-sm transition-colors"
        >
          <p className="text-xs text-rose-700 font-semibold flex items-center gap-1.5">
            <UserX className="w-3.5 h-3.5" /> Nghỉ (OFF) · {selectedDate.slice(8, 10)}/{selectedDate.slice(5, 7)}
          </p>
          <p className="text-2xl font-bold text-rose-800 mt-1">{selectedDayData.offList.length}</p>
        </button>

        <button
          type="button"
          onClick={() => setDetailTab('UNREGISTERED')}
          className={`text-left rounded-2xl border p-3.5 shadow-sm transition-colors ${
            selectedDayData.unregisteredList.length > 0
              ? 'bg-amber-50 hover:bg-amber-100/70 border-amber-300'
              : 'bg-white border-slate-200/80'
          }`}
        >
          <p className={`text-xs font-semibold flex items-center gap-1.5 ${
            selectedDayData.unregisteredList.length > 0 ? 'text-amber-800' : 'text-slate-500'
          }`}>
            <AlertTriangle className="w-3.5 h-3.5" /> Chưa ĐK · {selectedDate.slice(8, 10)}/{selectedDate.slice(5, 7)}
          </p>
          <p className={`text-2xl font-bold mt-1 ${
            selectedDayData.unregisteredList.length > 0 ? 'text-amber-700' : 'text-slate-900'
          }`}>
            {selectedDayData.unregisteredList.length}
            <span className="text-xs font-semibold text-slate-500 ml-1">/ {filteredEmployees.length} NV</span>
          </p>
        </button>

        <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-sm">
          <p className="text-xs text-slate-500 font-semibold">Đơn chờ duyệt tháng</p>
          <p className="text-2xl font-bold text-blue-700 mt-1">{pendingMonthCount}</p>
        </div>
      </div>

      {/* Main Split: Calendar Grid + Selected Day Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Calendar Column */}
        <div className="xl:col-span-8 bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 bg-slate-50/60">
            <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">
              Thời khóa biểu ON / OFF & Cảnh báo chưa đăng ký
            </span>
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-slate-600">
              <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" />ON (Đi làm)</span>
              <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-rose-500" />OFF (Nghỉ)</span>
              <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-500" />Chưa ĐK ⚠️</span>
            </div>
          </div>

          {loading ? (
            <div className="py-16 text-center">
              <div className="inline-block w-8 h-8 border-4 border-blue-500/30 border-t-blue-500 rounded-full animate-spin" />
            </div>
          ) : (
            <>
              {/* Desktop / Tablet 7-column Monthly Grid */}
              <div className="hidden sm:block p-3">
                <div className="grid grid-cols-7 gap-1.5 mb-1.5">
                  {WEEKDAYS.map((wd, idx) => (
                    <div
                      key={wd}
                      className={`text-center text-xs font-bold py-1.5 rounded-lg ${
                        idx === 6 ? 'text-rose-500 bg-rose-50/60' : 'text-slate-500 bg-slate-50'
                      }`}
                    >
                      {wd}
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1.5">
                  {cells.map((cell, idx) => {
                    if (!cell) {
                      return <div key={`empty_${idx}`} className="min-h-[104px] rounded-xl bg-slate-50/40 border border-slate-100/60" />;
                    }
                    const d = daySummaryMap[cell.dateStr] || { onList: [], offList: [], unregisteredList: [] };
                    const isToday = cell.dateStr === todayStr;
                    const isSelected = cell.dateStr === selectedDate;
                    const hasUnregWarning = d.unregisteredList.length > 0 && (d.onList.length > 0 || d.offList.length > 0 || cell.dateStr <= todayStr);

                    // Chọn 2 chip hiển thị trực quan tùy bộ lọc
                    let previewItems;
                    if (statusFilter === 'ON') {
                      previewItems = d.onList.slice(0, 2).map((x) => ({
                        key: x.entry_key,
                        name: shortName(x.full_name),
                        cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
                        dot: 'bg-emerald-500'
                      }));
                    } else if (statusFilter === 'UNREGISTERED') {
                      previewItems = d.unregisteredList.slice(0, 2).map((x) => ({
                        key: `unreg_${x.user_id}`,
                        name: shortName(x.full_name),
                        cls: 'bg-amber-50 text-amber-800 border-amber-200',
                        dot: 'bg-amber-500'
                      }));
                    } else {
                      const sourceOff = statusFilter === 'PENDING'
                        ? d.offList.filter((x) => x.status === 'PENDING')
                        : d.offList;
                      previewItems = sourceOff.slice(0, 2).map((x) => {
                        const st = getStatusStyle(x.status);
                        return {
                          key: x.entry_key,
                          name: shortName(x.full_name),
                          cls: st.chip,
                          dot: st.dot
                        };
                      });
                    }

                    return (
                      <button
                        key={cell.dateStr}
                        type="button"
                        onClick={() => setSelectedDate(cell.dateStr)}
                        className={`min-h-[106px] p-1.5 rounded-xl border text-left transition-all flex flex-col justify-start gap-1 ${
                          isSelected
                            ? 'border-blue-500 bg-blue-50/40 ring-2 ring-blue-500/20'
                            : isToday
                              ? 'border-blue-300 bg-blue-50/20 hover:bg-slate-50'
                              : 'border-slate-200/70 bg-white hover:bg-slate-50/80'
                        }`}
                      >
                        <div className="flex items-center justify-between w-full">
                          <span
                            className={`text-xs font-bold px-1.5 py-0.5 rounded-md ${
                              isToday
                                ? 'bg-blue-600 text-white'
                                : isSelected
                                  ? 'text-blue-700'
                                  : 'text-slate-700'
                            }`}
                          >
                            {cell.day}
                          </span>
                          {hasUnregWarning && (
                            <span
                              className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300"
                              title={`${d.unregisteredList.length} nhân sự chưa đăng ký lịch`}
                            >
                              ⚠️ {d.unregisteredList.length}
                            </span>
                          )}
                        </div>

                        {/* Compact ON / OFF counters */}
                        <div className="flex flex-wrap gap-1 w-full">
                          <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-[10px] font-bold">
                            ON {d.onList.length}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200/80 text-[10px] font-bold">
                            OFF {d.offList.length}
                          </span>
                        </div>

                        {/* Preview chips */}
                        <div className="space-y-0.5 w-full mt-0.5">
                          {previewItems.map((item) => (
                            <div
                              key={item.key}
                              className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold truncate flex items-center gap-1 ${item.cls}`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${item.dot}`} />
                              <span className="truncate">{item.name}</span>
                            </div>
                          ))}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Mobile Agenda View */}
              <div className="sm:hidden p-3 space-y-2.5">
                {mobileDates.length === 0 ? (
                  <p className="py-10 text-center text-sm text-slate-500">
                    Không có dữ liệu lịch khớp bộ lọc trong tháng {monthNum}/{yearNum}.
                  </p>
                ) : (
                  mobileDates.map((dateStr) => {
                    const d = daySummaryMap[dateStr] || { onList: [], offList: [], unregisteredList: [] };
                    const isSelected = dateStr === selectedDate;
                    const labelDate = new Date(`${dateStr}T00:00:00`).toLocaleDateString('vi-VN', {
                      weekday: 'short',
                      day: '2-digit',
                      month: '2-digit'
                    });
                    return (
                      <button
                        key={dateStr}
                        type="button"
                        onClick={() => setSelectedDate(dateStr)}
                        className={`w-full text-left rounded-xl border p-3 transition-all ${
                          isSelected ? 'border-blue-500 bg-blue-50/40' : 'border-slate-200 bg-white'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-sm font-bold text-slate-900">{labelDate}</span>
                          <div className="flex items-center gap-1.5">
                            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                              ON {d.onList.length}
                            </span>
                            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                              OFF {d.offList.length}
                            </span>
                            {d.unregisteredList.length > 0 && (
                              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300">
                                ⚠️ {d.unregisteredList.length}
                              </span>
                            )}
                          </div>
                        </div>
                        {d.offList.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {d.offList.slice(0, 4).map((item) => {
                              const st = getStatusStyle(item.status);
                              return (
                                <span
                                  key={item.entry_key}
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-semibold ${st.chip}`}
                                >
                                  <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                                  {shortName(item.full_name)} · {item.role}
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>

        {/* Selected Day Detail Drawer/Panel */}
        <div className="xl:col-span-4 bg-white rounded-2xl border border-slate-200/80 shadow-sm flex flex-col overflow-hidden">
          <div className="px-4 py-3.5 border-b border-slate-100 bg-slate-50/60 space-y-2.5">
            <div>
              <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Users className="w-4 h-4 text-blue-600" />
                Chi tiết ngày {formattedSelectedDate}
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                ON: {selectedDayData.onList.length} · OFF: {selectedDayData.offList.length} · Chưa ĐK: {selectedDayData.unregisteredList.length}
              </p>
            </div>

            {/* Sub-tabs inside Day Detail */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {[
                { key: 'ALL', label: 'Tất cả' },
                { key: 'UNREGISTERED', label: `⚠️ Chưa ĐK (${selectedDayData.unregisteredList.length})` },
                { key: 'OFF', label: `🔴 OFF (${selectedDayData.offList.length})` },
                { key: 'ON', label: `🟢 ON (${selectedDayData.onList.length})` }
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setDetailTab(tab.key)}
                  className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                    detailTab === tab.key
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="p-3.5 space-y-3 overflow-y-auto max-h-[600px]">
            {/* 1. CHƯA ĐĂNG KÝ (CẢNH BÁO) */}
            {(detailTab === 'ALL' || detailTab === 'UNREGISTERED') && selectedDayData.unregisteredList.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-700 flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  Chưa đăng ký lịch ({selectedDayData.unregisteredList.length})
                </p>
                {selectedDayData.unregisteredList.map((emp) => (
                  <div
                    key={`unreg_${emp.user_id}`}
                    className="rounded-xl border border-amber-300/80 bg-amber-50/70 p-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-xs sm:text-sm text-amber-950 truncate">{emp.full_name}</p>
                      <p className="text-[11px] text-amber-800 truncate">{emp.role} · {emp.group_name}</p>
                    </div>
                    <span className="shrink-0 px-2 py-0.5 rounded-md bg-amber-200/80 text-amber-900 text-[10px] font-bold">
                      ⚠️ Chưa ĐK
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* 2. NGHỈ (OFF / ĐƠN XIN NGHỈ) */}
            {(detailTab === 'ALL' || detailTab === 'OFF') && selectedDayData.offList.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-rose-600 flex items-center gap-1">
                  <UserX className="w-3.5 h-3.5" />
                  Nghỉ / Đơn xin phép ({selectedDayData.offList.length})
                </p>
                {selectedDayData.offList.map((item) => {
                  const st = getStatusStyle(item.status);
                  const isLeaveReq = item.source === 'leave_request';
                  const isBusy = processingId === item.leave_id;

                  return (
                    <div
                      key={item.entry_key}
                      className="rounded-xl border border-slate-200/80 p-3 bg-slate-50/40 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-bold text-sm text-slate-900">{item.full_name}</p>
                          <p className="text-xs text-slate-500">
                            {item.role} · {item.group_name}
                          </p>
                        </div>
                        <span className={`shrink-0 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${st.badge}`}>
                          {st.label}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-slate-200 font-semibold text-slate-700">
                          <Clock className="w-3 h-3 text-blue-500" />
                          {getTypeLabel(item.request_type, item.late_minutes)}
                        </span>
                        {item.proof_url && (
                          <button
                            type="button"
                            onClick={() => {
                              if (typeof onPreviewProof === 'function') onPreviewProof(item.proof_url);
                              else window.open(item.proof_url, '_blank', 'noopener');
                            }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-600 border border-blue-200 font-semibold hover:bg-blue-100"
                          >
                            <ImageIcon className="w-3 h-3" /> Ảnh minh chứng
                          </button>
                        )}
                      </div>

                      {item.reason && (
                        <p className="text-xs text-slate-600 bg-white rounded-lg p-2 border border-slate-100">
                          <span className="font-semibold text-slate-700">Lý do:</span> {item.reason}
                        </p>
                      )}

                      {isLeaveReq && (
                        <div className="flex items-center gap-2 pt-1">
                          {item.status !== 'APPROVED' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleReviewLeave(item, 'APPROVED')}
                              className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50"
                            >
                              <Check className="w-3.5 h-3.5" /> Duyệt & Đồng bộ
                            </button>
                          )}
                          {item.status !== 'REJECTED' && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleReviewLeave(item, 'REJECTED')}
                              className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 text-xs font-semibold disabled:opacity-50"
                            >
                              <X className="w-3.5 h-3.5" /> Từ chối
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* 3. ĐI LÀM (ON) */}
            {(detailTab === 'ALL' || detailTab === 'ON') && selectedDayData.onList.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1">
                  <UserCheck className="w-3.5 h-3.5" />
                  Đang đi làm — ON ({selectedDayData.onList.length})
                </p>
                {selectedDayData.onList.map((item) => (
                  <div
                    key={item.entry_key}
                    className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-xs sm:text-sm text-slate-900 truncate">{item.full_name}</p>
                      <p className="text-[11px] text-slate-500 truncate">{item.role} · {item.group_name}</p>
                    </div>
                    <span className="shrink-0 px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                      {SHIFT_LABELS[item.shift_type] || item.shift_type}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Empty state */}
            {((detailTab === 'ALL' && selectedDayData.unregisteredList.length === 0 && selectedDayData.offList.length === 0 && selectedDayData.onList.length === 0)
              || (detailTab === 'UNREGISTERED' && selectedDayData.unregisteredList.length === 0)
              || (detailTab === 'OFF' && selectedDayData.offList.length === 0)
              || (detailTab === 'ON' && selectedDayData.onList.length === 0)) && (
              <div className="py-10 text-center text-slate-500 text-sm">
                {detailTab === 'UNREGISTERED'
                  ? '✅ Tất cả nhân sự đều đã đăng ký lịch ngày này!'
                  : 'Không có nhân sự nào trong mục này.'}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
