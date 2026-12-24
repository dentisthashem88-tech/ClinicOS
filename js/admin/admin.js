// ClinicOS Platform Console — separate from the clinic app
import { sb, h, rpc, q, run, toast, errText, table, modal, form, formData, formModal, money, d, dt, statusBadge, badge, ROLE_AR, changePasswordModal, exportCSV, esc, ensureLegal } from '../core.js?v=47df7cb-2612241044';

const S = { user: null, role: null, products: [], modules: [] };
const ROLES = { super_admin: 'مدير عام', license_manager: 'مسؤول التراخيص', finance_admin: 'مسؤول مالي', support_agent: 'دعم فني', security_auditor: 'مراجع أمني' };
const LEVEL = { info: ['معلومة', 'info'], success: ['خبر سار', 'ok'], warning: ['تنبيه', 'warn'], critical: ['هام جدًا', 'bad'] };
const isSuper = () => S.role === 'super_admin';
const can = (...roles) => roles.includes(S.role);
const appUrl = (code) => location.origin + location.pathname.replace(/admin\.html$/, '') + (code ? '?program=' + code : '');

const PAGES = [
  { k: 'home', t: 'لوحة التحكم', i: '📊', f: homePage },
  { k: 'clinics', t: 'العيادات', i: '🏥', f: clinicsPage },
  { k: 'codes', t: 'أكواد التسجيل', i: '🎟️', f: codesPage, roles: ['super_admin', 'license_manager'] },
  { k: 'payments', t: 'المدفوعات والإيرادات', i: '💰', f: paymentsPage, roles: ['super_admin', 'finance_admin', 'license_manager'] },
  { k: 'products', t: 'البرامج', i: '🧩', f: productsPage },
  { k: 'plans', t: 'الباقات والأسعار', i: '💳', f: plansPage },
  { k: 'modules', t: 'الوحدات والصفحات', i: '🎛️', f: modulesPage, roles: ['super_admin'] },
  { k: 'feedback', t: 'ملاحظات العيادات', i: '💬', f: feedbackPage },
  { k: 'announce', t: 'الإعلانات', i: '📣', f: announcePage, roles: ['super_admin', 'support_agent'] },
  { k: 'admins', t: 'مسؤولو المنصة', i: '🛡️', f: adminsPage, roles: ['super_admin', 'security_auditor'] },
  { k: 'events', t: 'سجل المنصة', i: '📜', f: eventsPage, roles: ['super_admin', 'security_auditor'] },
];

/* ------------------------------------------------------------------ shell */
async function render(keepWindows) {
  const app = document.getElementById('app');
  const mr = document.getElementById('modal-root'); if (mr && keepWindows !== true) mr.innerHTML = '';
  const { data: { session } } = await sb.auth.getSession();
  S.user = session?.user || null;
  if (!S.user) return app.replaceChildren(loginBox());
  await ensureLegal(app);
  if (!S.role) S.role = await rpc('clinicos_my_platform_role').catch(() => null);
  if (!S.role) return app.replaceChildren(h('div', { class: 'auth', style: 'background:linear-gradient(135deg,#1e1b4b,#4338ca)' }, h('div', { class: 'box' },
    h('h1', {}, 'غير مصرح'), h('p', {}, 'هذا الحساب (' + S.user.email + ') ليس من مسؤولي المنصة.'),
    h('a', { href: appUrl() }, 'الذهاب لبرنامج العيادة'), ' · ', h('a', { href: '#', onclick: async (e) => { e.preventDefault(); await sb.auth.signOut(); location.reload(); } }, 'تسجيل الخروج'))));
  [S.products, S.modules] = await Promise.all([q(sb.from('clinicos_products').select('*').order('created_at')), q(sb.from('clinicos_modules').select('*').order('sort'))]);
  const key = location.hash.replace('#/', '') || 'home';
  const page = PAGES.find((p) => p.k === key && (!p.roles || p.roles.includes(S.role))) || PAGES[0];
  const nav = h('nav', { class: 'nav' }, PAGES.filter((p) => !p.roles || p.roles.includes(S.role)).map((p) => h('a', { href: '#/' + p.k, class: p.k === page.k ? 'active' : '' }, h('span', {}, p.i), p.t)));
  const sidebar = h('aside', { class: 'sidebar' }, h('div', { class: 'brand' }, 'منصة ClinicOS', h('small', {}, 'لوحة إدارة المنصة — ' + (ROLES[S.role] || S.role))), nav,
    h('div', { class: 'sep', style: 'margin-top:20px' }, S.user.email),
    h('a', { href: appUrl(), style: 'color:#c7d2fe;padding:8px 10px;display:block' }, '↩ برنامج العيادة'),
    h('a', { href: '#', style: 'color:#c7d2fe;padding:8px 10px;display:block', onclick: (e) => { e.preventDefault(); changePasswordModal(); } }, '🔑 تغيير كلمة المرور'),
    h('a', { href: '#', style: 'color:#fca5a5;padding:8px 10px;display:block', onclick: async (e) => { e.preventDefault(); await sb.auth.signOut(); location.reload(); } }, '⎋ تسجيل الخروج'));
  const holder = h('div', {}, h('div', { class: 'empty' }, 'جارِ التحميل…'));
  const main = h('main', { class: 'main' }, h('div', { class: 'topbar' }, h('div', { class: 'row' }, h('button', { class: 'btn menu-btn', onclick: (e) => { e.stopPropagation(); sidebar.classList.toggle('open'); } }, '☰'), h('h1', {}, page.t))), holder);
  main.addEventListener('click', () => sidebar.classList.remove('open'));
  sidebar.addEventListener('click', (e) => { if (e.target.closest('a')) sidebar.classList.remove('open'); });
  app.replaceChildren(h('div', { class: 'layout' }, sidebar, main));
  try { holder.replaceChildren(await page.f()); } catch (e) { console.error(e); holder.replaceChildren(h('div', { class: 'card' }, 'حدث خطأ: ', errText(e))); }
}
function loginBox() {
  const f = form([{ k: 'email', t: 'البريد الإلكتروني', type: 'email', req: true, full: true }, { k: 'password', t: 'كلمة المرور', type: 'password', req: true, full: true }]);
  return h('div', { class: 'auth', style: 'background:linear-gradient(135deg,#1e1b4b,#4338ca)' }, h('div', { class: 'box' },
    h('h1', { style: 'color:#4338ca' }, 'منصة ClinicOS'), h('p', { class: 'muted' }, 'دخول مسؤولي المنصة'), f,
    h('button', { class: 'btn primary', style: 'width:100%;justify-content:center;margin-top:14px;background:#4338ca;border-color:#4338ca', onclick: async () => {
      if (!f.reportValidity()) return;
      const { error } = await sb.auth.signInWithPassword(formData(f)); if (error) toast(errText(error), true);
    } }, 'دخول')));
}
const refresh = () => render(true);

/* ------------------------------------------------------------ scope picker */
// returns {el, get()} — choose where an action applies: all / product / selected clinics
function scopePicker(clinics, preset) {
  const box = h('div', { class: 'scope full' });
  const sel = h('select', { style: 'width:auto' }, h('option', { value: 'all' }, 'كل العيادات'), h('option', { value: 'product' }, 'كل عيادات برنامج معين'), h('option', { value: 'clinics' }, 'عيادات محددة'));
  const prod = h('select', { style: 'width:auto' }, S.products.map((p) => h('option', { value: p.id }, p.name_ar)));
  const list = h('div', { style: 'max-height:180px;overflow:auto;margin-top:6px' }, (clinics || []).map((c) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', value: c.clinic_id, checked: preset?.includes(c.clinic_id) }), c.name, h('span', { class: 'muted' }, ' — ' + (c.product_name || '')))));
  const sync = () => { prod.style.display = sel.value === 'product' ? '' : 'none'; list.style.display = sel.value === 'clinics' ? '' : 'none'; };
  sel.addEventListener('change', sync);
  if (preset?.length) sel.value = 'clinics';
  sync();
  box.append(h('div', { class: 'row' }, h('b', {}, 'تطبيق على: '), sel, prod), list);
  return { el: box, get: () => ({ scope: sel.value, product: sel.value === 'product' ? prod.value : null, clinics: sel.value === 'clinics' ? [...list.querySelectorAll('input:checked')].map((i) => i.value) : null }) };
}
function validScope(s) { if (s.scope === 'clinics' && !s.clinics?.length) throw new Error('اختر عيادة واحدة على الأقل'); return s; }

/* ------------------------------------------------------------------ home */
async function homePage() {
  const [clinics, ov, breq] = await Promise.all([rpc('clinicos_platform_clinics'), rpc('clinicos_platform_overview').catch(() => ({})), rpc('clinicos_platform_branch_requests').catch(() => [])]);
  const now = Date.now();
  const live = clinics.filter((c) => ['active', 'trial'].includes(c.status) && new Date(c.expires_at) > now);
  const paid = clinics.filter((c) => c.status === 'active' && new Date(c.expires_at) > now);
  const soon = clinics.filter((c) => new Date(c.expires_at) > now && new Date(c.expires_at) - now < 7 * 864e5).sort((a, b) => new Date(a.expires_at) - new Date(b.expires_at));
  const stat = (l, v, c) => h('div', { class: 'card stat' }, h('div', { class: 'v', style: c ? 'color:' + c : '' }, v), h('div', { class: 'l' }, l));
  const byProduct = S.products.map((p) => ({ name: p.name_ar, total: clinics.filter((c) => c.product_id === p.id).length, live: live.filter((c) => c.product_id === p.id).length, active: p.active }));
  return h('div', {},
    h('div', { class: 'grid g4' }, stat('إجمالي العيادات', clinics.length), stat('اشتراكات سارية', live.length, '#15803d'), stat('مدفوعة', paid.length), stat('تجريبية', live.length - paid.length)),
    h('div', { class: 'grid g4' }, stat('تنتهي خلال 7 أيام', soon.length, soon.length ? '#c2410c' : ''), stat('طلبات تجديد', ov.license_requests ?? 0), stat('إجمالي المرضى على المنصة', clinics.reduce((s, c) => s + +c.patients, 0)), stat('البرامج', S.products.length)),
    breq.length ? h('div', { class: 'card' }, h('h2', {}, '🏢 طلبات فروع جديدة'), table([{ t: 'العيادة', k: 'clinic_name' }, { t: 'الفرع المطلوب', k: 'requested_name' }, { t: 'التاريخ', f: (r) => d(r.created_at) },
      { t: '', f: (r) => can('super_admin', 'license_manager') ? h('button', { class: 'btn sm primary', onclick: () => addBranch(r.clinic_id, (clinics.find((c) => c.clinic_id === r.clinic_id) || {}).expires_at, r.id, r.requested_name) }, 'تنفيذ الطلب') : '' }], breq)) : null,
    h('div', { class: 'card' }, h('h2', {}, 'العيادات حسب البرنامج'), table([{ t: 'البرنامج', k: 'name' }, { t: 'العيادات', k: 'total' }, { t: 'سارية', k: 'live' }, { t: 'الحالة', f: (r) => statusBadge(r.active ? 'active' : 'suspended') }], byProduct)),
    h('div', { class: 'card' }, h('h2', {}, '⚠️ اشتراكات تنتهي قريبًا'), table([{ t: 'العيادة', k: 'name' }, { t: 'المالك', k: 'owner_email' }, { t: 'ينتهي', f: (r) => d(r.expires_at) }, { t: '', f: (r) => h('button', { class: 'btn sm primary', onclick: () => clinicDetail(r.clinic_id) }, 'فتح') }], soon, 'لا يوجد')));
}

/* --------------------------------------------------------------- clinics */
async function clinicsPage() {
  const clinics = await rpc('clinicos_platform_clinics');
  let fProd = '', fStatus = '', text = '';
  const selected = new Set();
  const listBox = h('div', {});
  const now = Date.now();
  const draw = () => {
    const rows = clinics.filter((c) => (!fProd || c.product_id === fProd) && (!fStatus || (fStatus === 'expired' ? new Date(c.expires_at) < now : c.status === fStatus))
      && (!text || (c.name + ' ' + (c.owner_email || '') + ' ' + (c.clinic_code || '')).toLowerCase().includes(text.toLowerCase())));
    listBox.replaceChildren(table([
      { t: h('input', { type: 'checkbox', style: 'width:auto', onchange: (e) => { rows.forEach((r) => e.target.checked ? selected.add(r.clinic_id) : selected.delete(r.clinic_id)); draw(); } }),
        f: (r) => h('input', { type: 'checkbox', style: 'width:auto', checked: selected.has(r.clinic_id), onchange: (e) => { e.target.checked ? selected.add(r.clinic_id) : selected.delete(r.clinic_id); bar(); } }) },
      { t: 'العيادة', f: (r) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); clinicDetail(r.clinic_id); } }, h('b', {}, r.name), h('div', { class: 'muted', style: 'font-size:12px' }, r.owner_email || '')) },
      { t: 'البرنامج', f: (r) => badge(r.product_name, 'info') }, { t: 'الاشتراك', f: (r) => h('span', {}, statusBadge(r.status), r.pending_license ? badge('طلب تجديد', 'warn') : '') },
      { t: 'ينتهي', f: (r) => { const left = Math.ceil((new Date(r.expires_at) - now) / 864e5); return h('span', { style: left < 7 ? 'color:#c2410c;font-weight:600' : '' }, d(r.expires_at) + (left > 0 ? ` (${left})` : ' (منتهي)')); } },
      { t: 'فروع', f: (r) => r.branches + '/' + r.included_branches }, { t: 'مرضى', k: 'patients' }, { t: 'مستخدمين', k: 'staff' }, { t: 'آخر نشاط', f: (r) => dt(r.last_activity) },
      { t: '', f: (r) => h('button', { class: 'btn sm', onclick: () => clinicDetail(r.clinic_id) }, 'إدارة') }], rows, 'لا توجد عيادات'));
    bar();
  };
  const barBox = h('div', { class: 'row', style: 'margin:10px 0' });
  const bar = () => barBox.replaceChildren(selected.size ? h('span', { class: 'badge info' }, `محدد: ${selected.size}`) : h('span', { class: 'muted' }, 'حدد عيادات لتطبيق إجراء جماعي، أو استخدم "تطبيق على" في كل إجراء'),
    h('span', { class: 'spacer' }),
    can('super_admin', 'license_manager') ? h('button', { class: 'btn', onclick: () => bulkExtend(clinics, [...selected]) }, '⏩ تمديد / تغيير اشتراكات') : null,
    isSuper() ? h('button', { class: 'btn', onclick: () => bulkModule(clinics, [...selected]) }, '🎛️ تفعيل/إيقاف صفحة') : null,
    can('super_admin', 'support_agent') ? h('button', { class: 'btn', onclick: () => newAnnouncement(clinics, [...selected]) }, '📣 إرسال إعلان') : null);
  const filters = h('div', { class: 'row' },
    h('input', { placeholder: 'بحث بالاسم أو البريد أو الكود…', style: 'max-width:300px', oninput: (e) => { text = e.target.value; draw(); } }),
    h('select', { style: 'width:auto', onchange: (e) => { fProd = e.target.value; draw(); } }, h('option', { value: '' }, 'كل البرامج'), S.products.map((p) => h('option', { value: p.id }, p.name_ar))),
    h('select', { style: 'width:auto', onchange: (e) => { fStatus = e.target.value; draw(); } }, [['', 'كل الحالات'], ['active', 'مدفوع'], ['trial', 'تجريبي'], ['suspended', 'موقوف'], ['expired', 'منتهي']].map(([v, l]) => h('option', { value: v }, l))));
  draw();
  return h('div', { class: 'card' }, filters, barBox, listBox);
}

async function clinicDetail(id) {
  const [x, clinics] = await Promise.all([rpc('clinicos_platform_clinic_detail', { p_clinic: id }), rpc('clinicos_platform_clinics')]);
  const c = x.clinic, s = x.subscription || {}, me = clinics.find((r) => r.clinic_id === id);
  const prod = S.products.find((p) => p.id === c.product_id);
  const body = h('div', {});
  const tabs = h('div', { class: 'tabs' });
  let cur = 'sub';
  const panes = {
    sub: () => h('div', {},
      h('p', {}, 'الحالة: ', statusBadge(s.status), ' — ينتهي ', h('b', {}, d(s.expires_at)), ' — فروع مشمولة: ', s.included_branches),
      can('super_admin', 'license_manager') ? h('div', { class: 'row' },
        [30, 90, 180, 365].map((n) => h('button', { class: 'btn', onclick: () => formModal(`تمديد ${n} يوم`, [{ k: 'note', t: 'ملاحظة (مثال: دفع نقدي — إيصال 12)', req: true, full: true }], async (v) => {
          await rpc('clinicos_platform_extend_subscriptions', { p_scope: 'clinics', p_product: null, p_clinics: [id], p_days: n, p_status: 'active', p_note: v.note }); toast('تم التمديد'); clinicDetail(id);
        }) }, '+' + n + ' يوم')),
        h('button', { class: 'btn primary', onclick: () => formModal('ضبط الاشتراك يدويًا', [
          { k: 'status', t: 'الحالة', type: 'select', value: s.status, options: [['active', 'مدفوع'], ['trial', 'تجريبي'], ['suspended', 'موقوف'], ['expired', 'منتهي']] },
          { k: 'until', t: 'ينتهي في', type: 'date', req: true, value: (s.expires_at || '').slice(0, 10) }, { k: 'branches', t: 'عدد الفروع', type: 'number', value: s.included_branches, min: 1 },
          { k: 'note', t: 'ملاحظة', req: true, full: true }], async (v) => {
          await rpc('clinicos_set_clinic_subscription', { p_clinic: id, p_status: v.status, p_expires_at: new Date(v.until + 'T23:59:59').toISOString(), p_included_branches: +v.branches || null, p_note: v.note }); toast('تم الحفظ'); clinicDetail(id);
        }) }, 'ضبط يدوي'),
        h('button', { class: 'btn primary', onclick: () => recordPayment([me || { clinic_id: id, name: c.name }], id) }, '💰 تسجيل دفعة'),
        h('button', { class: 'btn', onclick: () => issueCode(id) }, '🔑 كود تفعيل'),
        s.status !== 'suspended' ? h('button', { class: 'btn danger', onclick: () => formModal('إيقاف العيادة', [{ k: 'note', t: 'سبب الإيقاف', req: true, full: true }], async (v) => {
          await rpc('clinicos_set_clinic_subscription', { p_clinic: id, p_status: 'suspended', p_expires_at: s.expires_at, p_included_branches: null, p_note: v.note }); toast('تم الإيقاف — العيادة في وضع القراءة فقط'); clinicDetail(id);
        }) }, '⛔ إيقاف') : null) : null),
    modules: () => h('div', {},
      h('p', { class: 'muted' }, 'الصفحات المفعلة لهذه العيادة. الافتراضي يأتي من البرنامج (' + (prod?.name_ar || '') + ')، ويمكنك فتح أو قفل أي صفحة لهذه العيادة فقط.'),
      h('div', { class: 'mod-grid' }, S.modules.map((m) => {
        const on = x.modules.includes(m.code), ov = x.overrides[m.code];
        return h('div', { class: 'mod ' + (on ? 'on' : 'off') }, h('div', {}, h('b', {}, m.label_ar), h('div', { style: 'font-size:11px' }, ov === undefined ? 'افتراضي البرنامج' : 'مخصص لهذه العيادة')),
          isSuper() && !m.core ? h('div', { class: 'row', style: 'gap:4px' },
            h('button', { class: 'btn sm', onclick: () => run(async () => { await rpc('clinicos_platform_set_module', { p_scope: 'clinics', p_product: null, p_clinics: [id], p_module: m.code, p_enabled: !on }); clinicDetail(id); }) }, on ? 'قفل' : 'فتح'),
            ov !== undefined ? h('button', { class: 'btn sm', title: 'رجوع لافتراضي البرنامج', onclick: () => run(async () => { await rpc('clinicos_platform_set_module', { p_scope: 'clinics', p_product: null, p_clinics: [id], p_module: m.code, p_enabled: null }); clinicDetail(id); }) }, '↺') : null) : (m.core ? h('span', { class: 'muted', style: 'font-size:11px' }, 'أساسية') : null));
      }))),
    info: () => h('div', {},
      h('div', { class: 'grid g3' }, h('div', {}, h('div', { class: 'muted' }, 'الكود'), c.clinic_code), h('div', {}, h('div', { class: 'muted' }, 'تاريخ التسجيل'), d(c.created_at)),
        h('div', {}, h('div', { class: 'muted' }, 'البرنامج'), isSuper() ? h('select', { onchange: (e) => run(async () => { await rpc('clinicos_platform_set_clinic_product', { p_clinic: id, p_product: e.target.value }); clinicDetail(id); }, 'تم نقل العيادة للبرنامج الجديد') },
          S.products.map((p) => h('option', { value: p.id, selected: p.id === c.product_id }, p.name_ar))) : prod?.name_ar)),
      h('h3', {}, 'الاستخدام'), h('p', {}, `مرضى: ${x.usage.patients} · مواعيد آخر 30 يوم: ${x.usage.appointments_30d} · فواتير آخر 30 يوم: ${x.usage.invoices_30d}`),
      h('div', { class: 'row' }, h('h3', {}, 'الفروع'), h('span', { class: 'spacer' }), can('super_admin', 'license_manager') ? h('button', { class: 'btn sm primary', onclick: () => addBranch(id, s.expires_at) }, '＋ إضافة فرع') : null),
      table([{ t: 'الفرع', k: 'name' }, { t: 'الحالة', f: (r) => statusBadge(r.status) }, { t: 'مدفوع حتى', f: (r) => r.is_primary ? 'رئيسي (يتبع اشتراك العيادة)' : d(r.paid_until) },
        { t: '', f: (r) => !r.is_primary && can('super_admin', 'license_manager') ? h('button', { class: 'btn sm', onclick: () => formModal('فرع ' + r.name, [
          { k: 'status', t: 'الحالة', type: 'select', value: r.status === 'suspended' ? 'suspended' : 'active', options: [['active', 'نشط'], ['suspended', 'موقوف']] },
          { k: 'until', t: 'مدفوع حتى', type: 'date', value: (r.paid_until || s.expires_at || '').slice(0, 10) }], async (v) => {
          await rpc('clinicos_platform_set_branch', { p_branch: r.id, p_status: v.status, p_paid_until: v.until ? new Date(v.until + 'T23:59:59').toISOString() : null }); toast('تم'); clinicDetail(id);
        }) }, 'تعديل') : '' }], x.branches),
      h('h3', {}, 'المستخدمين'), table([{ t: 'البريد', k: 'email' }, { t: 'الدور', f: (r) => ROLE_AR[r.role] || r.role }, { t: 'الحالة', f: (r) => statusBadge(r.active ? 'active' : 'suspended') }], x.members),
      h('h3', {}, 'آخر النشاط'), table([{ t: 'الوقت', f: (r) => dt(r.created_at) }, { t: 'العملية', k: 'action' }], x.recent)),
    msg: () => { const f = form([{ k: 'title', t: 'العنوان', req: true, full: true }, { k: 'body', t: 'النص', type: 'textarea', req: true, full: true }, { k: 'level', t: 'الأهمية', type: 'select', options: Object.entries(LEVEL).map(([k, v]) => [k, v[0]]) }]);
      return h('div', {}, h('p', { class: 'muted' }, 'إعلان يظهر لكل مستخدمي هذه العيادة فقط داخل البرنامج.'), f,
        h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: () => { if (!f.reportValidity()) return; const v = formData(f); run(() => rpc('clinicos_platform_announce', { p_scope: 'clinic', p_product: null, p_clinic: id, p_title: v.title, p_body: v.body, p_level: v.level, p_ends_at: null }), 'تم إرسال الإعلان'); } }, 'إرسال')); },
  };
  const names = { sub: 'الاشتراك', modules: 'الصفحات', info: 'البيانات والاستخدام', msg: 'إعلان للعيادة' };
  const draw = () => { tabs.replaceChildren(...Object.keys(panes).map((k) => h('button', { class: k === cur ? 'active' : '', onclick: () => { cur = k; draw(); } }, names[k]))); body.replaceChildren(panes[cur]()); };
  draw();
  modal('🏥 ' + c.name + (me?.owner_email ? ' — ' + me.owner_email : ''), h('div', { style: 'min-width:min(680px,90vw)' }, tabs, body), []);
}

function addBranch(clinicId, exp, requestId, name) {
  formModal('إضافة فرع', [{ k: 'name', t: 'اسم الفرع', req: true, value: name || '' }, { k: 'until', t: 'مدفوع حتى', type: 'date', req: true, value: (exp || new Date(Date.now() + 30 * 864e5).toISOString()).slice(0, 10) }], async (v) => {
    await rpc('clinicos_platform_add_branch', { p_clinic: clinicId, p_name: v.name, p_paid_until: new Date(v.until + 'T23:59:59').toISOString(), p_request: requestId || null });
    toast('تمت إضافة الفرع'); refresh();
  }, 'إضافة');
}
function issueCode(id) {
  formModal('كود تفعيل', [{ k: 'until', t: 'الاشتراك يمتد حتى', type: 'date', req: true, value: new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10) },
    { k: 'redeem', t: 'صالح للاستخدام حتى', type: 'date', req: true, value: new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10) }], async (v) => {
    const res = await rpc('clinicos_issue_activation_codes', { p_clinics: [id], p_until: new Date(v.until + 'T23:59:59').toISOString(), p_redeem_before: new Date(v.redeem + 'T23:59:59').toISOString(), p_branch: null });
    const code = res?.[0]?.activation_code;
    return () => modal('كود التفعيل (يظهر مرة واحدة)', h('div', {}, h('input', { value: code, readonly: true, style: 'font-size:20px;text-align:center;direction:ltr', onclick: (e) => e.target.select() }),
      h('p', { class: 'muted' }, 'يدخله مالك العيادة من صفحة "الاشتراك" في البرنامج.')), [{ t: '📋 نسخ', fn: () => navigator.clipboard.writeText(code).then(() => toast('تم النسخ')) }]);
  });
}
function bulkExtend(clinics, preset) {
  const sp = scopePicker(clinics, preset);
  formModal('تمديد / تغيير الاشتراكات', [{ k: 'days', t: 'عدد الأيام (سالب للخصم)', type: 'number', req: true, value: 30 },
    { k: 'status', t: 'تغيير الحالة إلى', type: 'select', options: [['', 'بدون تغيير'], ['active', 'مدفوع'], ['trial', 'تجريبي'], ['suspended', 'موقوف']] },
    { k: 'note', t: 'ملاحظة (مثال: تعويض عن عطل، عرض رمضان…)', req: true, full: true }], async (v) => {
    const s = validScope(sp.get());
    const n = await rpc('clinicos_platform_extend_subscriptions', { p_scope: s.scope, p_product: s.product, p_clinics: s.clinics, p_days: +v.days, p_status: v.status || null, p_note: v.note });
    toast(`تم التطبيق على ${n} عيادة`); refresh();
  });
  document.querySelector('.modal form').prepend(sp.el);
}
function bulkModule(clinics, preset) {
  const sp = scopePicker(clinics, preset);
  formModal('تفعيل / إيقاف صفحة', [{ k: 'module', t: 'الصفحة', type: 'select', req: true, options: S.modules.filter((m) => !m.core).map((m) => [m.code, m.label_ar]) },
    { k: 'mode', t: 'الإجراء', type: 'select', options: [['on', 'فتح الصفحة'], ['off', 'قفل الصفحة'], ['reset', 'رجوع لافتراضي البرنامج']] }], async (v) => {
    const s = validScope(sp.get());
    const n = await rpc('clinicos_platform_set_module', { p_scope: s.scope, p_product: s.product, p_clinics: s.clinics, p_module: v.module, p_enabled: v.mode === 'reset' ? null : v.mode === 'on' });
    toast(s.scope === 'product' ? 'تم تغيير افتراضي البرنامج لكل عياداته' : `تم التطبيق (${n})`); refresh();
  });
  document.querySelector('.modal form').prepend(sp.el);
}
function newAnnouncement(clinics, preset) {
  const sp = scopePicker(clinics, preset);
  formModal('إعلان جديد', [{ k: 'title', t: 'العنوان', req: true, full: true }, { k: 'body', t: 'النص', type: 'textarea', req: true, full: true },
    { k: 'level', t: 'الأهمية', type: 'select', options: Object.entries(LEVEL).map(([k, v]) => [k, v[0]]) }, { k: 'ends', t: 'يختفي في (اختياري)', type: 'date' }], async (v) => {
    const s = validScope(sp.get());
    const ends = v.ends ? new Date(v.ends + 'T23:59:59').toISOString() : null;
    if (s.scope === 'clinics') { for (const c of s.clinics) await rpc('clinicos_platform_announce', { p_scope: 'clinic', p_product: null, p_clinic: c, p_title: v.title, p_body: v.body, p_level: v.level, p_ends_at: ends }); }
    else await rpc('clinicos_platform_announce', { p_scope: s.scope, p_product: s.product, p_clinic: null, p_title: v.title, p_body: v.body, p_level: v.level, p_ends_at: ends });
    toast('تم نشر الإعلان'); refresh();
  });
  document.querySelector('.modal form').prepend(sp.el);
}

/* -------------------------------------------------------------- products */
async function productsPage() {
  const clinics = await rpc('clinicos_platform_clinics');
  const editor = (p = {}) => {
    const f = form([{ k: 'name_ar', t: 'اسم البرنامج', req: true, value: p.name_ar, ph: 'مثال: ClinicOS عيون' },
      ...(p.id ? [] : [{ k: 'code', t: 'الكود (إنجليزي صغير، يظهر في رابط التسجيل)', req: true, ph: 'eye' }]),
      { k: 'tagline', t: 'وصف مختصر', value: p.tagline, full: true }, { k: 'trial_days', t: 'أيام الفترة التجريبية', type: 'number', value: p.trial_days ?? 14 },
      { k: 'accent_color', t: 'اللون', type: 'color', value: p.accent_color || '#0f766e' }, ...(p.id ? [{ k: 'active', t: 'متاح للتسجيل', type: 'checkbox', value: p.active }] : [])]);
    const mods = h('div', { class: 'mod-grid full' }, S.modules.map((m) => h('label', { class: 'mod' }, h('span', {}, m.label_ar, h('div', { class: 'muted', style: 'font-size:11px' }, m.description || '')),
      h('input', { type: 'checkbox', value: m.code, style: 'width:auto', checked: m.core || (p.modules || S.modules.map((x) => x.code)).includes(m.code), disabled: m.core }))));
    f.append(h('div', { class: 'full' }, h('b', {}, 'الصفحات المتاحة في هذا البرنامج:')), mods);
    modal(p.id ? 'تعديل ' + p.name_ar : 'برنامج جديد', f, [{ t: 'حفظ', cls: 'primary', fn: async (close) => {
      if (!f.reportValidity()) return;
      const v = formData(f); v.modules = [...mods.querySelectorAll('input:checked')].map((i) => i.value); v.trial_days = +v.trial_days;
      try { await rpc('clinicos_platform_save_product', { p_id: p.id || null, p_data: v }); close(); toast('تم الحفظ'); refresh(); } catch (e) { toast(errText(e), true); }
    } }]);
  };
  return h('div', {},
    isSuper() ? h('div', { class: 'card' }, h('div', { class: 'row' }, h('div', {}, h('h2', { style: 'margin:0' }, 'البرامج التي تديرها المنصة'),
      h('p', { class: 'muted', style: 'margin:4px 0 0' }, 'كل برنامج يخدم تخصصًا طبيًا مختلفًا بصفحاته وباقاته ورابط تسجيل خاص به، وكلها على نفس المنصة.')), h('span', { class: 'spacer' }),
      h('button', { class: 'btn primary', onclick: () => editor() }, '＋ برنامج جديد'))) : null,
    ...S.products.map((p) => h('div', { class: 'card', style: 'border-inline-start:5px solid ' + (p.accent_color || '#0f766e') },
      h('div', { class: 'row' }, h('b', { style: 'font-size:18px' }, p.name_ar), badge(p.code), statusBadge(p.active ? 'active' : 'suspended'), h('span', { class: 'muted' }, p.tagline || ''), h('span', { class: 'spacer' }),
        h('span', {}, clinics.filter((c) => c.product_id === p.id).length + ' عيادة'), isSuper() ? h('button', { class: 'btn sm', onclick: () => editor(p) }, 'تعديل') : null),
      h('p', {}, 'رابط التسجيل: ', h('input', { readonly: true, value: appUrl(p.code), style: 'direction:ltr;max-width:520px', onclick: (e) => { e.target.select(); navigator.clipboard?.writeText(e.target.value); toast('تم نسخ الرابط'); } })),
      h('div', { class: 'row' }, S.modules.map((m) => badge(m.label_ar, p.modules.includes(m.code) ? 'ok' : ''))), h('p', { class: 'muted' }, 'فترة تجريبية: ' + p.trial_days + ' يوم'))));
}

/* ----------------------------------------------------------------- plans */
async function plansPage() {
  const plans = await q(sb.from('clinicos_platform_plans').select('*').order('price'));
  const pname = (id) => S.products.find((p) => p.id === id)?.name_ar || 'كل البرامج';
  const edit = (p = {}) => formModal(p.id ? 'تعديل باقة' : 'باقة جديدة', [
    { k: 'product', t: 'البرنامج', type: 'select', value: p.product_id || '', options: [['', 'كل البرامج'], ...S.products.map((x) => [x.id, x.name_ar])] },
    { k: 'name', t: 'اسم الباقة', req: true, value: p.name }, { k: 'price', t: 'السعر (ج.م)', type: 'number', req: true, value: p.price ?? '' },
    { k: 'days', t: 'المدة (يوم)', type: 'number', req: true, value: p.duration_days ?? 30 }, { k: 'branches', t: 'عدد الفروع المشمولة', type: 'number', value: p.included_branches ?? 1 },
    { k: 'desc', t: 'وصف', full: true, value: p.description }, { k: 'active', t: 'متاحة', type: 'checkbox', value: p.active ?? true }],
    async (v) => { await rpc('clinicos_platform_save_plan', { p_id: p.id || null, p_product: v.product || null, p_name: v.name, p_price: +v.price, p_days: +v.days, p_branches: +v.branches || 1, p_active: v.active, p_description: v.desc || null }); toast('تم الحفظ'); refresh(); });
  return h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', {}, 'الباقات'), h('span', { class: 'spacer' }), can('super_admin', 'finance_admin') ? h('button', { class: 'btn primary', onclick: () => edit() }, '＋ باقة') : null),
    table([{ t: 'الباقة', k: 'name' }, { t: 'البرنامج', f: (r) => pname(r.product_id) }, { t: 'السعر', f: (r) => r.price ? money(r.price) : 'مجانًا' }, { t: 'المدة', f: (r) => r.duration_days + ' يوم' },
      { t: 'الفروع', k: 'included_branches' }, { t: 'الحالة', f: (r) => statusBadge(r.active ? 'active' : 'suspended') },
      { t: '', f: (r) => can('super_admin', 'finance_admin') ? h('button', { class: 'btn sm', onclick: () => edit(r) }, 'تعديل') : '' }], plans, 'لا توجد باقات'),
    h('p', { class: 'muted' }, 'الباقة المجانية (السعر 0) هي الفترة التجريبية. الباقات تظهر لملاك العيادات في صفحة "الاشتراك".'));
}

/* --------------------------------------------------------------- modules */
async function modulesPage() {
  const clinics = await rpc('clinicos_platform_clinics');
  const toggle = (p, m) => run(async () => {
    await rpc('clinicos_platform_set_module', { p_scope: 'product', p_product: p.id, p_clinics: null, p_module: m.code, p_enabled: !p.modules.includes(m.code) }); refresh();
  }, 'تم — طُبق على كل عيادات البرنامج');
  return h('div', {},
    h('div', { class: 'card' }, h('h2', {}, 'الصفحات المتاحة لكل برنامج'),
      h('p', { class: 'muted' }, 'التغيير هنا يطبق على كل عيادات البرنامج فورًا. لتطبيق تغيير على عيادة واحدة افتحها من صفحة العيادات ← الصفحات، أو استخدم الزر بالأسفل لاختيار عيادات محددة أو كل العيادات.'),
      h('div', { class: 'tbl-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'الصفحة'), S.products.map((p) => h('th', {}, p.name_ar)))),
        h('tbody', {}, S.modules.map((m) => h('tr', {}, h('td', {}, h('b', {}, m.label_ar), m.core ? h('span', { class: 'muted' }, ' (أساسية)') : ''),
          S.products.map((p) => h('td', {}, m.core ? '✔' : h('button', { class: 'btn sm ' + (p.modules.includes(m.code) ? 'primary' : ''), onclick: () => toggle(p, m) }, p.modules.includes(m.code) ? '✔ مفعلة' : 'مقفولة'))))))))),
    h('div', { class: 'card' }, h('button', { class: 'btn primary', onclick: () => bulkModule(clinics, []) }, '🎛️ تفعيل/إيقاف صفحة لكل العيادات أو عيادات محددة')));
}

/* -------------------------------------------------------------- announce */
async function announcePage() {
  const [rows, clinics] = await Promise.all([q(sb.from('clinicos_announcements').select('*').order('created_at', { ascending: false }).limit(100)), rpc('clinicos_platform_clinics')]);
  const target = (r) => r.scope === 'all' ? 'كل العيادات' : r.scope === 'product' ? 'برنامج: ' + (S.products.find((p) => p.id === r.product_id)?.name_ar || '') : 'عيادة: ' + (clinics.find((c) => c.clinic_id === r.clinic_id)?.name || '');
  return h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', {}, 'الإعلانات داخل البرنامج'), h('span', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: () => newAnnouncement(clinics, []) }, '＋ إعلان')),
    table([{ t: 'التاريخ', f: (r) => dt(r.created_at) }, { t: 'العنوان', k: 'title' }, { t: 'الموجه إلى', f: target }, { t: 'الأهمية', f: (r) => badge(...(LEVEL[r.level] || [r.level, ''])) },
      { t: 'ينتهي', f: (r) => d(r.ends_at) }, { t: 'الحالة', f: (r) => statusBadge(r.active ? 'active' : 'suspended') },
      { t: '', f: (r) => h('button', { class: 'btn sm', onclick: () => run(async () => { await q(sb.from('clinicos_announcements').update({ active: !r.active }).eq('id', r.id)); refresh(); }) }, r.active ? 'إيقاف' : 'تفعيل') }], rows, 'لا توجد إعلانات'));
}

/* ---------------------------------------------------------------- admins */
async function adminsPage() {
  const rows = await rpc('clinicos_platform_admins');
  return h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', {}, 'مسؤولو المنصة'), h('span', { class: 'spacer' }),
    isSuper() ? h('button', { class: 'btn primary', onclick: () => formModal('إضافة مسؤول', [{ k: 'email', t: 'البريد (يجب أن يكون مسجلاً في البرنامج)', type: 'email', req: true, full: true },
      { k: 'role', t: 'الدور', type: 'select', options: Object.entries(ROLES) }], async (v) => {
      const uid = await rpc('clinicos_platform_find_user', { p_email: v.email });
      if (!uid) throw new Error('لا يوجد حساب بهذا البريد — اطلب منه إنشاء حساب أولاً');
      await rpc('clinicos_manage_platform_admin', { p_user: uid, p_role: v.role, p_active: true }); toast('تمت الإضافة'); refresh();
    }) }, '＋ مسؤول') : null),
    table([{ t: 'البريد', k: 'email' }, { t: 'الدور', f: (r) => ROLES[r.role] || r.role }, { t: 'الحالة', f: (r) => statusBadge(r.active ? 'active' : 'suspended') },
      { t: '', f: (r) => isSuper() && r.user_id !== S.user.id ? h('button', { class: 'btn sm', onclick: () => run(async () => { await rpc('clinicos_manage_platform_admin', { p_user: r.user_id, p_role: r.role, p_active: !r.active }); refresh(); }) }, r.active ? 'إيقاف' : 'تفعيل') : '' }], rows),
    h('p', { class: 'muted' }, 'بعض العمليات الحساسة (اعتماد فرع جديد، مراجعة دفعة بإيصال) تتطلب مسؤولين مختلفين للأمان.'));
}

/* ---------------------------------------------------------------- events */
async function eventsPage() {
  const rows = await q(sb.from('clinicos_platform_events').select('*').order('created_at', { ascending: false }).limit(300));
  const A = { 'module.set': 'تفعيل/إيقاف صفحة', 'subscription.extend': 'تمديد اشتراكات', 'announcement.created': 'إعلان', 'product.created': 'برنامج جديد', 'product.updated': 'تعديل برنامج', 'plan.saved': 'باقة', 'clinic.product_changed': 'نقل عيادة لبرنامج' };
  const SC = { all: 'كل العيادات', product: 'برنامج', clinic: 'عيادة', clinics: 'عيادات محددة' };
  return h('div', { class: 'card' }, table([{ t: 'الوقت', f: (r) => dt(r.created_at) }, { t: 'العملية', f: (r) => A[r.action] || r.action }, { t: 'النطاق', f: (r) => SC[r.scope] || r.scope || '—' },
    { t: 'التفاصيل', f: (r) => h('code', { style: 'font-size:12px' }, JSON.stringify(r.details || {}).slice(0, 160)) }], rows, 'لا توجد عمليات بعد'));
}

/* ------------------------------------------------- registration codes */
// A doctor can only open a new clinic with a one-time code issued here. The code fixes program, duration (trial/paid) and branches.
async function codesPage() {
  const rows = await q(sb.from('clinicos_registration_codes').select('*, clinicos_products(name_ar), clinics(name)').order('created_at', { ascending: false }).limit(300));
  const now = Date.now();
  const state = (r) => r.used_at ? ['استُخدم', 'ok'] : r.revoked_at ? ['ملغي', 'bad'] : new Date(r.redeem_before) < now ? ['منتهي الصلاحية', 'bad'] : ['متاح', 'info'];
  const issue = () => formModal('إصدار أكواد تسجيل', [
    { k: 'product', t: 'البرنامج', type: 'select', req: true, options: S.products.filter((p) => p.active).map((p) => [p.id, p.name_ar]) },
    { k: 'status', t: 'نوع الاشتراك', type: 'select', options: [['trial', 'فترة تجريبية'], ['active', 'اشتراك مدفوع']] },
    { k: 'days', t: 'مدة الاشتراك (يوم) — تنتهي تلقائيًا بعدها', type: 'number', req: true, value: 14, min: 1 },
    { k: 'branches', t: 'عدد الفروع', type: 'number', value: 1, min: 1 },
    { k: 'valid', t: 'الكود صالح للاستخدام لمدة (يوم)', type: 'number', value: 14, min: 1 },
    { k: 'count', t: 'عدد الأكواد', type: 'number', value: 1, min: 1 },
    { k: 'email', t: 'مخصص لبريد طبيب معين (اختياري — لا يعمل مع غيره)', type: 'email', full: true },
    { k: 'note', t: 'ملاحظة (اسم الطبيب، رقم الإيصال…)', full: true }], async (v) => {
    const res = await rpc('clinicos_platform_issue_registration_codes', { p_product: v.product, p_status: v.status, p_days: +v.days, p_branches: +v.branches || 1, p_count: +v.count || 1, p_valid_days: +v.valid || 14, p_issued_to: v.email || null, p_note: v.note || null });
    const pname = S.products.find((p) => p.id === v.product)?.name_ar;
    const msg = (c) => `مرحبًا دكتور 👋\nتمت دعوتك لاستخدام ${pname}.\n1) افتح الرابط واعمل حسابك: ${appUrl()}?code=${c.code}\n2) كود التسجيل: ${c.code}\n${v.status === 'trial' ? 'فترة تجريبية' : 'اشتراك'} لمدة ${v.days} يوم. الكود صالح حتى ${d(c.redeem_before)} ويُستخدم مرة واحدة.`;
    refresh();
    return () => modal('الأكواد (تظهر مرة واحدة فقط — انسخها الآن)', h('div', {}, res.map((c) => h('div', { class: 'row', style: 'border-bottom:1px solid #eee;padding:8px 0' },
      h('b', { style: 'font-size:18px;direction:ltr;letter-spacing:2px' }, c.code), h('span', { class: 'spacer' }),
      h('button', { class: 'btn sm', onclick: () => navigator.clipboard.writeText(appUrl() + '?code=' + c.code).then(() => toast('تم نسخ الرابط')) }, '📋 الرابط'),
      h('button', { class: 'btn sm', onclick: () => navigator.clipboard.writeText(msg(c)).then(() => toast('تم نسخ الرسالة')) }, '📋 الرسالة'),
      h('button', { class: 'btn sm primary', onclick: () => window.open('https://wa.me/?text=' + encodeURIComponent(msg(c))) }, '💬 واتساب')))), []);
  }, 'إصدار');
  return h('div', {},
    h('div', { class: 'card' }, h('div', { class: 'row' }, h('div', {}, h('h2', { style: 'margin:0' }, 'أكواد تسجيل العيادات'),
      h('p', { class: 'muted', style: 'margin:4px 0 0' }, 'لا يمكن لأي طبيب فتح عيادة بدون كود منك. كل كود يُستخدم مرة واحدة، ويحدد البرنامج والمدة، وعند انتهاء المدة تتحول العيادة للقراءة فقط تلقائيًا.')),
      h('span', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: issue }, '＋ إصدار أكواد'))),
    h('div', { class: 'card' }, table([{ t: 'الكود', f: (r) => h('span', { style: 'direction:ltr' }, '••••-••••-' + r.code_hint) }, { t: 'البرنامج', f: (r) => r.clinicos_products?.name_ar },
      { t: 'النوع', f: (r) => r.subscription_status === 'trial' ? 'تجريبي' : 'مدفوع' }, { t: 'المدة', f: (r) => r.days + ' يوم' }, { t: 'الفروع', k: 'included_branches' },
      { t: 'مخصص لـ', f: (r) => r.issued_to || '—' }, { t: 'صالح حتى', f: (r) => d(r.redeem_before) }, { t: 'الحالة', f: (r) => badge(...state(r)) },
      { t: 'العيادة', f: (r) => r.clinics?.name || '—' }, { t: 'ملاحظة', f: (r) => r.note || '' },
      { t: '', f: (r) => !r.used_at && !r.revoked_at ? h('button', { class: 'btn sm danger', onclick: () => run(async () => { await rpc('clinicos_platform_revoke_registration_code', { p_id: r.id }); refresh(); }, 'تم إلغاء الكود') }, 'إلغاء') : '' }], rows, 'لم تصدر أكواد بعد')));
}

/* --------------------------------------------- platform payments & revenue */
const PAY = { cash: 'نقدي', instapay: 'إنستاباي', vodafone_cash: 'فودافون كاش', bank_transfer: 'تحويل بنكي', card: 'بطاقة', fawry: 'فوري', other: 'أخرى' };
async function recordPayment(clinics, presetId) {
  const plans = await q(sb.from('clinicos_platform_plans').select('*').eq('active', true).order('price'));
  formModal('تسجيل دفعة اشتراك', [
    { k: 'clinic', t: 'العيادة', type: 'select', req: true, full: true, value: presetId, options: clinics.map((c) => [c.clinic_id, c.name + (c.owner_email ? ' — ' + c.owner_email : '')]) },
    { k: 'plan', t: 'الباقة', type: 'select', options: [['', '— بدون باقة —'], ...plans.filter((p) => +p.price > 0).map((p) => [p.id, `${p.name} — ${money(p.price)} — ${p.duration_days} يوم`])] },
    { k: 'amount', t: 'المبلغ المدفوع (ج.م)', type: 'number', req: true, step: '0.01' }, { k: 'days', t: 'تمديد الاشتراك (يوم) — 0 بدون تمديد', type: 'number', value: 30, min: 0 },
    { k: 'method', t: 'طريقة الدفع', type: 'select', options: Object.entries(PAY) }, { k: 'ref', t: 'رقم العملية / الإيصال' },
    { k: 'branches', t: 'عدد الفروع (اختياري)', type: 'number', min: 1 }, { k: 'note', t: 'ملاحظة', full: true }], async (v) => {
    const r = await rpc('clinicos_platform_record_payment', { p_clinic: v.clinic, p_plan: v.plan || null, p_amount: +v.amount, p_method: v.method, p_reference: v.ref || null, p_days: +v.days || 0, p_note: v.note || null, p_branches: v.branches ? +v.branches : null });
    toast(`تم تسجيل الدفعة — إيصال رقم ${r.receipt_no}` + (r.expires_at ? ' — الاشتراك حتى ' + d(r.expires_at) : '')); refresh();
  }, 'تسجيل');
  const f = document.querySelector('.modal form');
  f.elements.plan.addEventListener('change', () => { const p = plans.find((x) => x.id === f.elements.plan.value); if (p) { f.elements.amount.value = p.price; f.elements.days.value = p.duration_days; f.elements.branches.value = p.included_branches || ''; } });
}
function printReceipt(p, clinicName) {
  const w = window.open('', '_blank');
  w.document.write(`<html dir="rtl"><head><meta charset="utf-8"><title>إيصال ${p.receipt_no}</title><style>body{font-family:Cairo,Arial;padding:40px;color:#1f2933}h1{color:#4338ca;margin:0}table{width:100%;border-collapse:collapse;margin-top:20px}td{border:1px solid #ddd;padding:10px}td:first-child{background:#f5f5ff;width:35%}</style></head><body>
  <h1>منصة ClinicOS</h1><p>إيصال استلام اشتراك رقم <b>${p.receipt_no}</b></p>
  <table><tr><td>العيادة</td><td>${esc(clinicName)}</td></tr><tr><td>المبلغ</td><td><b>${money(p.amount)}</b></td></tr><tr><td>طريقة الدفع</td><td>${PAY[p.method] || p.method}</td></tr>
  <tr><td>رقم العملية</td><td>${esc(p.reference || '—')}</td></tr><tr><td>مدة الاشتراك المضافة</td><td>${p.extended_days} يوم</td></tr><tr><td>التاريخ</td><td>${new Date(p.paid_at).toLocaleString('ar-EG')}</td></tr>
  ${p.note ? `<tr><td>ملاحظة</td><td>${esc(p.note)}</td></tr>` : ''}</table><p style="margin-top:40px;color:#888">شكرًا لاشتراككم في ClinicOS</p></body></html>`);
  w.document.close(); setTimeout(() => w.print(), 300);
}
async function paymentsPage() {
  const y = new Date(); const from = new Date(y.getFullYear() - 1, y.getMonth(), 1).toISOString().slice(0, 10);
  const [clinics, pays, rev] = await Promise.all([rpc('clinicos_platform_clinics'), q(sb.from('clinicos_platform_payments').select('*').order('paid_at', { ascending: false }).limit(500)),
    can('super_admin', 'finance_admin') ? rpc('clinicos_platform_revenue', { p_from: from, p_to: y.toISOString().slice(0, 10) }) : Promise.resolve([])]);
  const cname = (id) => clinics.find((c) => c.clinic_id === id)?.name || '—';
  const thisMonth = y.toISOString().slice(0, 7);
  const sum = (arr) => arr.reduce((s, r) => s + +r.total, 0);
  const months = [...new Set(rev.map((r) => r.month))];
  const stat = (l, v) => h('div', { class: 'card stat' }, h('div', { class: 'v' }, v), h('div', { class: 'l' }, l));
  const cols = [{ t: 'رقم الإيصال', k: 'receipt_no' }, { t: 'العيادة', f: (r) => cname(r.clinic_id) }, { t: 'المبلغ', k: 'amount' }, { t: 'الطريقة', f: (r) => PAY[r.method] || r.method },
    { t: 'المرجع', k: 'reference' }, { t: 'أيام', k: 'extended_days' }, { t: 'التاريخ', f: (r) => r.paid_at.slice(0, 10) }, { t: 'ملاحظة', k: 'note' }];
  return h('div', {},
    h('div', { class: 'grid g4' }, stat('إيرادات هذا الشهر', money(sum(rev.filter((r) => r.month === thisMonth)))), stat('إيرادات آخر 12 شهر', money(sum(rev))),
      stat('عدد المدفوعات', pays.length), stat('متوسط الدفعة', money(pays.length ? pays.reduce((s, p) => s + +p.amount, 0) / pays.length : 0))),
    h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', {}, 'المدفوعات'), h('span', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: () => exportCSV('مدفوعات_المنصة', cols, pays) }, '⬇️ تصدير Excel'),
      h('button', { class: 'btn primary', onclick: () => recordPayment(clinics) }, '＋ تسجيل دفعة')),
      h('p', { class: 'muted' }, 'سجّل هنا أي اشتراك تم دفعه (إنستاباي، فودافون كاش، تحويل، نقدي…). التسجيل يمدد اشتراك العيادة تلقائيًا ويطبع إيصالًا. المدفوعات لا يمكن تعديلها أو حذفها.'),
      table([{ t: '#', k: 'receipt_no' }, { t: 'العيادة', f: (r) => cname(r.clinic_id) }, { t: 'المبلغ', f: (r) => h('b', {}, money(r.amount)) }, { t: 'الطريقة', f: (r) => PAY[r.method] || r.method },
        { t: 'المرجع', f: (r) => r.reference || '—' }, { t: 'تمديد', f: (r) => r.extended_days ? r.extended_days + ' يوم' : '—' }, { t: 'التاريخ', f: (r) => dt(r.paid_at) },
        { t: '', f: (r) => h('button', { class: 'btn sm', onclick: () => printReceipt(r, cname(r.clinic_id)) }, '🖨️ إيصال') }], pays, 'لم تُسجل مدفوعات بعد')),
    rev.length ? h('div', { class: 'card' }, h('h2', {}, 'الإيرادات الشهرية حسب البرنامج'),
      table([{ t: 'الشهر', f: (m) => m }, ...S.products.map((p) => ({ t: p.name_ar, f: (m) => money(sum(rev.filter((r) => r.month === m && r.product_name === p.name_ar))) })),
        { t: 'الإجمالي', f: (m) => h('b', {}, money(sum(rev.filter((r) => r.month === m)))) }], months)) : null);
}

window.addEventListener('hashchange', render);
sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_IN' || ev === 'SIGNED_OUT') { S.role = null; render(); } });
render().catch((e) => toast(errText(e), true));

/* ------------------------------------------------------------------ feedback from clinics */
async function feedbackPage() {
  const KIND = { idea: '💡 فكرة', bug: '🐞 مشكلة', question: '❓ سؤال' };
  const ST = { new: ['جديدة', 'warn'], seen: ['اتشافت', 'info'], done: ['اتحلّت', 'ok'] };
  let filter = 'new';
  const wrap = h('div', {});
  const draw = async () => {
    const rows = await rpc('clinicos_platform_feedback', { p_status: filter || null });
    const set = (r, st) => formModal('تحديث الملاحظة', [{ k: 'note', t: 'ردّك أو ملاحظتك (اختياري)', type: 'textarea', full: true, value: r.admin_note || '' }],
      async (v) => { await rpc('clinicos_platform_set_feedback', { p_id: r.id, p_status: st, p_note: v.note || null }); toast('اتحدثت'); draw(); });
    wrap.replaceChildren(
      h('div', { class: 'tabs' }, ...[['new', 'الجديدة'], ['seen', 'اتشافت'], ['done', 'اتحلّت'], ['', 'الكل']].map(([k, t]) => h('button', { class: k === filter ? 'active' : '', onclick: () => { filter = k; draw(); } }, t))),
      rows.length ? null : h('div', { class: 'card empty' }, 'مفيش ملاحظات هنا'),
      ...rows.map((r) => h('div', { class: 'card', style: 'margin:0 0 8px' },
        h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, h('b', {}, KIND[r.kind] || r.kind), badge(...(ST[r.status] || [r.status, ''])), h('span', { class: 'spacer' }), h('span', { class: 'muted', style: 'font-size:12px' }, dt(r.created_at))),
        h('p', { style: 'white-space:pre-wrap;margin:6px 0' }, r.message),
        h('div', { class: 'muted', style: 'font-size:12px' }, `🏥 ${r.clinic_name || '—'} — 👤 ${r.user_name || ''} ${r.user_email || ''} — 📍 ${r.route || ''} — 📱 ${r.device || ''}`),
        r.admin_note ? h('div', { style: 'font-size:13px;margin-top:4px' }, '📝 ' + r.admin_note) : null,
        h('div', { class: 'row', style: 'gap:6px;margin-top:8px' },
          r.status !== 'seen' ? h('button', { class: 'btn sm', onclick: () => set(r, 'seen') }, '👀 اتشافت') : null,
          r.status !== 'done' ? h('button', { class: 'btn sm primary', onclick: () => set(r, 'done') }, '✅ اتحلّت') : null))));
  };
  await draw();
  return wrap;
}
