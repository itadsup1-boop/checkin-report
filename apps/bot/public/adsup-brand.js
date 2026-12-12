(function initAdsupBrand() {
  if (document.getElementById('adsup-brand-bar')) return;
  const bar = document.createElement('div');
  bar.id = 'adsup-brand-bar';
  bar.style.cssText = [
    'display:flex',
    'align-items:center',
    'gap:10px',
    'padding:8px 14px',
    'background:linear-gradient(90deg,#0f172a 0%,#1e3a8a 100%)',
    'color:#fff',
    'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif',
    'border-bottom:1px solid rgba(255,255,255,0.12)',
    'position:sticky',
    'top:0',
    'z-index:999'
  ].join(';');

  const img = document.createElement('img');
  img.src = '/logo-adsup.jpg';
  img.alt = 'ADSUP Agency';
  img.style.cssText = 'width:30px;height:30px;border-radius:8px;object-fit:cover;flex-shrink:0;box-shadow:0 2px 6px rgba(0,0,0,0.25);';

  const textWrap = document.createElement('div');
  textWrap.style.cssText = 'min-width:0;line-height:1.2;';

  const title = document.createElement('div');
  title.textContent = 'ADSUP Agency';
  title.style.cssText = 'font-size:13px;font-weight:700;letter-spacing:0.2px;';

  const sub = document.createElement('div');
  sub.textContent = 'KPI Master · Mini App';
  sub.style.cssText = 'font-size:10px;color:rgba(219,234,254,0.85);';

  textWrap.appendChild(title);
  textWrap.appendChild(sub);
  bar.appendChild(img);
  bar.appendChild(textWrap);

  const mount = () => {
    if (document.body && !document.getElementById('adsup-brand-bar')) {
      document.body.insertBefore(bar, document.body.firstChild);
    }
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  } else {
    mount();
  }
})();
