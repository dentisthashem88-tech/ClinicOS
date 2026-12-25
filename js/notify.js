/* Notifications: the bell in the top bar (in-app list) + Web Push on this device (phone / computer). */
import { sb, state, h, q, rpc, toast, errText } from './core.js?v=9219907-2612252111';

const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const fromB64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const ago = (t) => { const m = Math.round((Date.now() - new Date(t)) / 60000); return m < 1 ? 'دلوقتي' : m < 60 ? `من ${m} د` : m < 1440 ? `من ${Math.round(m / 60)} س` : new Date(t).toLocaleDateString('ar-EG'); };

export async function pushState() {
  if (!pushSupported()) return isIOS() && !standalone() ? 'ios-home' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

/** Must be called from a tap (iPhone requires a user gesture for the permission prompt). */
export async function enablePush() {
  if (!pushSupported()) {
    if (isIOS() && !standalone()) throw new Error('على الآيفون: افتح البرنامج من Safari ← زرار المشاركة ⬆️ ← "Add to Home Screen"، وبعدين افتحه من الأيقونة الجديدة وفعّل التنبيهات من هناك.');
    throw new Error('المتصفح ده مش بيدعم التنبيهات — جرّب Chrome أو Edge أو Safari حديث.');
  }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('التنبيهات مقفولة للموقع ده. افتح إعدادات المتصفح ← الإشعارات ← اسمح لـ ClinicOS، وبعدين حاول تاني.');
  const key = await rpc('clinicos_push_public_key');
  if (!key) throw new Error('خدمة التنبيهات لسه بتجهز — حاول بعد دقيقة.');
  const reg = await navigator.serviceWorker.register('sw.js');
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub && sub.options?.applicationServerKey) {
    const cur = new Uint8Array(sub.options.applicationServerKey), want = fromB64u(key);
    if (cur.length !== want.length || cur.some((b, i) => b !== want[i])) { await sub.unsubscribe(); sub = null; }
  }
  sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(key) });
  const j = sub.toJSON();
  await rpc('clinicos_save_push_subscription', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_ua: navigator.userAgent });
}
export async function disablePush() {
  const reg = await navigator.serviceWorker.getRegistration(); const sub = await reg?.pushManager.getSubscription();
  if (sub) { await rpc('clinicos_delete_push_subscription', { p_endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
}

/* ---------- the bell ---------- */
let timer = null, current = null;
document.addEventListener('click', () => { if (current) current.style.display = 'none'; });
export function bell() {
  const count = h('span', { class: 'bell-count', style: 'display:none' });
  const btn = h('button', { class: 'btn bell', title: 'التنبيهات', 'aria-label': 'التنبيهات' }, '🔔', count);
  const panel = h('div', { class: 'bell-panel', style: 'display:none' });
  const refresh = async () => {
    const { count: n } = await sb.from('clinicos_user_notifications').select('id', { count: 'exact', head: true }).eq('user_id', state.user.id).is('read_at', null);
    count.textContent = n > 99 ? '99+' : n || ''; count.style.display = n ? '' : 'none';
  };
  const open = async () => {
    panel.style.display = ''; panel.replaceChildren(h('div', { class: 'muted', style: 'padding:10px' }, 'جارِ التحميل…'));
    const [rows, st] = await Promise.all([q(sb.from('clinicos_user_notifications').select('*').eq('user_id', state.user.id).order('created_at', { ascending: false }).limit(30)).catch(() => []), pushState().catch(() => 'unsupported')]);
    const deviceRow = st === 'on' ? h('div', { class: 'row', style: 'gap:6px;padding:8px 10px;font-size:13px' }, '✅ التنبيهات شغالة على الجهاز ده', h('span', { class: 'spacer' }),
        h('a', { href: '#', onclick: (e) => { e.preventDefault(); disablePush().then(() => { toast('اتقفلت على الجهاز ده'); open(); }); } }, 'إيقاف'))
      : h('div', { style: 'padding:8px 10px' }, h('button', { class: 'btn primary', style: 'width:100%', onclick: (e) => { e.target.disabled = true; enablePush().then(() => { toast('✅ التنبيهات اتفعّلت على الجهاز ده'); open(); }).catch((err) => { e.target.disabled = false; toast(errText(err), true); }); } },
          '🔔 فعّل التنبيهات على الجهاز ده'),
        st === 'ios-home' ? h('p', { class: 'muted', style: 'font-size:12px;margin:6px 0 0' }, 'على الآيفون لازم الأول: Safari ← مشاركة ⬆️ ← "Add to Home Screen"، وتفتح البرنامج من الأيقونة.') : null,
        st === 'denied' ? h('p', { class: 'muted', style: 'font-size:12px;margin:6px 0 0' }, 'التنبيهات مقفولة من إعدادات المتصفح للموقع ده — افتحها من هناك.') : null);
    panel.replaceChildren(
      h('div', { class: 'row', style: 'padding:8px 10px;border-bottom:1px solid #e3e8ee' }, h('b', {}, 'التنبيهات'), h('span', { class: 'spacer' }),
        rows.some((r) => !r.read_at) ? h('a', { href: '#', onclick: (e) => { e.preventDefault(); rpc('clinicos_mark_notifications_read', { p_ids: null }).then(() => { refresh(); open(); }); } }, 'تعليم الكل كمقروء') : null),
      deviceRow,
      ...(rows.length ? rows.map((r) => h('a', { href: r.link || '#', class: 'bell-item' + (r.read_at ? '' : ' unread'), onclick: () => { panel.style.display = 'none'; if (!r.read_at) rpc('clinicos_mark_notifications_read', { p_ids: [r.id] }).then(refresh); } },
          h('div', { class: 'row' }, h('b', {}, r.title), h('span', { class: 'spacer' }), h('small', { class: 'muted' }, ago(r.created_at))), r.body ? h('div', { style: 'font-size:13px' }, r.body) : null))
        : [h('div', { class: 'muted', style: 'padding:14px;text-align:center' }, 'مفيش تنبيهات لسه')]));
  };
  btn.addEventListener('click', (e) => { e.stopPropagation(); panel.style.display === 'none' ? open() : (panel.style.display = 'none'); });
  panel.addEventListener('click', (e) => e.stopPropagation());
  current = panel;
  clearInterval(timer); refresh().catch(() => {}); timer = setInterval(() => refresh().catch(() => {}), 60000);
  window.__bellRefresh = refresh;
  return h('div', { class: 'bell-wrap' }, btn, panel);
}
