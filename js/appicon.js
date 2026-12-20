/* App icon per specialty, or the clinic's own logo. The icon is fixed when the app is installed on the phone. */
const BASE = new URL('./', location.href).href.replace(/[?#].*$/, '');
const SPEC = { dental: 'dental', derma: 'derma', general: 'general' };
const KEY = 'clinicos_icon';

function setLink(rel, href, extra = {}) {
  let el = document.querySelector(`link[rel="${rel}"]`);
  if (!el) { el = document.createElement('link'); el.rel = rel; document.head.append(el); }
  el.href = href; Object.entries(extra).forEach(([k, v]) => el.setAttribute(k, v));
}

function apply(cfg) {
  const spec = SPEC[cfg.code] || 'dental';
  const i512 = cfg.logo512 || BASE + `assets/icons/${spec}-512.png`;
  const i192 = cfg.logo192 || BASE + `assets/icons/${spec}-192.png`;
  const i180 = cfg.logo180 || BASE + `assets/icons/${spec}-180.png`;
  const manifest = {
    name: (cfg.name || 'ClinicOS') + ' — ClinicOS', short_name: (cfg.name || 'ClinicOS').slice(0, 14),
    start_url: BASE, scope: BASE, id: BASE, display: 'standalone', dir: 'rtl', lang: 'ar',
    background_color: '#f4f6f8', theme_color: cfg.color || '#0f766e',
    icons: [{ src: i192, sizes: '192x192', type: 'image/png', purpose: 'any' }, { src: i512, sizes: '512x512', type: 'image/png', purpose: 'any' },
      ...(cfg.logo512 ? [] : [{ src: i512, sizes: '512x512', type: 'image/png', purpose: 'maskable' }])],
  };
  setLink('manifest', 'data:application/manifest+json;charset=utf-8,' + encodeURIComponent(JSON.stringify(manifest)));
  setLink('apple-touch-icon', i180);
  setLink('icon', i192, { type: 'image/png' });
  const t = document.querySelector('meta[name="apple-mobile-web-app-title"]') || Object.assign(document.createElement('meta'), { name: 'apple-mobile-web-app-title' });
  t.content = manifest.short_name; document.head.append(t);
}

// logo (data URL) -> square PNG on white, logo inside the safe area
function squareIcon(src, size) {
  return new Promise((res) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = size;
      const x = c.getContext('2d'); x.fillStyle = '#ffffff'; x.fillRect(0, 0, size, size);
      const box = size * 0.72, r = Math.min(box / img.width, box / img.height);
      const w = img.width * r, hh = img.height * r;
      x.drawImage(img, (size - w) / 2, (size - hh) / 2, w, hh);
      res(c.toDataURL('image/png'));
    };
    img.onerror = () => res(null);
    img.src = src;
  });
}

export function applySavedIcon() {
  try { const s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s) apply(s); } catch { /* ignore */ }
}

export async function updateAppIcon(clinic, logoData, displayName) {
  if (!clinic) return;
  const cfg = { code: clinic.product?.code || 'dental', color: clinic.product?.color || null, name: displayName || clinic.clinic_name };
  if (logoData) {
    const [a, b, c] = await Promise.all([squareIcon(logoData, 512), squareIcon(logoData, 192), squareIcon(logoData, 180)]);
    if (a && b && c) Object.assign(cfg, { logo512: a, logo192: b, logo180: c });
  }
  try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch { /* storage full: still apply */ }
  apply(cfg);
}
