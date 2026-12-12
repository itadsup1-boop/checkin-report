import { useCallback, useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import {
  AlertTriangle,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Search,
  UserMinus,
  Users,
  UserCheck
} from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || '/api';

export default function GroupAuditAndEventsPanel({ selectedGroupId = 'ALL' }) {
  const [auditData, setAuditData] = useState({ summary: null, groups: [] });
  const [eventsData, setEventsData] = useState({ unread_count: 0, events: [] });
  const [loading, setLoading] = useState(true);
  const [expandedGroupId, setExpandedGroupId] = useState(null);
  const [groupFilterMode, setGroupFilterMode] = useState('ALL'); // 'ALL' | 'UNREG_ONLY' | 'COMPLETE'
  const [searchQuery, setSearchQuery] = useState('');
  const [markingRead, setMarkingRead] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const params = {};
      if (selectedGroupId && selectedGroupId !== 'ALL') {
        params.group_id = selectedGroupId;
      }
      const [auditRes, eventsRes] = await Promise.all([
        axios.get(`${API_URL}/admin/groups/registration-audit`, { params }),
        axios.get(`${API_URL}/admin/member-events`, { params: { limit: 40 } })
      ]);
      setAuditData({
        summary: auditRes.data?.summary || null,
        groups: auditRes.data?.groups || []
      });
      setEventsData({
        unread_count: eventsRes.data?.unread_count || 0,
        events: eventsRes.data?.events || []
      });
    } catch (err) {
      console.error('Lỗi tải kiểm tra nhóm & sự kiện rời nhóm:', err);
    } finally {
      setLoading(false);
    }
  }, [selectedGroupId]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      loadData();
    }, 0);
    return () => window.clearTimeout(t);
  }, [loadData]);

  const handleMarkRead = async (id = 'ALL') => {
    setMarkingRead(true);
    try {
      await axios.post(`${API_URL}/admin/member-events/mark-read`, { id });
      await loadData();
    } catch (err) {
      console.error('Lỗi đánh dấu đã đọc:', err);
    } finally {
      setMarkingRead(false);
    }
  };

  const filteredGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (auditData.groups || []).filter((g) => {
      if (groupFilterMode === 'UNREG_ONLY' && g.unregistered_count <= 0) return false;
      if (groupFilterMode === 'COMPLETE' && g.unregistered_count > 0) return false;
      if (q) {
        const hay = `${g.group_name} ${g.telegram_group_id} ${(g.unregistered_known || []).map((u) => `${u.full_name} ${u.username}`).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [auditData.groups, groupFilterMode, searchQuery]);

  const summary = auditData.summary || {
    total_groups: 0,
    total_human_members: 0,
    total_registered: 0,
    total_unregistered: 0,
    groups_with_unregistered: 0
  };

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs">
          <p className="text-xs font-medium text-slate-500 flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5 text-blue-600" /> Tổng nhóm Telegram
          </p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{summary.total_groups}</p>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 shadow-xs">
          <p className="text-xs font-medium text-emerald-700 flex items-center gap-1.5">
            <UserCheck className="h-3.5 w-3.5" /> Đã đăng ký
          </p>
          <p className="mt-1 text-2xl font-bold text-emerald-800">{summary.total_registered}</p>
        </div>
        <div className={`rounded-2xl border p-3.5 shadow-xs ${summary.total_unregistered > 0 ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-white'}`}>
          <p className={`text-xs font-semibold flex items-center gap-1.5 ${summary.total_unregistered > 0 ? 'text-amber-800' : 'text-slate-500'}`}>
            <AlertTriangle className="h-3.5 w-3.5" /> Chưa đăng ký
          </p>
          <p className={`mt-1 text-2xl font-bold ${summary.total_unregistered > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
            {summary.total_unregistered}
            <span className="ml-1 text-xs font-medium text-slate-500">({summary.groups_with_unregistered} nhóm)</span>
          </p>
        </div>
        <div className={`rounded-2xl border p-3.5 shadow-xs ${eventsData.unread_count > 0 ? 'border-rose-300 bg-rose-50' : 'border-slate-200 bg-white'}`}>
          <p className={`text-xs font-semibold flex items-center gap-1.5 ${eventsData.unread_count > 0 ? 'text-rose-700' : 'text-slate-500'}`}>
            <UserMinus className="h-3.5 w-3.5" /> Rời / Bị xóa nhóm
          </p>
          <p className={`mt-1 text-2xl font-bold ${eventsData.unread_count > 0 ? 'text-rose-700' : 'text-slate-900'}`}>
            {eventsData.events.length}
            {eventsData.unread_count > 0 && (
              <span className="ml-1.5 rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white align-middle">
                {eventsData.unread_count} mới
              </span>
            )}
          </p>
        </div>
      </div>

      {/* Section 1: Thông báo thành viên bị xóa / rời nhóm */}
      <section className="overflow-hidden rounded-2xl border border-rose-200/80 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-100 bg-rose-50/50 px-4 py-3.5">
          <div>
            <h3 className="flex items-center gap-2 text-sm sm:text-base font-bold text-slate-900">
              <UserMinus className="h-4 w-4 text-rose-600" />
              Thông báo thành viên đã rời / bị xóa khỏi nhóm Telegram ({eventsData.events.length})
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Hệ thống tự động tắt cảnh báo, xóa toàn bộ warning & lịch sắp tới trong nhóm và báo về đây.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {eventsData.unread_count > 0 && (
              <button
                type="button"
                disabled={markingRead}
                onClick={() => handleMarkRead('ALL')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
              >
                <CheckCheck className="h-3.5 w-3.5" /> Đánh dấu tất cả đã xem
              </button>
            )}
            <button
              type="button"
              onClick={loadData}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Làm mới
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-100 max-h-[300px] overflow-y-auto">
          {eventsData.events.length === 0 ? (
            <div className="px-5 py-8 text-center text-xs sm:text-sm text-slate-500">
              Chưa có thành viên nào bị xóa hoặc rời khỏi nhóm gần đây.
            </div>
          ) : (
            eventsData.events.map((ev) => (
              <div
                key={ev.id}
                className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 ${
                  !ev.is_read ? 'bg-rose-50/40' : 'bg-white'
                }`}
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!ev.is_read && (
                      <span className="rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white">MỚI</span>
                    )}
                    <span className="font-bold text-sm text-slate-900">{ev.full_name || `User ${ev.telegram_id}`}</span>
                    {ev.username && <span className="text-xs text-slate-500">@{ev.username}</span>}
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                      {ev.group_name || ev.telegram_group_id}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">{ev.message}</p>
                  <p className="text-[11px] text-slate-400">
                    {ev.created_at ? new Date(ev.created_at).toLocaleString('vi-VN') : ''} · Đã dọn {ev.cleared_warnings_count || 0} warning, {ev.cleared_schedules_count || 0} lịch chờ
                  </p>
                </div>
                {!ev.is_read && (
                  <button
                    type="button"
                    disabled={markingRead}
                    onClick={() => handleMarkRead(ev.id)}
                    className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Đã xem
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </section>

      {/* Section 2: Đếm thành viên chưa đăng ký trên toàn bộ nhóm Telegram */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3.5">
          <div>
            <h3 className="flex items-center gap-2 text-sm sm:text-base font-bold text-slate-900">
              <AlertTriangle className="h-4 w-4 text-amber-500" />
              Thống kê thành viên chưa đăng ký theo từng nhóm Telegram ({filteredGroups.length})
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Bấm vào từng nhóm để xem danh sách cụ thể những thành viên chưa đăng ký tài khoản.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-60">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm nhóm hoặc thành viên..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 py-1.5 text-xs sm:text-sm text-slate-900 outline-none focus:border-blue-500"
              />
            </div>
            <div className="flex items-center gap-1">
              {[
                { key: 'ALL', label: 'Tất cả' },
                { key: 'UNREG_ONLY', label: '⚠️ Có chưa ĐK' },
                { key: 'COMPLETE', label: '✅ Đủ 100%' }
              ].map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => setGroupFilterMode(m.key)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold border transition-colors ${
                    groupFilterMode === m.key
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loading ? (
          <div className="py-12 text-center">
            <div className="inline-block h-7 w-7 animate-spin rounded-full border-4 border-blue-500/30 border-t-blue-500" />
          </div>
        ) : filteredGroups.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">Không có nhóm nào khớp bộ lọc.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredGroups.map((g) => {
              const isOpen = expandedGroupId === g.telegram_group_id;
              return (
                <div key={g.telegram_group_id} className="bg-white">
                  <button
                    type="button"
                    onClick={() => setExpandedGroupId(isOpen ? null : g.telegram_group_id)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50 transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-slate-900">{g.group_name}</p>
                      <p className="text-[11px] text-slate-500">
                        ID: {g.telegram_group_id} · Vai trò: {g.bot_role}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="hidden sm:inline-block rounded-md bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">
                        Tổng: {g.total_human_members}
                      </span>
                      <span className="rounded-md bg-emerald-50 border border-emerald-200 px-2 py-1 text-xs font-bold text-emerald-700">
                        Đã ĐK: {g.registered_count}
                      </span>
                      <span className={`rounded-md border px-2 py-1 text-xs font-bold ${
                        g.unregistered_count > 0
                          ? 'bg-amber-50 border-amber-300 text-amber-800'
                          : 'bg-slate-50 border-slate-200 text-slate-500'
                      }`}>
                        Chưa ĐK: {g.unregistered_count}
                      </span>
                      {isOpen ? <ChevronUp className="h-4 w-4 text-slate-400" /> : <ChevronDown className="h-4 w-4 text-slate-400" />}
                    </div>
                  </button>

                  {isOpen && (
                    <div className="border-t border-slate-100 bg-slate-50/70 px-4 py-3 space-y-2">
                      {g.unregistered_count === 0 ? (
                        <p className="text-xs font-semibold text-emerald-700">
                          ✅ Toàn bộ thành viên trong nhóm này đã đăng ký tài khoản đầy đủ!
                        </p>
                      ) : (
                        <>
                          {(g.unregistered_known || []).length > 0 && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                              {g.unregistered_known.map((u) => (
                                <div
                                  key={u.telegram_id}
                                  className="rounded-xl border border-amber-200 bg-white px-3 py-2 flex items-center justify-between gap-2"
                                >
                                  <div className="min-w-0">
                                    <p className="truncate text-xs font-bold text-slate-900">{u.full_name}</p>
                                    <p className="truncate text-[11px] text-slate-500">
                                      {u.username ? `@${u.username} · ` : ''}ID: {u.telegram_id}
                                    </p>
                                  </div>
                                  <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                                    Chưa ĐK
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                          {g.silent_unregistered_count > 0 && (
                            <p className="text-xs text-slate-500 italic">
                              • Còn {g.silent_unregistered_count} thành viên khác trong nhóm chưa từng nhắn tin nên Telegram chưa trả về tên hiển thị.
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
