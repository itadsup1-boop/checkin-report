import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { CalendarDays, Users, ChevronLeft, ChevronRight, Clock, Coffee, Plus, PenLine, Trash2, Save, X, UserPlus, Search } from 'lucide-react';
import LeaveCalendarBoard from '../leave/LeaveCalendarBoard.jsx';

const API_URL = import.meta.env.VITE_API_URL || '/api';

const SHIFT_LABELS = {
  'CA_SANG': { label: 'Ca 8:30', color: 'text-blue-400', bg: 'bg-blue-500/10', border: 'border-blue-500/20' },
  'CA_CHIEU': { label: 'Ca 9:30', color: 'text-amber-400', bg: 'bg-amber-500/10', border: 'border-amber-500/20' },
  'FULL_DAY': { label: 'Cả ngày', color: 'text-warning', bg: 'bg-orange-500/10', border: 'border-orange-500/20' },
  'HALF_DAY_AM_WORK': { label: 'Nửa ngày (Làm sáng)', color: 'text-blue-400', bg: 'bg-blue-500/10', border: 'border-blue-500/20' },
  'HALF_DAY_PM_WORK': { label: 'Nửa ngày (Làm chiều)', color: 'text-amber-400', bg: 'bg-amber-500/10', border: 'border-amber-500/20' },
  'OFF': { label: 'Nghỉ', color: 'text-rose-400', bg: 'bg-rose-500/10', border: 'border-rose-500/20' },
};

const SHIFT_OPTIONS = [
  { value: 'CA_SANG', label: 'Ca 8:30' },
  { value: 'CA_CHIEU', label: 'Ca 9:30' },
  { value: 'HALF_DAY_AM_WORK', label: 'Nửa ngày (Làm sáng, Chiều nghỉ)' },
  { value: 'HALF_DAY_PM_WORK', label: 'Nửa ngày (Làm chiều, Sáng nghỉ)' },
  { value: 'OFF', label: 'Nghỉ' },
];

const toLocalDateStr = (dt) => {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

function getWeekDates(refDate) {
  const d = new Date(refDate);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  const monday = new Date(d);
  monday.setDate(diff);
  const dates = [];
  for (let i = 0; i < 7; i++) {
    const dt = new Date(monday);
    dt.setDate(monday.getDate() + i);
    dates.push(toLocalDateStr(dt));
  }
  return dates;
}

const DAY_NAMES = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'CN'];

export default function ScheduleManagement({ selectedGroupId = 'ALL' }) {
  const [viewMode, setViewMode] = useState('weekly'); // 'weekly' | 'leave_calendar'
  const [schedules, setSchedules] = useState([]);
  const [allUsers, setAllUsers] = useState([]);
  const [companyHolidays, setCompanyHolidays] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refDate, setRefDate] = useState(new Date());
  const [toast, setToast] = useState(null);

  // Edit state
  const [editingId, setEditingId] = useState(null);
  const [editShift, setEditShift] = useState('');

  // Inline quick-add state: { userId, date, shift_type }
  const [addingCell, setAddingCell] = useState(null);

  // Search filter
  const [searchQuery, setSearchQuery] = useState('');

  // Add schedule modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [addForm, setAddForm] = useState({ user_id: '', date: '', shift_type: 'CA_SANG' });

  const weekDates = getWeekDates(refDate);
  const fromDate = weekDates[0];
  const toDate = weekDates[6];

  const showToast = useCallback(message => {
    setToast(message);
    window.setTimeout(() => setToast(null), 3000);
  }, []);

  const fetchUsers = useCallback(async () => {
    try {
      const params = new URLSearchParams({ bot_role: 'timekeep' });
      if (selectedGroupId && selectedGroupId !== 'ALL') params.set('group_id', selectedGroupId);
      const res = await axios.get(`${API_URL}/admin/tk-users?${params}`);
      setAllUsers(res.data);
    } catch (err) { console.error('Lỗi tải users:', err); }
  }, [selectedGroupId]);

  const fetchSchedules = useCallback(async (showLoading = false) => {
    if (showLoading) setLoading(true);
    try {
      const params = { from_date: fromDate, to_date: toDate };
      if (selectedGroupId && selectedGroupId !== 'ALL') {
        params.group_id = selectedGroupId;
      }
      const res = await axios.get(`${API_URL}/admin/schedules`, { params });
      setSchedules(res.data);
    } catch (err) {
      console.error('Lỗi tải lịch:', err);
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [fromDate, selectedGroupId, toDate]);

  const fetchCompanyHolidays = useCallback(async () => {
    try {
      const res = await axios.get(`${API_URL}/admin/company-holidays`, { params: { year: Number(fromDate.slice(0, 4)) } });
      setCompanyHolidays((res.data || []).filter(item => item.status !== 'CANCELLED'));
    } catch (err) { console.error('Lỗi tải ngày nghỉ công ty:', err); }
  }, [fromDate]);

  useEffect(() => {
    const requestId = window.setTimeout(() => {
      fetchSchedules(true);
      fetchUsers();
      fetchCompanyHolidays();
    }, 0);
    return () => window.clearTimeout(requestId);
  }, [fetchCompanyHolidays, fetchSchedules, fetchUsers]);

  const changeWeek = (delta) => {
    const d = new Date(refDate);
    d.setDate(d.getDate() + delta * 7);
    setRefDate(d);
  };

  const goToThisWeek = () => setRefDate(new Date());
  const todayStr = toLocalDateStr(new Date());
  const isThisWeek = weekDates.includes(todayStr);

  // Build matrix grouped by user. Merging schedules across groups 
  // so users don't appear in multiple rows, and all their schedules show up.
  const buildUserMatrix = () => {
    const userMap = {};
    allUsers.filter(u => u.is_active !== false).forEach(user => {
      const rowKey = user.id;
      if (!userMap[rowKey]) {
        userMap[rowKey] = {
          full_name: user.full_name,
          group_names: new Set(),
          dates: {}
        };
      }
      if (user.group_name) {
        userMap[rowKey].group_names.add(user.group_name);
      }
    });

    schedules.forEach(s => {
      const rowKey = s.user_id;
      if (!userMap[rowKey]) {
        userMap[rowKey] = { 
          full_name: s.full_name, 
          group_names: new Set(), 
          dates: {} 
        };
      }
      if (s.group_name) {
        userMap[rowKey].group_names.add(s.group_name);
      }
      userMap[rowKey].dates[s.date?.split('T')[0] || s.date] = s;
    });
    
    // Convert sets to array for rendering
    Object.values(userMap).forEach(userData => {
      userData.group_name = Array.from(userData.group_names).join(', ');
    });

    return userMap;
  };

  const userMatrix = buildUserMatrix();
  const matrixEntries = Object.entries(userMatrix).sort(([, left], [, right]) =>
    String(left.group_name || '').localeCompare(String(right.group_name || ''), 'vi')
      || String(left.full_name || '').localeCompare(String(right.full_name || ''), 'vi')
  );

  const filteredMatrixEntries = matrixEntries.filter(([, user]) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase().trim();
    return (user.full_name || '').toLowerCase().includes(q)
      || (user.group_name || '').toLowerCase().includes(q);
  });

  // Stats
  const totalRegistered = schedules.filter(s => s.shift_type !== 'OFF').length;
  const totalOff = schedules.filter(s => s.shift_type === 'OFF').length;
  const uniqueUsers = matrixEntries.filter(([, user]) => Object.keys(user.dates).length > 0).length;
  const totalUsers = matrixEntries.length;
  const totalGroups = new Set(matrixEntries.map(([, user]) => user.group_name).filter(Boolean)).size;
  const holidayForDate = date => companyHolidays.find(item => date >= String(item.start_date).slice(0, 10) && date <= String(item.end_date).slice(0, 10));

  // Edit handlers
  const startEdit = (schedule) => {
    setAddingCell(null);
    setEditingId(schedule.id);
    setEditShift(schedule.shift_type);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditShift('');
  };

  const saveEdit = async (scheduleId) => {
    try {
      // Optimistic update
      setSchedules(prev => prev.map(s => s.id === scheduleId ? { ...s, shift_type: editShift, updated_by: 'admin' } : s));
      setEditingId(null);
      await axios.put(`${API_URL}/admin/schedules/${scheduleId}`, { shift_type: editShift });
      showToast('✅ Đã cập nhật ca trực!');
      fetchSchedules(false);
    } catch (err) {
      showToast('❌ Lỗi: ' + (err.response?.data?.message || err.message));
      fetchSchedules(false);
    }
  };

  const deleteSchedule = async (scheduleId, userName) => {
    if (!window.confirm(`Xóa lịch trực của ${userName}?`)) return;
    try {
      setSchedules(prev => prev.filter(s => s.id !== scheduleId));
      await axios.delete(`${API_URL}/admin/schedules/${scheduleId}`);
      showToast('✅ Đã xóa lịch trực!');
      fetchSchedules(false);
    } catch (err) {
      showToast('❌ Lỗi: ' + err.message);
      fetchSchedules(false);
    }
  };

  // Inline Quick Add right in the cell
  const handleSaveInlineAdd = async (userId, date, shiftType) => {
    try {
      const res = await axios.post(`${API_URL}/admin/schedules`, {
        user_id: userId,
        date,
        shift_type: shiftType
      });
      showToast('✅ Đã thêm ca trực!');
      setAddingCell(null);
      if (res.data?.data) {
        const newSched = res.data.data;
        setSchedules(prev => {
          const filtered = prev.filter(s => !(s.user_id === userId && (s.date?.split('T')[0] || s.date) === date));
          return [...filtered, newSched];
        });
      }
      fetchSchedules(false);
    } catch (err) {
      showToast('❌ Lỗi: ' + (err.response?.data?.message || err.message));
    }
  };

  const handleAddSchedule = async () => {
    if (!addForm.user_id || !addForm.date) {
      showToast('❌ Vui lòng chọn nhân viên và ngày!');
      return;
    }
    try {
      const res = await axios.post(`${API_URL}/admin/schedules`, addForm);
      showToast('✅ Đã thêm lịch trực!');
      setShowAddModal(false);
      if (res.data?.data) {
        const newSched = res.data.data;
        setSchedules(prev => {
          const dateStr = addForm.date;
          const filtered = prev.filter(s => !(s.user_id === addForm.user_id && (s.date?.split('T')[0] || s.date) === dateStr));
          return [...filtered, newSched];
        });
      }
      setAddForm({ user_id: '', date: '', shift_type: 'CA_SANG' });
      fetchSchedules(false);
    } catch (err) {
      showToast('❌ Lỗi: ' + (err.response?.data?.message || err.message));
    }
  };

  const openAddForDate = (date, userId = '') => {
    setAddForm({ user_id: userId || '', date, shift_type: 'CA_SANG' });
    setShowAddModal(true);
  };

  const handleSyncSheet = async () => {
    try {
      showToast('⏳ Đang đồng bộ Google Sheet...');
      const res = await axios.post(`${API_URL}/admin/timekeep/sync-sheet`);
      if (res.data.success) {
        showToast('✅ ' + res.data.message);
      } else {
        showToast('❌ ' + res.data.message);
      }
    } catch (err) {
      showToast('❌ Lỗi: ' + (err.response?.data?.message || err.message));
    }
  };

  return (
    <div className="pb-24">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-end mb-8 gap-4">
        <div>
          <h2 className="text-3xl font-bold text-slate-900 tracking-tight mb-2">Lịch Làm Việc</h2>
          <p className="text-slate-500 text-sm">Tổng quan lịch trực theo tuần — Admin có thể chỉnh sửa thủ công</p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={handleSyncSheet}
            className="flex items-center gap-2 px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-medium rounded-xl shadow-lg shadow-emerald-600/25 transition-all hover:-translate-y-0.5 active:translate-y-0"
          >
            📊 Đồng bộ Google Sheet
          </button>
          <button
            onClick={() => { setAddForm({ user_id: '', date: weekDates[0], shift_type: 'CA_SANG' }); setShowAddModal(true); }}
            className="flex items-center gap-2 px-5 py-2.5 bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-400 hover:to-blue-500 text-white font-medium rounded-xl shadow-lg shadow-blue-500/25 transition-all hover:-translate-y-0.5 active:translate-y-0"
          >
            <Plus className="w-4 h-4" /> Thêm lịch trực
          </button>
        </div>
      </div>

      {/* View Switcher: Bảng lịch tuần vs Thời khóa biểu nghỉ phép (Đồng bộ) */}
      <div className="flex border-b border-slate-200 mb-6 overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={() => setViewMode('weekly')}
          className={`shrink-0 px-5 py-3 font-semibold text-sm transition-all border-b-2 inline-flex items-center gap-2 ${
            viewMode === 'weekly'
              ? 'text-blue-600 border-blue-600'
              : 'text-slate-500 hover:text-slate-700 border-transparent'
          }`}
        >
          <Clock className="w-4 h-4" />
          Bảng lịch trực theo tuần
        </button>
        <button
          type="button"
          onClick={() => setViewMode('leave_calendar')}
          className={`shrink-0 px-5 py-3 font-semibold text-sm transition-all border-b-2 inline-flex items-center gap-2 ${
            viewMode === 'leave_calendar'
              ? 'text-blue-600 border-blue-600'
              : 'text-slate-500 hover:text-slate-700 border-transparent'
          }`}
        >
          <CalendarDays className="w-4 h-4" />
          Thời khóa biểu nghỉ phép bộ phận (Đồng bộ)
        </button>
      </div>

      {viewMode === 'leave_calendar' ? (
        <LeaveCalendarBoard
          selectedGroupId={selectedGroupId}
          onRequestUpdated={() => fetchSchedules(false)}
        />
      ) : (
        <>
      {/* Week Navigation */}
      <div className="flex items-center gap-3 mb-6">
        <button onClick={() => changeWeek(-1)} className="p-2.5 bg-white border border-slate-200 rounded-xl hover:bg-slate-100 text-slate-900 transition-colors">
          <ChevronLeft className="w-5 h-5" />
        </button>
        <div className="flex items-center gap-2 bg-white border border-slate-200 rounded-xl px-5 py-2.5">
          <CalendarDays className="w-5 h-5 text-blue-400" />
          <span className="text-slate-900 text-sm font-medium">
            {new Date(fromDate + 'T00:00:00').toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })} — {new Date(toDate + 'T00:00:00').toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })}
          </span>
          {isThisWeek && (
            <span className="ml-2 px-2 py-0.5 bg-blue-500/15 text-blue-400 rounded text-xs font-semibold border border-blue-500/20">Tuần này</span>
          )}
        </div>
        <button onClick={() => changeWeek(1)} className="p-2.5 bg-white border border-slate-200 rounded-xl hover:bg-slate-100 text-slate-900 transition-colors">
          <ChevronRight className="w-5 h-5" />
        </button>
        {!isThisWeek && (
          <button onClick={goToThisWeek} className="px-4 py-2.5 bg-blue-500/10 border border-blue-500/20 rounded-xl text-blue-400 text-sm font-medium hover:bg-blue-500/20 transition-colors">
            Về tuần này
          </button>
        )}
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
        <div className="bg-gradient-to-br from-blue-500/10 to-blue-600/5 rounded-2xl p-5 border border-blue-500/20">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 bg-slate-50 rounded-lg border border-slate-100"><Clock className="w-5 h-5 text-blue-400" /></div>
            <span className="text-sm text-slate-600">Lượt đăng ký trực</span>
          </div>
          <p className="text-3xl font-bold text-slate-900">{totalRegistered}</p>
        </div>
        <div className="bg-gradient-to-br from-rose-500/10 to-rose-600/5 rounded-2xl p-5 border border-rose-500/20">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 bg-slate-50 rounded-lg border border-slate-100"><Coffee className="w-5 h-5 text-rose-400" /></div>
            <span className="text-sm text-slate-600">Lượt đăng ký nghỉ</span>
          </div>
          <p className="text-3xl font-bold text-slate-900">{totalOff}</p>
        </div>
        <div className="bg-gradient-to-br from-purple-500/10 to-purple-600/5 rounded-2xl p-5 border border-purple-500/20">
          <div className="flex items-center gap-3 mb-3">
            <div className="p-2 bg-slate-50 rounded-lg border border-slate-100"><Users className="w-5 h-5 text-purple-400" /></div>
            <span className="text-sm text-slate-600">Thành viên có lịch / tổng thành viên nhóm</span>
          </div>
          <p className="text-3xl font-bold text-slate-900">{uniqueUsers}/{totalUsers}</p>
        </div>
      </div>

      {/* Schedule Table — User rows × Date columns */}
      <div className="bg-white backdrop-blur-md rounded-2xl border border-slate-100 overflow-hidden shadow-xl">
        <div className="p-4 md:p-6 border-b border-slate-100 flex flex-wrap justify-between items-center gap-4">
          <div>
            <h3 className="text-xl font-bold text-slate-900 flex items-center gap-2">
              <CalendarDays className="w-5 h-5 text-blue-400" />
              Bảng lịch tuần (theo nhân viên)
            </h3>
            <span className="text-sm font-medium text-slate-500">
              {filteredMatrixEntries.length}/{totalUsers} thành viên · {totalGroups} nhóm check-in
            </span>
          </div>
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Tìm nhân viên, nhóm..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-8 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 focus:outline-none focus:border-blue-500/50"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs font-bold"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
        </div>

        {loading ? (
          <div className="py-16 text-center">
            <div className="inline-block w-8 h-8 border-4 border-blue-500/30 border-t-blue-500 rounded-full animate-spin"></div>
          </div>
        ) : filteredMatrixEntries.length === 0 ? (
          <div className="py-16 text-center text-slate-500">
            {searchQuery ? `Không tìm thấy nhân viên phù hợp với "${searchQuery}".` : 'Chưa có dữ liệu lịch trong tuần này.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-500 text-xs uppercase tracking-wider">
                  <th className="py-4 px-4 font-medium w-44">Nhân viên</th>
                  {weekDates.map((date, i) => {
                    const isToday = date === todayStr;
                    const companyHoliday = holidayForDate(date);
                    return (
                      <th key={date} className={`py-4 px-3 font-medium text-center ${companyHoliday ? 'bg-violet-50' : (isToday ? 'bg-blue-500/5' : '')}`}>
                        <div className={`${isToday ? 'text-blue-400' : ''}`}>{DAY_NAMES[i]}</div>
                        <div className={`text-[10px] mt-0.5 ${isToday ? 'text-blue-400/70' : 'text-slate-500'}`}>
                          {new Date(date + 'T00:00:00').toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' })}
                        </div>
                        {companyHoliday ? <span className="mt-1 block text-[10px] font-bold normal-case text-violet-600" title={companyHoliday.name}>Nghỉ CT</span> : <button
                          onClick={() => openAddForDate(date)}
                          className="mt-1 p-0.5 text-slate-600 hover:text-blue-400 transition-colors"
                          title="Thêm lịch cho ngày này"
                        >
                          <Plus className="w-3.5 h-3.5 mx-auto" />
                        </button>}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredMatrixEntries.map(([userId, userData]) => (
                  <tr key={userId} className="hover:bg-slate-50 transition-colors group">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <div className="w-7 h-7 rounded-full bg-gradient-to-tr from-blue-500 to-blue-500 flex items-center justify-center text-white font-bold text-[10px] shrink-0">
                          {userData.full_name?.charAt(0)}
                        </div>
                        <div>
                          <p className="text-slate-900 text-xs font-semibold truncate max-w-[120px]">{userData.full_name}</p>
                          {userData.group_name && <p className="text-slate-500 text-[10px] truncate max-w-[120px]">{userData.group_name}</p>}
                        </div>
                      </div>
                    </td>
                    {weekDates.map(date => {
                      const schedule = userData.dates[date];
                      const isToday = date === todayStr;
                      const companyHoliday = holidayForDate(date);
                      const isEditing = schedule && editingId === schedule.id;
                      const isAddingThisCell = addingCell && addingCell.userId === userId && addingCell.date === date;

                      return (
                        <td key={date} className={`py-2 px-2 text-center align-middle ${companyHoliday ? 'bg-violet-50/70' : (isToday ? 'bg-blue-500/5' : '')}`}>
                          {companyHoliday ? <span className="inline-block rounded-lg border border-violet-200 bg-violet-100 px-2 py-1 text-[10px] font-bold text-violet-700" title={companyHoliday.name}>Nghỉ công ty</span> : schedule ? (
                            isEditing ? (
                              /* Edit mode */
                              <div className="flex flex-col items-center gap-1 p-1 bg-blue-50/70 rounded-lg border border-blue-300 shadow-sm animate-[fadeIn_0.15s_ease-out]">
                                <select
                                  value={editShift}
                                  onChange={(e) => setEditShift(e.target.value)}
                                  className="w-full bg-white border border-blue-400 rounded-md px-1 py-1 text-slate-900 text-[11px] font-medium focus:outline-none focus:ring-1 focus:ring-blue-500"
                                  autoFocus
                                >
                                  {SHIFT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                                </select>
                                <div className="flex gap-1 justify-center">
                                  <button onClick={() => saveEdit(schedule.id)} className="p-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded transition-colors" title="Lưu">
                                    <Save className="w-3.5 h-3.5" />
                                  </button>
                                  <button onClick={cancelEdit} className="p-1 bg-slate-200 hover:bg-slate-300 text-slate-600 rounded transition-colors" title="Hủy">
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            ) : (
                              /* Display mode */
                              <div className="group/cell relative">
                                {(() => {
                                  const cfg = SHIFT_LABELS[schedule.shift_type] || { label: schedule.shift_type, color: 'text-slate-500', bg: 'bg-slate-500/10', border: 'border-slate-500/20' };
                                  return (
                                    <span className={`inline-block px-2 py-1 ${cfg.bg} ${cfg.color} rounded-lg text-[11px] ${cfg.border} border font-semibold whitespace-nowrap`}>
                                      {cfg.label}
                                    </span>
                                  );
                                })()}
                                {schedule.updated_by === 'admin' && (
                                  <span className="block text-[9px] text-amber-500 font-semibold mt-0.5">✏️ Admin</span>
                                )}
                                <div className="absolute -top-1 -right-1 flex gap-0.5 opacity-0 group-hover/cell:opacity-100 transition-opacity z-10 bg-white/90 backdrop-blur-xs rounded-md shadow-sm p-0.5 border border-slate-200">
                                  <button onClick={() => startEdit(schedule)} className="p-0.5 bg-blue-50 hover:bg-blue-100 text-blue-600 rounded transition-colors" title="Sửa ca">
                                    <PenLine className="w-3 h-3" />
                                  </button>
                                  <button onClick={() => deleteSchedule(schedule.id, userData.full_name)} className="p-0.5 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded transition-colors" title="Xóa">
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              </div>
                            )
                          ) : isAddingThisCell ? (
                            /* Inline Add mode */
                            <div className="flex flex-col items-center gap-1 p-1 bg-blue-50/70 rounded-lg border border-blue-300 shadow-sm animate-[fadeIn_0.15s_ease-out]">
                              <select
                                value={addingCell.shift_type}
                                onChange={(e) => setAddingCell({ ...addingCell, shift_type: e.target.value })}
                                className="w-full bg-white border border-blue-400 rounded-md px-1 py-1 text-slate-900 text-[11px] font-medium focus:outline-none focus:ring-1 focus:ring-blue-500"
                                autoFocus
                              >
                                {SHIFT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                              </select>
                              <div className="flex gap-1 justify-center">
                                <button
                                  onClick={() => handleSaveInlineAdd(userId, date, addingCell.shift_type)}
                                  className="p-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded transition-colors"
                                  title="Lưu ca trực"
                                >
                                  <Save className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => setAddingCell(null)}
                                  className="p-1 bg-slate-200 hover:bg-slate-300 text-slate-600 rounded transition-colors"
                                  title="Hủy"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              onClick={() => {
                                setEditingId(null);
                                setAddingCell({ userId, date, shift_type: 'CA_SANG' });
                              }}
                              className="text-slate-400 hover:text-blue-500 hover:bg-blue-50/80 p-1.5 rounded-lg transition-all"
                              title={`Thêm lịch cho ${userData.full_name}`}
                            >
                              <Plus className="w-4 h-4 mx-auto" />
                            </button>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
        </>
      )}

      {/* Add Schedule Modal */}
      {showAddModal && (
        <div className="fixed inset-0 bg-slate-50/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center">
              <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <UserPlus className="w-5 h-5 text-emerald-400" /> Thêm lịch trực thủ công
              </h3>
              <button onClick={() => setShowAddModal(false)} className="text-slate-500 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-500 mb-1.5">Chọn nhân viên</label>
                <select
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-slate-900 focus:outline-none focus:border-blue-500/50"
                  value={addForm.user_id}
                  onChange={e => setAddForm({ ...addForm, user_id: e.target.value })}
                >
                  <option value="">— Chọn nhân viên —</option>
                  {[...allUsers].sort((a, b) => (a.full_name || '').localeCompare(b.full_name || '', 'vi')).map(u => (
                    <option key={u.id} value={u.id}>{u.full_name} ({u.role || u.group_name || ''})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-500 mb-1.5">Ngày</label>
                <input
                  type="date"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-slate-900 focus:outline-none focus:border-blue-500/50"
                  value={addForm.date}
                  onChange={e => setAddForm({ ...addForm, date: e.target.value })}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-500 mb-1.5">Ca trực</label>
                <select
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-slate-900 focus:outline-none focus:border-blue-500/50"
                  value={addForm.shift_type}
                  onChange={e => setAddForm({ ...addForm, shift_type: e.target.value })}
                >
                  {SHIFT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button onClick={() => setShowAddModal(false)} className="px-4 py-2 bg-slate-50 hover:bg-slate-100 text-slate-900 rounded-lg text-sm font-medium transition-colors">
                  Hủy
                </button>
                <button
                  onClick={handleAddSchedule}
                  className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-white rounded-lg text-sm font-bold transition-colors shadow-lg shadow-emerald-500/25 flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" /> Thêm lịch
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-6 right-6 bg-white border border-blue-500/30 shadow-2xl shadow-blue-500/20 text-slate-900 px-6 py-4 rounded-xl flex items-center gap-3 z-50 animate-[fadeIn_0.3s_ease-out]">
          <p className="font-medium text-sm">{toast}</p>
        </div>
      )}
    </div>
  );
}
