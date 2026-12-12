import { useRef, useState } from 'react';
import axios from 'axios';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  RefreshCw,
  Upload,
  XCircle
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

function formatMoney(v) {
  return `${(Number(v) || 0).toLocaleString('vi-VN')}đ`;
}

function formatDateVN(iso) {
  if (!iso) return '—';
  const parts = String(iso).slice(0, 10).split('-');
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : iso;
}

export default function BranchReportHistoricalImport({
  activeGroupId,
  groupName,
  linkedSheetUrl,
  onSyncedAndView
}) {
  const fileInputRef = useRef(null);
  const [downloading, setDownloading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [committing, setCommitting] = useState(false);

  const [fileError, setFileError] = useState('');
  const [preview, setPreview] = useState(null);
  const [filterStatus, setFilterStatus] = useState('ALL'); // ALL | ERROR | CONFLICT | WARNING | VALID
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [commitResult, setCommitResult] = useState(null);

  const handleDownloadTemplate = async () => {
    if (!activeGroupId) return;
    setDownloading(true);
    setFileError('');
    try {
      const res = await api.get('/admin/branch-report/import/template', {
        params: { telegram_group_id: activeGroupId },
        responseType: 'blob'
      });
      const blob = new Blob([res.data], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Mau_Bao_Cao_Qua_Khu_${(groupName || 'co_so').replace(/[^a-zA-Z0-9]+/g, '_')}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      setFileError(`Không tải được form mẫu: ${err.response?.data?.error || err.message}`);
    } finally {
      setDownloading(false);
    }
  };

  const handleFileSelected = async (e) => {
    const file = e.target.files?.[0];
    if (!file || !activeGroupId) return;
    setUploading(true);
    setFileError('');
    setPreview(null);
    setCommitResult(null);
    setFilterStatus('ALL');

    try {
      const formData = new FormData();
      formData.append('telegram_group_id', activeGroupId);
      formData.append('file', file);

      const res = await api.post('/admin/branch-report/import/preview', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      setPreview(res.data);
    } catch (err) {
      setFileError(err.response?.data?.error || err.message || 'Lỗi đọc file Excel.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const syncableRows = (preview?.rows || []).filter((r) => {
    if (r.status === 'ERROR') return false;
    if (r.status === 'CONFLICT' && !overwriteExisting) return false;
    return true;
  });

  const handleCommitSync = async () => {
    if (!activeGroupId || !preview || syncableRows.length === 0) return;
    setCommitting(true);
    setFileError('');
    try {
      const res = await api.post('/admin/branch-report/import/commit', {
        telegram_group_id: activeGroupId,
        rows: preview.rows.filter(r => r.status !== 'ERROR'),
        conflict_mode: overwriteExisting ? 'overwrite' : 'skip_existing'
      });
      setCommitResult(res.data);
    } catch (err) {
      setFileError(err.response?.data?.error || err.message || 'Lỗi khi đồng bộ dữ liệu.');
    } finally {
      setCommitting(false);
    }
  };

  const visibleRows = (preview?.rows || []).filter((r) => {
    if (filterStatus === 'ALL') return true;
    return r.status === filterStatus;
  });

  return (
    <div className="space-y-5">
      {/* Step-by-step Action Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            📥 Nhập & Đồng bộ dữ liệu báo cáo quá khứ (Excel)
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Dùng để nhập lại số liệu các ngày trước khi chạy app cho <b>{groupName}</b>. Sau khi đồng bộ, dữ liệu quá khứ sẽ tự động cộng gộp liền mạch với báo cáo realtime của nhân viên vào <b>BC tổng tự động</b>, <b>Warning KPI</b> và <b>Google Sheet</b>.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {/* Bước 1 */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between gap-3">
            <div>
              <span className="inline-flex rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-bold text-blue-700">Bước 1</span>
              <h4 className="mt-1.5 text-sm font-bold text-slate-800">Tải form mẫu (.xlsx)</h4>
              <p className="mt-1 text-xs text-slate-500">
                File Excel có sẵn đúng các cột theo form hiện tại và danh sách nhân sự Telegram của nhóm.
              </p>
            </div>
            <button
              type="button"
              disabled={downloading || !activeGroupId}
              onClick={handleDownloadTemplate}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              {downloading ? 'Đang tạo file…' : 'Tải form mẫu về'}
            </button>
          </div>

          {/* Bước 2 */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between gap-3">
            <div>
              <span className="inline-flex rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-700">Bước 2</span>
              <h4 className="mt-1.5 text-sm font-bold text-slate-800">Tải form đã nhập lên</h4>
              <p className="mt-1 text-xs text-slate-500">
                Hệ thống kiểm tra lỗi định dạng, kiểm tra chéo và đối chiếu trùng với báo cáo realtime trước khi ghi.
              </p>
            </div>
            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx"
                onChange={handleFileSelected}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploading || !activeGroupId}
                onClick={() => fileInputRef.current?.click()}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                <Upload className="h-4 w-4" />
                {uploading ? 'Đang kiểm tra file…' : 'Tải file đã nhập lên'}
              </button>
            </div>
          </div>

          {/* Bước 3 */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between gap-3">
            <div>
              <span className="inline-flex rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">Bước 3</span>
              <h4 className="mt-1.5 text-sm font-bold text-slate-800">Đồng bộ & Xem kết quả</h4>
              <p className="mt-1 text-xs text-slate-500">
                Ghi các dòng hợp lệ vào hệ thống, tự động cộng dồn BC tổng tự động và cập nhật Google Sheet.
              </p>
            </div>
            <button
              type="button"
              disabled={committing || !preview || syncableRows.length === 0}
              onClick={handleCommitSync}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${committing ? 'animate-spin' : ''}`} />
              {committing
                ? 'Đang đồng bộ…'
                : preview
                  ? `Đồng bộ báo cáo (${syncableRows.length} dòng)`
                  : 'Đồng bộ báo cáo'}
            </button>
          </div>
        </div>

        {/* Cảnh báo lỗi file mức tổng */}
        {fileError && (
          <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700">
            <XCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">File đồng bộ bị lỗi:</p>
              <p className="mt-0.5 font-normal">{fileError}</p>
            </div>
          </div>
        )}
      </div>

      {/* Kết quả sau khi đồng bộ xong */}
      {commitResult && (
        <div className="rounded-2xl border border-emerald-300 bg-emerald-50/70 p-5 shadow-2xs space-y-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="h-6 w-6 shrink-0 text-emerald-600 mt-0.5" />
              <div>
                <h4 className="text-sm font-extrabold text-emerald-900">
                  Đồng bộ báo cáo quá khứ thành công!
                </h4>
                <p className="mt-0.5 text-xs text-emerald-800">
                  Đã nhập mới <b>{commitResult.importedCount}</b> dòng
                  {commitResult.overwrittenCount > 0 ? `, ghi đè ${commitResult.overwrittenCount} dòng` : ''}
                  {commitResult.skippedConflictCount > 0 ? `, bỏ qua ${commitResult.skippedConflictCount} dòng trùng realtime` : ''}
                  {commitResult.skippedErrorCount > 0 ? `, bỏ qua ${commitResult.skippedErrorCount} dòng lỗi` : ''}.
                  {' '}Tổng cộng <b>{commitResult.syncedDates?.length || 0}</b> ngày đã được cập nhật vào BC tổng tự động
                  {commitResult.sheetSync ? ` và Google Sheet "${commitResult.sheetSync.sheetTitle}".` : '.'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {commitResult.latestDate && typeof onSyncedAndView === 'function' && (
                <button
                  type="button"
                  onClick={() => onSyncedAndView(commitResult.latestDate)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-800"
                >
                  <Eye className="h-3.5 w-3.5" />
                  Xem báo cáo đã đồng bộ
                </button>
              )}
              {(commitResult.sheetSync?.sheetUrl || linkedSheetUrl) && (
                <a
                  href={commitResult.sheetSync?.sheetUrl || linkedSheetUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400 bg-white px-3.5 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-50"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Mở Google Sheet
                </a>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Bảng kiểm tra & xem trước dữ liệu trước khi đồng bộ */}
      {preview && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                Kiểm tra file: <span className="text-blue-700">{preview.fileName}</span>
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Kiểm tra kỹ các dòng cảnh báo/lỗi bên dưới trước khi bấm <b>Đồng bộ báo cáo</b>.
              </p>
            </div>

            <label className="inline-flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={overwriteExisting}
                onChange={e => setOverwriteExisting(e.target.checked)}
                className="rounded border-amber-400 text-amber-600"
              />
              Ghi đè nếu trùng báo cáo đã có (mặc định: bỏ qua để giữ realtime)
            </label>
          </div>

          {/* Thống kê trạng thái + bộ lọc */}
          <div className="flex flex-wrap gap-2">
            {[
              { id: 'ALL', label: `Tất cả (${preview.summary.totalRows})`, cls: 'bg-slate-100 text-slate-700' },
              { id: 'VALID', label: `✅ Hợp lệ (${preview.summary.validCount})`, cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
              { id: 'WARNING', label: `⚠️ Cảnh báo (${preview.summary.warningCount})`, cls: 'bg-amber-50 text-amber-800 border-amber-200' },
              { id: 'CONFLICT', label: `🔁 Trùng đã có (${preview.summary.conflictCount})`, cls: 'bg-sky-50 text-sky-800 border-sky-200' },
              { id: 'ERROR', label: `⛔ Lỗi chặn (${preview.summary.errorCount})`, cls: 'bg-rose-50 text-rose-700 border-rose-200' }
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterStatus(tab.id)}
                className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                  filterStatus === tab.id ? 'ring-2 ring-blue-500 ' + tab.cls : tab.cls + ' opacity-80 hover:opacity-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {preview.summary.errorCount > 0 && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                Có <b>{preview.summary.errorCount}</b> dòng bị lỗi (màu đỏ). Các dòng lỗi sẽ <b>không được nhập</b> — bạn có thể sửa lại file Excel rồi tải lên lại, hoặc đồng bộ trước {syncableRows.length} dòng hợp lệ.
              </span>
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2.5">Dòng</th>
                  <th className="px-3 py-2.5">Trạng thái</th>
                  <th className="px-3 py-2.5">Ngày</th>
                  <th className="px-3 py-2.5">Nhân viên</th>
                  <th className="px-3 py-2.5 text-right">Tổng đón</th>
                  <th className="px-3 py-2.5 text-right">Tổng DS</th>
                  <th className="px-3 py-2.5">Chi tiết kiểm tra / Cảnh báo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleRows.map((row) => (
                  <tr
                    key={`${row.rowNumber}-${row.telegramId}-${row.reportDate}`}
                    className={
                      row.status === 'ERROR'
                        ? 'bg-rose-50/50'
                        : row.status === 'CONFLICT'
                          ? 'bg-sky-50/40'
                          : row.status === 'WARNING'
                            ? 'bg-amber-50/40'
                            : 'hover:bg-slate-50/60'
                    }
                  >
                    <td className="px-3 py-2 font-mono text-slate-500">#{row.rowNumber}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {row.status === 'ERROR' && (
                        <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">⛔ Lỗi</span>
                      )}
                      {row.status === 'CONFLICT' && (
                        <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-700">
                          {overwriteExisting ? '🔁 Sẽ ghi đè' : '⏭️ Bỏ qua trùng'}
                        </span>
                      )}
                      {row.status === 'WARNING' && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">⚠️ Cảnh báo</span>
                      )}
                      {row.status === 'VALID' && (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">✅ Hợp lệ</span>
                      )}
                    </td>
                    <td className="px-3 py-2 font-semibold text-slate-800 whitespace-nowrap">{formatDateVN(row.reportDate)}</td>
                    <td className="px-3 py-2">
                      <p className="font-bold text-slate-800">{row.staffName || '—'}</p>
                      <p className="text-[10px] text-slate-400">
                        {row.matchedTelegram ? `Khớp Telegram (${row.telegramId})` : 'Chưa khớp Telegram'}
                      </p>
                    </td>
                    <td className="px-3 py-2 text-right font-semibold text-slate-700">
                      {Number(row.computedValues?.tong_don || 0).toLocaleString('vi-VN')}
                    </td>
                    <td className="px-3 py-2 text-right font-bold text-indigo-900">
                      {formatMoney(row.computedValues?.tong_ds || 0)}
                    </td>
                    <td className="px-3 py-2 space-y-0.5">
                      {(row.errors || []).map((err, i) => (
                        <p key={`e-${i}`} className="text-rose-700 font-semibold">• {err}</p>
                      ))}
                      {(row.warnings || []).map((w, i) => (
                        <p key={`w-${i}`} className="text-amber-800">• {w}</p>
                      ))}
                      {row.errors.length === 0 && row.warnings.length === 0 && (
                        <span className="text-emerald-700">Đạt chuẩn, sẵn sàng đồng bộ</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
