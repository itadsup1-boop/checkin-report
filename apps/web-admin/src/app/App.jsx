import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import {
  BarChart3,
  CalendarDays,
  CalendarX,
  Calculator,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Settings,
  Shield,
  TrendingUp,
  UserCheck,
  Users,
  X,
  Store,
  PhoneCall,
  KeyRound,
  Building2,
  AlertTriangle,
  Boxes,
  Send
} from 'lucide-react';
import LoginScreen from '../features/auth/LoginScreen.jsx';
import InstallApp from './InstallApp.jsx';
import StaffManagement from '../features/staff/StaffManagement.jsx';
import EmployeeDetailPage from '../features/staff/detail/EmployeeDetailPage.jsx';
import CheckinManagement from '../features/attendance/CheckinManagement.jsx';
import ScheduleManagement from '../features/schedule/ScheduleManagement.jsx';
import LeaveManagement from '../features/leave/LeaveManagement.jsx';
import DashboardTab from '../features/dashboard/DashboardTab.jsx';
import AdminManagement from '../features/admin/AdminManagement.jsx';
import WarehouseManagement from '../features/warehouse/WarehouseManagement.jsx';
import SettingsManagement from '../features/settings/SettingsManagement.jsx';
import CompanyHolidayManagement from '../features/holidays/CompanyHolidayManagement.jsx';
import RetailManagement from '../features/retail/RetailManagement.jsx';
import TelesaleManagement from '../features/telesale/TelesaleManagement.jsx';
import LeadRoutingManagement from '../features/lead-routing/LeadRoutingManagement.jsx';
import PersonalDmReportsManagement from '../features/personal-dm/PersonalDmReportsManagement.jsx';
import BranchReportManagement from '../features/branch-report/BranchReportManagement.jsx';
import PenaltyManagement from '../features/penalties/PenaltyManagement.jsx';
import AccessCodeManagement from '../features/task-management/AccessCodeManagement.jsx';
import AccountingOverview from '../features/accounting/AccountingOverview.jsx';
import SalesApprovalManagement from '../features/sales-approval/SalesApprovalManagement.jsx';

const API_URL = import.meta.env.VITE_API_URL || '/api';

/**
 * Mỗi mục menu là một đường dẫn thật, để tải lại trang không mất chỗ đang đứng.
 *
 * `id` giữ nguyên tên cũ vì DashboardTab gọi onNavigate('checkins'), và
 * AdminShell.test.js đối chiếu theo nhãn. Đổi `path` thì đổi luôn link cũ của
 * người dùng đã lưu, nên coi như hợp đồng.
 */
const TABS = [
  { id: 'dashboard', path: '/dashboard', label: 'Tổng quan', icon: LayoutDashboard },
  { id: 'staff', path: '/nhan-su', label: 'Nhân sự', icon: UserCheck },
  { id: 'branch-report', path: '/bao-cao-co-so', label: 'Báo cáo Doanh số', icon: BarChart3 },
  { id: 'warehouse-report', path: '/kho/bao-cao', label: 'Báo cáo kho', icon: BarChart3 },
  { id: 'warehouse', path: '/kho', label: 'Quản lý kho', icon: Package },
  { id: 'accounting', path: '/ke-toan', label: 'Kế toán', icon: Calculator },
  { id: 'checkins', path: '/diem-danh', label: 'Check in', icon: ClipboardCheck },
  { id: 'retail', path: '/thi-truong', label: 'Check-in thị trường', icon: Store },
  { id: 'schedules', path: '/lich-lam-viec', label: 'Lịch làm việc', icon: CalendarDays },
  { id: 'leave', path: '/nghi-phep', label: 'Nghỉ phép & Quỹ phép', icon: CalendarX },
  { id: 'holidays', path: '/ngay-nghi-cong-ty', label: 'Ngày nghỉ công ty', icon: CalendarDays },
  { id: 'settings', path: '/cau-hinh', label: 'Cấu hình nhóm', icon: Settings },
  { id: 'personal-dm', path: '/bao-cao-dm', label: 'Báo cáo & Thông báo tự động', icon: Send },
  { id: 'warehouse-config', path: '/kho/san-pham', label: 'Cấu hình kho & Sản phẩm', icon: Boxes },
  { id: 'warehouse-pricing', path: '/kho/don-gia', label: 'Nhập đơn giá kho', icon: Calculator },
  { id: 'access-codes', path: '/ma-kich-hoat', label: 'Mã kích hoạt giao việc', icon: KeyRound, needsSuperAdmin: true },
  { id: 'penalties', path: '/danh-muc-phat', label: 'Danh mục phạt', icon: AlertTriangle },
  { id: 'telesale', path: '/telesale', label: 'Báo cáo Telesale', icon: PhoneCall },
  { id: 'lead-routing', path: '/pheu-chia-so', label: 'Phễu & Chia số tự động', icon: TrendingUp },
  { id: 'sales-approval', path: '/xet-duyet-doanh-so', label: 'Xét duyệt Doanh số', icon: TrendingUp },
  { id: 'admins', path: '/tai-khoan', label: 'Tài khoản quản trị', icon: Shield, needsSuperAdmin: true }
];

const SIDEBAR_SECTIONS = [
  { key: 'overview', order: '1', label: 'Tổng quan', icon: LayoutDashboard, tabId: 'dashboard' },
  { key: 'hr', order: '2', label: 'Nhân sự', icon: UserCheck, tabId: 'staff' },
  { key: 'branch', order: '3', label: 'Cơ sở', icon: Building2, tabId: 'branch-report' },
  {
    key: 'warehouse',
    order: '4',
    label: 'Kho vận',
    icon: Package,
    children: ['warehouse-report', 'warehouse', 'warehouse-config', 'warehouse-pricing']
  },
  { key: 'accounting', order: '5', label: 'Kế toán', icon: Calculator, tabId: 'accounting' },
  {
    key: 'attendance',
    order: '6',
    label: 'Check in / Công tác / Lịch',
    icon: ClipboardCheck,
    children: ['checkins', 'retail', 'schedules', 'leave', 'holidays']
  },
  {
    key: 'config',
    order: '7',
    label: 'Cấu hình nhóm & Chức năng',
    icon: Settings,
    children: ['settings', 'access-codes']
  },
  { key: 'personal-dm', order: '8', label: 'Báo cáo & Thông báo tự động', icon: Send, tabId: 'personal-dm' },
  { key: 'penalties', order: '9', label: 'Phạt / Thưởng', icon: AlertTriangle, tabId: 'penalties' },
  {
    key: 'sales',
    order: '10',
    label: 'Doanh số',
    icon: TrendingUp,
    children: ['branch-report', 'sales-approval', 'telesale', 'lead-routing']
  },
  { key: 'admins', order: '11', label: 'Tài khoản quản trị', icon: Shield, tabId: 'admins' }
];

const PATH_BY_ID = Object.fromEntries(TABS.map(tab => [tab.id, tab.path]));

const GROUP_PARAM = 'nhom';

function savedAdmin() {
  try {
    const value = localStorage.getItem('admin_user');
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

function consumeGoogleTokenFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const gStatus = params.get('google_status');
  const gError = params.get('google_error');
  if (gStatus || gError) {
    // Khi người dùng vừa đăng ký / đăng nhập bằng Gmail bị chặn hoặc chờ duyệt,
    // xóa phiên cũ (nếu có trên cùng trình duyệt) để tuyệt đối không rơi vào tài khoản cũ.
    localStorage.removeItem('admin_token');
    localStorage.removeItem('admin_token_expires_at');
    localStorage.removeItem('admin_user');
    return null;
  }
  const gToken = params.get('google_token');
  if (gToken) {
    localStorage.setItem('admin_token', gToken);
    localStorage.setItem('admin_token_expires_at', params.get('google_expires') || '');
    params.delete('google_token');
    params.delete('google_expires');
    const rest = params.toString();
    window.history.replaceState({}, '', rest ? `/dashboard?${rest}` : '/dashboard');
    return gToken;
  }
  return localStorage.getItem('admin_token');
}

export default function App() {
  const [isLoggedIn, setIsLoggedIn] = useState(() => Boolean(consumeGoogleTokenFromUrl()));
  const [user, setUser] = useState(savedAdmin);
  const [checkingSession, setCheckingSession] = useState(() => Boolean(localStorage.getItem('admin_token')));

  const clearSession = useCallback(() => {
    localStorage.removeItem('admin_token');
    localStorage.removeItem('admin_token_expires_at');
    localStorage.removeItem('admin_user');
    setUser(null);
    setIsLoggedIn(false);
  }, []);

  useEffect(() => {
    const token = localStorage.getItem('admin_token');
    if (!token) return;
    axios.get(`${API_URL}/admin/session`, { headers: { Authorization: `Bearer ${token}` } })
      .then(response => {
        localStorage.setItem('admin_user', JSON.stringify(response.data.user));
        setUser(response.data.user);
        setIsLoggedIn(true);
      })
      .catch(err => {
        const status = err?.response?.status;
        if (status === 401 || status === 403) {
          clearSession();
        }
      })
      .finally(() => setCheckingSession(false));
  }, [clearSession]);

  const logout = async () => {
    const token = localStorage.getItem('admin_token');
    try {
      if (token) {
        await axios.post(`${API_URL}/admin/logout`, {}, { headers: { Authorization: `Bearer ${token}` } });
      }
    } catch {
      // The local session is cleared below even when the remote logout request fails.
    } finally {
      clearSession();
    }
  };

  if (checkingSession) {
    return <div className="flex min-h-screen items-center justify-center bg-slate-100 text-sm text-slate-500">Đang xác thực phiên quản trị…</div>;
  }

  if (!isLoggedIn || (user && user.approval_status && user.approval_status !== 'APPROVED')) {
    return <LoginScreen onLogin={authenticatedUser => {
      setUser(authenticatedUser || savedAdmin());
      setIsLoggedIn(true);
    }} />;
  }

  return <AdminShell user={user} onLogout={logout} onSessionExpired={clearSession} />;
}

function AdminShell({ user, onLogout, onSessionExpired }) {
  const [groups, setGroups] = useState([]);
  const [groupsLoaded, setGroupsLoaded] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [toast, setToast] = useState(null);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const selectedGroupId = searchParams.get(GROUP_PARAM) || 'ALL';

  /** Đổi nhóm là đổi URL. `replace` để nút Quay lại không kẹt ở từng lần đổi nhóm. */
  const setSelectedGroupId = useCallback(value => {
    setSearchParams(previous => {
      const next = new URLSearchParams(previous);
      if (!value || value === 'ALL') next.delete(GROUP_PARAM);
      else next.set(GROUP_PARAM, value);
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const showToast = useCallback(message => {
    setToast(message);
    window.setTimeout(() => setToast(null), 3000);
  }, []);

  useEffect(() => {
    const requestInterceptor = axios.interceptors.request.use(config => {
      const token = localStorage.getItem('admin_token');
      if (token) config.headers.Authorization = `Bearer ${token}`;
      return config;
    });
    const responseInterceptor = axios.interceptors.response.use(
      response => response,
      error => {
        if (error.response?.status === 401) onSessionExpired();
        return Promise.reject(error);
      }
    );
    return () => {
      axios.interceptors.request.eject(requestInterceptor);
      axios.interceptors.response.eject(responseInterceptor);
    };
  }, [onSessionExpired]);

  const fetchGroups = useCallback(async () => {
    try {
      const response = await axios.get(`${API_URL}/groups`);
      setGroups(response.data);
    } catch (error) {
      console.error('Không tải được danh sách nhóm:', error);
      showToast('❌ Không tải được danh sách nhóm.');
    } finally {
      setGroupsLoaded(true);
    }
  }, [showToast]);

  useEffect(() => {
    const requestId = window.setTimeout(fetchGroups, 0);
    return () => window.clearTimeout(requestId);
  }, [fetchGroups]);

  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const isWarehouseAccountant = user?.role === 'WAREHOUSE_ACCOUNTANT';
  const isRetailManager = user?.role === 'RETAIL_MANAGER';
  const hasCustomTabs = !isSuperAdmin && !isWarehouseAccountant && !isRetailManager && Array.isArray(user?.allowed_tabs);
  const canAccessTab = (tabId) => {
    if (isSuperAdmin) return true;
    if (isWarehouseAccountant) return ['warehouse', 'warehouse-report', 'warehouse-config', 'warehouse-pricing'].includes(tabId);
    if (isRetailManager) return tabId === 'retail';
    if (hasCustomTabs) {
      if (tabId === 'personal-dm') {
        return user.allowed_tabs.includes('personal-dm') || user.allowed_tabs.includes('settings') || user.allowed_tabs.includes('telesale');
      }
      return user.allowed_tabs.includes(tabId);
    }
    return !TABS.find(t => t.id === tabId)?.needsSuperAdmin;
  };

  let navItems;
  if (isWarehouseAccountant) {
    navItems = TABS.filter(tab => ['warehouse', 'warehouse-report', 'warehouse-config', 'warehouse-pricing'].includes(tab.id));
  } else if (isRetailManager) {
    navItems = TABS.filter(tab => tab.id === 'retail');
  } else if (hasCustomTabs) {
    navItems = TABS.filter(tab => !tab.needsSuperAdmin && canAccessTab(tab.id));
  } else {
    navItems = TABS.filter(tab => !tab.needsSuperAdmin || isSuperAdmin);
  }

  const homePath = isWarehouseAccountant
    ? '/kho/san-pham'
    : (isRetailManager
      ? '/thi-truong'
      : (hasCustomTabs ? (navItems[0]?.path || PATH_BY_ID.dashboard) : PATH_BY_ID.dashboard));
  const displayGroups = useMemo(() => {
    const assignedGroupIds = user?.assigned_groups || [];
    return isSuperAdmin
      ? groups
      : groups.filter(group => assignedGroupIds.includes(group.telegram_group_id));
  }, [groups, isSuperAdmin, user?.assigned_groups]);
  const showWarehouse = isSuperAdmin || displayGroups.some(group => group.bot_role === 'warehouse');

  /** Giữ nguyên chữ ký cũ: DashboardTab vẫn gọi onNavigate('checkins'). */
  const navigateTo = useCallback(tab => {
    if (isWarehouseAccountant) {
      const target = tab === 'warehouse-report' ? '/kho/bao-cao' : (tab === 'warehouse' ? '/kho' : '/kho/san-pham');
      navigate(target);
      setMobileSidebarOpen(false);
      return;
    }
    if (isRetailManager) {
      navigate('/thi-truong');
      setMobileSidebarOpen(false);
      return;
    }
    const path = PATH_BY_ID[tab] || PATH_BY_ID.dashboard;
    // Mang theo nhóm đang lọc để đổi màn hình không mất bộ lọc.
    const query = searchParams.toString();
    navigate(query ? `${path}?${query}` : path);
    setMobileSidebarOpen(false);
  }, [isWarehouseAccountant, isRetailManager, navigate, searchParams]);

  const updateGroupSettings = async (telegramGroupId, settings) => {
    try {
      await axios.put(`${API_URL}/tk_group_settings/${telegramGroupId}`, settings);
      showToast('✅ Đã cập nhật cài đặt nhóm.');
      await fetchGroups();
    } catch (error) {
      showToast(`❌ Không thể cập nhật nhóm: ${error.response?.data?.error || error.message}`);
      throw error;
    }
  };

  const deleteGroup = async telegramGroupId => {
    if (!window.confirm('Bạn có chắc muốn xóa nhóm này khỏi hệ thống?')) return;
    try {
      await axios.delete(`${API_URL}/groups/${telegramGroupId}`);
      if (String(selectedGroupId) === String(telegramGroupId)) setSelectedGroupId('ALL');
      showToast('✅ Đã xóa nhóm.');
      await fetchGroups();
    } catch (error) {
      showToast(`❌ Không thể xóa nhóm: ${error.response?.data?.error || error.message}`);
    }
  };

  // Quyền truy cập thật vẫn được kiểm tra ở route và phía API.
  const canAccessGeneralAdmin = !isWarehouseAccountant && !isRetailManager;

  /**
   * Chặn vào màn hình không đủ quyền bằng đường dẫn trực tiếp.
   *
   * Phải chờ danh sách nhóm tải xong mới xét: lúc đầu `groups` còn rỗng nên
   * `showWarehouse` là false, xét sớm sẽ đá nhầm người có quyền ra khỏi /kho.
   */
  const guard = allowed => {
    if (!groupsLoaded) return null;
    return allowed ? null : <Navigate to={homePath} replace />;
  };

  const shell = (
    <AdminLayout
      user={user}
      isSuperAdmin={isSuperAdmin}
      isWarehouseAccountant={isWarehouseAccountant}
      isRetailManager={isRetailManager}
      navItems={navItems}
      displayGroups={displayGroups}
      selectedGroupId={selectedGroupId}
      onSelectGroup={setSelectedGroupId}
      onNavigate={navigateTo}
      onLogout={onLogout}
      mobileSidebarOpen={mobileSidebarOpen}
      setMobileSidebarOpen={setMobileSidebarOpen}
      toast={toast}
    />
  );

  return (
    <Routes>
      <Route element={shell}>
        <Route index element={<Navigate to={homePath} replace />} />
        <Route path="/dashboard" element={guard(canAccessGeneralAdmin && canAccessTab('dashboard')) ?? <DashboardTab selectedGroupId={selectedGroupId} onNavigate={navigateTo} />} />
        <Route path="/nhan-su" element={guard(canAccessGeneralAdmin && canAccessTab('staff')) ?? <StaffManagement selectedGroupId={selectedGroupId} />} />
        <Route path="/nhan-su/:employeeId" element={guard(canAccessGeneralAdmin && canAccessTab('staff')) ?? <EmployeeDetailPage selectedGroupId={selectedGroupId} />} />
        <Route path="/diem-danh" element={guard(canAccessGeneralAdmin && canAccessTab('checkins')) ?? <CheckinManagement selectedGroupId={selectedGroupId} />} />
        <Route
          path="/thi-truong"
          element={guard((canAccessGeneralAdmin && canAccessTab('retail')) || isRetailManager || isSuperAdmin) ?? (
            <RetailManagement
              selectedGroupId={selectedGroupId}
              groups={displayGroups.filter(group => group.bot_role === 'retail_checkin')}
              user={user}
            />
          )}
        />
        <Route path="/telesale" element={guard(canAccessGeneralAdmin && canAccessTab('telesale')) ?? <TelesaleManagement selectedGroupId={selectedGroupId} onSelectGroup={setSelectedGroupId} />} />
        <Route path="/pheu-chia-so" element={guard(canAccessGeneralAdmin && canAccessTab('telesale')) ?? <LeadRoutingManagement groups={displayGroups} />} />
        <Route path="/bao-cao-co-so" element={guard(canAccessGeneralAdmin && canAccessTab('branch-report')) ?? <BranchReportManagement selectedGroupId={selectedGroupId} onSelectGroup={setSelectedGroupId} />} />
        <Route path="/ke-toan" element={guard(canAccessGeneralAdmin && canAccessTab('accounting')) ?? <AccountingOverview groups={displayGroups} onNavigate={navigateTo} />} />
        <Route path="/danh-muc-phat" element={guard(canAccessGeneralAdmin && canAccessTab('penalties')) ?? <PenaltyManagement selectedGroupId={selectedGroupId} />} />
        <Route path="/lich-lam-viec" element={guard(canAccessGeneralAdmin && canAccessTab('schedules')) ?? <ScheduleManagement selectedGroupId={selectedGroupId} />} />
        <Route path="/nghi-phep" element={guard(canAccessGeneralAdmin && canAccessTab('leave')) ?? <LeaveManagement selectedGroupId={selectedGroupId} />} />
        <Route path="/ngay-nghi-cong-ty" element={guard(canAccessGeneralAdmin && canAccessTab('holidays')) ?? <CompanyHolidayManagement isSuperAdmin={isSuperAdmin} />} />
        <Route
          path="/kho/don-gia"
          element={guard(isSuperAdmin || isWarehouseAccountant || canAccessTab('warehouse-pricing') || canAccessTab('accounting')) ?? (
            <AccountingOverview groups={displayGroups} onNavigate={navigateTo} pricingOnly />
          )}
        />
        <Route
          path="/kho/*"
          element={!groupsLoaded
            ? <PageLoading label="Đang kiểm tra quyền quản lý kho…" />
            : (showWarehouse && (canAccessTab('warehouse') || canAccessTab('warehouse-report') || canAccessTab('warehouse-config')))
              ? <WarehouseManagement groups={displayGroups.filter(group => group.bot_role === 'warehouse')} />
              : <WarehouseAccessNotice />}
        />
        <Route path="/cau-hinh" element={guard(canAccessGeneralAdmin && canAccessTab('settings')) ?? <SettingsManagement groups={displayGroups} selectedGroupId={selectedGroupId} onUpdate={updateGroupSettings} onDelete={deleteGroup} />} />
        <Route path="/phan-quyen-nhom" element={<Navigate to="/cau-hinh" replace />} />
        <Route path="/form-bao-cao" element={<Navigate to="/cau-hinh" replace />} />
        <Route path="/xet-duyet-doanh-so" element={guard(canAccessGeneralAdmin && canAccessTab('sales-approval')) ?? <SalesApprovalManagement initialGroups={displayGroups} selectedTelegramGroupId={selectedGroupId} mode="sales" />} />
        <Route path="/bao-cao-dm" element={guard(canAccessGeneralAdmin && canAccessTab('personal-dm')) ?? <PersonalDmReportsManagement />} />
        <Route path="/tai-khoan" element={guard(isSuperAdmin) ?? <AdminManagement groups={groups} />} />
        <Route path="/ma-kich-hoat" element={guard(isSuperAdmin) ?? <AccessCodeManagement />} />
        {/* Đường dẫn lạ hoặc link cũ đều về Tổng quan thay vì trang trắng. */}
        <Route path="*" element={<Navigate to={homePath} replace />} />
      </Route>
    </Routes>
  );
}

function AdminLayout({
  user, isSuperAdmin, isWarehouseAccountant, isRetailManager, navItems, displayGroups, selectedGroupId, onSelectGroup,
  onNavigate, onLogout, mobileSidebarOpen, setMobileSidebarOpen, toast
}) {
  const activeTab = useActiveTabId();
  const [openSections, setOpenSections] = useState({ attendance: true, config: false, sales: false });

  const allowedById = useMemo(() => new Map(navItems.map(item => [item.id, item])), [navItems]);

  const visibleSections = useMemo(() => {
    const sections = [];
    for (const sec of SIDEBAR_SECTIONS) {
      if (sec.tabId) {
        const tab = allowedById.get(sec.tabId);
        if (tab) sections.push({ ...sec, tab });
      } else if (Array.isArray(sec.children)) {
        const childTabs = sec.children.map(id => allowedById.get(id)).filter(Boolean);
        if (childTabs.length > 0) sections.push({ ...sec, childTabs });
      }
    }
    return sections;
  }, [allowedById]);

  const toggleSection = (key) => {
    setOpenSections(prev => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <div className="flex h-[100dvh] w-full max-w-full overflow-x-hidden bg-slate-100 font-sans text-slate-900">
      {mobileSidebarOpen && <button type="button" aria-label="Đóng menu" onClick={() => setMobileSidebarOpen(false)} className="fixed inset-0 z-30 bg-slate-900/50 md:hidden" />}

      <aside className={`fixed inset-y-0 left-0 z-40 flex h-[100dvh] max-h-screen w-72 flex-col bg-slate-950 text-white transition-transform duration-200 md:sticky md:top-0 md:translate-x-0 ${mobileSidebarOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <div className="flex h-20 items-center justify-between gap-3 border-b border-slate-800 px-6 shrink-0">
          <div className="flex items-center gap-3">
            <img
              src="/logo-adsup.jpg"
              alt="ADSUP Agency"
              className="h-11 w-11 rounded-xl object-cover shadow-md ring-1 ring-white/15 shrink-0"
            />
            <div>
              <p className="font-bold leading-tight">ADSUP Agency</p>
              <p className="text-xs text-slate-400">KPI Master System</p>
            </div>
          </div>
          <button type="button" onClick={() => setMobileSidebarOpen(false)} className="rounded-lg p-2 text-slate-400 hover:bg-slate-900 hover:text-white md:hidden" aria-label="Đóng menu"><X className="h-5 w-5" /></button>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto p-3.5">
          <p className="mb-2.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Danh mục quản trị</p>
          {visibleSections.map(section => {
            if (section.tab) {
              return (
                <NavItem
                  key={section.key}
                  icon={section.icon}
                  label={`${section.order}. ${section.label}`}
                  active={activeTab === section.tab.id}
                  onClick={() => onNavigate(section.tab.id)}
                />
              );
            }
            const hasActiveChild = section.childTabs.some(child => child.id === activeTab);
            const isOpen = Boolean(openSections[section.key] || hasActiveChild);
            const SectionIcon = section.icon;
            return (
              <div key={section.key} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => toggleSection(section.key)}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition ${
                    hasActiveChild
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <SectionIcon className="h-[18px] w-[18px] shrink-0 text-slate-400" />
                    <span className="truncate">{section.order}. {section.label}</span>
                  </span>
                  {isOpen ? <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" /> : <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />}
                </button>
                {isOpen && (
                  <div className="ml-4 space-y-0.5 border-l border-slate-800 pl-2.5 py-0.5">
                    {section.childTabs.map(child => (
                      <NavItem
                        key={`${section.key}-${child.id}`}
                        icon={child.icon}
                        label={child.label}
                        compact
                        active={activeTab === child.id}
                        onClick={() => onNavigate(child.id)}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        <div className="border-t border-slate-800 p-4 pb-8 md:pb-4 shrink-0 bg-slate-950">
          <InstallApp dark />
          <button type="button" onClick={onLogout} className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/20 bg-rose-500/10 py-2.5 text-sm font-medium text-rose-400 hover:bg-rose-500/20 active:scale-[0.98] transition">
            <LogOut className="h-4 w-4" />Đăng xuất
          </button>
        </div>
      </aside>

      <div className="ml-0 flex h-[100dvh] min-w-0 flex-1 flex-col overflow-x-hidden md:ml-0">
        <header className="safe-top sticky top-0 z-20 flex min-h-14 sm:min-h-20 items-center justify-between gap-2 sm:gap-3 border-b border-slate-200 bg-white/95 px-3 py-2 backdrop-blur-md sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button type="button" onClick={() => setMobileSidebarOpen(true)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 md:hidden" aria-label="Mở menu"><Menu className="h-6 w-6" /></button>
            {activeTab !== 'warehouse' && activeTab !== 'warehouse-report' && activeTab !== 'warehouse-config' && activeTab !== 'penalties' && activeTab !== 'accounting' && activeTab !== 'branch-report' && activeTab !== 'settings' && activeTab !== 'sales-approval' && <div className="flex min-w-0 items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-2 sm:px-4">
              <Users className="h-4 w-4 shrink-0 text-blue-600" />
              <select value={selectedGroupId} onChange={event => onSelectGroup(event.target.value)} className="max-w-[145px] cursor-pointer truncate border-none bg-transparent text-xs font-medium text-slate-700 outline-none sm:max-w-[280px] sm:text-sm">
                <option value="ALL">Tất cả nhóm ({displayGroups.length})</option>
                {displayGroups.map(group => {
                  let roleTag = '';
                  if (group.bot_role === 'timekeep') {
                    roleTag = group.attendance_policy === 'MARKETING' ? ' 🏢 [Marketing]' : ' 🏥 [Phòng khám]';
                  } else if (group.bot_role === 'warehouse') {
                    roleTag = ' 📦 [Kho]';
                  } else if (group.bot_role === 'retail_checkin') {
                    roleTag = ' 🏪 [Thị trường]';
                  } else if (group.bot_role === 'telesale') {
                    roleTag = ' 📞 [Telesale]';
                  } else if (group.bot_role === 'branch_report') {
                    roleTag = ' 🏢 [Báo cáo cơ sở]';
                  } else if (group.bot_role === 'customer') {
                    roleTag = ' 📋 [Hồ sơ KH]';
                  } else if (group.bot_role === 'report_tour') {
                    roleTag = ' 🚗 [Tour]';
                  } else if (group.bot_role) {
                    roleTag = ` [${group.bot_role}]`;
                  }
                  return (
                    <option key={group.telegram_group_id} value={group.telegram_group_id}>
                      {(group.group_name || `Nhóm ${group.telegram_group_id}`) + roleTag}
                    </option>
                  );
                })}
              </select>
            </div>}
          </div>
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <div className="hidden text-right sm:block">
              <p className="text-sm font-semibold text-slate-800">{user?.full_name || user?.username || 'Admin'}</p>
              <p className="text-xs font-medium text-blue-600">{isSuperAdmin ? 'Super Admin' : (isWarehouseAccountant ? 'Kế toán kho' : (isRetailManager ? 'Quản lý thị trường' : 'Admin'))}</p>
            </div>
            <div className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full bg-blue-100 text-xs font-bold text-blue-700">{user?.username?.slice(0, 2)?.toUpperCase() || 'AD'}</div>
            <button
              type="button"
              onClick={onLogout}
              className="flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 active:scale-95 transition shadow-2xs"
              title="Đăng xuất"
              aria-label="Đăng xuất"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>

        <main className="flex flex-1 flex-col overflow-y-auto overflow-x-hidden p-3 pb-24 sm:p-6 sm:pb-24 md:pb-8 lg:p-8">
          <h1 className="sr-only">{TABS.find(tab => tab.id === activeTab)?.label || 'Tổng quan'}</h1>
          {['checkins', 'retail', 'schedules', 'leave', 'holidays'].includes(activeTab) && (
            <div className="mb-5 rounded-2xl border border-blue-100 bg-gradient-to-r from-blue-50/80 via-white to-emerald-50/60 p-2.5 sm:p-3 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                  {['checkins', 'schedules', 'leave', 'retail', 'holidays']
                    .map(id => allowedById.get(id))
                    .filter(Boolean)
                    .map(tab => {
                      const TabIcon = tab.icon;
                      const isCurrent = activeTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => onNavigate(tab.id)}
                          className={`shrink-0 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-all border ${
                            isCurrent
                              ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                              : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300 hover:text-blue-600'
                          }`}
                        >
                          <TabIcon className="h-3.5 w-3.5" />
                          <span>{tab.label}</span>
                        </button>
                      );
                    })}
                </div>
                <span className="hidden xl:inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-[11px] font-semibold text-emerald-700">
                  🔗 Liên thông: Đã xin nghỉ phép / đột xuất sẽ tự động miễn nhắc Check-in &amp; Check-out
                </span>
              </div>
            </div>
          )}
          <Outlet />
        </main>

        {/* Thanh điều hướng nhanh cố định ở đáy màn hình cho Mobile */}
        <nav
          aria-label="Điều hướng nhanh trên điện thoại"
          className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-slate-200 bg-white/95 px-1.5 pt-1.5 backdrop-blur-md shadow-[0_-4px_16px_rgba(15,23,42,0.06)] md:hidden"
          style={{ paddingBottom: 'max(0.5rem, env(safe-area-inset-bottom, 0px))' }}
        >
          {[
            { id: 'dashboard', label: 'Tổng quan', icon: LayoutDashboard },
            { id: 'branch-report', label: 'Cơ sở', icon: Building2 },
            { id: 'warehouse-report', label: 'Kho', icon: Package },
            { id: 'accounting', label: 'Kế toán', icon: Calculator }
          ]
            .filter(item => allowedById.has(item.id))
            .map(item => {
              const Icon = item.icon;
              const isActive = activeTab === item.id || (item.id === 'warehouse-report' && (activeTab === 'warehouse' || activeTab === 'warehouse-config'));
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate(item.id)}
                  className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[10px] font-bold transition ${
                    isActive ? 'text-blue-600' : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <Icon className={`h-5 w-5 ${isActive ? 'text-blue-600' : 'text-slate-400'}`} />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(true)}
            className="flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl py-1.5 text-[10px] font-bold text-slate-500 hover:text-slate-800"
          >
            <Menu className="h-5 w-5 text-slate-400" />
            <span className="truncate">Danh mục</span>
          </button>
        </nav>
      </div>

      {toast && <div className="fixed bottom-5 right-5 z-50 max-w-sm rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-medium text-slate-800 shadow-xl">{toast}</div>}
    </div>
  );
}

/**
 * Mục menu nào đang sáng, suy từ đường dẫn hiện tại.
 *
 * Phải dùng useLocation chứ không phải window.location: đọc thẳng window thì
 * React không biết đường dẫn đã đổi, ô menu sẽ đứng yên ở mục cũ.
 */
function useActiveTabId() {
  const { pathname } = useLocation();
  if (pathname === '/kho/bao-cao') return 'warehouse-report';
  if (pathname === '/kho/san-pham') return 'warehouse-config';
  if (pathname === '/kho/don-gia') return 'warehouse-pricing';
  const match = TABS.find(tab => pathname === tab.path || pathname.startsWith(`${tab.path}/`));
  return match?.id || 'dashboard';
}

function NavItem({ icon: Icon, label, active, compact = false, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-xl px-3 text-left font-medium transition ${
        compact ? 'py-2 text-xs' : 'py-2.5 text-sm'
      } ${active ? 'bg-blue-600 text-white shadow-lg' : 'text-slate-400 hover:bg-slate-900 hover:text-white'}`}
    >
      <Icon className={compact ? 'h-4 w-4 shrink-0' : 'h-[18px] w-[18px] shrink-0'} />
      <span className="truncate">{label}</span>
    </button>
  );
}

function PageLoading({ label }) {
  return (
    <div className="flex min-h-[360px] items-center justify-center rounded-2xl border border-slate-200 bg-white text-sm text-slate-500 shadow-sm">
      {label}
    </div>
  );
}

function WarehouseAccessNotice() {
  return (
    <div className="flex min-h-[420px] items-center justify-center">
      <section className="w-full max-w-xl rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
          <Package className="h-7 w-7" />
        </div>
        <h2 className="mt-5 text-xl font-bold text-slate-900">Chưa được cấp quyền quản lý kho</h2>
        <p className="mt-2 text-sm leading-6 text-slate-500">
          Chức năng Kho vẫn có trong hệ thống. Tài khoản này cần được Super Admin gán vào ít nhất một nhóm Telegram có vai trò Quản lý kho trước khi sử dụng.
        </p>
      </section>
    </div>
  );
}
