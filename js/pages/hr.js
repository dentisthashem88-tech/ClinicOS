import { payTab } from './paytab.js?v=ccc2b68-2612291133';
import { balancesTab, myBalanceCard, rosterTab, targetsTab, myTargetsCard } from './hrplus.js?v=ccc2b68-2612291133';
import { sb, state, can, h, q, rpc, run, toast, table, formModal, money, d, dt, tm, statusBadge, members, ROLE_AR, today, errText, dw } from '../core.js?v=ccc2b68-2612291133';
import { punch, adjustmentsTab, myAdjustments, PROOF } from './attendance.js?v=ccc2b68-2612291133';
import { whoSwitch, byWho, empExtraFields, empExtraValues, todayBoard, doctorDayOff, payslipModal, reviewModal, myMonthReport, PAY, TYPE } from './hrx.js?v=ccc2b68-2612291133';

export async function hrPage() {
  const c = state.clinic.clinic_id, b = state.branch.id;
  const tabs = [['me', 'حضوري وإجازاتي', can('attendance.record')], ['emp', 'الموظفين', can('hr.read')], ['att', 'الحضور', can('attendance.manage')],
    ['leave', 'طلبات الإجازة', can('attendance.manage')], ['adj', '⏱️ الخصومات والإضافي', can('payroll.manage') || can('attendance.manage')], ['pay', '💼 المرتبات والنسب', can('payroll.manage')], ['payroll', 'كشف المرتبات', can('payroll.manage')], ['comm', 'عمولات الأطباء', can('payroll.manage')],
    ['bal', '🌴 رصيد الإجازات', can('attendance.manage') || can('hr.read')], ['roster', '📅 جدول الشيفتات', true], ['targets', '🎯 الأهداف', can('hr.read')]].filter((t) => t[2]);
  let tab = tabs[0][0], who = 'all';
  const bar = h('div', { class: 'tabs' }), body = h('div', {}), whoBox = h('div', {});
  const draw = async () => {
    bar.replaceChildren(...tabs.map(([k, t]) => h('button', { class: k === tab ? 'active' : '', onclick: () => { tab = k; draw(); } }, t)));
    whoBox.replaceChildren(['emp', 'att', 'leave', 'payroll'].includes(tab) ? whoSwitch(() => who, (v) => { who = v; draw(); }) : '');
    try { body.replaceChildren(await ({ me, emp, att, leave, adj, payroll, comm, pay: () => payTab(c, b), bal: () => balancesTab(c), roster: () => rosterTab(c), targets: () => targetsTab(c) })[tab]()); } catch (e) { body.replaceChildren(h('div', { class: 'empty' }, errText(e))); }
  };
  const emps = () => q(sb.from('clinicos_employees').select('*').eq('clinic_id', c).order('full_name'));
  const empsW = async () => (await emps()).filter(byWho(who));

  async function me() {
    const uid = state.user.id;
    const mine = (await q(sb.from('clinicos_employees').select('*').eq('clinic_id', c).eq('user_id', uid)))[0];
    if (!mine) return h('div', { class: 'empty' }, 'حسابك غير مرتبط بملف موظف — اطلب من الإدارة إضافتك في تبويب الموظفين');
    const [att, lv] = await Promise.all([q(sb.from('clinicos_attendance').select('*').eq('employee_id', mine.id).order('work_date', { ascending: false }).limit(31)),
      q(sb.from('clinicos_leave_requests').select('*').eq('employee_id', mine.id).order('created_at', { ascending: false }))]);
    const [balCard, tgCard] = await Promise.all([myBalanceCard(c).catch(() => null), myTargetsCard(c).catch(() => null)]);
    return h('div', {}, balCard, tgCard, h('div', { class: 'row', style: 'margin-bottom:12px' },
      h('button', { class: 'btn primary', onclick: () => run(async () => { await punch('in', c, b); draw(); }, 'تم تسجيل الحضور') }, '✅ حضور'),
      h('button', { class: 'btn', onclick: () => run(async () => { await punch('out', c, b); draw(); }, 'تم تسجيل الانصراف') }, '🚪 انصراف'),
      h('button', { class: 'btn', onclick: () => leaveForm(null) }, '🌴 طلب إجازة / إذن')),
      h('p', { class: 'muted', style: 'font-size:13px' }, 'لو العيادة طالبة كود QR: اضغط حضور أو انصراف والبرنامج هيفتح الكاميرا، وجّهها على الكود المعلّق في العيادة (اسمح بالكاميرا لو طلب). لو اتأخرت أو هتمشي بدري بإذن، اطلب "إذن تأخير" أو "إذن انصراف مبكر" عشان ما يتخصمش.'),
      h('h3', {}, 'آخر 31 يوم'), table([{ t: 'اليوم', f: (r) => dw(r.work_date) }, { t: 'حضور', f: (r) => tm(r.check_in) }, { t: 'انصراف', f: (r) => tm(r.check_out) },
        { t: 'الحالة', f: (r) => statusBadge(r.status) }, { t: 'تأخير', f: (r) => r.late_minutes ? r.late_minutes + ' د' : '' },
        { t: 'بدري', f: (r) => r.early_minutes ? r.early_minutes + ' د' : '' }, { t: 'إضافي', f: (r) => r.overtime_minutes ? r.overtime_minutes + ' د' : '' }], att),
      await myMonthReport(c),
      await myAdjustments(mine.id),
      h('h3', {}, 'طلبات الإجازة والأذونات'), leaveTable(lv));
  }
  const LK = { late_permission: 'إذن تأخير', early_permission: 'إذن انصراف مبكر', annual: 'اعتيادية', sick: 'مرضية', casual: 'عارضة', unpaid: 'اعتذار / يوم بدون أجر', other: 'أخرى' };
  const leaveForm = (empId) => formModal('طلب إجازة / إذن', [{ k: 'kind', t: 'النوع', type: 'select', options: Object.entries(LK) }, { k: 'from', t: 'من', type: 'date', req: true, value: today() },
    { k: 'to', t: 'إلى', type: 'date', req: true, value: today() }, { k: 'reason', t: 'السبب', type: 'textarea', full: true }],
    async (v) => { await rpc('clinicos_request_leave', { p_clinic: c, p_kind: v.kind, p_from: v.from, p_to: v.to, p_reason: v.reason || null, p_employee: empId }); toast('تم إرسال الطلب'); draw(); });
  let leaveDocs = [];
  const leaveTable = (rows, names = {}, manage = false) => table([
    ...(manage ? [{ t: 'الموظف', f: (r) => names[r.employee_id] }] : []), { t: 'النوع', f: (r) => LK[r.kind] }, { t: 'من', f: (r) => d(r.starts_on) }, { t: 'إلى', f: (r) => d(r.ends_on) },
    { t: 'السبب', k: 'reason' }, { t: 'الحالة', f: (r) => statusBadge(r.status) },
    ...(manage ? [{ t: '', f: (r) => r.status === 'pending' ? h('div', { class: 'row' },
      h('button', { class: 'btn sm primary', onclick: () => run(async () => { await rpc('clinicos_decide_leave', { p_request: r.id, p_approve: true, p_note: null });
        const e = leaveDocs.find((x) => x.id === r.employee_id);
        if (e?.staff_type === 'doctor' && e.user_id && confirm('ده طبيب — تحب تحوّل أو تلغي مواعيده يوم ' + d(r.starts_on) + '؟')) doctorDayOff(c, e, draw, r.starts_on); else draw(); }, 'تمت الموافقة') }, 'موافقة'),
      h('button', { class: 'btn sm danger', onclick: () => formModal('رفض الإجازة', [{ k: 'n', t: 'سبب الرفض', req: true, full: true }], async (v) => { await rpc('clinicos_decide_leave', { p_request: r.id, p_approve: false, p_note: v.n }); draw(); }) }, 'رفض')) : (r.decision_note || '') }] : [])],
    rows, 'لا توجد طلبات');

  async function emp() {
    const [allRows, mem] = await Promise.all([emps(), members()]);
    const rows = allRows.filter(byWho(who));
    const email = Object.fromEntries(mem.map((m) => [m.user_id, m.email + ' — ' + (ROLE_AR[m.role] || m.role)]));
    const branches = state.clinic.branches;
    const fields = (e = {}) => [{ k: 'full_name', t: 'الاسم', req: true, value: e.full_name }, { k: 'job_title', t: 'الوظيفة', req: true, value: e.job_title },
      { k: 'user_id', t: 'حساب الدخول المرتبط (اختياري)', type: 'select', value: e.user_id, options: [['', '— بدون —'], ...mem.filter((m) => m.user_id === e.user_id || !allRows.some((x) => x.user_id === m.user_id && x.active)).map((m) => [m.user_id, email[m.user_id]])] },
      { k: 'branch_id', t: 'الفرع', type: 'select', value: e.branch_id, options: branches.map((x) => [x.id, x.name]) },
      { k: 'base_salary', t: 'المرتب الأساسي', type: 'number', value: e.base_salary }, { k: 'phone', t: 'التليفون', value: e.phone },
      { k: 'hire_date', t: 'تاريخ التعيين', type: 'date', value: e.hire_date }, { k: 'shift_start', t: 'بداية الشيفت', type: 'time', value: e.shift_start?.slice(0, 5) },
      { k: 'shift_end', t: 'نهاية الشيفت', type: 'time', value: e.shift_end?.slice(0, 5) }, { k: 'grace_minutes', t: 'سماحية التأخير (دقيقة)', type: 'number', value: e.grace_minutes ?? 15 }, ...empExtraFields(e)];
    const save = (e) => async (v) => {
      const row = { full_name: v.full_name, job_title: v.job_title, user_id: v.user_id || null, branch_id: v.branch_id, base_salary: +v.base_salary || 0, phone: v.phone || null,
        hire_date: v.hire_date || null, shift_start: v.shift_start || null, shift_end: v.shift_end || null, grace_minutes: +v.grace_minutes || 0, ...empExtraValues(v) };
      if (e) await q(sb.from('clinicos_employees').update(row).eq('id', e.id)); else await q(sb.from('clinicos_employees').insert({ ...row, clinic_id: c, active: true }));
      toast('تم الحفظ'); draw();
    };
    const linked = (u, self) => allRows.some((x) => x.user_id === u && x.active && x.id !== self?.id);
    const setActive = (r, on) => run(async () => { await q(sb.from('clinicos_employees').update({ active: on }).eq('id', r.id)); draw(); }, on ? 'تم تفعيل الموظف' : 'تم إيقاف الموظف');
    const del = (r) => { if (confirm('حذف ملف "' + r.full_name + '" نهائيًا؟ (ينفع بس لو الملف ملوش حضور ولا مرتبات)')) run(async () => { await rpc('clinicos_delete_employee', { p_employee: r.id }); draw(); }, 'تم حذف الملف'); };
    const unlinkedMembers = mem.filter((m) => m.active && !allRows.some((x) => x.user_id === m.user_id && x.active));
    const notLinked = rows.filter((r) => r.active && !r.user_id);
    return h('div', {}, can('hr.manage') ? h('button', { class: 'btn primary', style: 'margin-bottom:10px', onclick: () => formModal('موظف جديد', fields(), save(null)) }, '＋ موظف') : null,
      notLinked.length && can('hr.manage') ? h('div', { class: 'alert' }, `⚠️ ${notLinked.length} ملف موظف مش مربوط بحساب دخول، فالموظف ده مش هيقدر يسجّل حضور من موبايله. اضغط "تعديل" واختار حسابه من "حساب الدخول المرتبط".`,
        unlinkedMembers.length ? ' الحسابات اللي لسه من غير ملف: ' + unlinkedMembers.map((m) => m.full_name || m.email).join('، ') : '') : null,
      table([{ t: 'الاسم', k: 'full_name' }, { t: 'النوع', f: (r) => TYPE[r.staff_type] || TYPE.staff }, { t: 'الوظيفة', k: 'job_title' }, { t: 'الحساب', f: (r) => r.user_id ? email[r.user_id] || '✔' : h('span', { style: 'color:#b42318' }, '⚠️ غير مربوط') },
        { t: 'الشيفت', f: (r) => r.shift_start ? r.shift_start.slice(0, 5) + ' - ' + (r.shift_end || '').slice(0, 5) : '—' },
        { t: 'أيام الشغل', f: (r) => r.work_days ? r.work_days.map((x) => ['أحد','إتنين','تلات','أربع','خميس','جمعة','سبت'][x]).join('، ') : 'كل الأيام' },
        ...(can('payroll.manage') ? [{ t: 'المحاسبة', f: (r) => PAY[r.pay_type] || PAY.salary }, { t: 'المرتب', f: (r) => r.pay_type === 'commission' ? '—' : money(r.base_salary) }] : []), { t: 'الحالة', f: (r) => statusBadge(r.active ? 'active' : 'suspended') },
        { t: '', f: (r) => can('hr.manage') ? h('div', { class: 'row', style: 'gap:4px' },
          h('button', { class: 'btn sm', onclick: () => formModal('تعديل ' + r.full_name, fields(r), save(r)) }, 'تعديل'),
          r.active ? h('button', { class: 'btn sm danger', onclick: () => { if (confirm('إيقاف "' + r.full_name + '"؟ مش هيقدر يسجّل حضور ومش هيدخل في المرتبات الجديدة، وسجله القديم بيفضل محفوظ.')) setActive(r, false); } }, 'إيقاف')
            : h('button', { class: 'btn sm', onclick: () => { if (!r.user_id || !linked(r.user_id, r)) setActive(r, true); else toast('الحساب ده مربوط بملف تاني شغال', true); } }, 'تفعيل'),
          h('button', { class: 'btn sm', title: 'حذف ملف اتعمل بالغلط', onclick: () => del(r) }, '🗑️')) : '' }], rows, 'لا يوجد موظفين'),
      can('staff.manage') ? h('p', { class: 'muted' }, 'إيقاف ملف الموظف بيوقف الحضور والمرتب. عشان تقفل دخوله على البرنامج كمان: المستخدمين والصلاحيات ← "إيقاف" قدام حسابه.') : null);
  }
  async function att() {
    let month = today().slice(0, 7);
    const box = h('div', {});
    const load = async () => {
      const [sum, rowsAll, esAll] = await Promise.all([rpc('clinicos_attendance_summary', { p_clinic: c, p_month: month + '-01' }),
        q(sb.from('clinicos_attendance').select('*').eq('clinic_id', c).gte('work_date', month + '-01').lte('work_date', month + '-31').order('work_date', { ascending: false })), emps()]);
      const es = esAll.filter(byWho(who)); const ids = new Set(es.map((e) => e.id)); const rows = rowsAll.filter((r) => ids.has(r.employee_id));
      const names = Object.fromEntries(es.map((e) => [e.id, e.full_name])); const nameSet = new Set(es.map((e) => e.full_name));
      box.replaceChildren(await todayBoard({ c, list: es, redraw: load }), h('h3', {}, 'ملخص الشهر'), table([{ t: 'الموظف', k: 'full_name' }, { t: 'أيام حضور', k: 'present_days' }, { t: 'أيام تأخير', k: 'late_days' },
        { t: 'غياب', k: 'absent_days' }, { t: 'إجازات', k: 'leave_days' }, { t: 'دقائق تأخير', k: 'late_minutes' }, { t: 'ساعات عمل', k: 'worked_hours' }], sum.filter((x) => who === 'all' || nameSet.has(x.full_name))),
        h('h3', {}, 'السجل اليومي'), table([{ t: 'اليوم', f: (r) => dw(r.work_date) }, { t: 'الموظف', f: (r) => names[r.employee_id] }, { t: 'حضور', f: (r) => tm(r.check_in) },
          { t: 'انصراف', f: (r) => tm(r.check_out) }, { t: 'الحالة', f: (r) => statusBadge(r.status) }, { t: 'الطريقة', f: (r) => r.method === 'manual' ? 'يدوي' + (r.corrected ? ' (معدّل)' : '') : (PROOF[r.proof] || 'ذاتي') + (r.check_in_dist_m != null ? ` (${r.check_in_dist_m} م)` : '') }], rows));
    };
    const es = await emps();
    const manual = h('button', { class: 'btn primary', onclick: () => formModal('تسجيل/تعديل حضور (يتطلب سببًا ويُسجل في المراجعة)', [
      { k: 'emp', t: 'الموظف', type: 'select', req: true, options: es.map((e) => [e.id, e.full_name]) }, { k: 'date', t: 'اليوم', type: 'date', value: today() },
      { k: 'status', t: 'الحالة', type: 'select', options: [['present', 'حاضر'], ['late', 'متأخر'], ['absent', 'غائب'], ['leave', 'إجازة'], ['holiday', 'عطلة'], ['half_day', 'نصف يوم']] },
      { k: 'in', t: 'وقت الحضور', type: 'time' }, { k: 'out', t: 'وقت الانصراف', type: 'time' }, { k: 'reason', t: 'السبب (إجباري)', type: 'textarea', req: true, full: true }],
      async (v) => {
        const ts = (t) => t ? new Date(v.date + 'T' + t).toISOString() : null;
        await rpc('clinicos_record_attendance', { p_employee: v.emp, p_branch: b, p_date: v.date, p_status: v.status, p_check_in: ts(v.in), p_check_out: ts(v.out), p_reason: v.reason }); toast('تم التسجيل'); load();
      }) }, '✏️ تسجيل يدوي');
    const mI = h('input', { type: 'month', value: month, style: 'width:auto', onchange: (e) => { month = e.target.value; load(); } });
    await load();
    return h('div', {}, h('div', { class: 'row' }, mI, h('span', { class: 'spacer' }), manual), box);
  }
  async function leave() {
    const [rowsAll, es] = await Promise.all([q(sb.from('clinicos_leave_requests').select('*').eq('clinic_id', c).order('created_at', { ascending: false })), empsW()]);
    const names = Object.fromEntries(es.map((e) => [e.id, e.full_name])); const rows = rowsAll.filter((r) => names[r.employee_id]);
    leaveDocs = es;
    return h('div', {}, h('button', { class: 'btn', style: 'margin-bottom:10px', onclick: () => formModal('إجازة لموظف', [{ k: 'e', t: 'الموظف', type: 'select', options: es.map((e) => [e.id, e.full_name]) }], async (v) => leaveForm(v.e), 'التالي') }, '＋ إجازة لموظف'),
      leaveTable(rows, names, true));
  }
  async function adj() { return adjustmentsTab({ c, emps, draw }); }
  async function payroll() {
    const [runs, slipsAll, es, pendAdj] = await Promise.all([q(sb.from('clinicos_payroll_runs').select('*').eq('clinic_id', c).order('period', { ascending: false })),
      q(sb.from('clinicos_payslips').select('*').eq('clinic_id', c)), emps(),
      q(sb.from('clinicos_attendance_adjustments').select('work_date').eq('clinic_id', c).eq('status', 'pending')).catch(() => [])]);
    const names = Object.fromEntries(es.map((e) => [e.id, e.full_name])); const empOf = Object.fromEntries(es.map((e) => [e.id, e]));
    const slips = slipsAll.filter((s) => who === 'all' || (empOf[s.employee_id]?.staff_type || 'staff') === who);
    const wrap = h('div', {}, h('button', { class: 'btn primary', onclick: () => formModal('مسير مرتبات جديد', [{ k: 'period', t: 'الشهر', type: 'month', req: true, value: today().slice(0, 7) }], async (v) => {
      const runRow = (await q(sb.from('clinicos_payroll_runs').insert({ clinic_id: c, period: v.period, status: 'draft' }).select()))[0];
      const act = es.filter((e) => e.active && +e.base_salary > 0 && e.pay_type !== 'commission');
      if (act.length) await q(sb.from('clinicos_payslips').insert(act.map((e) => ({ clinic_id: c, run_id: runRow.id, employee_id: e.id, base_amount: e.base_salary, bonus: 0, deductions: 0 }))));
      toast('تم إنشاء المسير'); draw();
    }) }, '＋ مسير مرتبات'), h('p', { class: 'muted' }, 'الاعتماد والصرف يجب أن يتم بواسطة شخصين مختلفين (فصل المهام). كل مكافأة أو خصم لازم يتكتب سببه، والموظف بيشوفه في «تقرير الشهر» بعد الاعتماد. الأطباء اللي على «نسبة فقط» مش بيدخلوا مسير المرتبات — نسبتهم في «عمولات الأطباء».'));
    for (const r of runs) {
      const ss = slips.filter((s) => s.run_id === r.id); const net = ss.reduce((s, x) => s + +x.base_amount + +x.bonus - +x.deductions, 0);
      wrap.append(h('div', { class: 'card', style: 'margin-top:10px' }, h('div', { class: 'row' }, h('b', {}, 'مرتبات ' + r.period), statusBadge(r.status), h('span', { class: 'spacer' }), h('b', {}, money(r.approved_net ?? net)),
        r.status === 'draft' ? h('button', { class: 'btn sm', title: 'يضيف أي موظف بمرتب ناقص، ويحدّث المرتب الأساسي لو اتغير، ويشيل اللي ساب أو بقى بالنسبة بس', onclick: () => run(async () => { const x = await rpc('clinicos_refresh_payroll', { p_run: r.id });
          toast(`اتحدّث الكشف: اتضاف ${x.added}، اتعدّل مرتب ${x.updated}، اتشال ${x.removed}` + (x.kept ? ` (${x.kept} ساب أو بقى بالنسبة بس وعليه مكافأة أو خصم — راجعه)` : '')); draw(); }) }, '🔄 تحديث الكشف') : null,
        r.status === 'draft' ? h('button', { class: 'btn sm', onclick: () => run(async () => { const x = await rpc('clinicos_hr_apply_to_payroll', { p_run: r.id });
          toast(`اتضاف إضافي ${money(x.overtime)} وخصومات ${money(x.deductions)} من البنود المؤكدة`); draw(); }) }, '⬇️ إضافة الخصومات والإضافي المؤكدة') : null,
        r.status === 'draft' ? h('button', { class: 'btn sm primary', onclick: () => run(async () => { await rpc('clinicos_approve_payroll', { p_run: r.id }); draw(); }, 'تم الاعتماد') }, 'اعتماد') : null,
        r.status === 'approved' ? h('button', { class: 'btn sm', onclick: () => formModal('تسجيل صرف المرتبات', [{ k: 'ref', t: 'مرجع الصرف (6 أحرف على الأقل)', req: true }], async (v) => { await rpc('clinicos_record_payroll_paid', { p_run: r.id, p_reference: v.ref }); draw(); }) }, 'تسجيل الصرف') : null),
        (() => { const m0 = r.period.slice(0, 7); const n = pendAdj.filter((a) => String(a.work_date).slice(0, 7) === m0).length;
          const missing = es.filter((e) => e.active && +e.base_salary > 0 && e.pay_type !== 'commission' && !ss.some((x) => x.employee_id === e.id));
          const changed = ss.filter((x) => empOf[x.employee_id] && +empOf[x.employee_id].base_salary !== +x.base_amount && empOf[x.employee_id].pay_type !== 'commission');
          return r.status === 'draft' && (n || missing.length || changed.length) ? h('div', { class: 'alert', style: 'margin:8px 0' },
            missing.length ? h('div', {}, '⚠️ مش موجودين في الكشف: ', h('b', {}, missing.map((e) => e.full_name + ' (' + money(e.base_salary) + ')').join('، ')), ' — اضغط «🔄 تحديث الكشف».') : null,
            changed.length ? h('div', {}, '⚠️ المرتب اتغير بعد عمل الكشف: ', changed.map((x) => names[x.employee_id]).join('، '), ' — اضغط «🔄 تحديث الكشف».') : null,
            n ? h('div', {}, `⏱️ فيه ${n} بند حضور (تأخير/غياب/إضافي) في الشهر ده لسه مستني مراجعة في «الخصومات والإضافي» — اللي مش متأكد مش هينزل في المرتب.`) : null) : null; })(),
        table([{ t: 'الموظف', f: (s) => names[s.employee_id] }, { t: 'الأساسي', f: (s) => money(s.base_amount) }, { t: 'مكافآت', f: (s) => money(s.bonus) }, { t: 'خصومات', f: (s) => money(s.deductions) },
          { t: 'الصافي', f: (s) => money(+s.base_amount + +s.bonus - +s.deductions) },
          { t: 'ملاحظة', f: (s) => s.note ? h('span', { style: 'font-size:12px' }, s.note) : '' },
          { t: '', f: (s) => h('div', { class: 'row', style: 'gap:4px' },
            h('button', { class: 'btn sm', onclick: () => payslipModal(s, names[s.employee_id], r.status === 'draft', draw) }, r.status === 'draft' ? '📝 مكافأة / خصم' : '📝 التفاصيل'),
            empOf[s.employee_id] ? h('button', { class: 'btn sm', onclick: () => reviewModal(empOf[s.employee_id], r.period.slice(0, 7), draw) }, '⭐ تقييم') : null) }], ss)));
    }
    return wrap;
  }
  async function comm() {
    const [mem, comps, earns] = await Promise.all([members(), q(sb.from('clinicos_compensation').select('*').eq('clinic_id', c)),
      q(sb.from('clinicos_doctor_earnings').select('*, clinicos_invoice_items(description, quantity, unit_price)').eq('clinic_id', c).order('recorded_at', { ascending: false }).limit(300))]);
    const docs = mem.filter((m) => m.active && (['doctor', 'medical_manager'].includes(m.role) || (['owner', 'deputy_owner'].includes(m.role) && (m.user_id !== state.user.id || state.clinic.practices))));
    const name = (u) => { const m = mem.find((x) => x.user_id === u); return m ? (m.full_name || m.email) : '—'; };
    const MODEL = { percent: 'نسبة', fixed: 'مبلغ ثابت', mixed: 'نسبة + ثابت' };
    const isOwner = state.clinic.role === 'owner';
    const setComp = (u) => { const cur = comps.find((x) => x.user_id === u && x.branch_id === b) || {};
      formModal('عمولة ' + name(u) + ' في ' + state.branch.name, [{ k: 'model', t: 'طريقة الحساب', type: 'select', value: cur.model || 'percent', options: Object.entries(MODEL) },
        { k: 'pct', t: 'النسبة % من قيمة الخدمة', type: 'number', value: cur.percentage ?? 30, step: 'any' }, { k: 'fixed', t: 'مبلغ ثابت لكل خدمة', type: 'number', value: cur.fixed_amount ?? 0, step: 'any' },
        { k: 'lab', t: '🦷 احسب النسبة بعد خصم تكلفة المعمل والزرعة (طلب المعمل المربوط بالخدمة أو تكلفة المعمل المسجلة فيها + تكلفة الزرعة المسجلة في الخدمة)', type: 'checkbox', full: true, value: cur.id ? !!cur.deduct_lab : true }],
        async (v) => { await rpc('clinicos_set_compensation', { p_clinic: c, p_branch: b, p_user: u, p_model: v.model, p_percentage: +v.pct || 0, p_fixed: +v.fixed || 0 });
          await rpc('clinicos_set_compensation_lab', { p_clinic: c, p_branch: b, p_user: u, p_deduct: !!v.lab }); toast('تم الحفظ'); draw(); }); };
    const unpaid = {}; earns.filter((e) => !e.paid_at).forEach((e) => { unpaid[e.doctor_id] = (unpaid[e.doctor_id] || 0) + +e.amount; });
    const record = async () => {
      const done = new Set(earns.map((e) => e.invoice_item_id));
      const invs = await q(sb.from('clinicos_invoices').select('id, number, patients(full_name)').eq('branch_id', b).eq('status', 'paid').order('issued_at', { ascending: false }).limit(100));
      const items = invs.length ? await q(sb.from('clinicos_invoice_items').select('*').in('invoice_id', invs.map((i) => i.id)).not('service_id', 'is', null)) : [];
      const open = items.filter((i) => !done.has(i.id));
      if (!open.length) return toast('لا توجد خدمات مدفوعة بدون عمولة في هذا الفرع', true);
      const label = (i) => { const inv = invs.find((x) => x.id === i.invoice_id); return `${inv.number} — ${inv.patients?.full_name || ''} — ${i.description} (${money(i.quantity * i.unit_price)})`; };
      formModal('تسجيل عمولة طبيب', [{ k: 'item', t: 'الخدمة المدفوعة', type: 'select', req: true, full: true, options: open.map((i) => [i.id, label(i)]) },
        { k: 'doc', t: 'الطبيب المنفذ', type: 'select', req: true, full: true, options: docs.map((m) => [m.user_id, m.full_name || m.email]) }],
        async (v) => { const amt = await rpc('clinicos_record_doctor_earning', { p_invoice_item: v.item, p_doctor: v.doc }); toast('تم تسجيل عمولة ' + money(amt)); draw(); });
    };
    // ---- monthly summary per doctor (owner / payroll) ----
    let rm = today().slice(0, 7);
    const repBox = h('div', {});
    const loadRep = async () => {
      const end = new Date(+rm.slice(0, 4), +rm.slice(5, 7), 0).getDate();
      const r = await rpc('clinicos_doctor_earnings_report', { p_clinic: c, p_from: rm + '-01', p_to: rm + '-' + String(end).padStart(2, '0') });
      const ds = r.doctors || [], tot = ds.reduce((a, x) => ({ rev: a.rev + +x.revenue, share: a.share + +x.share, paid: a.paid + +x.paid, unpaid: a.unpaid + +x.unpaid }), { rev: 0, share: 0, paid: 0, unpaid: 0 });
      const pct = (v) => +r.collected ? Math.round(+v / +r.collected * 100) + '%' : '—';
      repBox.replaceChildren(
        h('div', { class: 'grid g4', style: 'margin:8px 0' },
          ...[['المحصّل في العيادة', money(r.collected)], ['إيراد خدمات الأطباء', money(tot.rev)], ['نصيب الأطباء', money(tot.share)], ['لسه للأطباء', money(tot.unpaid)]]
            .map(([l, v]) => h('div', { class: 'card stat' }, h('div', { class: 'v' }, v), h('div', { class: 'l' }, l)))),
        table([{ t: 'الطبيب', k: 'name' }, { t: 'خدمات', k: 'services' }, { t: 'دخّل للعيادة', f: (x) => h('b', {}, money(x.revenue)) }, { t: 'من المحصّل', f: (x) => pct(x.revenue) },
          { t: 'نصيبه', f: (x) => money(x.share) }, { t: 'نصيب العيادة', f: (x) => money(x.clinic_share) }, { t: 'اتصرف له', f: (x) => money(x.paid) },
          { t: 'الباقي له (الشهر)', f: (x) => h('b', { style: +x.unpaid ? 'color:#b42318' : '' }, money(x.unpaid)) }, { t: 'الباقي له (إجمالي)', f: (x) => money(x.unpaid_all_time) },
          { t: 'خصومات مفتوحة', f: (x) => +x.deductions_open ? h('span', { style: 'color:#b42318' }, '− ' + money(x.deductions_open)) : '—' },
          { t: 'الصافي له', f: (x) => h('b', {}, money(x.net_due ?? x.unpaid_all_time)) }],
          ds, 'مفيش عمولات متسجلة في الشهر ده'),
        (r.adjustments || []).length ? h('div', { class: 'card', style: 'margin-top:8px' }, h('h3', { style: 'margin-top:0' }, '↩️ خصومات على الأطباء (فلوس اترجعت للمريض أو فاتورة اتلغت بعد ما النسبة اتصرفت)'),
          table([{ t: 'التاريخ', f: (a) => d(a.created_at) }, { t: 'الطبيب', k: 'doctor' }, { t: 'الخدمة', f: (a) => (a.service || '—') + (a.invoice ? ' — فاتورة ' + a.invoice : '') },
            { t: 'المبلغ', f: (a) => h('b', { style: +a.amount > 0 ? 'color:#b42318' : 'color:#15803d' }, (+a.amount > 0 ? 'يتخصم ' : 'يرجع له ') + money(Math.abs(+a.amount))) }, { t: 'السبب', k: 'reason' },
            { t: '', f: (a) => state.clinic.role === 'owner' ? h('button', { class: 'btn sm', onclick: () => formModal('تسوية الخصم', [{ k: 'ref', t: 'اتخصمت فين؟ (مثلًا: من مرتب يناير / إيصال رقم …)', req: true, full: true }],
              async (v) => { await rpc('clinicos_settle_earning_adjustment', { p_adjustment: a.id, p_reference: v.ref }); toast('تم'); loadRep(); }) }, '✔ اتسوّت') : '' }], r.adjustments)) : null,
        h('p', { class: 'muted', style: 'font-size:12px' }, '«دخّل للعيادة» = قيمة الخدمات المدفوعة اللي اتسجلت عليها عمولة للطبيب ده. «من المحصّل» = نسبتها من كل الفلوس اللي دخلت العيادة في الشهر.'));
    };
    const rmI = h('input', { type: 'month', value: rm, style: 'width:auto', onchange: (e) => { rm = e.target.value; loadRep(); } });
    await loadRep().catch((e) => repBox.replaceChildren(h('div', { class: 'empty' }, errText(e))));
    return h('div', {},
      h('div', { class: 'row', style: 'flex-wrap:wrap' }, h('h3', { style: 'margin:0' }, '📊 حسابات الأطباء في الشهر'), h('span', { class: 'spacer' }), rmI), repBox,
      h('h3', {}, 'نظام العمولة لكل طبيب (فرع ' + state.branch.name + ')'),
      table([{ t: 'الطبيب', f: (m) => m.full_name || m.email }, { t: 'الطريقة', f: (m) => MODEL[comps.find((x) => x.user_id === m.user_id && x.branch_id === b)?.model] || 'غير محدد' },
        { t: 'النسبة', f: (m) => { const x = comps.find((y) => y.user_id === m.user_id && y.branch_id === b); return x ? x.percentage + '%' : '—'; } },
        { t: 'ثابت', f: (m) => money(comps.find((y) => y.user_id === m.user_id && y.branch_id === b)?.fixed_amount) },
        { t: 'بعد المعمل', f: (m) => comps.find((y) => y.user_id === m.user_id && y.branch_id === b)?.deduct_lab ? '✔' : '—' },
        { t: 'مستحق غير مصروف', f: (m) => h('b', {}, money(unpaid[m.user_id] || 0)) },
        { t: '', f: (m) => isOwner ? h('button', { class: 'btn sm', onclick: () => setComp(m.user_id) }, 'ضبط') : '' }], docs, 'لا يوجد أطباء — أضفهم من المستخدمين والصلاحيات'),
      h('div', { class: 'row', style: 'margin:14px 0 6px' }, h('h3', { style: 'margin:0' }, 'سجل العمولات'), h('span', { class: 'spacer' }), isOwner ? h('button', { class: 'btn primary', onclick: record }, '＋ تسجيل عمولة عن خدمة مدفوعة') : null),
      table([{ t: 'التاريخ', f: (e) => d(e.recorded_at) }, { t: 'الطبيب', f: (e) => name(e.doctor_id) }, { t: 'الخدمة', f: (e) => e.clinicos_invoice_items?.description },
        { t: 'أساس الحساب', f: (e) => money(e.basis) }, { t: 'العمولة', f: (e) => h('b', {}, money(e.amount)) },
        { t: 'الصرف', f: (e) => e.paid_at ? statusBadge('paid') : isOwner ? h('button', { class: 'btn sm', onclick: () => formModal('صرف العمولة', [{ k: 'ref', t: 'مرجع الصرف (إيصال/تحويل)', req: true }],
          async (v) => { await rpc('clinicos_record_doctor_earning_paid', { p_invoice_item: e.invoice_item_id, p_reference: v.ref }); toast('تم'); draw(); }) }, 'صرف') : statusBadge('pending') }], earns, 'لا توجد عمولات مسجلة'),
      h('p', { class: 'muted' }, 'العمولة تُسجل فقط لخدمة في فاتورة مدفوعة بالكامل، ومحسوبة تلقائيًا من نظام عمولة الطبيب.'));
  }
  await draw();
  return h('div', { class: 'card' }, bar, whoBox, body);
}
