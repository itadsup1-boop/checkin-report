/**
 * Tạo ảnh PNG sắc nét (2x Retina) cho Báo cáo Toàn Team & Báo cáo Cá Nhân Telesale
 * gửi trực tiếp vào nhóm Telegram (không chứa cảnh báo/thưởng rườm rà).
 */

import fs from 'node:fs';
import puppeteer from 'puppeteer';

function resolveChromeExecutablePath() {
    const candidates = [
        process.env.PUPPETEER_EXECUTABLE_PATH,
        process.env.CHROME_PATH,
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        '/usr/bin/chromium-browser',
        '/usr/bin/chromium',
        '/usr/bin/google-chrome'
    ].filter(Boolean);
    return candidates.find(p => fs.existsSync(p)) || undefined;
}

function esc(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function fmtVnd(val) {
    return `${Math.round(Number(val) || 0).toLocaleString('vi-VN')}đ`;
}

function fmtShortMoney(val) {
    const n = Math.round(Number(val) || 0);
    if (n >= 1_000_000) {
        return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}tr`;
    }
    if (n >= 1_000) {
        return `${Math.round(n / 1_000)}k`;
    }
    return `${n}đ`;
}

async function renderHtmlToPngBuffer(html, width = 860) {
    const executablePath = resolveChromeExecutablePath();
    const browser = await puppeteer.launch({
        headless: true,
        ...(executablePath ? { executablePath } : {}),
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
    });
    try {
        const page = await browser.newPage();
        await page.setViewport({ width, height: 600, deviceScaleFactor: 2 });
        await page.setContent(html, { waitUntil: 'load' });
        const root = await page.$('#report-root');
        const buffer = await (root || page).screenshot({ type: 'png' });
        return Buffer.from(buffer);
    } finally {
        await browser.close().catch(() => {});
    }
}

const BASE_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Roboto, Arial, sans-serif;
    background: #eef2f7;
    color: #0f172a;
    padding: 16px;
  }
  #report-root {
    background: #ffffff;
    border-radius: 18px;
    border: 1px solid #dbe4f0;
    overflow: hidden;
    box-shadow: 0 12px 30px rgba(15, 23, 42, 0.08);
  }
  .header {
    background: linear-gradient(135deg, #1e3a8a 0%, #2563eb 60%, #0284c7 100%);
    color: #ffffff;
    padding: 18px 22px;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .header-title { font-size: 20px; font-weight: 800; letter-spacing: 0.2px; }
  .header-sub { font-size: 12.5px; opacity: 0.88; margin-top: 3px; font-weight: 500; }
  .date-pill {
    background: rgba(255,255,255,0.18);
    border: 1px solid rgba(255,255,255,0.3);
    padding: 6px 14px;
    border-radius: 999px;
    font-size: 13px;
    font-weight: 700;
  }
  .content { padding: 18px 20px 20px; display: flex; flex-direction: column; gap: 16px; }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 10px;
  }
  .kpi-card {
    border-radius: 12px;
    padding: 11px 13px;
    border: 1px solid #e2e8f0;
    background: #f8fafc;
  }
  .kpi-card.blue { background: #eff6ff; border-color: #bfdbfe; }
  .kpi-card.emerald { background: #ecfdf5; border-color: #a7f3d0; }
  .kpi-card.indigo { background: #eef2ff; border-color: #c7d2fe; }
  .kpi-label { font-size: 11px; font-weight: 700; color: #64748b; text-transform: uppercase; letter-spacing: 0.4px; }
  .kpi-val { font-size: 20px; font-weight: 800; color: #0f172a; margin-top: 4px; }
  .kpi-card.blue .kpi-val { color: #1d4ed8; }
  .kpi-card.emerald .kpi-val { color: #047857; }
  .kpi-card.indigo .kpi-val { color: #3730a3; }
  .kpi-sub { font-size: 11px; color: #64748b; margin-top: 2px; font-weight: 600; }
  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 8px;
  }
  .section-title {
    font-size: 14px;
    font-weight: 800;
    color: #1e293b;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .section-badge {
    font-size: 11px;
    font-weight: 700;
    padding: 3px 10px;
    border-radius: 999px;
    background: #eff6ff;
    color: #1d4ed8;
    border: 1px solid #bfdbfe;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
    border: 1px solid #e2e8f0;
    border-radius: 12px;
    overflow: hidden;
  }
  thead th {
    background: #f1f5f9;
    color: #475569;
    font-size: 11.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.3px;
    padding: 9px 10px;
    border-bottom: 1px solid #cbd5e1;
    text-align: right;
  }
  thead th:first-child { text-align: left; }
  thead th.center { text-align: center; }
  tbody td {
    padding: 8.5px 10px;
    border-bottom: 1px solid #eef2f6;
    text-align: right;
    font-weight: 600;
    color: #1e293b;
  }
  tbody tr:nth-child(even) { background: #fafcff; }
  tbody td:first-child { text-align: left; font-weight: 700; color: #0f172a; }
  tbody td.muted { color: #64748b; font-weight: 500; font-size: 12px; }
  tbody td.pct { color: #1d4ed8; font-weight: 800; }
  tbody td.ds { color: #047857; font-weight: 800; }
  tbody td.cl { text-align: left; font-size: 12px; color: #475569; font-weight: 500; max-width: 170px; }
  tfoot td {
    background: #eff6ff;
    color: #1e3a8a;
    font-weight: 800;
    padding: 10px 10px;
    border-top: 2px solid #93c5fd;
    text-align: right;
    font-size: 13.5px;
  }
  tfoot td:first-child { text-align: left; }
  .footer-note {
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    color: #94a3b8;
    font-weight: 600;
    padding-top: 2px;
  }
`;

export async function renderTeamTelesaleReportImage({
    dateStr,
    monthLabel = '',
    todayRows = [],
    todayTotals = {},
    todayTeamRate = 0,
    monthRows = [],
    monthTotals = {},
    monthTeamRate = 0
}) {
    const pct = (part, total) => (Number(total) > 0 ? Number(((Number(part) / Number(total)) * 100).toFixed(1)) : 0);

    const todayRateMoi = pct(todayTotals.toiMoi || 0, todayTotals.soNhan || 0);
    const todayRateCu = pct(todayTotals.toiCu || 0, todayTotals.soNhan || 0);
    const monthRateMoi = pct(monthTotals.toiMoi || 0, monthTotals.soNhan || 0);
    const monthRateCu = pct(monthTotals.toiCu || 0, monthTotals.soNhan || 0);

    const todayTrs = todayRows.map((r, i) => `
      <tr>
        <td>${i + 1}. ${esc(r.name)}</td>
        <td>${r.soNhan}</td>
        <td>${r.toiMoi}</td>
        <td>${r.toiCu}</td>
        <td style="font-weight:800;">${r.tongToi}</td>
        <td class="pct">${pct(r.toiMoi, r.soNhan)}%</td>
        <td class="pct">${pct(r.toiCu, r.soNhan)}%</td>
        <td class="pct">${r.tyLeToi}%</td>
        <td>${r.lichHen || 0}</td>
        <td>${r.lichMai || 0}</td>
        <td>${r.tongBong || 0}</td>
        <td class="ds">${fmtVnd(r.tongDs)}</td>
      </tr>
    `).join('');

    const monthTrs = monthRows.map((r, i) => `
      <tr>
        <td>${i + 1}. ${esc(r.name)}</td>
        <td>${r.soNhan}</td>
        <td>${r.toiMoi}</td>
        <td>${r.toiCu}</td>
        <td style="font-weight:800;">${r.tongToi}</td>
        <td class="pct">${pct(r.toiMoi, r.soNhan)}%</td>
        <td class="pct">${pct(r.toiCu, r.soNhan)}%</td>
        <td class="pct">${r.tyLeToi}%</td>
        <td>${r.lichHen || 0}</td>
        <td>${r.tongBong || 0}</td>
        <td class="ds">${fmtVnd(r.tongDs)}</td>
      </tr>
    `).join('');

    const html = `<!DOCTYPE html>
<html lang="vi">
<head><meta charset="UTF-8"><style>${BASE_CSS}
  table { font-size: 12.5px; }
  thead th, tbody td, tfoot td { padding: 8px 8px; }
</style></head>
<body>
  <div id="report-root">
    <div class="header">
      <div>
        <div class="header-title">BÁO CÁO TỔNG TEAM TELESALE</div>
        <div class="header-sub">Toàn team hôm nay &amp; Cộng dồn ${esc(monthLabel || 'tháng')} · ADSUP Agency</div>
      </div>
      <div class="date-pill">📅 ${esc(dateStr)}</div>
    </div>

    <div class="content">
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Nhận hôm nay</div>
          <div class="kpi-val">${todayTotals.soNhan || 0}</div>
          <div class="kpi-sub">Tỉ lệ: ${todayTeamRate}% (M: ${todayRateMoi}% · C: ${todayRateCu}%)</div>
        </div>
        <div class="kpi-card emerald">
          <div class="kpi-label">DS hôm nay</div>
          <div class="kpi-val">${fmtShortMoney(todayTotals.tongDs || 0)}</div>
          <div class="kpi-sub">${fmtVnd(todayTotals.tongDs || 0)}</div>
        </div>
        <div class="kpi-card blue">
          <div class="kpi-label">Nhận ${esc(monthLabel || 'tháng')}</div>
          <div class="kpi-val">${monthTotals.soNhan || 0}</div>
          <div class="kpi-sub">Tỉ lệ: ${monthTeamRate}% (M: ${monthRateMoi}% · C: ${monthRateCu}%)</div>
        </div>
        <div class="kpi-card indigo">
          <div class="kpi-label">DS ${esc(monthLabel || 'tháng')}</div>
          <div class="kpi-val">${fmtShortMoney(monthTotals.tongDs || 0)}</div>
          <div class="kpi-sub">${fmtVnd(monthTotals.tongDs || 0)}</div>
        </div>
      </div>

      <div>
        <div class="section-head">
          <div class="section-title">1. TOÀN TEAM HÔM NAY (${esc(dateStr)})</div>
          <div class="section-badge">${todayRows.length} nhân sự</div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Nhân sự</th>
              <th>Nhận</th>
              <th>Tới M</th>
              <th>Tới C</th>
              <th>Tổng tới</th>
              <th>TL Mới</th>
              <th>TL Cũ</th>
              <th>TL Tổng</th>
              <th>Hẹn nay</th>
              <th>Hẹn mai</th>
              <th>Bong</th>
              <th>Tổng DS</th>
            </tr>
          </thead>
          <tbody>${todayTrs || '<tr><td colspan="12" style="text-align:center;color:#94a3b8;">Chưa có dữ liệu hôm nay</td></tr>'}</tbody>
          <tfoot>
            <tr>
              <td>TỔNG NGÀY</td>
              <td>${todayTotals.soNhan || 0}</td>
              <td>${todayTotals.toiMoi || 0}</td>
              <td>${todayTotals.toiCu || 0}</td>
              <td>${todayTotals.tongToi || 0}</td>
              <td>${todayRateMoi}%</td>
              <td>${todayRateCu}%</td>
              <td>${todayTeamRate}%</td>
              <td>${todayTotals.lichHen || 0}</td>
              <td>${todayTotals.lichMai || 0}</td>
              <td>${todayTotals.tongBong || 0}</td>
              <td>${fmtVnd(todayTotals.tongDs || 0)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div>
        <div class="section-head">
          <div class="section-title">2. TOÀN TEAM CẢ THÁNG (${esc(monthLabel)})</div>
          <div class="section-badge">${monthRows.length} nhân sự</div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Nhân sự</th>
              <th>Nhận</th>
              <th>Tới M</th>
              <th>Tới C</th>
              <th>Tổng tới</th>
              <th>TL Mới</th>
              <th>TL Cũ</th>
              <th>TL Tổng</th>
              <th>Lịch hẹn</th>
              <th>Bong</th>
              <th>Tổng DS tháng</th>
            </tr>
          </thead>
          <tbody>${monthTrs || '<tr><td colspan="11" style="text-align:center;color:#94a3b8;">Chưa có dữ liệu tháng này</td></tr>'}</tbody>
          <tfoot>
            <tr>
              <td>TỔNG THÁNG</td>
              <td>${monthTotals.soNhan || 0}</td>
              <td>${monthTotals.toiMoi || 0}</td>
              <td>${monthTotals.toiCu || 0}</td>
              <td>${monthTotals.tongToi || 0}</td>
              <td>${monthRateMoi}%</td>
              <td>${monthRateCu}%</td>
              <td>${monthTeamRate}%</td>
              <td>${monthTotals.lichHen || 0}</td>
              <td>${monthTotals.tongBong || 0}</td>
              <td>${fmtVnd(monthTotals.tongDs || 0)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div class="footer-note">
        <span>ADSUP KPI System</span>
        <span>Tổng hợp cộng dồn từ báo cáo cá nhân</span>
      </div>
    </div>
  </div>
</body>
</html>`;

    return renderHtmlToPngBuffer(html, 1080);
}

export async function renderPersonalTelesaleReportImage({
    displayName,
    dateStr,
    monthLabel = '',
    hasToday = false,
    today = {},
    month = {},
    reportDays = 0
}) {
    const pct = (part, total) => (Number(total) > 0 ? Number(((Number(part) / Number(total)) * 100).toFixed(1)) : 0);

    const dNhan = Number(today.soNhan || 0);
    const dTM = Number(today.toiMoi || 0);
    const dTC = Number(today.toiCu || 0);
    const dToi = Number(today.tongToi || 0) || (dTM + dTC);
    const dRateMoi = pct(dTM, dNhan);
    const dRateCu = pct(dTC, dNhan);
    const dRate = pct(dToi, dNhan);

    const mNhan = Number(month.soNhan || 0);
    const mTM = Number(month.toiMoi || 0);
    const mTC = Number(month.toiCu || 0);
    const mToi = Number(month.tongToi || 0) || (mTM + mTC);
    const mRateMoi = pct(mTM, mNhan);
    const mRateCu = pct(mTC, mNhan);
    const mRate = pct(mToi, mNhan);

    const html = `<!DOCTYPE html>
<html lang="vi">
<head><meta charset="UTF-8"><style>${BASE_CSS}
  .kpi-grid { grid-template-columns: repeat(2, 1fr); }
</style></head>
<body>
  <div id="report-root">
    <div class="header">
      <div>
        <div class="header-title">BÁO CÁO CÁ NHÂN &amp; CỘNG DỒN ${esc(monthLabel || 'THÁNG')}</div>
        <div class="header-sub">${esc(displayName)} · ${reportDays} ngày báo cáo trong ${esc(monthLabel)}</div>
      </div>
      <div class="date-pill">📅 ${esc(dateStr)}</div>
    </div>

    <div class="content">
      <div class="kpi-grid">
        <div class="kpi-card emerald">
          <div class="kpi-label">Doanh số hôm nay</div>
          <div class="kpi-val">${hasToday ? fmtVnd(today.tongDs || 0) : 'Chưa nộp'}</div>
          <div class="kpi-sub">${hasToday ? `Nhận ${dNhan} · Tới ${dToi} (${dRate}%)` : 'Chưa có báo cáo ngày này'}</div>
        </div>
        <div class="kpi-card indigo">
          <div class="kpi-label">Cộng dồn ${esc(monthLabel)}</div>
          <div class="kpi-val">${fmtVnd(month.tongDs || 0)}</div>
          <div class="kpi-sub">Nhận ${mNhan} · Tới ${mToi} (${mRate}%)</div>
        </div>
      </div>

      <table>
        <thead>
          <tr>
            <th>Chỉ số</th>
            <th>Hôm nay (${esc(dateStr)})</th>
            <th>Cộng dồn ${esc(monthLabel)}</th>
          </tr>
        </thead>
        <tbody>
          <tr><td>Số mới nhận</td><td>${hasToday ? dNhan : '—'}</td><td>${mNhan}</td></tr>
          <tr><td>Tới mới</td><td>${hasToday ? dTM : '—'}</td><td>${mTM}</td></tr>
          <tr><td>Tới cũ</td><td>${hasToday ? dTC : '—'}</td><td>${mTC}</td></tr>
          <tr><td style="font-weight:800;">Tổng tới</td><td style="font-weight:800;">${hasToday ? dToi : '—'}</td><td style="font-weight:800;">${mToi}</td></tr>
          <tr><td>Tỉ lệ tới mới</td><td class="pct">${hasToday ? `${dRateMoi}%` : '—'}</td><td class="pct">${mRateMoi}%</td></tr>
          <tr><td>Tỉ lệ tới cũ</td><td class="pct">${hasToday ? `${dRateCu}%` : '—'}</td><td class="pct">${mRateCu}%</td></tr>
          <tr><td>Tỉ lệ tới tổng</td><td class="pct">${hasToday ? `${dRate}%` : '—'}</td><td class="pct">${mRate}%</td></tr>
          <tr><td>Lịch hẹn</td><td>${hasToday ? (today.lichHen || 0) : '—'}</td><td>${month.lichHen || 0}</td></tr>
          <tr><td>Lịch hẹn ngày mai</td><td>${hasToday ? (today.lichMai || 0) : '—'}</td><td>${month.lichMai || 0}</td></tr>
          <tr><td>Tổng lịch bong</td><td>${hasToday ? (today.tongBong || 0) : '—'}</td><td>${month.tongBong || 0}</td></tr>
        </tbody>
        <tfoot>
          <tr>
            <td>TỔNG DOANH SỐ</td>
            <td>${hasToday ? fmtVnd(today.tongDs || 0) : '—'}</td>
            <td>${fmtVnd(month.tongDs || 0)}</td>
          </tr>
        </tfoot>
      </table>

      <div class="footer-note">
        <span>ADSUP KPI System</span>
        <span>${esc(displayName)}</span>
      </div>
    </div>
  </div>
</body>
</html>`;

    return renderHtmlToPngBuffer(html, 680);
}

/**
 * Ảnh tổng hợp 1 chạm cho nút "📊 Thống Kê BC Tổng":
 * Hiển thị ĐỒNG THỜI Báo cáo Cá Nhân (cộng dồn tháng của nick vừa bấm)
 * và Báo cáo Toàn Bộ Team (cộng dồn tháng theo từng nhân sự + TỔNG THÁNG).
 */
export async function renderCombinedTelesaleStatsImage({
    displayName,
    dateStr,
    monthLabel = '',
    personalToday = null,
    personalRow = null,
    todayRows = [],
    todayTotals = {},
    todayTeamRate = 0,
    monthRows = [],
    monthTotals = {},
    monthTeamRate = 0
}) {
    const pct = (toi, nhan) => (nhan > 0 ? Number(((toi / nhan) * 100).toFixed(1)) : 0);

    // Cá nhân hôm nay
    const ptNhan = Number(personalToday?.soNhan || 0);
    const ptTM = Number(personalToday?.toiMoi || 0);
    const ptTC = Number(personalToday?.toiCu || 0);
    const ptToi = Number(personalToday?.tongToi || 0) || (ptTM + ptTC);
    const ptLich = Number(personalToday?.lichHen || 0);
    const ptMai = Number(personalToday?.lichMai || 0);
    const ptBong = Number(personalToday?.tongBong || 0);
    const ptDs = Number(personalToday?.tongDs || 0);
    const ptRate = pct(ptToi, ptNhan);

    // Cá nhân cộng dồn tháng
    const pNhan = Number(personalRow?.so_nhan || 0);
    const pTM = Number(personalRow?.toi_moi || 0);
    const pTC = Number(personalRow?.toi_cu || 0);
    const pToi = Number(personalRow?.tong_toi || 0) || (pTM + pTC);
    const pLich = Number(personalRow?.lich_hen || 0);
    const pMai = Number(personalRow?.lich_ngay_mai || 0);
    const pBong = Number(personalRow?.tong_bong || 0);
    const pDs = Number(personalRow?.tong_ds || 0) || (Number(personalRow?.ds_moi || 0) + Number(personalRow?.ds_cu || 0));
    const pRate = pct(pToi, pNhan);
    const pDays = Number(personalRow?.report_days || 0);

    const personalNameKey = String(personalRow?.full_name || personalToday?.name || displayName || '').trim().toLowerCase();

    const todayTrs = todayRows.map((r, i) => {
        const isMe = String(r.name || '').trim().toLowerCase() === personalNameKey;
        const rowStyle = isMe ? 'background:#dbeafe !important;' : '';
        return `
      <tr style="${rowStyle}">
        <td>${i + 1}. ${esc(r.name)}${isMe ? ' <span style="font-size:10px;background:#2563eb;color:#fff;padding:1px 6px;border-radius:999px;margin-left:4px;">Bạn</span>' : ''}</td>
        <td>${r.soNhan}</td>
        <td>${r.toiMoi}</td>
        <td>${r.toiCu}</td>
        <td>${r.lichHen || 0}</td>
        <td>${r.lichMai || 0}</td>
        <td>${r.tongBong || 0}</td>
        <td class="pct">${r.tyLeToi}%</td>
        <td class="ds">${fmtVnd(r.tongDs)}</td>
      </tr>
    `;
    }).join('');

    const teamTrs = monthRows.map((r, i) => {
        const isMe = String(r.name || '').trim().toLowerCase() === personalNameKey;
        const rowStyle = isMe ? 'background:#dbeafe !important;' : '';
        return `
      <tr style="${rowStyle}">
        <td>${i + 1}. ${esc(r.name)}${isMe ? ' <span style="font-size:10px;background:#2563eb;color:#fff;padding:1px 6px;border-radius:999px;margin-left:4px;">Bạn</span>' : ''}</td>
        <td>${r.soNhan}</td>
        <td>${r.toiMoi}</td>
        <td>${r.toiCu}</td>
        <td>${r.lichHen || 0}</td>
        <td>${r.tongBong || 0}</td>
        <td class="pct">${r.tyLeToi}%</td>
        <td class="ds">${fmtVnd(r.tongDs)}</td>
      </tr>
    `;
    }).join('');

    const html = `<!DOCTYPE html>
<html lang="vi">
<head><meta charset="UTF-8"><style>${BASE_CSS}
  .personal-box {
    border: 1.5px solid #93c5fd;
    background: linear-gradient(180deg, #eff6ff 0%, #ffffff 100%);
    border-radius: 14px;
    padding: 14px 16px;
  }
</style></head>
<body>
  <div id="report-root">
    <div class="header">
      <div>
        <div class="header-title">THỐNG KÊ BÁO CÁO TỔNG — ${esc(monthLabel || 'THÁNG')}</div>
        <div class="header-sub">Cá nhân &amp; Toàn bộ Team (Hôm nay + Cộng dồn tháng) · ADSUP Agency</div>
      </div>
      <div class="date-pill">📅 ${esc(dateStr)}</div>
    </div>

    <div class="content">
      <!-- KHỐI 1: BÁO CÁO CÁ NHÂN (HÔM NAY & CỘNG DỒN THÁNG) -->
      <div class="personal-box">
        <div class="section-head">
          <div class="section-title">1. BÁO CÁO CÁ NHÂN — ${esc(personalRow?.full_name || displayName)}</div>
          <div class="section-badge">${pDays} ngày báo cáo trong ${esc(monthLabel)}</div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Kỳ</th>
              <th>Số nhận</th>
              <th>Tới mới</th>
              <th>Tới cũ</th>
              <th>Hẹn nay</th>
              <th>Hẹn mai</th>
              <th>Bong</th>
              <th>Tỉ lệ</th>
              <th>Tổng DS</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Hôm nay</td>
              <td>${personalToday ? ptNhan : '—'}</td>
              <td>${personalToday ? ptTM : '—'}</td>
              <td>${personalToday ? ptTC : '—'}</td>
              <td>${personalToday ? ptLich : '—'}</td>
              <td>${personalToday ? ptMai : '—'}</td>
              <td>${personalToday ? ptBong : '—'}</td>
              <td class="pct">${personalToday ? `${ptRate}%` : '—'}</td>
              <td class="ds">${personalToday ? fmtVnd(ptDs) : 'Chưa nộp'}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <td>Lũy kế ${esc(monthLabel)}</td>
              <td>${pNhan}</td>
              <td>${pTM}</td>
              <td>${pTC}</td>
              <td>${pLich}</td>
              <td>${pMai}</td>
              <td>${pBong}</td>
              <td>${pRate}%</td>
              <td>${fmtVnd(pDs)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <!-- KHỐI 2: BÁO CÁO TOÀN TEAM HÔM NAY -->
      <div>
        <div class="section-head">
          <div class="section-title">2. BÁO CÁO TOÀN TEAM HÔM NAY (${esc(dateStr)})</div>
          <div class="section-badge">${todayRows.length} nhân sự</div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Nhân sự</th>
              <th>Số nhận</th>
              <th>Tới mới</th>
              <th>Tới cũ</th>
              <th>Hẹn nay</th>
              <th>Hẹn mai</th>
              <th>Bong</th>
              <th>Tỉ lệ</th>
              <th>Tổng DS</th>
            </tr>
          </thead>
          <tbody>${todayTrs || '<tr><td colspan="9" style="text-align:center;color:#94a3b8;">Chưa có dữ liệu hôm nay</td></tr>'}</tbody>
          <tfoot>
            <tr>
              <td>TỔNG NGÀY</td>
              <td>${todayTotals.soNhan || 0}</td>
              <td>${todayTotals.toiMoi || 0}</td>
              <td>${todayTotals.toiCu || 0}</td>
              <td>${todayTotals.lichHen || 0}</td>
              <td>${todayTotals.lichMai || 0}</td>
              <td>${todayTotals.tongBong || 0}</td>
              <td>${todayTeamRate}%</td>
              <td>${fmtVnd(todayTotals.tongDs || 0)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <!-- KHỐI 3: BÁO CÁO TOÀN TEAM CỘNG DỒN THÁNG -->
      <div>
        <div class="section-head">
          <div class="section-title">3. BÁO CÁO TOÀN TEAM CỘNG DỒN ${esc(monthLabel)}</div>
          <div class="section-badge">${monthRows.length} nhân sự</div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Nhân sự</th>
              <th>Số nhận</th>
              <th>Tới mới</th>
              <th>Tới cũ</th>
              <th>Lịch hẹn</th>
              <th>Bong</th>
              <th>Tỉ lệ</th>
              <th>Tổng DS tháng</th>
            </tr>
          </thead>
          <tbody>${teamTrs || '<tr><td colspan="8" style="text-align:center;color:#94a3b8;">Chưa có dữ liệu tháng này</td></tr>'}</tbody>
          <tfoot>
            <tr>
              <td>TỔNG TEAM ${esc(monthLabel)}</td>
              <td>${monthTotals.soNhan || 0}</td>
              <td>${monthTotals.toiMoi || 0}</td>
              <td>${monthTotals.toiCu || 0}</td>
              <td>${monthTotals.lichHen || 0}</td>
              <td>${monthTotals.tongBong || 0}</td>
              <td>${monthTeamRate}%</td>
              <td>${fmtVnd(monthTotals.tongDs || 0)}</td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div class="footer-note">
        <span>ADSUP KPI System</span>
        <span>Tổng team = Cộng gộp toàn bộ báo cáo cá nhân trong ${esc(monthLabel)}</span>
      </div>
    </div>
  </div>
</body>
</html>`;

    return renderHtmlToPngBuffer(html, 940);
}
