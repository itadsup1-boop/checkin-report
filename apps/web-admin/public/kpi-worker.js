// Chỉ xử lý điều hướng trang quản trị. Không lưu phiên đăng nhập hay dữ liệu API.
self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.mode !== 'navigate' || request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || /^\/(api|mini-app)(\/|$)/.test(url.pathname)) return;
  event.respondWith(fetch(request, { cache: 'no-store' }).catch(() => new Response(
    `<!doctype html><html lang="vi"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>ADSUP Agency</title>
    <main style="max-width:28rem;margin:20vh auto;padding:24px;font:16px system-ui;color:#172554">
      <h1>ADSUP Agency</h1><p>Chưa kết nối được máy chủ. Kiểm tra mạng rồi thử lại.</p>
      <a href="/dashboard">Thử lại</a>
    </main></html>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
  )));
});
