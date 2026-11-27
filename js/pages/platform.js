import { state, h, rpc, run, toast, table, formModal, modal, d, dt, statusBadge, badge, errText } from '../core.js';

// Platform owner console: every clinic subscribed to ClinicOS
export async function platformPage({ refresh }) {
  const role = state.platformRole;
  const [ov, clinics, queue] = await Promise.all([rpc('clinicos_platform_overview').catch(() => ({})), rpc('clinicos_platform_clinics'),
    rpc('clinicos_branch_approval_queue').catch(() => [])]);
  const now = Date.now();
  const active = clinics.filter((c) => ['active', 'trial'].includes(c.status) && new Date(c.expires_at) > now).length;
  const expSoon = clinics.filter((c) => c.expires_at && new Date(c.expires_at) > now && new Date(c.expires_at) - now < 7 * 86400000).length;
  const stat = (l, v) => h('div', { class: 'card stat' }, h('div', { class: 'v' }, v), h('div', { class: 'l' }, l));
  const canLicense = ['super_admin', 'license_manager'].includes(role);
  let filter = '';
  const listBox = h('div', {});
  const drawList = () => listBox.replaceChildren(table([
    { t: 'العيادة', f: (r) => h('div', {}, h('b', {}, r.name), h('div', { class: 'muted', style: 'font-size:12px' }, r.owner_email || '')) },
    { t: 'الكود', f: (r) => r.clinic_code || '—' }, { t: 'التسجيل', f: (r) => d(r.created_at) },
    { t: 'الاشتراك', f: (r) => h('div', {}, statusBadge(r.status), r.pending_license ? ' ' : null, r.pending_license ? badge('طلب تجديد', 'warn') : null) },
    { t: 'ينتهي', f: (r) => { const left = Math.ceil((new Date(r.expires_at) - now) / 86400000); return h('span', { style: left < 7 ? 'color:#c2410c;font-weight:600' : '' }, d(r.expires_at) + (left > 0 ? ` (${left} يوم)` : '')); } },
    { t: 'فروع', f: (r) => r.branches + ' / ' + r.included_branches }, { t: 'مرضى', k: 'patients' }, { t: 'مستخدمين', k: 'staff' }, { t: 'آخر نشاط', f: (r) => dt(r.last_activity) },
    { t: '', f: (r) => canLicense ? h('div', { class: 'row' },
      h('button', { class: 'btn sm primary', onclick: () => setSub(r) }, 'الاشتراك'),
      h('button', { class: 'btn sm', onclick: () => issueCode(r) }, 'كود تفعيل')) : '' }],
    clinics.filter((c) => !filter || (c.name + ' ' + (c.owner_email || '') + ' ' + (c.clinic_code || '')).toLowerCase().includes(filter.toLowerCase())), 'لا توجد عيادات'));

  const setSub = (r) => {
    const plus = (days) => new Date(Math.max(now, new Date(r.expires_at)) + days * 86400000).toISOString().slice(0, 10);
    formModal('اشتراك ' + r.name, [
      { k: 'status', t: 'الحالة', type: 'select', value: r.status === 'trial' ? 'active' : r.status, options: [['active', 'نشط (مدفوع)'], ['trial', 'تجريبي'], ['suspended', 'موقوف'], ['expired', 'منتهي']] },
      { k: 'until', t: 'ينتهي في', type: 'date', req: true, value: plus(30) },
      { k: 'branches', t: 'عدد الفروع المشمولة', type: 'number', value: r.included_branches, min: 1 },
      { k: 'note', t: 'ملاحظة (مثال: دفع 500 ج نقدي — إيصال 123)', req: true, full: true }],
      async (v) => { await rpc('clinicos_set_clinic_subscription', { p_clinic: r.clinic_id, p_status: v.status, p_expires_at: new Date(v.until + 'T23:59:59').toISOString(), p_included_branches: +v.branches || null, p_note: v.note }); toast('تم تحديث الاشتراك'); refresh(); });
    const f = document.querySelector('.modal form');
    f.append(h('div', { class: 'row full' }, 'اختصارات:', [30, 90, 365].map((n) => h('button', { type: 'button', class: 'btn sm', onclick: () => { f.elements.until.value = plus(n); } }, '+' + n + ' يوم'))));
  };
  const issueCode = (r) => formModal('كود تفعيل لـ ' + r.name, [{ k: 'until', t: 'الاشتراك يمتد حتى', type: 'date', req: true, value: new Date(Math.max(now, new Date(r.expires_at)) + 30 * 86400000).toISOString().slice(0, 10) },
    { k: 'redeem', t: 'صالح للاستخدام حتى', type: 'date', req: true, value: new Date(now + 7 * 86400000).toISOString().slice(0, 10) }], async (v) => {
    const res = await rpc('clinicos_issue_activation_codes', { p_clinics: [r.clinic_id], p_until: new Date(v.until + 'T23:59:59').toISOString(), p_redeem_before: new Date(v.redeem + 'T23:59:59').toISOString(), p_branch: null });
    const code = res?.[0]?.activation_code;
    modal('كود التفعيل (يظهر مرة واحدة)', h('div', {}, h('input', { value: code, onclick: (e) => e.target.select(), style: 'font-size:20px;text-align:center;direction:ltr' }),
      h('p', { class: 'muted' }, 'أرسله لمالك العيادة ليدخله من صفحة "الاشتراك".')), [{ t: '📋 نسخ', fn: () => navigator.clipboard.writeText(code).then(() => toast('تم النسخ')) }]);
  });

  const search = h('input', { placeholder: 'بحث باسم العيادة أو البريد أو الكود…', style: 'max-width:360px', oninput: (e) => { filter = e.target.value; drawList(); } });
  drawList();
  return h('div', {},
    h('div', { class: 'grid g4' }, stat('إجمالي العيادات', clinics.length), stat('اشتراكات سارية', active), stat('تنتهي خلال 7 أيام', expSoon), stat('طلبات تجديد', ov.license_requests ?? 0)),
    queue.length ? h('div', { class: 'card' }, h('h2', {}, 'طلبات فروع جديدة'), table([{ t: 'العيادة', k: 'clinic_name' }, { t: 'الفرع', k: 'branch_name' },
      { t: '', f: (r) => r.can_approve ? h('button', { class: 'btn sm primary', onclick: () => run(async () => { await rpc('clinicos_approve_branch', { p_request_id: r.request_id }); refresh(); }, 'تم اعتماد الفرع') }, 'اعتماد') : h('span', { class: 'muted' }, 'يحتاج اعتماد مسؤول آخر') }], queue)) : null,
    h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', {}, 'العيادات المشتركة'), h('span', { class: 'spacer' }), search), h('div', { style: 'margin-top:10px' }, listBox)));
}
