import { useEffect, useState } from 'react';
import axios from 'axios';
import { GitFork, Save } from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || '/api';
const authCfg = () => {
  const token = localStorage.getItem('admin_token') || '';
  return token ? { headers: { Authorization: `Bearer ${token}` } } : {};
};

const EMPTY_ROUTING = {
  enabled: false,
  handover_group_id: '',
  approval_group_id: '',
  sales_group_id: '',
  warehouse_group_id: '',
  tour_group_id: '',
  auto_sync_handover: true,
  auto_sync_approval: true,
  auto_sync_sales: true,
  auto_sync_warehouse: true,
  auto_sync_tour: true
};

export default function GroupSyncRoutingCard({ selectedGroup, groups = [], onSaved, notify }) {
  const [routing, setRouting] = useState(EMPTY_ROUTING);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setRouting({ ...EMPTY_ROUTING, ...(selectedGroup?.sync_routing || {}) });
  }, [selectedGroup?.id, selectedGroup?.sync_routing]);

  if (!selectedGroup?.id) return null;

  const handleSave = async () => {
    setSaving(true);
    try {
      await axios.put(
        `${API_URL}/admin/sales-forms/group-routing/${selectedGroup.id}`,
        { sync_routing: routing },
        authCfg()
      );
      notify?.('✅ Đã lưu cấu hình Đồng bộ liên nhóm (nhập 1 lần → tự chạy sang tất cả nhóm)!');
      onSaved?.();
    } catch (e) {
      notify?.(`❌ Lỗi lưu cấu hình liên nhóm: ${e.response?.data?.message || e.message}`);
    } finally {
      setSaving(false);
    }
  };

  const renderGroupSelect = (label, fieldKey, toggleKey) => (
    <div className="space-y-1">
      <label className="flex items-center justify-between text-[11px] font-semibold text-slate-700">
        <span>{label}</span>
        <input
          type="checkbox"
          checked={routing[toggleKey] !== false}
          onChange={e => setRouting(p => ({ ...p, [toggleKey]: e.target.checked }))}
          className="h-3.5 w-3.5 rounded text-indigo-600"
          title="Bật/tắt tự đồng bộ sang nhóm này"
        />
      </label>
      <select
        value={routing[fieldKey] || ''}
        onChange={e => setRouting(p => ({ ...p, [fieldKey]: e.target.value }))}
        disabled={routing[toggleKey] === false}
        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs disabled:opacity-50"
      >
        <option value="">— Không gửi —</option>
        {groups.map(g => (
          <option key={g.id} value={String(g.telegram_group_id)}>
            {g.group_name} ({g.bot_role || 'chưa gắn'})
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <div className="space-y-3 rounded-2xl border border-indigo-200 bg-indigo-50/30 p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GitFork className="h-4 w-4 text-indigo-600" />
          <div>
            <h4 className="text-xs font-bold text-indigo-950">🔗 Đồng bộ liên nhóm (Nhập 1 lần → Tự chạy sang Hồ sơ KH / Xét duyệt / Doanh số / Kho)</h4>
            <p className="text-[11px] text-indigo-700">Khi Lễ tân / Tư vấn hoàn tất 1 phiếu ở nhóm này, hệ thống tự động đồng bộ sang các nhóm đích bên dưới.</p>
          </div>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-bold text-indigo-900">
          <input
            type="checkbox"
            checked={Boolean(routing.enabled)}
            onChange={e => setRouting(p => ({ ...p, enabled: e.target.checked }))}
            className="h-4 w-4 rounded text-indigo-600"
          />
          Bật đồng bộ đa nhóm
        </label>
      </div>

      {routing.enabled && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {renderGroupSelect('1. Nhóm Bàn giao / Hồ sơ KH', 'handover_group_id', 'auto_sync_handover')}
          {renderGroupSelect('2. Nhóm Xét duyệt tiền', 'approval_group_id', 'auto_sync_approval')}
          {renderGroupSelect('3. Nhóm Báo cáo Doanh số', 'sales_group_id', 'auto_sync_sales')}
          {renderGroupSelect('4. Nhóm Xuất Nhập Kho', 'warehouse_group_id', 'auto_sync_warehouse')}
          {renderGroupSelect('5. Nhóm KTV Báo Công Tour', 'tour_group_id', 'auto_sync_tour')}
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" /> {saving ? 'Đang lưu...' : 'Lưu liên kết đa nhóm'}
        </button>
      </div>
    </div>
  );
}
