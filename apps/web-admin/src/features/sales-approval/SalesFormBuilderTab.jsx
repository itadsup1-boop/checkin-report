import { useEffect, useState } from 'react';
import axios from 'axios';
import { ArrowDown, ArrowUp, Check, Plus, RotateCcw, Save, Send, Trash2 } from 'lucide-react';
import GroupSyncRoutingCard from './GroupSyncRoutingCard.jsx';

const API_URL = import.meta.env.VITE_API_URL || '/api';
const authCfg = (extra = {}) => {
  const token = localStorage.getItem('admin_token') || '';
  return { ...extra, headers: { ...(extra.headers || {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) } };
};

const FIELD_TYPES = [
  { value: 'text', label: 'Chữ (Text)' },
  { value: 'currency', label: 'Số tiền (VNĐ)' },
  { value: 'select', label: 'Danh sách chọn' },
  { value: 'splits', label: 'Chia doanh thu nhiều người' }
];

const SECTIONS = [
  { value: 'info', label: 'Thông tin khách' },
  { value: 'payment', label: 'Thanh toán' },
  { value: 'split', label: 'Chia doanh thu & Ghi chú' }
];

export default function SalesFormBuilderTab({ groups, defaultFields, onGroupsChanged, forcedGroupId = '' }) {
  const [selectedGroupId, setSelectedGroupId] = useState(forcedGroupId || groups[0]?.id || '');
  const [forms, setForms] = useState([]);
  const [editingForm, setEditingForm] = useState(null);
  const [sheetLink, setSheetLink] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [saving, setSaving] = useState(false);

  const selectedGroup = groups.find(g => g.id === selectedGroupId) || null;

  useEffect(() => {
    if (forcedGroupId) {
      setSelectedGroupId(forcedGroupId);
      return;
    }
    if (!selectedGroupId && groups.length > 0) setSelectedGroupId(groups[0].id);
  }, [groups, selectedGroupId, forcedGroupId]);

  useEffect(() => {
    setSheetLink(selectedGroup?.sales_sheet_id || '');
    if (!selectedGroupId) return;
    axios.get(`${API_URL}/admin/sales-forms`, authCfg({ params: { group_id: selectedGroupId } }))
      .then(res => {
        const list = res.data?.forms || [];
        const fallbackFields = res.data?.defaults?.fields || defaultFields || [];
        setForms(list);
        if (list.length > 0) {
          setEditingForm({ ...list[0], fields: Array.isArray(list[0].fields) && list[0].fields.length > 0 ? list[0].fields : fallbackFields });
        } else {
          // Tự động mở sẵn khung chỉnh sửa mẫu chuẩn để Admin cấu hình ngay mà không bị màn hình trống
          setEditingForm({
            id: null,
            group_id: selectedGroupId,
            form_name: 'FORM BÁO CÁO XÉT DUYỆT',
            effective_note: 'áp dụng từ ngày 6/12',
            require_invoice_media: false,
            fields: fallbackFields
          });
        }
      })
      .catch(() => setForms([]));
  }, [selectedGroupId, selectedGroup?.sales_sheet_id, defaultFields]);

  const notify = msg => {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg(''), 4000);
  };

  const handleSaveSheet = async () => {
    if (!selectedGroupId) return;
    setSaving(true);
    try {
      await axios.put(`${API_URL}/admin/sales-forms/group-sheet/${selectedGroupId}`, { sales_sheet_id: sheetLink }, authCfg());
      notify('Đã lưu link Google Sheet Doanh số cho nhóm!');
      onGroupsChanged?.();
    } catch (e) {
      notify(`Lỗi: ${e.response?.data?.message || e.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleCreateForm = async () => {
    if (!selectedGroupId) return;
    setSaving(true);
    try {
      const res = await axios.post(`${API_URL}/admin/sales-forms`, {
        group_id: selectedGroupId,
        form_name: 'FORM BÁO CÁO XÉT DUYỆT',
        effective_note: 'áp dụng từ ngày 6/12',
        require_invoice_media: false,
        fields: defaultFields
      }, authCfg());
      const created = res.data.form;
      setForms(prev => [created, ...prev]);
      setEditingForm(created);
      notify('Đã tạo form báo cáo mới cho nhóm!');
    } catch (e) {
      notify(`Lỗi tạo form: ${e.response?.data?.message || e.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handlePushToTelegram = async () => {
    if (!editingForm || !selectedGroupId) return;
    setSaving(true);
    try {
      // Tự động lưu cấu trúc form trước khi đồng bộ lên nhóm Telegram
      const payload = {
        group_id: selectedGroupId,
        form_name: editingForm.form_name || 'FORM BÁO CÁO XÉT DUYỆT',
        effective_note: editingForm.effective_note || '',
        require_invoice_media: Boolean(editingForm.require_invoice_media),
        fields: editingForm.fields
      };
      const saveRes = editingForm.id
        ? await axios.put(`${API_URL}/admin/sales-forms/${editingForm.id}`, payload, authCfg())
        : await axios.post(`${API_URL}/admin/sales-forms`, payload, authCfg());
      const saved = saveRes.data.form;
      setForms(prev => (editingForm.id ? prev.map(f => (f.id === saved.id ? saved : f)) : [saved, ...prev]));
      setEditingForm(saved);

      await axios.post(`${API_URL}/admin/sales-forms/${saved.id}/push-telegram`, {}, authCfg());
      notify('✅ Đã lưu & đồng bộ nút Form lên thẳng nhóm chat Telegram!');
    } catch (e) {
      notify(`❌ Lỗi đồng bộ Telegram: ${e.response?.data?.message || e.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveForm = async () => {
    if (!editingForm || !selectedGroupId) return;
    setSaving(true);
    try {
      const payload = {
        group_id: selectedGroupId,
        form_name: editingForm.form_name || 'FORM BÁO CÁO XÉT DUYỆT',
        effective_note: editingForm.effective_note || '',
        require_invoice_media: Boolean(editingForm.require_invoice_media),
        fields: editingForm.fields
      };
      const res = editingForm.id
        ? await axios.put(`${API_URL}/admin/sales-forms/${editingForm.id}`, payload, authCfg())
        : await axios.post(`${API_URL}/admin/sales-forms`, payload, authCfg());
      const saved = res.data.form;
      setForms(prev => (editingForm.id ? prev.map(f => (f.id === saved.id ? saved : f)) : [saved, ...prev]));
      setEditingForm(saved);
      notify('Đã lưu cấu trúc Form & Bảng giá thành công!');
    } catch (e) {
      notify(`Lỗi lưu form: ${e.response?.data?.message || e.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteForm = async formId => {
    if (!window.confirm('Xóa form báo cáo này khỏi nhóm?')) return;
    try {
      await axios.delete(`${API_URL}/admin/sales-forms/${formId}`, authCfg());
      const next = forms.filter(f => f.id !== formId);
      setForms(next);
      setEditingForm(next[0] || null);
      notify('Đã xóa form.');
    } catch (e) {
      notify(`Lỗi xóa form: ${e.response?.data?.message || e.message}`);
    }
  };

  const [newCatalogName, setNewCatalogName] = useState('');
  const [newCatalogPrice, setNewCatalogPrice] = useState('');

  const serviceFieldIdx = (editingForm?.fields || []).findIndex(f => f.key === 'service');
  const servicePriceMap = (serviceFieldIdx >= 0 && editingForm?.fields?.[serviceFieldIdx]?.price_map) || {};
  const serviceCatalog = Object.entries(servicePriceMap).map(([name, price]) => ({ name, price: Number(price) || 0 }));

  const addCatalogItem = () => {
    const name = newCatalogName.trim();
    const price = Number(newCatalogPrice) || 0;
    if (!name || serviceFieldIdx < 0) return;
    setEditingForm(prev => {
      const fields = [...prev.fields];
      const sf = { ...fields[serviceFieldIdx] };
      const nextMap = { ...(sf.price_map || {}), [name]: price };
      const nextOpts = Array.from(new Set([...(Array.isArray(sf.options) ? sf.options : []), name]));
      fields[serviceFieldIdx] = { ...sf, options: nextOpts, price_map: nextMap };
      return { ...prev, fields };
    });
    setNewCatalogName('');
    setNewCatalogPrice('');
  };

  const removeCatalogItem = name => {
    if (serviceFieldIdx < 0) return;
    setEditingForm(prev => {
      const fields = [...prev.fields];
      const sf = { ...fields[serviceFieldIdx] };
      const nextMap = { ...(sf.price_map || {}) };
      delete nextMap[name];
      const nextOpts = (Array.isArray(sf.options) ? sf.options : []).filter(o => o !== name);
      fields[serviceFieldIdx] = { ...sf, options: nextOpts, price_map: nextMap };
      return { ...prev, fields };
    });
  };

  const updateField = (idx, patch) => {
    setEditingForm(prev => ({
      ...prev,
      fields: prev.fields.map((f, i) => (i === idx ? { ...f, ...patch } : f))
    }));
  };

  const moveField = (idx, dir) => {
    setEditingForm(prev => {
      const arr = [...prev.fields];
      const target = idx + dir;
      if (target < 0 || target >= arr.length) return prev;
      [arr[idx], arr[target]] = [arr[target], arr[idx]];
      return { ...prev, fields: arr };
    });
  };

  const addCustomField = () => {
    const key = `custom_${Date.now().toString(36)}`;
    setEditingForm(prev => ({
      ...prev,
      fields: [
        ...prev.fields,
        { key, label: 'Trường mới', icon: '☘️', type: 'text', section: 'info', required: false, visible: true, placeholder: '' }
      ]
    }));
  };

  const removeField = idx => {
    setEditingForm(prev => ({
      ...prev,
      fields: prev.fields.filter((_, i) => i !== idx)
    }));
  };

  return (
    <div className="space-y-4">
      {statusMsg && (
        <div className="fixed left-1/2 top-5 z-[9999] -translate-x-1/2 rounded-2xl border border-emerald-300 bg-emerald-600 px-6 py-3 text-sm font-bold text-white shadow-2xl">
          {statusMsg}
        </div>
      )}

      <GroupSyncRoutingCard
        selectedGroup={selectedGroup}
        groups={groups}
        onSaved={onGroupsChanged}
        notify={notify}
      />

      {/* Chọn nhóm Telegram (ẩn nếu đã chọn ở bước 1 phía trên) + gắn link Google Sheet */}
      <div className={`grid gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm ${forcedGroupId ? '' : 'md:grid-cols-2'}`}>
        {!forcedGroupId && (
          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase text-slate-500">Chọn nhóm Telegram</label>
            <select
              value={selectedGroupId}
              onChange={e => setSelectedGroupId(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium"
            >
              {groups.map(g => (
                <option key={g.id} value={g.id}>
                  {g.group_name} ({g.bot_role || 'chung'})
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="mb-1.5 block text-xs font-semibold uppercase text-slate-500">Link / ID Google Sheet Doanh số của nhóm</label>
          <div className="flex gap-2">
            <input
              type="text"
              value={sheetLink}
              onChange={e => setSheetLink(e.target.value)}
              placeholder="Dán link Google Sheets..."
              className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveSheet}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <Check className="h-4 w-4" /> Lưu Sheet
            </button>
          </div>
        </div>
      </div>

      {/* Danh sách form của nhóm */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {forms.map(f => (
            <button
              key={f.id}
              type="button"
              onClick={() => setEditingForm(f)}
              className={`rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                editingForm?.id === f.id
                  ? 'border-blue-600 bg-blue-50 text-blue-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {f.form_name}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={saving || !selectedGroupId}
          onClick={handleCreateForm}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
        >
          <Plus className="h-4 w-4" /> Tạo form báo cáo mới cho nhóm
        </button>
      </div>

      {!editingForm ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
          Nhóm này chưa tạo form báo cáo tuỳ biến. Bấm <b>“+ Tạo form báo cáo mới cho nhóm”</b> để khởi tạo ngay theo mẫu <b>FORM BÁO CÁO XÉT DUYỆT (6/12)</b>.
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          {/* Cột trái + giữa: Trình chỉnh sửa trường */}
          <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:col-span-2">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-500">Tên Form</label>
                <input
                  value={editingForm.form_name || ''}
                  onChange={e => setEditingForm(prev => ({ ...prev, form_name: e.target.value }))}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-500">Ghi chú áp dụng</label>
                <input
                  value={editingForm.effective_note || ''}
                  onChange={e => setEditingForm(prev => ({ ...prev, effective_note: e.target.value }))}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={Boolean(editingForm.require_invoice_media)}
                onChange={e => setEditingForm(prev => ({ ...prev, require_invoice_media: e.target.checked }))}
                className="h-4 w-4 rounded"
              />
              Bắt buộc đính kèm hóa đơn bán hàng (mặc định: không bắt buộc)
            </label>

            {/* Bảng cấu hình Sản phẩm / Dịch vụ kèm Giá (tự động điền Bill trên Mini App) */}
            {serviceFieldIdx >= 0 && (
              <div className="rounded-xl border border-cyan-200 bg-cyan-50/50 p-3">
                <p className="mb-2 text-xs font-bold uppercase text-cyan-900">Danh mục Sản phẩm / Dịch vụ & Giá (chọn trên form tự điền Bill)</p>
                <div className="mb-2 flex flex-wrap gap-2">
                  <input
                    value={newCatalogName}
                    onChange={e => setNewCatalogName(e.target.value)}
                    placeholder="Tên sản phẩm / dịch vụ (VD: Đính cơ đuôi mắt)"
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="number"
                    value={newCatalogPrice}
                    onChange={e => setNewCatalogPrice(e.target.value)}
                    placeholder="Đơn giá (VNĐ)"
                    className="w-36 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={addCatalogItem}
                    className="inline-flex items-center gap-1 rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-700"
                  >
                    <Plus className="h-3.5 w-3.5" /> Thêm SP/DV
                  </button>
                </div>
                {serviceCatalog.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {serviceCatalog.map(item => (
                      <span key={item.name} className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-800">
                        <span>{item.name}</span>
                        {item.price > 0 && <b className="text-cyan-700">{item.price.toLocaleString('vi-VN')}đ</b>}
                        <button type="button" onClick={() => removeCatalogItem(item.name)} className="text-rose-500 hover:text-rose-700">✕</button>
                      </span>
                    ))}
                  </div>
                )}

                {/* Cấu hình nhanh Phễu bán · Cam kết · Bảo hành · Quà tặng */}
                <div className="mt-3 grid gap-2 border-t border-cyan-200/70 pt-3 sm:grid-cols-2">
                  {[
                    { key: 'funnel', title: 'Phễu bán', ph: 'VD: Ads FB, TikTok, Khách cũ, Zalo' },
                    { key: 'commitment', title: 'Cam kết', ph: 'VD: Cam kết 100%, Bảo hành gói, Không' },
                    { key: 'warranty', title: 'Bảo hành', ph: 'VD: 3 tháng, 6 tháng, 12 tháng, Trọn đời' },
                    { key: 'gift', title: 'Quà tặng kèm', ph: 'VD: Mặt nạ, Kem chống nắng, Voucher' }
                  ].map(cat => {
                    const idx = (editingForm.fields || []).findIndex(f => f.key === cat.key);
                    if (idx < 0) return null;
                    const curOpts = Array.isArray(editingForm.fields[idx].options) ? editingForm.fields[idx].options.join(', ') : '';
                    return (
                      <div key={cat.key}>
                        <label className="mb-1 block text-[11px] font-bold text-slate-600">{cat.title} (cách nhau dấu phẩy)</label>
                        <input
                          value={curOpts}
                          onChange={e => updateField(idx, {
                            options: e.target.value.split(',').map(s => s.trim()).filter(Boolean)
                          })}
                          placeholder={cat.ph}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold uppercase text-slate-500">Danh sách trường ({editingForm.fields?.length || 0})</p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingForm(prev => ({ ...prev, fields: defaultFields }))}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Mẫu chuẩn 6/12
                  </button>
                  <button
                    type="button"
                    onClick={addCustomField}
                    className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                  >
                    <Plus className="h-3.5 w-3.5" /> Thêm trường
                  </button>
                </div>
              </div>

              <div className="max-h-[460px] space-y-2 overflow-y-auto pr-1">
                {(editingForm.fields || []).map((f, idx) => (
                  <div key={f.key || idx} className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50/70 p-2">
                    <div className="grid grid-cols-12 items-center gap-2">
                      <input
                        value={f.icon || '☘️'}
                        onChange={e => updateField(idx, { icon: e.target.value })}
                        className="col-span-1 rounded-lg border border-slate-200 bg-white px-1 py-1 text-center text-sm"
                      />
                      <input
                        value={f.label || ''}
                        onChange={e => updateField(idx, { label: e.target.value })}
                        className="col-span-3 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium"
                      />
                      <select
                        value={f.type || 'text'}
                        onChange={e => updateField(idx, { type: e.target.value })}
                        className="col-span-2 rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-xs"
                      >
                        {FIELD_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                      </select>
                      <select
                        value={f.section || 'info'}
                        onChange={e => updateField(idx, { section: e.target.value })}
                        className="col-span-2 rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-xs"
                      >
                        {SECTIONS.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                      </select>
                      <label className="col-span-2 inline-flex cursor-pointer items-center justify-center gap-1 text-[11px] font-semibold text-slate-700">
                        <input
                          type="checkbox"
                          checked={Boolean(f.required)}
                          onChange={e => updateField(idx, { required: e.target.checked })}
                          className="h-3.5 w-3.5 rounded accent-blue-600"
                        />
                        <span>{f.required ? 'Bắt buộc' : 'Tùy chọn'}</span>
                      </label>
                      <div className="col-span-2 flex items-center justify-end gap-0.5">
                        <button type="button" onClick={() => moveField(idx, -1)} className="rounded p-1 text-slate-500 hover:bg-slate-200" title="Lên">
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" onClick={() => moveField(idx, 1)} className="rounded p-1 text-slate-500 hover:bg-slate-200" title="Xuống">
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" onClick={() => removeField(idx)} className="rounded p-1 text-rose-500 hover:bg-rose-100" title="Xóa trường">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    {['text', 'select'].includes(f.type || 'text') && (
                      <input
                        value={Array.isArray(f.options) ? f.options.join(', ') : ''}
                        onChange={e => updateField(idx, {
                          options: e.target.value.split(',').map(s => s.trim()).filter(Boolean)
                        })}
                        placeholder="Danh sách chọn xổ xuống (cách nhau dấu phẩy, VD: Ads FB, TikTok, Khách cũ...)"
                        className="w-full rounded-lg border border-dashed border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-700"
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
              <div className="flex items-center gap-2">
                {editingForm.id && (
                  <button
                    type="button"
                    onClick={() => handleDeleteForm(editingForm.id)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                  >
                    <Trash2 className="h-4 w-4" /> Xóa form
                  </button>
                )}
                {statusMsg && <span className="text-xs font-bold text-emerald-700">{statusMsg}</span>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={handlePushToTelegram}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <Send className="h-4 w-4" /> {saving ? 'Đang xử lý...' : 'Đồng bộ nút Form lên nhóm Tele'}
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveForm}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 ${
                    statusMsg && !statusMsg.startsWith('❌')
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-blue-600 hover:bg-blue-700'
                  }`}
                >
                  {statusMsg && !statusMsg.startsWith('❌') ? <Check className="h-4 w-4" /> : <Save className="h-4 w-4" />}
                  {saving ? 'Đang lưu...' : (statusMsg && !statusMsg.startsWith('❌') ? 'Đã lưu thành công!' : 'Lưu cấu trúc Form')}
                </button>
              </div>
            </div>
          </div>

          {/* Cột phải: Xem trước mẫu tin nhắn Telegram */}
          <div className="rounded-2xl border border-slate-200 bg-slate-900 p-4 text-xs leading-6 text-slate-100 shadow-sm">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-cyan-400">Xem trước mẫu tin nhắn Telegram</p>
            <div className="whitespace-pre-line font-mono text-[12px]">
              {`${editingForm.form_name || 'FORM BÁO CÁO XÉT DUYỆT'} ${editingForm.effective_note || ''}\n☘️Ngày : (bot tự động)\n`}
              {(editingForm.fields || []).filter(f => f.visible !== false).map(f => `${f.icon || '☘️'}${f.label}: ...`).join('\n')}
              {`\n————————————\nĐÍNH KÈM HÓA ĐƠN BÁN HÀNG (${editingForm.require_invoice_media ? 'bắt buộc' : 'không bắt buộc'})`}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
