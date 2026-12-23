import { sb, state, can, h, q, rpc, money, tm, today, table, statusBadge, run, toast, doctors } from '../core.js?v=8defb3c-2612240121';
import { punch } from './attendance.js?v=8defb3c-2612240121';

export async function dashboardPage() {
  const c = state.clinic.clinic_id, b = state.branch.id;
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const end = new Date(start); end.setDate(end.getDate() + 1);
  const stats = h('div', { class: 'grid g4' });
  const stat = (l, v) => h('div', { class: 'card stat' }, h('div', { class: 'v' }, v), h('div', { class: 'l' }, l));

  const tasks = [];
  let appts = [];
  if (can('appointments.read')) tasks.push(q(sb.from('clinicos_appointments').select('id,starts_at,status,reason,patient_id,doctor_id,patients!clinicos_appointments_patient_id_fkey(full_name,phone)')
    .eq('branch_id', b).gte('starts_at', start.toISOString()).lt('starts_at', end.toISOString()).order('starts_at')).then((r) => { appts = r; }));
  let docs = [];
  if (can('appointments.read')) tasks.push(doctors().then((r) => { docs = r || []; }).catch(() => {}));
  let fin = null;
  if (can('reports.financial')) tasks.push(rpc('clinicos_financial_report', { p_clinic: c, p_period: 'monthly', p_anchor: today(), p_branch: b }).then((r) => { fin = r?.[0]; }).catch(() => {}));
  let low = [];
  if (can('inventory.read')) tasks.push(q(sb.from('clinicos_stock_levels').select('*').eq('branch_id', b).eq('is_low', true)).then((r) => { low = r; }).catch(() => {}));
  let patientsCount = null;
  if (can('patients.read')) tasks.push(sb.from('patients').select('id', { count: 'exact', head: true }).eq('clinic_id', c).gte('created_at', new Date(start.getFullYear(), start.getMonth(), 1).toISOString()).then((r) => { patientsCount = r.count; }));
  let online = 0;
  if (can('appointments.read')) tasks.push(sb.from('clinicos_booking_requests').select('id', { count: 'exact', head: true }).eq('branch_id', b).eq('status', 'new').then((r) => { online = r.count || 0; }));
  let joins = 0;
  if (can('staff.manage')) tasks.push(sb.from('clinicos_join_requests').select('id', { count: 'exact', head: true }).eq('clinic_id', c).eq('status', 'pending').then((r) => { joins = r.count || 0; }));
  let transfers = 0;
  if (['owner', 'deputy_owner', 'medical_manager', 'manager'].includes(state.clinic.role)) tasks.push(sb.from('clinicos_doctor_transfers').select('id', { count: 'exact', head: true }).eq('clinic_id', c).eq('status', 'pending').then((r) => { transfers = r.count || 0; }).catch(() => {}));
  let follow = 0, cashOpen = null;
  if (can('appointments.write')) tasks.push(rpc('clinicos_followups_due', { p_branch: b }).then((r) => { follow = (r || []).length; }).catch(() => {}));
  if (can('payments.record') || can('reports.financial')) {
    const y = new Date(Date.now() - 864e5).toLocaleDateString('en-CA');
    tasks.push(Promise.all([sb.from('clinicos_cash_closings').select('day,difference').eq('branch_id', b).order('day', { ascending: false }).limit(1),
      rpc('clinicos_cash_day', { p_branch: b, p_day: y })]).then(([last, yd]) => {
      const l = last.data?.[0];
      if (!yd.closing && (+yd.cash_in || +yd.cash_expenses) ) cashOpen = 'خزنة امبارح ما اتقفلتش';
      else if (l && +l.difference !== 0 && (Date.now() - new Date(l.day)) < 3 * 864e5) cashOpen = `آخر تقفيل خزنة (${l.day}) كان فيه فرق ${l.difference}`;
    }).catch(() => {}));
  }
  let myEmp = null;
  if (can('attendance.record') && (state.clinic.modules || []).includes('hr')) tasks.push(q(sb.from('clinicos_employees').select('id').eq('clinic_id', c).eq('user_id', state.user.id).eq('active', true)).then((r) => { myEmp = r[0] || null; }).catch(() => {}));
  let setup = null;
  if (['owner', 'deputy_owner'].includes(state.clinic.role) && localStorage.getItem('setup_done_' + c) !== '1') tasks.push(setupCard(c, b).then((r) => { setup = r; }).catch(() => {}));
  await Promise.all(tasks);

  stats.append(
    stat('مواعيد اليوم', appts.filter((a) => !['cancelled', 'canceled'].includes(a.status)).length),
    stat('مرضى جدد هذا الشهر', patientsCount ?? '—'),
    fin ? stat('المحصّل هذا الشهر', money(fin.collected)) : stat('—', '—'),
    fin ? stat('المستحق', money(fin.outstanding_as_of_end)) : stat('أصناف قاربت على النفاد', low.length));

  const docName = Object.fromEntries(docs.map((x) => [x.doctor_id, x.label]));
  const liveAppts = appts.filter((a) => !['cancelled', 'canceled'].includes(a.status));
  const perDoc = new Map();
  for (const a of liveAppts) { const k = a.doctor_id || ''; perDoc.set(k, (perDoc.get(k) || 0) + 1); }
  const docChips = perDoc.size ? h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px;margin:4px 0 10px' },
    [...perDoc.entries()].sort((x, y) => y[1] - x[1]).map(([k, n]) => h('span', { class: 'badge', style: 'background:#e6f6f4;color:#0f766e;padding:4px 10px;border-radius:999px;font-size:13px' },
      '👨‍⚕️ ' + (k ? (docName[k] || 'طبيب') : 'بدون طبيب') + ': ' + n + ' حجز'))) : null;
  const attendance = myEmp ? h('div', { class: 'card' }, h('h2', {}, '🕒 الحضور والانصراف'),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', onclick: () => run(() => punch('in', c, b), 'تم تسجيل الحضور') }, '✅ تسجيل حضور'),
      h('button', { class: 'btn', onclick: () => run(() => punch('out', c, b), 'تم تسجيل الانصراف') }, '🚪 تسجيل انصراف'))) : null;

  const conflictsN = state.clinic.role === 'owner' ? (await rpc('clinicos_permission_conflicts', { p_clinic: c }).catch(() => [])).length : 0;
  return h('div', {}, setup, conflictsN ? h('div', { class: 'alert', style: 'background:#fff7ed;color:#9a3412' }, `⚠️ فيه ${conflictsN} تعارض في صلاحيات الموظفين (نفس الشخص بيحصّل وبيصرف) — `, h('a', { href: '#/staff' }, 'راجع الصلاحيات')) : null, cashOpen ? h('div', { class: 'alert' }, '🔐 ' + cashOpen + ' — ', h('a', { href: '#/cash' }, 'افتح تقفيل الخزنة')) : null,
    follow ? h('div', { class: 'alert', style: 'background:#fff7ed;color:#9a3412' }, `📞 فيه ${follow} مريض محتاج متابعة (استدعاء، خطة علاج ما بدأتش، أو جلسة باكدج) — `, h('a', { href: '#/followup' }, 'افتح المتابعة')) : null,
    transfers ? h('div', { class: 'alert' }, `🔁 فيه ${transfers} طلب تحويل مريض لطبيب تاني مستني موافقتك — افتح الجرس 🔔 أو ملف المريض ← «تحويل لطبيب»`) : null, online ? h('div', { class: 'alert', style: 'background:#e6f6f4;color:#0f766e' }, `🌐 لديك ${online} طلب حجز أونلاين جديد — `, h('a', { href: '#/appointments' }, 'مراجعة وتأكيد')) : null, joins ? h('div', { class: 'alert', style: 'background:#e6f6f4;color:#0f766e' }, `👥 لديك ${joins} طلب انضمام جديد من موظفين — `, h('a', { href: '#/staff' }, 'مراجعة الطلبات')) : null, stats, attendance,
    can('appointments.read') ? h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', {}, 'مواعيد اليوم'), h('span', { class: 'spacer' }), h('a', { href: '#/appointments', class: 'btn sm' }, 'كل المواعيد')),
      docChips,
      table([{ t: 'الوقت', f: (r) => tm(r.starts_at) }, { t: 'المريض', f: (r) => h('a', { href: '#/patient/' + r.patient_id }, r.patients?.full_name) },
        { t: 'الطبيب', f: (r) => r.doctor_id ? h('b', {}, docName[r.doctor_id] || 'طبيب') : h('span', { class: 'muted' }, 'بدون تحديد') },
        { t: 'التليفون', f: (r) => r.patients?.phone || '—' }, { t: 'السبب', k: 'reason' }, { t: 'الحالة', f: (r) => statusBadge(r.status) }], appts, 'لا توجد مواعيد اليوم')) : null,
    low.length ? h('div', { class: 'card' }, h('h2', {}, '⚠️ أصناف قاربت على النفاد'),
      table([{ t: 'الصنف', k: 'name' }, { t: 'الرصيد', k: 'on_hand' }, { t: 'الحد الأدنى', k: 'minimum_qty' }], low)) : null);
}

/* first-time setup: what a new clinic still has to fill in, each step opening the right page */
async function setupCard(c, b) {
  const [s, svc, prices, team, pts] = await Promise.all([
    q(sb.from('clinicos_clinic_settings').select('display_name,phone,address,work_days,whatsapp_phone_number_id,online_booking_enabled').eq('clinic_id', c)).then((r) => r[0] || {}),
    sb.from('clinicos_services').select('id', { count: 'exact', head: true }).eq('clinic_id', c).eq('active', true),
    sb.from('clinicos_branch_service_prices').select('service_id', { count: 'exact', head: true }).eq('branch_id', b).gt('price', 0),
    sb.from('clinic_memberships').select('user_id', { count: 'exact', head: true }).eq('clinic_id', c).eq('active', true),
    sb.from('patients').select('id', { count: 'exact', head: true }).eq('clinic_id', c)]);
  const steps = [
    ['بيانات العيادة (الاسم والتليفون والعنوان والعملة)', !!(s.phone && s.address), '#/settings'],
    ['الخدمات وأسعارها في الفرع ده', (svc.count || 0) > 0 && (prices.count || 0) > 0, '#/settings'],
    ['إضافة الأطباء والموظفين (ابعتلهم كود الانضمام)', (team.count || 0) > 1, '#/staff'],
    ['أيام ومواعيد العمل', (s.work_days || []).length > 0, '#/settings'],
    ['تذكير المرضى على واتساب', !!s.whatsapp_phone_number_id, '#/settings'],
    ['تفعيل الحجز الأونلاين (اختياري)', !!s.online_booking_enabled, '#/settings'],
    ['تسجيل أول مريض', (pts.count || 0) > 0, '#/patients'],
  ];
  const done = steps.filter((x) => x[1]).length;
  if (done === steps.length) { localStorage.setItem('setup_done_' + c, '1'); return null; }
  return h('div', { class: 'card', style: 'border:2px solid #0f766e' },
    h('div', { class: 'row' }, h('h2', {}, `🚀 تجهيز العيادة (${done} من ${steps.length})`), h('span', { class: 'spacer' }),
      h('a', { href: '#', class: 'muted', onclick: (e) => { e.preventDefault(); localStorage.setItem('setup_done_' + c, '1'); e.target.closest('.card').remove(); } }, 'إخفاء')),
    h('div', { style: 'height:8px;background:#eef1f4;border-radius:6px;overflow:hidden;margin:6px 0 10px' }, h('div', { style: `height:100%;width:${Math.round(done / steps.length * 100)}%;background:#0f766e` })),
    ...steps.map(([t, ok, href]) => h('div', { class: 'row', style: 'padding:4px 0' }, h('span', {}, ok ? '✅' : '⬜'), ok ? h('span', { class: 'muted' }, t) : h('a', { href }, t))));
}
