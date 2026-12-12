import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import CrossAuditPanel from './CrossAuditPanel.jsx';
import {
  AlertTriangle,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Filter,
  RefreshCw,
  Search,
  UserX,
  Users,
  X
} from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || '/api';
const REFRESH_INTERVAL_MS = 15 * 1000;

const STATUS = {
  ON_TIME: {
    label: 'Đúng giờ',
    badge: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    dot: 'bg-emerald-500'
  },
  LATE: {
    label: 'Đến muộn',
    badge: 'border-amber-200 bg-amber-50 text-amber-700',
    dot: 'bg-amber-500'
  },
  NOT_CHECKED_IN: {
    label: 'Chưa check-in',
    badge: 'border-rose-200 bg-rose-50 text-rose-700',
    dot: 'bg-rose-500'
  }
};

function adminHeaders() {
  const token = localStorage.getItem('admin_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function initials(name) {
  return String(name || '?')
    .trim()
    .split(/\s+/)
    .slice(-2)
    .map(part => part.charAt(0))
    .join('')
    .toUpperCase();
}

function formatLeaveDuration(request) {
  if (request.request_type === 'HALF_DAY_AM' || request.request_type === 'HALF_DAY_PM') return 'Nửa ngày';
  if (request.request_type === 'LATE') return request.late_minutes ? `${request.late_minutes} phút` : 'Đi muộn';
  return '1 ngày';
}

function leaveDateKey(value) {
  if (!value) return '';
  const text = String(value);
  const isoDate = text.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  if (isoDate) return isoDate;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString().slice(0, 10);
}

function todayInVietnam() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const byType = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${byType.year}-${byType.month}-${byType.day}`;
}

function formatLeaveDate(value) {
  const [year, month, day] = leaveDateKey(value).split('-');
  return year && month && day ? `${day}/${month}/${year}` : '—';
}

function computeDatePreset(preset) {
  const today = todayInVietnam();
  const [y, m, d] = today.split('-').map(Number);
  if (preset === 'TODAY') return { start: today, end: today };
  if (preset === 'LAST_7_DAYS') {
    const dt = new Date(Date.UTC(y, m - 1, d - 6));
    return { start: dt.toISOString().slice(0, 10), end: today };
  }
  if (preset === 'LAST_MONTH') {
    const prevStart = new Date(Date.UTC(y, m - 2, 1));
    const prevEnd = new Date(Date.UTC(y, m - 1, 0));
    return {
      start: prevStart.toISOString().slice(0, 10),
      end: prevEnd.toISOString().slice(0, 10)
    };
  }
  if (preset === 'ALL_TIME') {
    return { start: '2020-01-01', end: '2099-12-31' };
  }
  const monthStart = `${y}-${String(m).padStart(2, '0')}-01`;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: monthStart, end: `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}` };
}

function formatVnd(value) {
  return `${Math.round(Number(value) || 0).toLocaleString('vi-VN')}đ`;
}

function formatNum(value) {
  return (Math.round((Number(value) || 0) * 100) / 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
}

function computeRoleCards(roleOverview, items) {
  const mode = roleOverview?.cardMode;
  const label = roleOverview?.rangeLabel || '';
  const uniqueStaff = new Set(items.map(i => i.filters?.staff).filter(Boolean)).size;

  if (mode === 'warehouse') {
    const inQty = items.reduce((s, i) => s + Number(i.metrics?.inQty || 0), 0);
    const outQty = items.reduce((s, i) => s + Number(i.metrics?.outQty || 0), 0);
    const inCount = items.reduce((s, i) => s + Number(i.metrics?.inCount || 0), 0);
    const outCount = items.reduce((s, i) => s + Number(i.metrics?.outCount || 0), 0);
    const wm = roleOverview?.warehouseMeta || {};
    const uniqueProds = new Set(items.map(i => i.filters?.product).filter(Boolean)).size;
    return [
      { title: 'SL Nhập / Nhận kho', value: `+${formatNum(inQty)}`, note: `${inCount} lượt nhập · ${label}`, tone: 'emerald' },
      { title: 'SL Xuất kho', value: `-${formatNum(outQty)}`, note: `${outCount} lượt xuất · ${uniqueProds} sản phẩm`, tone: 'amber' },
      { title: 'Tồn kho hiện tại', value: formatNum(wm.totalCurrentStock || 0), note: `${wm.positiveProducts || 0} SP còn tồn · ${wm.lowStockCount || 0} sắp hết (≤5)`, tone: 'cyan' },
      { title: 'Biến động / Chờ duyệt', value: items.length, note: (wm.pendingCount || 0) > 0 ? `${wm.pendingCount} phiếu đang chờ duyệt` : 'Đã duyệt hết phiếu kho', tone: (wm.pendingCount || 0) > 0 ? 'rose' : 'emerald' }
    ];
  }

  if (mode === 'telesale_ads') {
    const spend = items.reduce((s, i) => s + Number(i.metrics?.spend || 0), 0);
    const rev = items.reduce((s, i) => s + Number(i.metrics?.revenue || 0), 0);
    const mess = items.reduce((s, i) => s + Number(i.metrics?.mess || 0), 0);
    const leads = items.reduce((s, i) => s + Number(i.metrics?.leads || 0), 0);
    const adsRatio = rev > 0 ? `${((spend / rev) * 100).toFixed(1)}% Ads/DS` : 'Chưa có DS đối chiếu';
    return [
      { title: 'Lượt báo cáo Ads', value: items.length, note: `${uniqueStaff} nhân sự báo cáo`, tone: 'cyan' },
      { title: 'Tổng chi tiêu Ads', value: formatVnd(spend), note: label, tone: 'rose' },
      { title: 'Tổng Doanh số', value: formatVnd(rev), note: adsRatio, tone: 'emerald' },
      { title: 'Tổng Mess / SĐT', value: `${formatNum(mess)} / ${formatNum(leads)}`, note: 'Mess · Số điện thoại', tone: 'amber' }
    ];
  }

  if (mode === 'telesale') {
    const rev = items.reduce((s, i) => s + Number(i.metrics?.revenue || 0), 0);
    const appt = items.reduce((s, i) => s + Number(i.metrics?.appointments || 0), 0);
    const leads = items.reduce((s, i) => s + Number(i.metrics?.leads || 0), 0);
    const arrived = items.reduce((s, i) => s + Number(i.metrics?.arrived || 0), 0);
    return [
      { title: 'Lượt báo cáo', value: items.length, note: `${uniqueStaff} nhân sự hoạt động`, tone: 'cyan' },
      { title: 'Tổng doanh số', value: formatVnd(rev), note: label, tone: 'emerald' },
      { title: 'Tổng lịch hẹn', value: formatNum(appt), note: `${formatNum(arrived)} khách tới`, tone: 'amber' },
      { title: 'Tổng data nhận', value: formatNum(leads), note: 'Theo bộ lọc hiện tại', tone: 'cyan' }
    ];
  }

  if (mode === 'branch_report') {
    const totalRev = items.reduce((s, i) => s + Number(i.metrics?.totalRev || 0), 0);
    const newRev = items.reduce((s, i) => s + Number(i.metrics?.newRev || 0), 0);
    const oldRev = items.reduce((s, i) => s + Number(i.metrics?.oldRev || 0), 0);
    const orders = items.reduce((s, i) => s + Number(i.metrics?.orders || 0), 0);
    const newOrders = items.reduce((s, i) => s + Number(i.metrics?.newOrders || 0), 0);
    const oldOrders = items.reduce((s, i) => s + Number(i.metrics?.oldOrders || 0), 0);
    return [
      { title: 'Lượt báo cáo', value: items.length, note: `${uniqueStaff} nhân sự nộp`, tone: 'cyan' },
      { title: 'Tổng doanh số', value: formatVnd(totalRev), note: label, tone: 'emerald' },
      { title: 'DS Khách mới', value: formatVnd(newRev), note: `Khách cũ: ${formatVnd(oldRev)}`, tone: 'amber' },
      { title: 'Tổng khách / đơn', value: formatNum(orders), note: `Mới: ${formatNum(newOrders)} · Cũ: ${formatNum(oldOrders)}`, tone: 'cyan' }
    ];
  }

  if (mode === 'retail_checkin') {
    const validCnt = items.reduce((s, i) => s + Number(i.metrics?.isValid || 0), 0);
    const rate = items.length > 0 ? Math.round((validCnt / items.length) * 100) : 0;
    const uniqueStores = new Set(items.map(i => i.filters?.store).filter(Boolean)).size;
    return [
      { title: 'Tổng lượt check-in', value: items.length, note: label, tone: 'cyan' },
      { title: 'Lượt hợp lệ', value: validCnt, note: `Tỷ lệ hợp lệ ${rate}%`, tone: 'emerald' },
      { title: 'Nhân sự đi tuyến', value: uniqueStaff, note: 'Nhân sự có check-in', tone: 'amber' },
      { title: 'Điểm bán đã ghé', value: uniqueStores, note: 'Số cửa hàng duy nhất', tone: 'cyan' }
    ];
  }

  if (mode === 'report') {
    const lateCnt = items.reduce((s, i) => s + Number(i.metrics?.isLate || 0), 0);
    const onTimeCnt = items.length - lateCnt;
    const kpiActual = items.reduce((s, i) => s + Number(i.metrics?.kpiActual || 0), 0);
    const kpiRequired = items.reduce((s, i) => s + Number(i.metrics?.kpiRequired || 0), 0);
    return [
      { title: 'Tổng lượt báo cáo', value: items.length, note: `${uniqueStaff} nhân sự nộp`, tone: 'cyan' },
      { title: 'Nộp đúng giờ', value: onTimeCnt, note: label, tone: 'emerald' },
      { title: 'Nộp muộn', value: lateCnt, note: lateCnt > 0 ? 'Cần nhắc nộp đúng hạn' : 'Không có lượt muộn', tone: lateCnt > 0 ? 'amber' : 'emerald' },
      { title: 'Tổng KPI đạt', value: formatNum(kpiActual), note: kpiRequired > 0 ? `Chỉ tiêu: ${formatNum(kpiRequired)}` : 'Theo bộ lọc hiện tại', tone: 'cyan' }
    ];
  }

  if (mode === 'report_tour') {
    const totalCredit = items.reduce((s, i) => s + Number(i.metrics?.tourCredit || 0), 0);
    const validCnt = items.reduce((s, i) => s + Number(i.metrics?.isValid || 0), 0);
    return [
      { title: 'Tổng lượt Tour', value: items.length, note: label, tone: 'cyan' },
      { title: 'Tổng công Tour', value: formatNum(totalCredit), note: 'Cộng dồn theo bộ lọc', tone: 'emerald' },
      { title: 'Tour hợp lệ', value: validCnt, note: `${items.length - validCnt} cần kiểm tra`, tone: 'amber' },
      { title: 'KTV tham gia', value: uniqueStaff, note: 'Nhân sự có báo Tour', tone: 'cyan' }
    ];
  }

  if (mode === 'customer') {
    const bill = items.reduce((s, i) => s + Number(i.metrics?.bill || 0), 0);
    const paid = items.reduce((s, i) => s + Number(i.metrics?.paid || 0), 0);
    const debt = items.reduce((s, i) => s + Number(i.metrics?.debt || 0), 0);
    return [
      { title: 'Tổng hồ sơ KH', value: items.length, note: label, tone: 'cyan' },
      { title: 'Tổng hóa đơn (Bill)', value: formatVnd(bill), note: `${uniqueStaff} tư vấn viên`, tone: 'emerald' },
      { title: 'Đã thanh toán', value: formatVnd(paid), note: bill > 0 ? `${Math.round((paid / bill) * 100)}% tổng Bill` : '—', tone: 'cyan' },
      { title: 'Còn công nợ', value: formatVnd(debt), note: debt > 0 ? 'Cần theo dõi thu nợ' : 'Không còn công nợ', tone: debt > 0 ? 'rose' : 'emerald' }
    ];
  }

  return roleOverview?.cards || [];
}

function CompactStatCard({ icon: Icon, title, value, note, tone }) {
  const tones = {
    cyan: 'bg-blue-50 text-blue-600',
    emerald: 'bg-emerald-50 text-emerald-600',
    amber: 'bg-amber-50 text-amber-600',
    rose: 'bg-rose-50 text-rose-600'
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5 shadow-sm min-w-0">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-xs sm:text-sm font-medium text-slate-500">{title}</p>
          <p className="mt-1.5 sm:mt-2 truncate text-xl sm:text-3xl font-bold text-slate-900">{value ?? '—'}</p>
          <p className="mt-1 sm:mt-2 line-clamp-2 text-[11px] sm:text-xs text-slate-500">{note}</p>
        </div>
        <div className={`shrink-0 rounded-xl p-2 sm:p-3 ${tones[tone]}`}>
          <Icon className="h-4 w-4 sm:h-[22px] sm:w-[22px]" />
        </div>
      </div>
    </div>
  );
}

function Panel({ title, action, children }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex h-14 items-center justify-between border-b border-slate-100 px-5">
        <h3 className="text-sm font-bold text-slate-900">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function Skeleton() {
  return (
    <div className="animate-pulse space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map(item => <div key={item} className="h-[110px] rounded-2xl bg-slate-200" />)}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
        <div className="h-64 rounded-2xl bg-slate-200" />
        <div className="h-64 rounded-2xl bg-slate-200" />
      </div>
    </div>
  );
}

export default function DashboardTab({ selectedGroupId = 'ALL', onNavigate }) {
  const [data, setData] = useState(null);
  const [roleOverview, setRoleOverview] = useState(null);
  const [leaveRequests, setLeaveRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [approvingId, setApprovingId] = useState(null);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState(null);
  const [roleTimePreset, setRoleTimePreset] = useState('THIS_MONTH');
  const [roleStartDate, setRoleStartDate] = useState(() => computeDatePreset('THIS_MONTH').start);
  const [roleEndDate, setRoleEndDate] = useState(() => computeDatePreset('THIS_MONTH').end);
  const [roleStaffSearch, setRoleStaffSearch] = useState('');
  const [roleFilters, setRoleFilters] = useState({});
  const [showAllItems, setShowAllItems] = useState(false);
  const lastGroupRef = useRef(selectedGroupId);
  const timerRef = useRef(null);

  const loadDashboard = useCallback(async (silent = false) => {
    if (lastGroupRef.current !== selectedGroupId) {
      lastGroupRef.current = selectedGroupId;
      setRoleStaffSearch('');
      setRoleFilters({});
      setShowAllItems(false);
    }

    if (silent) setRefreshing(true);
    else setLoading(true);
    setError('');

    const query = selectedGroupId && selectedGroupId !== 'ALL'
      ? `?group_id=${encodeURIComponent(selectedGroupId)}`
      : '';

    try {
      if (selectedGroupId && selectedGroupId !== 'ALL') {
        const roleParams = new URLSearchParams({
          groupId: selectedGroupId,
          startDate: roleStartDate,
          endDate: roleEndDate
        });
        const roleRes = await fetch(
          `${API_URL}/admin/dashboard/group-overview?${roleParams.toString()}`,
          { headers: adminHeaders() }
        );
        if (roleRes.ok) {
          const roleJson = await roleRes.json();
          if (roleJson?.mode === 'role_specific') {
            setRoleOverview(roleJson);
            setLastUpdated(new Date());
            return;
          }
        }
      }
      setRoleOverview(null);

      const [dashboardResponse, leaveResponse] = await Promise.all([
        fetch(`${API_URL}/admin/dashboard${query}`, { headers: adminHeaders() }),
        fetch(`${API_URL}/admin/leave-requests${query}`, { headers: adminHeaders() })
      ]);
      if (!dashboardResponse.ok) throw new Error(`Không tải được tổng quan (${dashboardResponse.status})`);
      if (!leaveResponse.ok) throw new Error(`Không tải được đơn nghỉ (${leaveResponse.status})`);

      const [dashboard, requests] = await Promise.all([
        dashboardResponse.json(),
        leaveResponse.json()
      ]);
      setData(dashboard);
      setLeaveRequests(Array.isArray(requests) ? requests : []);
      setLastUpdated(new Date());
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [selectedGroupId, roleStartDate, roleEndDate]);

  useEffect(() => {
    const requestId = window.setTimeout(loadDashboard, 0);
    return () => window.clearTimeout(requestId);
  }, [loadDashboard]);

  useEffect(() => {
    timerRef.current = setInterval(() => loadDashboard(true), REFRESH_INTERVAL_MS);
    return () => clearInterval(timerRef.current);
  }, [loadDashboard]);

  const employees = useMemo(() => data?.employees || [], [data?.employees]);
  const stats = data?.stats || {};
  const onTimeToday = employees.filter(employee => employee.status === 'ON_TIME').length;
  const lateToday = employees.filter(employee => employee.status === 'LATE').length;
  const absentToday = employees.filter(employee => employee.status === 'NOT_CHECKED_IN').length;
  const punctualRate = stats.total_checked_in_today
    ? Math.round((onTimeToday / stats.total_checked_in_today) * 100)
    : 0;

  const recentAttendance = useMemo(() => employees
    .filter(employee => employee.check_in_time)
    .sort((left, right) => String(right.check_in_time).localeCompare(String(left.check_in_time)))
    .slice(0, 4), [employees]);

  const futurePendingLeaves = useMemo(() => {
    const today = todayInVietnam();
    return leaveRequests
      .filter(request => request.status === 'PENDING' && leaveDateKey(request.date) > today)
      .sort((left, right) => leaveDateKey(left.date).localeCompare(leaveDateKey(right.date)));
  }, [leaveRequests]);
  const pendingLeaves = futurePendingLeaves.slice(0, 4);

  const roleFilterOptions = useMemo(() => {
    const items = roleOverview?.recentItems || [];
    const defs = roleOverview?.filterDefs || [];
    const map = {};
    for (const def of defs) {
      const counts = new Map();
      if (Array.isArray(def.defaultOptions)) {
        for (const opt of def.defaultOptions) counts.set(opt, 0);
      }
      for (const item of items) {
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
  }, [roleOverview?.recentItems, roleOverview?.filterDefs]);

  const filteredRoleItems = useMemo(() => {
    const items = roleOverview?.recentItems || [];
    const q = roleStaffSearch.trim().toLowerCase();
    const activeEntries = Object.entries(roleFilters).filter(([, val]) => val && val !== 'ALL');
    return items.filter(item => {
      for (const [key, val] of activeEntries) {
        if (String(item.filters?.[key] || '').trim() !== val) return false;
      }
      if (q) {
        const filterVals = Object.values(item.filters || {}).join(' ');
        const hay = `${item.title || ''} ${item.subtitle || ''} ${filterVals}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [roleOverview?.recentItems, roleStaffSearch, roleFilters]);

  const dynamicRoleCards = useMemo(
    () => computeRoleCards(roleOverview, filteredRoleItems),
    [roleOverview, filteredRoleItems]
  );

  const filteredRoleSum = useMemo(
    () => filteredRoleItems.reduce((sum, item) => sum + Number(item.numericValue || 0), 0),
    [filteredRoleItems]
  );

  const hasActiveRoleFilters = Boolean(
    roleStaffSearch.trim()
    || Object.values(roleFilters).some(v => v && v !== 'ALL')
    || roleTimePreset !== 'THIS_MONTH'
  );

  const applyRolePreset = (preset) => {
    const range = computeDatePreset(preset);
    setRoleTimePreset(preset);
    setRoleStartDate(range.start);
    setRoleEndDate(range.end);
    setShowAllItems(false);
  };

  const resetRoleFilters = () => {
    const range = computeDatePreset('THIS_MONTH');
    setRoleTimePreset('THIS_MONTH');
    setRoleStartDate(range.start);
    setRoleEndDate(range.end);
    setRoleStaffSearch('');
    setRoleFilters({});
    setShowAllItems(false);
  };

  const approveLeave = async requestId => {
    setApprovingId(requestId);
    try {
      const response = await fetch(`${API_URL}/admin/leave-requests/${requestId}`, {
        method: 'PUT',
        headers: { ...adminHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'APPROVED', approved_by: 'Admin (Dashboard)' })
      });
      if (!response.ok) throw new Error('Không thể duyệt đơn nghỉ');
      setLeaveRequests(current => current.map(request =>
        request.id === requestId ? { ...request, status: 'APPROVED' } : request
      ));
    } catch (approveError) {
      setError(approveError.message);
    } finally {
      setApprovingId(null);
    }
  };

  if (loading) return <Skeleton />;

  if (roleOverview?.mode === 'role_specific') {
    const badgeStyles = {
      emerald: 'border-emerald-200 bg-emerald-50 text-emerald-700',
      amber: 'border-amber-200 bg-amber-50 text-amber-700',
      rose: 'border-rose-200 bg-rose-50 text-rose-700',
      cyan: 'border-blue-200 bg-blue-50 text-blue-700'
    };
    const cardIcons = [Users, CheckCircle2, Clock3, AlertTriangle];

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold text-slate-900">Tổng quan hôm nay</h1>
              <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-bold text-blue-700">
                {roleOverview.roleLabel}
              </span>
            </div>
            <p className="mt-1 truncate text-sm text-slate-500">
              {roleOverview.group?.group_name || 'Nhóm làm việc'}
              {lastUpdated && ` · Cập nhật ${lastUpdated.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
              <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
              Realtime{lastUpdated ? ` · ${lastUpdated.toLocaleTimeString('vi-VN')}` : ''}
            </span>
            {roleOverview.targetTab && (
              <button
                type="button"
                onClick={() => onNavigate?.(roleOverview.targetTab)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-700"
              >
                {roleOverview.targetTabLabel || 'Xem chi tiết'}
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => loadDashboard(true)}
              disabled={refreshing}
              title="Làm mới dữ liệu"
              className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />Làm mới
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:gap-4 xl:grid-cols-4">
          {dynamicRoleCards.map((card, idx) => (
            <CompactStatCard
              key={card.title}
              icon={cardIcons[idx % cardIcons.length]}
              title={card.title}
              value={card.value}
              note={card.note}
              tone={card.tone || 'cyan'}
            />
          ))}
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
              ].map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  onClick={() => applyRolePreset(preset.key)}
                  className={`shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    roleTimePreset === preset.key
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={roleStartDate}
                onChange={(e) => {
                  setRoleTimePreset('CUSTOM');
                  setRoleStartDate(e.target.value);
                }}
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
              />
              <span className="text-xs text-slate-400">→</span>
              <input
                type="date"
                value={roleEndDate}
                onChange={(e) => {
                  setRoleTimePreset('CUSTOM');
                  setRoleEndDate(e.target.value);
                }}
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
              />
              {hasActiveRoleFilters && (
                <button
                  type="button"
                  onClick={resetRoleFilters}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-100"
                >
                  <X className="h-3 w-3" />
                  Xóa lọc
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={roleStaffSearch}
                onChange={(e) => setRoleStaffSearch(e.target.value)}
                placeholder="Tìm nhân sự / KH / mã phiếu..."
                className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-3 text-xs text-slate-700 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
              />
            </div>

            {(roleOverview.filterDefs || []).map((def) => {
              const opts = roleFilterOptions[def.key] || [];
              return (
                <select
                  key={def.key}
                  value={roleFilters[def.key] || 'ALL'}
                  onChange={(e) => setRoleFilters(prev => ({ ...prev, [def.key]: e.target.value }))}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
                >
                  <option value="ALL">Tất cả {def.label} ({opts.length})</option>
                  {opts.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.value} ({opt.count})</option>
                  ))}
                </select>
              );
            })}

            <div className="flex items-center justify-between rounded-lg border border-blue-100 bg-blue-50/70 px-3 py-1.5 text-xs">
              <span className="font-semibold text-blue-700">{filteredRoleItems.length} bản ghi</span>
              {filteredRoleSum > 0 && (
                <span className="font-bold text-blue-900">
                  Tổng: {roleOverview.metricIsCurrency ? formatVnd(filteredRoleSum) : formatNum(filteredRoleSum)}
                </span>
              )}
            </div>
          </div>

          {filteredRoleItems.length === 0 && (roleOverview.totalAllTimeCount || 0) > 0 && roleTimePreset !== 'ALL_TIME' && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-800">
              <span>
                Kỳ <strong>{roleOverview.rangeLabel}</strong> chưa phát sinh dữ liệu mới (nhóm có{' '}
                <strong>{roleOverview.totalAllTimeCount}</strong> bản ghi toàn thời gian
                {roleOverview.latestDataDate ? `, gần nhất ${formatLeaveDate(roleOverview.latestDataDate)}` : ''}).
              </span>
              <button
                type="button"
                onClick={() => applyRolePreset('ALL_TIME')}
                className="rounded-lg bg-amber-600 px-3 py-1 text-xs font-bold text-white hover:bg-amber-700"
              >
                Xem Toàn thời gian
              </button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
          <Panel
            title={`${roleOverview.recentTitle || 'Hoạt động gần đây'} (${filteredRoleItems.length})`}
            action={roleOverview.targetTab && (
              <button
                type="button"
                onClick={() => onNavigate?.(roleOverview.targetTab)}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline"
              >
                Xem tất cả <ChevronRight className="h-3.5 w-3.5" />
              </button>
            )}
          >
            {filteredRoleItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-sm text-slate-400">
                <Clock3 className="mb-2 h-7 w-7 text-slate-300" />
                Không có bản ghi nào khớp với bộ lọc hiện tại.
              </div>
            ) : (
              <div>
                <div className="divide-y divide-slate-100">
                  {(showAllItems ? filteredRoleItems : filteredRoleItems.slice(0, 100)).map((item) => (
                    <div key={item.id} className="flex items-center justify-between gap-3 px-5 py-3.5 hover:bg-slate-50/70">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-50 text-xs font-bold text-blue-700">
                          {initials(item.title)}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-slate-900">{item.title}</p>
                          <p className="truncate text-xs text-slate-500">{item.subtitle}</p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {item.metric && <span className="text-xs font-extrabold text-slate-800">{item.metric}</span>}
                        {item.badge && (
                          <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${badgeStyles[item.badgeTone] || badgeStyles.cyan}`}>
                            {item.badge}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                {filteredRoleItems.length > 100 && (
                  <div className="border-t border-slate-100 p-3 text-center">
                    <button
                      type="button"
                      onClick={() => setShowAllItems(v => !v)}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      {showAllItems
                        ? 'Thu gọn về 100 bản ghi mới nhất'
                        : `Hiển thị toàn bộ ${filteredRoleItems.length} bản ghi`}
                    </button>
                  </div>
                )}
              </div>
            )}
          </Panel>

          <Panel title={roleOverview.sideTitle || 'Cần chú ý'}>
            {(roleOverview.sideItems || []).length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 px-4 text-center text-sm text-slate-400">
                <CheckCircle2 className="mb-2 h-7 w-7 text-emerald-400" />
                {roleOverview.sideEmptyText || 'Không có mục nào cần chú ý.'}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {roleOverview.sideItems.map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-800">{item.title}</p>
                      <p className="truncate text-xs text-slate-500">{item.subtitle}</p>
                    </div>
                    {item.badge && (
                      <span className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${badgeStyles[item.badgeTone] || badgeStyles.rose}`}>
                        {item.badge}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-slate-900">Tổng quan hôm nay</h1>
          <p className="mt-1 truncate text-sm text-slate-500">
            {data?.group?.group_name || 'Tất cả nhóm'}
            {lastUpdated && ` · Cập nhật ${lastUpdated.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => loadDashboard(true)}
          disabled={refreshing}
          title="Làm mới dữ liệu"
          className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />Làm mới
        </button>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          <AlertTriangle className="h-4 w-4 shrink-0" />{error}
        </div>
      )}

      <CrossAuditPanel onNavigate={onNavigate} />

      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 xl:grid-cols-4">
        <CompactStatCard
          icon={Users}
          title="Tổng nhân sự"
          value={employees.length}
          note={`${stats.total_scheduled_today || 0} có lịch`}
          tone="cyan"
        />
        <CompactStatCard
          icon={CheckCircle2}
          title="Đúng giờ hôm nay"
          value={onTimeToday}
          note={`${punctualRate}% check-in`}
          tone="emerald"
        />
        <CompactStatCard
          icon={Clock3}
          title="Đến muộn"
          value={lateToday}
          note={`${stats.weekly_late_count || 0} lượt tuần này`}
          tone="amber"
        />
        <CompactStatCard
          icon={UserX}
          title="Vắng chưa phép"
          value={absentToday}
          note="chưa check-in"
          tone="rose"
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
        <Panel
          title="Chấm công gần đây"
          action={(
            <button type="button" onClick={() => onNavigate?.('checkins')} className="inline-flex items-center gap-1 text-sm font-semibold text-blue-600 hover:text-blue-700">
              Xem tất cả <ChevronRight className="h-3.5 w-3.5" />
            </button>
          )}
        >
          {recentAttendance.length ? (
            <div className="divide-y divide-slate-100">
              {recentAttendance.map(employee => {
                const status = STATUS[employee.status] || STATUS.ON_TIME;
                return (
                  <div key={employee.user_id} className="flex min-h-[62px] items-center gap-3 px-5 py-2.5 hover:bg-slate-50">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xs font-bold text-blue-700">
                      {initials(employee.full_name)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-slate-800">{employee.full_name}</p>
                      <p className="mt-0.5 text-xs text-slate-500">Check-in: {employee.check_in_time}</p>
                    </div>
                    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold ${status.badge}`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${status.dot}`} />{status.label}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="flex min-h-[188px] flex-col items-center justify-center px-5 text-center">
              <Clock3 className="h-7 w-7 text-slate-300" />
              <p className="mt-2 text-sm font-semibold text-slate-500">Chưa có lượt check-in hôm nay</p>
            </div>
          )}
        </Panel>

        <Panel
          title={`Nghỉ phép chờ duyệt${futurePendingLeaves.length ? ` (${futurePendingLeaves.length})` : ''}`}
          action={(
            <button type="button" onClick={() => onNavigate?.('leave')} className="inline-flex items-center gap-1 text-sm font-semibold text-blue-600 hover:text-blue-700">
              Xem tất cả <ChevronRight className="h-3.5 w-3.5" />
            </button>
          )}
        >
          {pendingLeaves.length ? (
            <div className="overflow-x-auto p-3">
              <div className="min-w-[520px]">
                <div className="grid grid-cols-[minmax(130px,1fr)_90px_minmax(150px,1.2fr)_34px] gap-3 px-3 pb-2 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                  <span>Nhân viên</span>
                  <span>Ngày muốn nghỉ</span>
                  <span>Lý do</span>
                  <span />
                </div>
                <div className="space-y-2">
                  {pendingLeaves.map(request => (
                    <div key={request.id} className="grid min-h-[58px] grid-cols-[minmax(130px,1fr)_90px_minmax(150px,1.2fr)_34px] items-center gap-3 rounded-xl bg-slate-50 px-3 py-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white text-[10px] font-bold text-slate-600 shadow-sm">
                          {initials(request.full_name)}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-slate-800">{request.full_name || 'Nhân viên'}</p>
                          <p className="mt-0.5 text-[10px] text-slate-500">{formatLeaveDuration(request)}</p>
                        </div>
                      </div>
                      <span className="text-xs font-semibold text-blue-600">{formatLeaveDate(request.date)}</span>
                      <p className="line-clamp-2 text-[11px] leading-4 text-slate-500" title={request.reason || 'Không ghi lý do'}>
                        {request.reason || 'Không ghi lý do'}
                      </p>
                      <button
                        type="button"
                        onClick={() => approveLeave(request.id)}
                        disabled={approvingId === request.id}
                        title="Duyệt đơn"
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white transition hover:bg-emerald-500 disabled:opacity-50"
                      >
                        {approvingId === request.id ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex min-h-[188px] flex-col items-center justify-center px-5 text-center">
              <CalendarDays className="h-7 w-7 text-slate-300" />
              <p className="mt-2 text-sm font-semibold text-slate-500">Không có đơn tương lai chờ duyệt</p>
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
