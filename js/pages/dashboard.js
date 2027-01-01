import { sb, state, can, h, q, rpc, money, tm, today, table, statusBadge, run, toast, doctors } from '../core.js?v=97e3fb0-2701012340';
import { punch } from './attendance.js?v=97e3fb0-2701012340';
import { navRoutes } from '../app.js?v=97e3fb0-2701012340';

export async function dashboardPage() {
  const c = state.clinic.clinic_id, b = state.branch.id;
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const end = new Date(start); end.setDate(end.getDate() + 1);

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
  let cashToday = null;
  if (can('payments.record') || can('reports.financial')) tasks.push(rpc('clinicos_cash_day', { p_branch: b, p_day: today() }).then((r) => {
    const m = Object.values(r?.methods || {}).reduce((x, v) => x + (+v || 0), 0);
    cashToday = m || +r?.cash_in || 0;
  }).catch(() => {}));
  let myEmp = null;
  if (can('attendance.record') && (state.clinic.modules || []).includes('hr')) tasks.push(q(sb.from('clinicos_employees').select('id').eq('clinic_id', c).eq('user_id', state.user.id).eq('active', true)).then((r) => { myEmp = r[0] || null; }).catch(() => {}));
  let setup = null;
  if (['owner', 'deputy_owner'].includes(state.clinic.role) && localStorage.getItem('setup_done_' + c) !== '1') tasks.push(setupCard(c, b).then((r) => { setup = r; }).catch(() => {}));
  await Promise.all(tasks);

  const liveAppts = appts.filter((a) => !['cancelled', 'canceled'].includes(a.status));
  const waiting = appts.filter((a) => a.status === 'checked_in').length;
  const arrived = appts.filter((a) => ['checked_in', 'in_progress', 'completed'].includes(a.status)).length;
  const docName = Object.fromEntries(docs.map((x) => [x.doctor_id, x.label]));
  const perDoc = new Map();
  for (const a of liveAppts) { const k = a.doctor_id || ''; perDoc.set(k, (perDoc.get(k) || 0) + 1); }
  const docChips = perDoc.size ? h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px;margin:4px 0 10px' },
    [...perDoc.entries()].sort((x, y) => y[1] - x[1]).map(([k, n]) => h('span', { class: 'badge', style: 'background:#e6f6f4;color:#0f766e;padding:4px 10px;border-radius:999px;font-size:13px' },
      '👨‍⚕️ ' + (k ? (docName[k] || 'طبيب') : 'بدون طبيب') + ': ' + n + ' حجز'))) : null;
  const attendance = myEmp ? h('div', { class: 'hm-card' }, h('div', { class: 'hm-sec-t' }, 'الحضور والانصراف'),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', onclick: () => run(() => punch('in', c, b), 'تم تسجيل الحضور') }, '✅ تسجيل حضور'),
      h('button', { class: 'btn', onclick: () => run(() => punch('out', c, b), 'تم تسجيل الانصراف') }, '🚪 تسجيل انصراف'))) : null;
  const conflictsN = state.clinic.role === 'owner' ? ((await rpc('clinicos_permission_conflicts', { p_clinic: c }).catch(() => [])) || []).length : 0;

  /* ── 1) greeting + patient search ── */
  const hr = new Date().getHours();
  const meta = state.user?.user_metadata || {};
  const who = meta.full_name || meta.name || (state.user?.email || '').split('@')[0] || '';
  const hello = h('div', { class: 'hm-hello' },
    h('div', { class: 'hm-date' }, new Date().toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long' }) + (state.branch?.name ? ' · ' + state.branch.name : '')),
    h('div', { class: 'hm-hi' }, (hr < 12 ? 'صباح الخير' : 'مساء الخير') + (who ? ' يا ' + who : '')));
  let search = null;
  if (can('patients.read')) {
    const res = h('div', { class: 'hm-res' });
    let tmr = null;
    const inp = h('input', { type: 'search', placeholder: 'ابحث عن مريض بالاسم أو الموبايل', 'aria-label': 'بحث عن مريض', oninput: (e) => {
      clearTimeout(tmr); const v = e.target.value.trim().replace(/[%,()]/g, '');
      if (v.length < 2) return res.replaceChildren();
      tmr = setTimeout(async () => {
        const r = await q(sb.from('patients').select('id,full_name,phone').eq('clinic_id', c).or(`full_name.ilike.%${v}%,phone.ilike.%${v}%`).order('full_name').limit(6)).catch(() => []);
        res.replaceChildren(...(r.length ? r.map((p) => h('a', { href: '#/patient/' + p.id }, h('b', {}, p.full_name), h('span', { class: 'muted' }, p.phone || ''))) : [h('div', { class: 'muted', style: 'padding:8px' }, 'مفيش مريض بالاسم ده')]));
      }, 250);
    } });
    search = h('div', { class: 'hm-search' }, h('span', { 'aria-hidden': 'true' }, '🔍'), inp, res);
  }

  /* ── 2) three quick numbers ── */
  const kpi = (l, v, sub, tone, href) => h(href ? 'a' : 'div', { class: 'hm-kpi' + (tone === 'main' ? ' main' : ''), href },
    h('div', { class: 'l' }, l), h('div', { class: 'v' + (String(v).length > 5 ? ' sm' : ''), style: tone && tone !== 'main' ? 'color:' + tone : '' }, v), sub ? h('div', { class: 'l' }, sub) : null);
  const kpis = h('div', { class: 'hm-kpis' },
    can('appointments.read') ? kpi('مواعيد النهارده', liveAppts.length, arrived + ' حضروا', 'main', '#/appointments') : kpi('مرضى جدد الشهر ده', patientsCount ?? '—', null, 'main'),
    cashToday != null ? kpi('اتحصل النهارده', money(cashToday), null, '#15803d', '#/cash') : kpi('مرضى جدد الشهر ده', patientsCount ?? '—', null, '#4338ca', '#/patients'),
    can('appointments.write') ? kpi('في الاستقبال', waiting, 'مستنيين', waiting ? '#b45309' : null, '#/reception')
      : fin ? kpi('المستحق', money(fin.outstanding_as_of_end), null, '#b91c1c', '#/billing') : kpi('أصناف قربت تخلص', low.length, null, low.length ? '#b45309' : null, '#/inventory'));

  /* ── 3) every section as icons, grouped, with live numbers ── */
  const badges = { reception: waiting, appointments: liveAppts.length, followup: follow, inventory: low.length, staff: joins };
  const subs = { cash: cashToday != null ? money(cashToday) : null, billing: fin && +fin.outstanding_as_of_end ? 'مستحق ' + money(fin.outstanding_as_of_end) : null, inventory: low.length ? low.length + ' قربوا يخلصوا' : null,
    followup: follow ? follow + ' متابعة' : null, reception: waiting ? waiting + ' مستنيين' : null, appointments: liveAppts.length ? liveAppts.length + ' النهارده' : null, staff: joins ? joins + ' طلب انضمام' : null };
  const COLORS = { reception: '#0f766e', appointments: '#0369a1', patients: '#4338ca', followup: '#0e7490', offers: '#db2777', 'my-earnings': '#15803d', doctors: '#0f766e', lab: '#0891b2',
    billing: '#15803d', cash: '#166534', insurance: '#7c3aed', expenses: '#b45309', packages: '#c2410c', pricing: '#be185d', reports: '#7c3aed',
    inventory: '#a16207', hr: '#1d4ed8', messages: '#475569', staff: '#334155', audit: '#475569', settings: '#334155', subscription: '#0f766e', guide: '#64748b' };
  const groups = []; let cur = null;
  for (const r of navRoutes()) {
    if (r.sep) { cur = { t: r.sep === 'مساعدة' ? (cur && groups.length ? null : r.sep) : r.sep, items: [] }; if (cur.t) groups.push(cur); else cur = groups[groups.length - 1]; continue; }
    if (!cur) { cur = { t: '', items: [] }; groups.push(cur); }
    cur.items.push(r);
  }
  const tile = (r) => h('a', { class: 'hm-tile', href: '#/' + r.path, style: `--c:${COLORS[r.path] || '#0f766e'}` },
    h('span', { class: 'ic' }, h('span', { class: 'em' }, r.icon), badges[r.path] ? h('i', {}, badges[r.path] > 99 ? '99+' : badges[r.path]) : null),
    h('span', { class: 'lb' }, r.t), subs[r.path] ? h('span', { class: 'sb' }, subs[r.path]) : null);
  const sections = groups.filter((g) => g.items.length).map((g) => h('div', { class: 'hm-sec' }, g.t ? h('div', { class: 'hm-sec-t' }, g.t) : null, h('div', { class: 'hm-grid' }, g.items.map(tile))));

  /* ── 4) what needs attention ── */
  const att = [];
  const item = (tone, txt, href, link) => att.push(h('div', { class: 'hm-att' }, h('span', { class: 'dot', style: 'background:' + tone }), h('span', { class: 'spacer', style: 'flex:1' }, txt), href ? h('a', { href }, link || 'افتح') : null));
  if (conflictsN) item('#d97706', `فيه ${conflictsN} تعارض في صلاحيات الموظفين (نفس الشخص بيحصّل وبيصرف)`, '#/staff', 'راجع');
  if (cashOpen) item('#dc2626', cashOpen, '#/cash', 'الخزنة');
  if (follow) item('#d97706', `${follow} مريض محتاج متابعة`, '#/followup');
  if (transfers) item('#0369a1', `${transfers} طلب تحويل مريض لطبيب تاني مستني موافقتك`, null);
  if (online) item('#0f766e', `${online} طلب حجز أونلاين جديد`, '#/appointments', 'راجع');
  if (joins) item('#0f766e', `${joins} طلب انضمام من موظفين`, '#/staff', 'راجع');
  if (low.length) item('#d97706', `${low.length} صنف قربوا يخلصوا من المخزن`, '#/inventory');
  if (fin && +fin.outstanding_as_of_end) item('#dc2626', 'فلوس مستحقة على المرضى: ' + money(fin.outstanding_as_of_end), '#/billing', 'الفواتير');
  const attention = att.length ? h('div', { class: 'hm-card' }, h('div', { class: 'hm-sec-t' }, 'محتاج انتباهك', h('span', { class: 'hm-count' }, att.length)), ...att) : null;

  return h('div', { class: 'hm' }, h('div', { class: 'hm-hero' }, hello, search, kpis), attention, attendance, ...sections, setup,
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
