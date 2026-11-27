import { sb, state, can, h, rpc, toast, errText, clearCache, ROLE_AR, writable, d } from './core.js';
import { loginPage, onboardingPage, acceptInvitationFromUrl } from './pages/auth.js';
import { dashboardPage } from './pages/dashboard.js';
import { patientsPage, patientPage } from './pages/patients.js';
import { appointmentsPage } from './pages/appointments.js';
import { billingPage, invoicePage } from './pages/billing.js';
import { insurancePage } from './pages/insurance.js';
import { labPage } from './pages/lab.js';
import { inventoryPage } from './pages/inventory.js';
import { expensesPage } from './pages/expenses.js';
import { pricingPage } from './pages/pricing.js';
import { hrPage } from './pages/hr.js';
import { staffPage } from './pages/staff.js';
import { reportsPage } from './pages/reports.js';
import { messagesPage } from './pages/messages.js';
import { auditPage } from './pages/audit.js';
import { settingsPage } from './pages/settings.js';
import { subscriptionPage } from './pages/subscription.js';
import { platformPage } from './pages/platform.js';

const ROUTES = [
  { sep: 'العمل اليومي' },
  { path: 'dashboard', t: 'الرئيسية', icon: '🏠', page: dashboardPage },
  { path: 'appointments', t: 'المواعيد', icon: '📅', perm: 'appointments.read', page: appointmentsPage },
  { path: 'patients', t: 'المرضى', icon: '🧑‍⚕️', perm: 'patients.read', page: patientsPage },
  { path: 'patient', hidden: true, perm: 'patients.read', page: patientPage },
  { path: 'lab', t: 'المعمل والأشعة', icon: '🧪', perm: 'lab.read', page: labPage },
  { sep: 'المالية' },
  { path: 'billing', t: 'الفواتير', icon: '🧾', perm: 'billing.read', page: billingPage },
  { path: 'invoice', hidden: true, perm: 'billing.read', page: invoicePage },
  { path: 'insurance', t: 'التعاقدات والمطالبات', icon: '🤝', perm: ['insurance.manage', 'claims.manage'], page: insurancePage },
  { path: 'expenses', t: 'المصروفات', icon: '💸', perm: 'expenses.read', page: expensesPage },
  { path: 'pricing', t: 'التسعير', icon: '🏷️', perm: 'pricing.manage', page: pricingPage },
  { path: 'reports', t: 'التقارير', icon: '📊', perm: 'reports.financial', page: reportsPage },
  { sep: 'التشغيل' },
  { path: 'inventory', t: 'المخزن والمشتريات', icon: '📦', perm: ['inventory.read', 'purchasing.manage'], page: inventoryPage },
  { path: 'hr', t: 'الموظفين والحضور', icon: '🕒', perm: ['attendance.record', 'hr.read'], page: hrPage },
  { path: 'messages', t: 'الرسائل والتذكيرات', icon: '💬', perm: 'reminders.manage', page: messagesPage },
  { sep: 'الإدارة' },
  { path: 'staff', t: 'المستخدمين والصلاحيات', icon: '🔐', perm: 'staff.manage', page: staffPage },
  { path: 'audit', t: 'سجل المراجعة', icon: '📜', perm: 'audit.read', page: auditPage },
  { path: 'settings', t: 'الإعدادات', icon: '⚙️', perm: 'settings.manage', page: settingsPage },
  { path: 'subscription', t: 'الاشتراك', icon: '💳', owner: true, page: subscriptionPage },
  { sep: 'إدارة المنصة' },
  { path: 'platform', t: 'كل العيادات المشتركة', icon: '🌐', platform: true, page: platformPage },
];
const allowed = (r) => {
  if (r.platform) return !!state.platformRole;
  if (r.owner) return ['owner', 'deputy_owner'].includes(state.clinic?.role);
  return !r.perm || (Array.isArray(r.perm) ? r.perm.some(can) : can(r.perm));
};

export function go(path) { location.hash = '#/' + path; }

async function loadContext() {
  const [ctx, pr] = await Promise.all([rpc('clinicos_my_context'), rpc('clinicos_my_platform_role').catch(() => null)]);
  state.contexts = ctx || [];
  state.platformRole = pr || null;
  const savedC = localStorage.getItem('clinic'), savedB = localStorage.getItem('branch');
  state.clinic = state.contexts.find((c) => c.clinic_id === savedC) || state.contexts[0] || null;
  if (state.clinic) {
    const br = state.clinic.branches || [];
    state.branch = br.find((b) => b.id === savedB) || br.find((b) => b.status === 'active') || br[0] || null;
  }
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
  const sidebar = h('aside', { class: 'sidebar' }, h('div', { class: 'brand' }, 'ClinicOS', h('small', {}, state.clinic.clinic_name)), nav,
    h('div', { class: 'sep', style: 'margin-top:20px' }, state.user.email),
    h('a', { href: '#', style: 'color:#ffb4a0;padding:8px 10px;display:block', onclick: async (e) => { e.preventDefault(); await sb.auth.signOut(); location.hash = ''; location.reload(); } }, '⎋ تسجيل الخروج'));

  const clinicSel = state.contexts.length > 1 ? h('select', { style: 'width:auto', onchange: (e) => { localStorage.setItem('clinic', e.target.value); localStorage.removeItem('branch'); location.reload(); } },
    state.contexts.map((c) => h('option', { value: c.clinic_id, selected: c.clinic_id === state.clinic.clinic_id }, c.clinic_name))) : null;
  const branchSel = h('select', { style: 'width:auto', onchange: (e) => { localStorage.setItem('branch', e.target.value); state.branch = state.clinic.branches.find((b) => b.id === e.target.value); clearCache(); render(); } },
    (state.clinic.branches || []).map((b) => h('option', { value: b.id, selected: b.id === state.branch?.id }, b.name + (b.status !== 'active' ? ' (موقوف)' : ''))));

  const main = h('main', { class: 'main' },
    h('div', { class: 'topbar' },
      h('div', { class: 'row' }, h('button', { class: 'btn menu-btn', onclick: () => sidebar.classList.toggle('open') }, '☰'), h('h1', { id: 'page-title' }, route?.t || '')),
      h('div', { class: 'ctx' }, clinicSel, branchSel, h('span', { class: 'badge info' }, ROLE_AR[state.clinic.role] || state.clinic.role))),
    !writable() ? h('div', { class: 'alert' }, `الاشتراك غير نشط (${state.clinic.subscription?.status || 'غير موجود'}) — البرنامج في وضع القراءة فقط. ينتهي/انتهى: ${d(state.clinic.subscription?.expires_at)} — `, h('a', { href: '#/subscription' }, 'تجديد الاشتراك')) : null,
    content);
  main.addEventListener('click', () => sidebar.classList.remove('open'));
  return h('div', { class: 'layout' }, sidebar, main);
}

export async function render() {
  const app = document.getElementById('app');
  const { data: { session } } = await sb.auth.getSession();
  state.user = session?.user || null;
  const [path, query] = (location.hash.replace(/^#\/?/, '') || 'dashboard').split('?');
  const params = Object.fromEntries(new URLSearchParams(query || ''));
  const [base, id] = path.split('/');

  if (!state.user) { app.replaceChildren(loginPage()); return; }
  if (base === 'invite') { await acceptInvitationFromUrl(params.token); return; }
  if (!state.contexts.length || !state.clinic) await loadContext();
  if (!state.clinic && state.platformRole) {
    // platform admin without a clinic of their own: show the platform console only
    const holder = h('div', { class: 'main' }, h('div', { class: 'topbar' }, h('h1', {}, '🌐 إدارة منصة ClinicOS'),
      h('button', { class: 'btn', onclick: async () => { await sb.auth.signOut(); location.reload(); } }, 'تسجيل الخروج')));
    app.replaceChildren(holder);
    try { holder.append(await platformPage({ refresh: render })); } catch (e) { holder.append(h('div', { class: 'card' }, errText(e))); }
    return;
  }
  if (!state.clinic) { app.replaceChildren(onboardingPage(loadContext, render)); return; }
  if (!state.branch) { app.replaceChildren(h('div', { class: 'splash' }, 'لا توجد فروع متاحة لحسابك. تواصل مع مالك العيادة.')); return; }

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
}
export function setTitle(t) { const el = document.getElementById('page-title'); if (el) el.textContent = t; }

window.addEventListener('hashchange', render);
sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_IN' || ev === 'SIGNED_OUT') { state.contexts = []; state.clinic = null; clearCache(); render(); } });
render().catch((e) => toast(errText(e), true));
