import { cashPage } from './pages/cash.js?v=97e3fb0-2701012340';
import { receptionPage } from './pages/reception.js?v=97e3fb0-2701012340';
import { followupPage } from './pages/followup.js?v=97e3fb0-2701012340';
import { offersPage } from './pages/offers.js?v=97e3fb0-2701012340';
import { feedbackButton } from './feedback.js?v=97e3fb0-2701012340';
import { applySavedIcon, updateAppIcon } from './appicon.js?v=97e3fb0-2701012340';
import { offlineBar, flush, isNetErr, setOffline, offline, clearDeviceData } from './offline.js?v=97e3fb0-2701012340';
import { sb, state, can, h, q, rpc, toast, errText, clearCache, ROLE_AR, writable, d, changePasswordModal, ensureLegal, i18nReady, lang, setLang, deviceTz, tzLabel, APP_VERSION } from './core.js?v=97e3fb0-2701012340';
import { loginPage, onboardingPage, acceptInvitationFromUrl } from './pages/auth.js?v=97e3fb0-2701012340';
import { dashboardPage } from './pages/dashboard.js?v=97e3fb0-2701012340';
import { patientsPage, patientPage } from './pages/patients.js?v=97e3fb0-2701012340';
import { appointmentsPage } from './pages/appointments.js?v=97e3fb0-2701012340';
import { billingPage, invoicePage } from './pages/billing.js?v=97e3fb0-2701012340';
import { insurancePage } from './pages/insurance.js?v=97e3fb0-2701012340';
import { labPage } from './pages/lab.js?v=97e3fb0-2701012340';
import { inventoryPage } from './pages/inventory.js?v=97e3fb0-2701012340';
import { expensesPage } from './pages/expenses.js?v=97e3fb0-2701012340';
import { pricingPage } from './pages/pricing.js?v=97e3fb0-2701012340';
import { packagesPage } from './pages/derma.js?v=97e3fb0-2701012340';
import { hrPage } from './pages/hr.js?v=97e3fb0-2701012340';
import { checkinPage } from './pages/attendance.js?v=97e3fb0-2701012340';
import { myFilePage, doctorsPage } from './pages/doctorfile.js?v=97e3fb0-2701012340';
import { bell } from './notify.js?v=97e3fb0-2701012340';
import { guidePage } from './pages/guide.js?v=97e3fb0-2701012340';
navigator.serviceWorker?.addEventListener?.('message', (e) => { if (e.data?.type === 'push') window.__bellRefresh?.(); });
import { staffPage } from './pages/staff.js?v=97e3fb0-2701012340';
import { reportsPage } from './pages/reports.js?v=97e3fb0-2701012340';
import { messagesPage } from './pages/messages.js?v=97e3fb0-2701012340';
import { auditPage } from './pages/audit.js?v=97e3fb0-2701012340';
import { settingsPage } from './pages/settings.js?v=97e3fb0-2701012340';
import { subscriptionPage } from './pages/subscription.js?v=97e3fb0-2701012340';

const ROUTES = [
  { sep: 'العمل اليومي' },
  { path: 'dashboard', t: 'الرئيسية', icon: '🏠', page: dashboardPage },
  { path: 'reception', t: 'الاستقبال', icon: '🛎️', perm: 'appointments.write', mod: 'appointments', page: receptionPage },
  { path: 'appointments', t: 'المواعيد', icon: '📅', perm: 'appointments.read', mod: 'appointments', page: appointmentsPage },
  { path: 'patients', t: 'المرضى', icon: '🧑‍⚕️', perm: 'patients.read', mod: 'patients', page: patientsPage },
  { path: 'patient', hidden: true, perm: 'patients.read', page: patientPage },
  { path: 'followup', t: 'متابعة المرضى', icon: '📞', perm: 'appointments.write', mod: 'appointments', page: followupPage },
  { path: 'offers', t: 'العروض', icon: '🎁', perm: ['offers.manage', 'reports.financial'], mod: 'appointments', page: offersPage },
  { path: 'my-earnings', t: 'ملفي وحساباتي', icon: '💰', doctor: true, page: myFilePage },
  { path: 'doctors', t: 'ملفات الأطباء', icon: '👨‍⚕️', perm: 'payroll.manage', page: doctorsPage },
  { path: 'lab', t: 'المعمل والأشعة', icon: '🧪', perm: 'lab.read', mod: 'lab', page: labPage },
  { sep: 'المالية' },
  { path: 'billing', t: 'الفواتير', icon: '🧾', perm: 'billing.read', mod: 'billing', page: billingPage },
  { path: 'cash', t: 'تقفيل الخزنة', icon: '🔐', perm: ['payments.record', 'reports.financial'], mod: 'billing', page: cashPage },
  { path: 'invoice', hidden: true, perm: 'billing.read', page: invoicePage },
  { path: 'insurance', t: 'التعاقدات والمطالبات', icon: '🤝', perm: ['insurance.manage', 'claims.manage'], mod: 'insurance', page: insurancePage },
  { path: 'expenses', t: 'المصروفات', icon: '💸', perm: 'expenses.read', mod: 'expenses', page: expensesPage },
  { path: 'packages', t: 'الباكدجات', icon: '🎟️', perm: ['packages.manage', 'packages.sell'], mod: 'packages', page: packagesPage },
  { path: 'pricing', t: 'التسعير', icon: '🏷️', perm: 'pricing.manage', mod: 'pricing', page: pricingPage },
  { path: 'reports', t: 'التقارير', icon: '📊', perm: 'reports.financial', mod: 'reports', page: reportsPage },
  { sep: 'التشغيل' },
  { path: 'inventory', t: 'المخزن والمشتريات', icon: '📦', perm: ['inventory.read', 'purchasing.manage'], mod: 'inventory', page: inventoryPage },
  { path: 'checkin', hidden: true, t: 'تسجيل الحضور', perm: 'attendance.record', mod: 'hr', page: checkinPage },
  { path: 'hr', t: 'الموظفين والحضور', icon: '🕒', perm: ['attendance.record', 'hr.read'], mod: 'hr', page: hrPage },
  { path: 'messages', t: 'الرسائل والتذكيرات', icon: '💬', perm: 'reminders.manage', mod: 'messages', page: messagesPage },
  { sep: 'الإدارة' },
  { path: 'staff', t: 'المستخدمين والصلاحيات', icon: '🔐', perm: 'staff.manage', page: staffPage },
  { path: 'audit', t: 'سجل المراجعة', icon: '📜', perm: 'audit.read', mod: 'audit', page: auditPage },
  { path: 'settings', t: 'الإعدادات', icon: '⚙️', perm: 'settings.manage', page: settingsPage },
  { path: 'subscription', t: 'الاشتراك', icon: '💳', owner: true, page: subscriptionPage },
  { sep: 'مساعدة' },
  { path: 'guide', t: 'دليل الاستخدام', icon: '📘', page: guidePage },
];
const allowed = (r) => {
  if (r.mod && !(state.clinic?.modules || []).includes(r.mod)) return false;
  if (r.owner) return ['owner', 'deputy_owner'].includes(state.clinic?.role);
  if (r.doctor) return ['doctor', 'medical_manager'].includes(state.clinic?.role) || (['owner', 'deputy_owner'].includes(state.clinic?.role) && !!state.clinic?.practices);
  return !r.perm || (Array.isArray(r.perm) ? r.perm.some(can) : can(r.perm));
};

applySavedIcon();

export function go(path) { location.hash = '#/' + path; }
/* routes this user may open, in menu order, grouped by the menu's separators — used by the home page icon grid */
export function navRoutes() { return ROUTES.filter((r) => r.sep || (r.path && !r.hidden && r.path !== 'dashboard' && allowed(r))); }

async function loadContext() {
  let snap = null;
  const [ctx, pr] = await Promise.all([rpc('clinicos_my_context'), rpc('clinicos_my_platform_role').catch(() => null)]).catch((e) => {
    // no internet: start from the last context saved on this device
    try { snap = JSON.parse(localStorage.getItem('clinicos_ctx:' + state.user.id) || 'null'); } catch { snap = null; }
    if (!snap || !isNetErr(e)) throw e;
    setOffline(true);
    return [snap.ctx, snap.pr];
  });
  state.contexts = ctx || [];
  state.platformRole = pr || null;
  const savedC = localStorage.getItem('clinic'), savedB = localStorage.getItem('branch');
  state.clinic = state.contexts.find((c) => c.clinic_id === savedC) || state.contexts[0] || null;
  if (state.clinic) {
    state.clinic.practices = snap ? !!snap.practices?.[state.clinic.clinic_id] : await rpc('clinicos_my_practices', { p_clinic: state.clinic.clinic_id }).catch(() => false);
    const br = state.clinic.branches || [];
    state.branch = br.find((b) => b.id === savedB) || br.find((b) => b.status === 'active') || br[0] || null;
    state.settings = snap ? (snap.settings?.[state.clinic.clinic_id] || {}) : (await q(sb.from('clinicos_clinic_settings').select('currency,timezone,phone_country_code,logo_data,display_name').eq('clinic_id', state.clinic.clinic_id)).catch(() => []))[0] || {};
    updateAppIcon(state.clinic, state.settings.logo_data, state.settings.display_name).catch(() => {});
  }
  if (!snap) {
    try {
      const old = JSON.parse(localStorage.getItem('clinicos_ctx:' + state.user.id) || '{}');
      const cid = state.clinic?.clinic_id;
      const { logo_data, ...light } = state.settings || {};
      localStorage.setItem('clinicos_ctx:' + state.user.id, JSON.stringify({ ctx, pr, practices: { ...(old.practices || {}), ...(cid ? { [cid]: state.clinic.practices } : {}) },
        settings: { ...(old.settings || {}), ...(cid ? { [cid]: light } : {}) } }));
    } catch { /* storage full */ }
    flush({ quiet: true }).catch(() => {});
  }
}

const announceBox = document.createElement('div');
const LV = { info: 'info', success: 'ok', warning: 'warn', critical: 'bad' };
async function loadAnnouncements() {
  const rows = await rpc('clinicos_my_announcements', { p_clinic: state.clinic.clinic_id }).catch(() => []);
  const hidden = JSON.parse(localStorage.getItem('ann_hidden') || '[]');
  announceBox.replaceChildren(...rows.filter((a) => !hidden.includes(a.id)).map((a) => h('div', { class: 'alert', style: a.level === 'critical' ? 'background:#fdecdf;color:#c2410c' : a.level === 'success' ? 'background:#e5f5ea;color:#15803d' : a.level === 'info' ? 'background:#e6f6f4;color:#0f766e' : '' },
    h('b', {}, '📣 ' + a.title + ': '), a.body, ' ', h('a', { href: '#', style: 'float:left', onclick: (e) => { e.preventDefault(); localStorage.setItem('ann_hidden', JSON.stringify([...hidden, a.id])); loadAnnouncements(); } }, '✕'))));
}

/* the clinic's time zone differs from this device's: offer to use the device's (owner / deputy only, once per zone) */

// new release check: compares the published version.json with the version this tab loaded
const updateBar = document.createElement('div');
async function checkUpdate() {
  if (APP_VERSION === 'dev' || !navigator.onLine) return;
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    const { v } = await r.json();
    if (v && v !== APP_VERSION && !updateBar.firstChild) updateBar.replaceChildren(h('div', { class: 'alert', role: 'status', style: 'background:#0f766e;color:#fff;display:flex;gap:8px;align-items:center;flex-wrap:wrap' },
      h('b', {}, '🔄 فيه نسخة جديدة من البرنامج'), h('span', {}, 'اضغط تحديث عشان تشتغل على آخر نسخة (مش هيضيع حاجة).'), h('span', { class: 'spacer' }),
      h('button', { class: 'btn sm', onclick: () => location.reload() }, 'تحديث')));
  } catch { /* offline or not published yet */ }
}
setInterval(checkUpdate, 5 * 60 * 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkUpdate(); });
setTimeout(checkUpdate, 15000);

function tzHint() {
  const dz = deviceTz(), cz = state.settings?.timezone || 'Africa/Cairo';
  if (!dz || dz === cz || !['owner', 'deputy_owner'].includes(state.clinic.role) || localStorage.getItem('tz_hint_off') === dz || offline()) return null;
  // the same offset (e.g. Asia/Riyadh vs Asia/Kuwait) makes no difference
  const off = (z) => { try { return new Date().toLocaleString('en-US', { timeZone: z, hour: 'numeric', hour12: false, minute: 'numeric' }); } catch { return z; } };
  if (off(dz) === off(cz)) return null;
  const box = h('div', { class: 'alert', style: 'background:#eff6ff;color:#1e40af' },
    h('b', {}, '🕐 '), `توقيت العيادة «${tzLabel(cz)}» بس جهازك على «${tzLabel(dz)}». المواعيد وتقفيل اليوم والتقارير بتمشي بتوقيت العيادة.`, ' ',
    h('button', { class: 'btn sm primary', onclick: async () => {
      try {
        await q(sb.from('clinicos_clinic_settings').update({ timezone: dz }).eq('clinic_id', state.clinic.clinic_id));
        state.settings.timezone = dz; toast('اتغيّر توقيت العيادة لـ ' + tzLabel(dz)); box.remove();
      } catch (e) { toast(errText(e), true); }
    } }, 'خلّي توقيت العيادة زي جهازي'), ' ',
    h('button', { class: 'btn sm', onclick: () => { localStorage.setItem('tz_hint_off', dz); box.remove(); } }, 'لأ، سيبه'));
  return box;
}

function layout(route, content) {
  const nav = h('nav', { class: 'nav' });
  let pendingSep = null;
  for (const r of ROUTES) {
    if (r.sep) { pendingSep = r.sep; continue; }
    if (r.hidden || !allowed(r)) continue;
    if (pendingSep) { nav.append(h('div', { class: 'sep' }, pendingSep)); pendingSep = null; }
    nav.append(h('a', { href: '#/' + r.path, class: route?.path === r.path ? 'active' : '' }, h('span', {}, r.icon), r.t));
  }
  const sidebar = h('aside', { class: 'sidebar' }, h('div', { class: 'brand' }, state.clinic.product?.name || 'ClinicOS', h('small', {}, state.clinic.clinic_name)), nav,
    state.platformRole ? h('a', { href: 'admin.html', style: 'color:#fde68a;padding:8px 10px;display:block;margin-top:12px' }, '🌐 لوحة إدارة المنصة') : null,
    h('div', { class: 'sep', style: 'margin-top:20px' }, state.user.email),
    h('a', { href: '#', 'data-notr': '', style: 'color:#d7efec;padding:8px 10px;display:block', onclick: (e) => { e.preventDefault(); setLang(lang() === 'en' ? 'ar' : 'en'); } }, lang() === 'en' ? '🌐 العربية' : '🌐 English'),
    h('a', { href: '#', style: 'color:#d7efec;padding:8px 10px;display:block', onclick: (e) => { e.preventDefault(); changePasswordModal(); } }, '🔑 تغيير كلمة المرور'),
    h('a', { href: '#', style: 'color:#ffb4a0;padding:8px 10px;display:block', onclick: async (e) => { e.preventDefault(); if (!clearDeviceData()) return; await sb.auth.signOut(); location.hash = ''; location.reload(); } }, '⎋ تسجيل الخروج'));

  const clinicSel = state.contexts.length > 1 ? h('select', { style: 'width:auto', onchange: (e) => { localStorage.setItem('clinic', e.target.value); localStorage.removeItem('branch'); location.reload(); } },
    state.contexts.map((c) => h('option', { value: c.clinic_id, selected: c.clinic_id === state.clinic.clinic_id }, c.clinic_name))) : null;
  const branchSel = h('select', { style: 'width:auto', onchange: (e) => { localStorage.setItem('branch', e.target.value); state.branch = state.clinic.branches.find((b) => b.id === e.target.value); clearCache(); render(); } },
    (state.clinic.branches || []).map((b) => h('option', { value: b.id, selected: b.id === state.branch?.id }, b.name + (b.status !== 'active' ? ' (موقوف)' : ''))));

  const main = h('main', { class: 'main' },
    h('div', { class: 'topbar' },
      h('div', { class: 'row' }, h('button', { class: 'btn menu-btn', onclick: (e) => { e.stopPropagation(); sidebar.classList.toggle('open'); } }, '☰'), h('h1', { id: 'page-title' }, route?.t || '')),
      h('div', { class: 'ctx' }, bell(), clinicSel, branchSel, h('span', { class: 'badge info' }, ROLE_AR[state.clinic.role] || state.clinic.role))),
    !writable() ? h('div', { class: 'alert' }, `الاشتراك غير نشط (${state.clinic.subscription?.status || 'غير موجود'}) — البرنامج في وضع القراءة فقط. ينتهي/انتهى: ${d(state.clinic.subscription?.expires_at)} — `, h('a', { href: '#/subscription' }, 'تجديد الاشتراك')) : null,
    (() => { const left = Math.ceil((new Date(state.clinic.subscription?.expires_at) - Date.now()) / 864e5);
      return writable() && left <= 7 && ['owner', 'deputy_owner'].includes(state.clinic.role) ? h('div', { class: 'alert' }, `⏰ اشتراكك ينتهي خلال ${left} يوم (${d(state.clinic.subscription.expires_at)}) — `, h('a', { href: '#/subscription' }, 'جدّد الآن')) : null; })(),
    updateBar, offlineBar(), tzHint(), announceBox, content);
  main.addEventListener('click', () => sidebar.classList.remove('open'));
  sidebar.addEventListener('click', (e) => { if (e.target.closest('a')) sidebar.classList.remove('open'); });
  return h('div', { class: 'layout' }, sidebar, main, feedbackButton());
}

export async function render() {
  const app = document.getElementById('app');
  const mr = document.getElementById('modal-root'); if (mr) mr.innerHTML = ''; // a page change closes any open window
  const { data: { session } } = await sb.auth.getSession().catch(() => ({ data: {} }));
  state.user = session?.user || null;
  if (!state.user && !navigator.onLine) {
    // offline with an expired token: keep the signed-in user; the token is refreshed when the internet is back
    try { for (const k of Object.keys(localStorage)) if (/^sb-.*-auth-token$/.test(k)) { const v = JSON.parse(localStorage.getItem(k)); state.user = v?.user || v?.currentSession?.user || null; if (state.user) { state.offline = true; break; } } } catch { /* ignore */ }
  }
  const [path, query] = (location.hash.replace(/^#\/?/, '') || 'dashboard').split('?');
  const params = Object.fromEntries(new URLSearchParams(query || ''));
  const [base, id] = path.split('/');

  if (!state.user) { app.replaceChildren(loginPage()); return; }
  await ensureLegal(app);
  if (base === 'invite') { await acceptInvitationFromUrl(params.token); return; }
  if (!state.contexts.length || !state.clinic) await loadContext();
  if (!state.clinic && state.platformRole) { location.href = 'admin.html'; return; }
  if (!state.clinic) { app.replaceChildren(onboardingPage(loadContext, render)); return; }
  if (!state.branch) { app.replaceChildren(h('div', { class: 'splash' }, 'لا توجد فروع متاحة لحسابك. تواصل مع مالك العيادة.')); return; }

  if (!offline()) loadAnnouncements();
  const route = ROUTES.find((r) => r.path === base) || ROUTES.find((r) => r.path === 'dashboard');
  const holder = h('div', {}, h('div', { class: 'empty' }, 'جارِ التحميل…'));
  app.replaceChildren(layout(route, holder));
  if (!allowed(route)) { holder.replaceChildren(h('div', { class: 'card empty' }, 'ليس لديك صلاحية لفتح هذه الصفحة')); return; }
  try {
    const node = await route.page({ id, params, holder, refresh: render });
    if (node) holder.replaceChildren(node);
  } catch (e) {
    console.error(e);
    holder.replaceChildren(h('div', { class: 'card' }, h('b', {}, 'حدث خطأ: '), errText(e)));
  }
  if (state.pendingRecovery) { state.pendingRecovery = false; changePasswordModal(); toast('اكتب كلمة المرور الجديدة'); }
}
export function setTitle(t) { const el = document.getElementById('page-title'); if (el) el.textContent = t; }

window.addEventListener('hashchange', render);
sb.auth.onAuthStateChange((ev) => {
  // reset-password link: open the new-password window once the page has drawn
  if (ev === 'PASSWORD_RECOVERY') { state.pendingRecovery = true; setTimeout(() => { if (state.pendingRecovery && state.user) { state.pendingRecovery = false; changePasswordModal(); toast('اكتب كلمة المرور الجديدة'); } }, 1500); }
  if (ev === 'SIGNED_IN' || ev === 'SIGNED_OUT') { state.contexts = []; state.clinic = null; clearCache(); render(); } });
i18nReady.then(() => render()).catch((e) => toast(errText(e), true));
