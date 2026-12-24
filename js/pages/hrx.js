/* HR extras: doctors vs staff filter, today board (attendance on behalf), doctor day-off, payslip lines & reviews, monthly report. */
import { sb, state, can, h, q, rpc, run, toast, table, formModal, money, d, tm, statusBadge, badge, today, doctors, errText } from '../core.js?v=6071c3a-2612240956';

export const DAYS = [[6, 'سبت'], [0, 'أحد'], [1, 'إتنين'], [2, 'تلات'], [3, 'أربع'], [4, 'خميس'], [5, 'جمعة']];
export const PAY = { salary: 'مرتب ثابت', commission: 'نسبة فقط', both: 'مرتب + نسبة' };
export const TYPE = { doctor: '👨‍⚕️ طبيب', staff: '🧑‍💼 موظف' };

/* ---------- doctors / staff switch shown above the HR tabs ---------- */
export function whoSwitch(get, set) {
  const opts = [['all', 'الكل'], ['doctor', '👨‍⚕️ الأطباء'], ['staff', '🧑‍💼 الموظفين']];
  return h('div', { class: 'row', style: 'gap:6px;margin:8px 0;flex-wrap:wrap' },
    ...opts.map(([k, t]) => h('button', { class: 'btn sm' + (get() === k ? ' primary' : ''), onclick: () => set(k) }, t)));
}
export const byWho = (who) => (e) => who === 'all' || (e.staff_type || 'staff') === who;

/* ---------- employee form extras ---------- */
export function empExtraFields(e = {}) {
  const days = e.work_days || [];
  return [
    { k: 'staff_type', t: 'النوع', type: 'select', value: e.staff_type || 'staff', options: [['staff', '🧑‍💼 موظف'], ['doctor', '👨‍⚕️ طبيب']] },
    { k: 'pay_type', t: 'طريقة المحاسبة', type: 'select', value: e.pay_type || 'salary', options: Object.entries(PAY) },
    { full: true, node: h('div', {}, h('div', { style: 'font-size:13px;margin-bottom:4px' }, 'أيام الشغل (للأطباء اللي مش موجودين كل يوم — سيبها فاضية = أيام العيادة كلها)'),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, ...DAYS.map(([v, l]) => h('label', { class: 'row', style: 'gap:3px' },
        h('input', { type: 'checkbox', name: 'wd_' + v, checked: days.includes(v), style: 'width:auto' }), l)))) },
    { k: 'annual_leave_days', t: 'رصيد الإجازة الاعتيادية في السنة', type: 'number', min: 0, max: 60, value: e.annual_leave_days ?? 21 },
    { k: 'casual_leave_days', t: 'رصيد الإجازة العارضة في السنة', type: 'number', min: 0, max: 30, value: e.casual_leave_days ?? 6 },
  ];
}
export const empExtraValues = (v) => ({ staff_type: v.staff_type || 'staff', pay_type: v.pay_type || 'salary',
  work_days: (() => { const a = DAYS.map(([x]) => x).filter((x) => v['wd_' + x]); return a.length ? a : null; })(),
  ...(v.annual_leave_days !== undefined && v.annual_leave_days !== '' ? { annual_leave_days: +v.annual_leave_days } : {}),
  ...(v.casual_leave_days !== undefined && v.casual_leave_days !== '' ? { casual_leave_days: +v.casual_leave_days } : {}) });

/* ---------- today board: the owner / manager records attendance for anyone ---------- */
export async function todayBoard({ c, list, redraw }) {
  const att = await q(sb.from('clinicos_attendance').select('*').eq('clinic_id', c).eq('work_date', today()));
  const of = (e) => att.find((a) => a.employee_id === e.id);
  const act = (e, a, label, note) => run(async () => { await rpc('clinicos_mark_attendance', { p_employee: e.id, p_action: a, p_note: note || null }); redraw(); }, label);
  const dow = new Date().getDay();
  const rows = list.filter((e) => e.active);
  return h('div', { class: 'card', style: 'margin:0 0 12px' }, h('h3', { style: 'margin-top:0' }, '📋 حضور النهارده (' + d(new Date()) + ')'),
    table([{ t: 'الاسم', f: (e) => h('span', {}, e.full_name, ' ', badge(TYPE[e.staff_type] || TYPE.staff, '')) },
      { t: 'الحالة', f: (e) => { const a = of(e); if (e.work_days && !e.work_days.includes(dow)) return badge('مش يوم شغله', '');
        return !a ? badge('لسه', 'warn') : a.status === 'absent' ? badge('غائب', 'bad') : a.check_out ? badge('انصرف ' + tm(a.check_out), 'info') : badge('حاضر ' + tm(a.check_in) + (a.late_minutes ? ' (متأخر ' + a.late_minutes + ' د)' : ''), 'ok'); } },
      { t: '', f: (e) => { const a = of(e);
        return h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' },
          !a || a.status === 'absent' ? h('button', { class: 'btn sm primary', onclick: () => act(e, 'in', 'اتسجل حضور ' + e.full_name) }, '✅ حضور') : null,
          a && a.check_in && !a.check_out ? h('button', { class: 'btn sm', onclick: () => act(e, 'out', 'اتسجل انصراف ' + e.full_name) }, '🚪 انصراف') : null,
          !a ? h('button', { class: 'btn sm danger', onclick: () => formModal('غياب ' + e.full_name, [{ k: 'n', t: 'ملاحظة (اختياري)', full: true, ph: 'غياب بدون إذن' }], async (v) => { await rpc('clinicos_mark_attendance', { p_employee: e.id, p_action: 'absent', p_note: v.n || null }); toast('اتسجل غياب'); redraw(); }) }, '❌ غياب') : null,
          e.staff_type === 'doctor' && e.user_id ? h('button', { class: 'btn sm', onclick: () => doctorDayOff(c, e, redraw) }, '🙏 اعتذار') : null,
          a ? h('button', { class: 'btn sm', title: 'مسح تسجيل النهارده (لو اتعمل غلط)', onclick: () => { if (confirm('مسح تسجيل النهارده لـ ' + e.full_name + '؟')) act(e, 'clear', 'اتمسح'); } }, '↩️') : null);
      } }], rows, 'مفيش حد'),
    h('p', { class: 'muted', style: 'font-size:12px' }, 'التسجيل من هنا بيتعلّم إنه «سجّلته الإدارة» وبيتحسب عليه التأخير والإضافي عادي.'));
}

/* ---------- doctor apologises for a day: deduct if salaried; transfer or cancel that day's appointments ---------- */
export async function doctorDayOff(c, e, after, presetDate) {
  const docs = (await doctors()).filter((x) => x.doctor_id !== e.user_id);
  formModal('🙏 اعتذار ' + e.full_name + ' عن يوم', [
    { k: 'date', t: 'اليوم', type: 'date', req: true, value: presetDate || today() },
    { k: 'reason', t: 'السبب', req: true, full: true, ph: 'مثال: ظرف عائلي / مؤتمر / مرض' },
    { k: 'act', t: 'مواعيده في اليوم ده', type: 'select', full: true, options: [['transfer', '🔁 تتحوّل لطبيب تاني'], ['cancel', '❌ تتلغي ويتحدد لها موعد تاني (الاستقبال بيوصله تنبيه)'], ['keep', 'سيبها زي ما هي']] },
    { k: 'to', t: 'الطبيب البديل (لو تحويل)', type: 'select', full: true, options: [['', '—'], ...docs.map((x) => [x.doctor_id, x.label])] }],
    async (v) => {
      const appts = await rpc('clinicos_doctor_day_appointments', { p_clinic: c, p_doctor: e.user_id, p_date: v.date });
      if (appts.length && !confirm(`عنده ${appts.length} موعد يوم ${d(v.date)}:\n` + appts.map((a) => '• ' + tm(a.starts_at) + ' ' + a.patient).join('\n') + `\n\nهيتم: ${v.act === 'transfer' ? 'تحويلهم' : v.act === 'cancel' ? 'إلغاؤهم' : 'تركهم'}. متأكد؟`)) return;
      const r = await rpc('clinicos_doctor_day_off', { p_clinic: c, p_doctor: e.user_id, p_date: v.date, p_reason: v.reason, p_action: v.act, p_to_doctor: v.to || null });
      toast(`اتسجل الاعتذار${r.moved ? ' — اتحوّل ' + r.moved + ' موعد' : ''}${r.cancelled ? ' — اتلغى ' + r.cancelled + ' موعد والاستقبال وصله تنبيه' : ''}${e.pay_type !== 'commission' && +e.base_salary ? ' — اليوم هيتحسب غياب (خصم) في «الخصومات والإضافي»' : ''}`);
      after?.();
    }, 'تسجيل');
}

/* ---------- payslip: bonuses / deductions with reasons + manager note ---------- */
export async function payslipModal(slip, name, editable, after) {
  const lines = await q(sb.from('clinicos_payslip_lines').select('*').eq('payslip_id', slip.id).order('created_at'));
  const list = table([{ t: 'النوع', f: (l) => l.kind === 'bonus' ? badge('➕ مكافأة', 'ok') : badge('➖ خصم', 'bad') }, { t: 'المبلغ', f: (l) => money(l.amount) }, { t: 'السبب', k: 'reason' },
    { t: '', f: (l) => editable ? h('button', { class: 'btn sm danger', type: 'button', onclick: () => run(async () => { await rpc('clinicos_payslip_line', { p_slip: slip.id, p_kind: null, p_amount: null, p_reason: null, p_remove: l.id }); after?.(); document.getElementById('modal-root').innerHTML = ''; }, 'اتشال') }, '✕') : '' }],
    lines, 'مفيش مكافآت ولا خصومات يدوية');
  const fields = [{ full: true, node: h('div', {}, h('div', { class: 'muted', style: 'font-size:13px' },
      `الأساسي ${money(slip.base_amount)} — مكافآت ${money(slip.bonus)} — خصومات ${money(slip.deductions)} — الصافي `, h('b', {}, money(+slip.base_amount + +slip.bonus - +slip.deductions))), list) }];
  if (editable) fields.push(
    { k: 'kind', t: 'إضافة', type: 'select', options: [['', '— مفيش —'], ['bonus', '➕ مكافأة'], ['deduction', '➖ خصم']] },
    { k: 'amount', t: 'المبلغ', type: 'number', step: 'any', min: 0 },
    { k: 'reason', t: 'السبب (بيظهر للموظف)', full: true });
  fields.push({ k: 'note', t: 'ملاحظة الإدارة على الشهر (بتظهر للموظف)', type: 'textarea', full: true, value: slip.note || '' });
  formModal('كشف ' + name, fields, async (v) => {
    if (editable && v.kind) await rpc('clinicos_payslip_line', { p_slip: slip.id, p_kind: v.kind, p_amount: +v.amount, p_reason: v.reason, p_remove: null });
    if ((v.note || '') !== (slip.note || '')) await rpc('clinicos_payslip_note', { p_slip: slip.id, p_note: v.note });
    toast('تم الحفظ'); after?.();
  }, 'حفظ');
}

/* ---------- monthly performance review ---------- */
export async function reviewModal(emp, period, after) {
  const cur = (await q(sb.from('clinicos_performance_reviews').select('*').eq('employee_id', emp.id).eq('period', period)))[0] || {};
  formModal('⭐ تقييم ' + emp.full_name + ' — ' + period, [
    { k: 'rating', t: 'التقييم', type: 'select', value: cur.rating ?? 4, options: [[5, '⭐⭐⭐⭐⭐ ممتاز'], [4, '⭐⭐⭐⭐ جيد جدًا'], [3, '⭐⭐⭐ جيد'], [2, '⭐⭐ محتاج تحسين'], [1, '⭐ ضعيف']] },
    { k: 's', t: 'نقاط القوة', type: 'textarea', full: true, value: cur.strengths || '' },
    { k: 'i', t: 'محتاج يحسّن', type: 'textarea', full: true, value: cur.improvements || '' },
    { k: 'n', t: 'ملاحظات', type: 'textarea', full: true, value: cur.notes || '' },
    { k: 'pub', t: cur.published_at ? 'منشور للموظف ✅' : 'انشره للموظف دلوقتي (هيوصله تنبيه)', type: 'checkbox', value: !!cur.published_at }],
    async (v) => { await rpc('clinicos_save_review', { p_employee: emp.id, p_period: period, p_rating: +v.rating, p_strengths: v.s, p_improvements: v.i, p_notes: v.n, p_publish: !!v.pub }); toast('اتحفظ التقييم'); after?.(); });
}

/* ---------- the employee's own monthly report ---------- */
const KIND = { late: '⏰ تأخير', early: '🏃 انصراف مبكر', absence: '❌ غياب', overtime: '➕ إضافي' };
export async function myMonthReport(c) {
  let month = today().slice(0, 7);
  const box = h('div', {});
  const load = async () => {
    const r = await rpc('clinicos_my_month_report', { p_clinic: c, p_month: month });
    if (!r) return box.replaceChildren(h('div', { class: 'empty' }, 'مفيش بيانات'));
    const a = r.attendance || {}, p = r.payslip, rv = r.review;
    box.replaceChildren(
      h('div', { class: 'grid g4' }, ...[['أيام حضور', a.days], ['أيام تأخير', a.late_days], ['غياب', a.absent_days], ['دقائق إضافي', a.overtime_minutes]]
        .map(([l, v]) => h('div', { class: 'card stat' }, h('div', { class: 'v' }, v ?? 0), h('div', { class: 'l' }, l)))),
      r.adjustments?.length ? h('div', {}, h('h4', {}, 'الخصومات والإضافي من الحضور'), table([{ t: 'اليوم', f: (x) => d(x.date) }, { t: 'النوع', f: (x) => KIND[x.kind] },
        { t: 'المبلغ', f: (x) => money(x.amount) }, { t: 'الحالة', f: (x) => x.status === 'approved' ? badge('مؤكد', 'ok') : badge('تحت المراجعة', 'warn') }, { t: 'ملاحظة', f: (x) => x.note || '' }], r.adjustments)) : null,
      p ? h('div', { class: 'card' }, h('h4', { style: 'margin-top:0' }, '💵 كشف المرتب'),
        h('div', {}, `الأساسي ${money(p.base)} + مكافآت ${money(p.bonus)} − خصومات ${money(p.deductions)} = `, h('b', { style: 'font-size:18px' }, money(p.net)), ' ', statusBadge(p.status)),
        p.lines?.length ? table([{ t: 'البند', f: (l) => l.kind === 'bonus' ? badge('➕ مكافأة', 'ok') : badge('➖ خصم', 'bad') }, { t: 'المبلغ', f: (l) => money(l.amount) }, { t: 'السبب', k: 'reason' }], p.lines) : null,
        p.note ? h('p', {}, h('b', {}, '📝 ملاحظة الإدارة: '), p.note) : null)
        : h('p', { class: 'muted' }, 'كشف المرتب بيظهر هنا بعد ما الإدارة تعتمد مرتبات الشهر.'),
      rv ? h('div', { class: 'card' }, h('h4', { style: 'margin-top:0' }, '⭐ تقييم الأداء: ' + '⭐'.repeat(rv.rating || 0)),
        rv.strengths ? h('p', {}, h('b', {}, 'نقاط القوة: '), rv.strengths) : null, rv.improvements ? h('p', {}, h('b', {}, 'محتاج تحسين: '), rv.improvements) : null,
        rv.notes ? h('p', {}, h('b', {}, 'ملاحظات: '), rv.notes) : null) : null);
  };
  const mI = h('input', { type: 'month', value: month, style: 'width:auto', onchange: (e) => { month = e.target.value; load().catch((err) => toast(errText(err), true)); } });
  await load();
  return h('div', { class: 'card', style: 'margin-top:12px' }, h('div', { class: 'row' }, h('h3', { style: 'margin:0' }, '📄 تقرير الشهر'), h('span', { class: 'spacer' }), mI), box);
}
