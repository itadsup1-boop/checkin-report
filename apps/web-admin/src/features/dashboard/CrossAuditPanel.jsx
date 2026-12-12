import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Package,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  UserX
} from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || '/api';
const fmtVnd = n => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;

export default function CrossAuditPanel({ onNavigate }) {
  const [audit, setAudit] = useState(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(null); // 'missing' | 'debts' | null

  const loadAudit = useCallback(async () => {
    setLoading(true);
    try {
      const token = localStorage.getItem('admin_token') || '';
      const res = await fetch(`${API_URL}/admin/cross-audit/overview`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.success) setAudit(json);
      }
    } catch { /* ignore */ } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadAudit(); }, [loadAudit]);

  if (!audit && loading) return null;
  if (!audit) return null;

  const att = audit.attendanceVsReport || {};
  const sales = audit.salesSync || {};
  const debts = audit.debts || {};
  const wh = audit.warehouse || {};

  return (
    <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-indigo-600" />
          <div>
            <h2 className="text-sm font-bold text-slate-900">Trung tâm Kiểm soát chéo (Control Tower)</h2>
            <p className="text-[11px] text-slate-500">Tự động đối chiếu Chấm công ↔ Báo cáo ↔ Xét duyệt Doanh số ↔ Công nợ ↔ Kho</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate?.('settings')}
            className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-bold text-indigo-700 hover:bg-indigo-100"
          >
            Cấu hình lịch nhắc / đối soát
          </button>
          <button
            type="button"
            onClick={loadAudit}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Quét lại
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {/* 1. Chấm công ↔ Báo cáo */}
        <button
          type="button"
          onClick={() => setExpanded(p => (p === 'missing' ? null : 'missing'))}
          className={`flex flex-col justify-between rounded-xl border p-3 text-left transition ${
            att.missingReportCount > 0 ? 'border-amber-200 bg-amber-50/50 hover:bg-amber-50' : 'border-emerald-200 bg-emerald-50/40'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700">Đi làm chưa nộp BC</span>
            <UserX className={`h-4 w-4 ${att.missingReportCount > 0 ? 'text-amber-600' : 'text-emerald-600'}`} />
          </div>
          <div className="mt-1.5 text-2xl font-extrabold text-slate-900">{att.missingReportCount || 0}</div>
          <div className="mt-1 flex items-center justify-between text-[11px] text-slate-600">
            <span>Trên tổng {att.checkedInCount || 0} NV đã check-in hôm nay</span>
            {expanded === 'missing' ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </div>
        </button>

        {/* 2. Xét duyệt ↔ Đồng bộ Sheet */}
        <button
          type="button"
          onClick={() => onNavigate?.('sales-approval')}
          className={`flex flex-col justify-between rounded-xl border p-3 text-left transition ${
            sales.unsyncedCount > 0 ? 'border-rose-200 bg-rose-50/50 hover:bg-rose-50' : 'border-blue-200 bg-blue-50/40 hover:bg-blue-50'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700">Xét duyệt & Đồng bộ DS</span>
            <TrendingUp className="h-4 w-4 text-blue-600" />
          </div>
          <div className="mt-1.5 text-lg font-extrabold text-slate-900">{fmtVnd(sales.totalPaid)}</div>
          <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-slate-600">
            <span>Chờ duyệt: <b>{sales.pendingCount || 0}</b></span>
            <span>·</span>
            <span className={sales.unsyncedCount > 0 ? 'font-bold text-rose-600' : 'text-emerald-700'}>
              {sales.unsyncedCount > 0 ? `Chưa lên Sheet: ${sales.unsyncedCount}` : `Đã lên Sheet: ${sales.syncedCount || 0}`}
            </span>
          </div>
        </button>

        {/* 3. Công nợ khách hàng */}
        <button
          type="button"
          onClick={() => setExpanded(p => (p === 'debts' ? null : 'debts'))}
          className={`flex flex-col justify-between rounded-xl border p-3 text-left transition ${
            debts.totalDebt > 0 ? 'border-rose-200 bg-rose-50/40 hover:bg-rose-50' : 'border-emerald-200 bg-emerald-50/40'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700">Công nợ khách hàng</span>
            <CreditCard className={`h-4 w-4 ${debts.totalDebt > 0 ? 'text-rose-600' : 'text-emerald-600'}`} />
          </div>
          <div className="mt-1.5 text-lg font-extrabold text-slate-900">{fmtVnd(debts.totalDebt)}</div>
          <div className="mt-1 flex items-center justify-between text-[11px] text-slate-600">
            <span>{debts.debtorCount || 0} khách còn nợ tháng {audit.month}</span>
            {expanded === 'debts' ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </div>
        </button>

        {/* 4. Kho vận */}
        <button
          type="button"
          onClick={() => onNavigate?.('warehouse-report')}
          className={`flex flex-col justify-between rounded-xl border p-3 text-left transition ${
            wh.pendingOutbox > 0 ? 'border-amber-200 bg-amber-50/50 hover:bg-amber-50' : 'border-slate-200 bg-slate-50/60 hover:bg-slate-100'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-700">Kho vận hôm nay</span>
            <Package className="h-4 w-4 text-slate-700" />
          </div>
          <div className="mt-1.5 text-2xl font-extrabold text-slate-900">{wh.todayTransactions || 0} <span className="text-xs font-semibold text-slate-500">phiếu</span></div>
          <div className="mt-1 text-[11px] text-slate-600">
            {wh.pendingOutbox > 0 ? (
              <span className="inline-flex items-center gap-1 font-bold text-amber-700">
                <AlertTriangle className="h-3 w-3" /> {wh.pendingOutbox} phiếu chờ đồng bộ
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-emerald-700">
                <CheckCircle2 className="h-3 w-3" /> Đồng bộ kho ổn định
              </span>
            )}
          </div>
        </button>
      </div>

      {/* Chi tiết mở rộng: Đi làm chưa nộp báo cáo */}
      {expanded === 'missing' && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/30 p-3">
          <div className="mb-2 text-xs font-bold text-amber-900">
            Danh sách nhân sự đã Check-in hôm nay ({audit.date}) nhưng chưa nộp báo cáo ({att.missingEmployees?.length || 0}):
          </div>
          {(att.missingEmployees || []).length === 0 ? (
            <div className="text-xs text-emerald-700">✅ Toàn bộ nhân sự đi làm hôm nay đã nộp báo cáo đầy đủ.</div>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {att.missingEmployees.map(e => (
                <span key={e.id} className="rounded-lg border border-amber-200 bg-white px-2.5 py-1 text-xs text-slate-800">
                  <b>{e.full_name}</b> <span className="text-slate-500">({e.group_name} · {e.checkin_time})</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Chi tiết mở rộng: Công nợ khách hàng */}
      {expanded === 'debts' && (
        <div className="rounded-xl border border-rose-200 bg-rose-50/30 p-3">
          <div className="mb-2 text-xs font-bold text-rose-900">Danh sách khách hàng còn công nợ ({debts.items?.length || 0}):</div>
          {(debts.items || []).length === 0 ? (
            <div className="text-xs text-emerald-700">✅ Không có khách hàng nào còn công nợ.</div>
          ) : (
            <div className="max-h-48 overflow-auto divide-y divide-rose-100 text-xs">
              {debts.items.map(d => (
                <div key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                  <div>
                    <b>{d.customer_name}</b> ({d.phone || '—'}) · <span className="text-slate-600">{d.service}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {d.debt_due_date && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">Hạn: {d.debt_due_date}</span>}
                    <span className="font-bold text-rose-700">{fmtVnd(d.debt_amount)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
