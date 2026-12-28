/* Doctor file: work done, money actually collected and the doctor's share, what patients still owe on his work,
   attendance and deductions / bonuses. The owner sees every doctor; a doctor sees only his own file.
   A salaried doctor sees his attendance, cases and deductions / bonuses — not the money of his cases. */
import { state, h, rpc, table, money, d, badge, today } from '../core.js?v=b3b49b3-2612281335';
import { myEarningsPage } from './earnings.js?v=b3b49b3-2612281335';

const KIND = { commission: 'بالنسبة', salary: 'بمرتب', both: 'مرتب + نسبة', none: 'مفيش نظام حساب متسجل' };
const STATUS = { present: ['حاضر', 'ok'], late: ['متأخر', 'warn'], absent: ['غايب', 'bad'], leave: ['إجازة', 'info'], half_day: ['نص يوم', 'warn'] };
const ADJ = { late: 'تأخير', early: 'انصراف بدري', overtime: 'إضافي', absence: 'غياب' };
const INV = { draft: ['لسه ما اتحصلش', 'warn'], issued: ['مستني الدفع', 'warn'], part_paid: ['اتدفع جزء', 'info'], paid: ['اتدفع', 'ok'] };
const tm = (v) => v ? new Date(v).toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit' }) : '—';
const monthName = (m) => new Date(m + '-01T12:00:00').toLocaleDateString('ar-EG', { month: 'long', year: 'numeric' });
const range = (m) => { const end = new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate(); return [m + '-01', m + '-' + String(end).padStart(2, '0')]; };

const stat = (label, value, color, hint) => h('div', { class: 'pstat', style: 'flex:1 1 140px' },
  h('div', { class: 'muted' }, label), h('b', { style: 'font-size:18px;' + (color ? 'color:' + color : '') }, value),
  hint ? h('div', { class: 'muted', style: 'font-size:11px' }, hint) : null);
const row = (...xs) => h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-bottom:8px' }, ...xs);

export function renderDoctorFile(p, { owner = false, month } = {}) {
  const dr = p.doctor || {}, w = p.work || {}, m = p.money, att = p.attendance, adj = p.adjustments, lines = p.payslip_lines || [];
  const self = !owner;
  const kindLine = dr.kind === 'commission' ? `${dr.model === 'fixed' ? 'مبلغ ثابت ' + money(dr.fixed) + ' لكل خدمة' : 'نسبة ' + dr.percentage + '%'}${dr.model === 'mixed' ? ' + ' + money(dr.fixed) : ''}${dr.deduct_lab ? ' (بعد خصم المعمل والزرعة)' : ''}`
    : dr.kind === 'both' ? `مرتب ${dr.base_salary != null ? money(dr.base_salary) : ''} + نسبة ${dr.percentage}%${dr.deduct_lab ? ' (بعد خصم المعمل والزرعة)' : ''}`
    : dr.kind === 'salary' ? `مرتب ${dr.base_salary != null ? money(dr.base_salary) : ''}` : 'مفيش نظام حساب متسجل — اتظبط من «الموظفين والحضور»';
  const bonuses = lines.filter((l) => l.kind === 'bonus').reduce((s, l) => s + +l.amount, 0);
  const slipDed = lines.filter((l) => l.kind === 'deduction').reduce((s, l) => s + +l.amount, 0);

  return h('div', {},
    h('div', { class: 'card' },
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;align-items:center' },
        h('h2', { style: 'margin:0' }, '🩺 ' + (dr.name || 'الطبيب')), badge(KIND[dr.kind] || dr.kind, dr.kind === 'none' ? 'warn' : 'info'),
        h('span', { class: 'spacer' }), h('span', { class: 'muted' }, month ? monthName(month) : '')),
      h('div', { class: 'muted', style: 'margin-top:4px' }, kindLine)),

    h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, '🦷 الشغل'),
      row(stat('عدد المرضى', String(w.cases ?? 0)), stat('عدد الخدمات', String(w.services ?? 0)),
        stat('مواعيد حضرها', String(w.appointments ?? 0)), stat('مواعيد المريض ما جاش', String(w.no_show ?? 0), w.no_show ? '#b45309' : ''))),

    m ? h('div', { class: 'card', style: 'border:2px solid #14b8a6' }, h('h3', { style: 'margin-top:0' }, '💰 ' + (self ? 'حسابك' : 'الحساب')),
      row(stat('إجمالي الشغل', money(m.billed), '', 'قيمة كل الخدمات بعد الخصم'),
        stat('اتحصل فعلاً', money(m.collected), '#15803d', 'اللي المرضى دفعوه'),
        stat('لسه على المرضى', money(m.uncollected), +m.uncollected ? '#b45309' : '')),
      dr.kind !== 'salary' && dr.kind !== 'none' ? row(
        stat(self ? 'نصيبك من اللي اتحصل' : 'نصيبه من اللي اتحصل', money(m.share_collected), '#0f766e', 'ربحية الطبيب من الدخل الفعلي'),
        stat(self ? 'نصيبك لما المرضى يدفعوا الباقي' : 'نصيبه لما المرضى يدفعوا الباقي', money(m.share_pending), +m.share_pending ? '#b45309' : '', 'لسه مش جاهز للصرف')) : null,
      dr.kind !== 'salary' && dr.kind !== 'none' ? row(
        stat('جاهز للصرف (كل الشهور)', money(m.payable_unpaid), '', 'من فواتير اتدفعت كاملة'),
        stat('خصومات مفتوحة', money(m.deductions_open), +m.deductions_open ? '#b91c1c' : ''),
        stat(self ? 'صافي ليك دلوقتي' : 'صافي مستحق دلوقتي', money(m.net_due), '#0f766e'),
        stat('اتصرف في الشهر', money(m.paid_out_period))) : null,
      owner && dr.kind === 'salary' ? h('div', { class: 'muted', style: 'font-size:12px' }, 'الطبيب ده بمرتب — الأرقام دي بتظهر لك إنت بس، هو بيشوف شغله وحضوره وخصوماته.') : null,
      dr.kind !== 'salary' && dr.kind !== 'none' ? h('div', { class: 'muted', style: 'font-size:12px' }, 'النسبة بتتحسب على اللي المريض دفعه فعلاً. وبتبقى جاهزة للصرف لما فاتورة المريض تتدفع كلها.') : null) : null,

    att || adj ? h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, '🕒 الحضور'),
      att ? row(stat('أيام حضور', String(att.present ?? 0), '#15803d'), stat('أيام تأخير', String(att.late ?? 0), att.late ? '#b45309' : ''),
        stat('أيام غياب', String(att.absent ?? 0), att.absent ? '#b91c1c' : ''), stat('إجازات', String(att.leave ?? 0)),
        stat('ساعات شغل', String(att.hours ?? 0)), stat('دقايق تأخير', String(att.late_minutes ?? 0))) : null,
      att?.days?.length ? h('details', {}, h('summary', { style: 'cursor:pointer' }, 'كل الأيام (' + att.days.length + ')'),
        table([{ t: 'اليوم', f: (x) => d(x.date) }, { t: 'الحالة', f: (x) => { const [l, t] = STATUS[x.status] || [x.status, '']; return badge(l, t); } },
          { t: 'حضور', f: (x) => tm(x.in) }, { t: 'انصراف', f: (x) => tm(x.out) }, { t: 'تأخير', f: (x) => x.late ? x.late + ' د' : '—' }], att.days)) : null)
      : h('div', { class: 'card muted' }, '🕒 مفيش ملف موظف مربوط بالطبيب ده عشان يتسجل حضوره — اربطه من «الموظفين والحضور».'),

    adj || lines.length ? h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, '⚖️ الخصومات والمكافآت'),
      row(stat('خصومات حضور', money(adj?.deductions || 0), (adj?.deductions || 0) ? '#b91c1c' : ''),
        stat('إضافي', money(adj?.overtime || 0), (adj?.overtime || 0) ? '#15803d' : ''),
        stat('مكافآت المرتب', money(bonuses), bonuses ? '#15803d' : ''), stat('خصومات المرتب', money(slipDed), slipDed ? '#b91c1c' : ''),
        adj?.pending ? stat('مستني موافقة', String(adj.pending), '#b45309') : null),
      (adj?.list?.length || lines.length) ? h('details', {}, h('summary', { style: 'cursor:pointer' }, 'التفاصيل'),
        adj?.list?.length ? table([{ t: 'اليوم', f: (x) => d(x.date) }, { t: 'النوع', f: (x) => ADJ[x.kind] || x.kind }, { t: 'دقايق', f: (x) => String(x.minutes ?? '') },
          { t: 'المبلغ', f: (x) => money(x.amount) }, { t: 'الحالة', f: (x) => x.status === 'approved' ? badge('اتأكد', x.kind === 'overtime' ? 'ok' : 'bad') : x.status === 'waived' ? badge('اتسامح', '') : badge('مستني', 'warn') },
          { t: 'ملاحظة', f: (x) => x.note || '' }], adj.list) : null,
        lines.length ? table([{ t: 'الشهر', f: (x) => x.period }, { t: 'النوع', f: (x) => x.kind === 'bonus' ? badge('مكافأة', 'ok') : badge('خصم', 'bad') },
          { t: 'المبلغ', f: (x) => money(x.amount) }, { t: 'السبب', f: (x) => x.reason }], lines) : null) : null) : null,

    h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, '📋 الحالات (' + (p.items || []).length + ')'),
      table([
        { t: 'اليوم', f: (x) => d(x.date) },
        { t: 'المريض', f: (x) => owner && x.patient_id ? h('a', { href: '#/patient/' + x.patient_id + '?tab=charges' }, x.patient) : x.patient },
        { t: 'الخدمة', f: (x) => x.service },
        ...(m ? [
          { t: 'القيمة', f: (x) => money(x.net) },
          { t: 'الدفع', f: (x) => { const [l, t] = INV[x.status] || [x.status, '']; return h('div', {}, badge(l, t), x.status === 'part_paid' ? h('div', { class: 'muted', style: 'font-size:11px' }, x.paid_pct + '%') : null); } },
          ...(dr.kind !== 'salary' && dr.kind !== 'none' ? [{ t: 'النصيب', f: (x) => h('div', {}, h('b', {}, money(x.share)), +x.share_pending ? h('div', { class: 'muted', style: 'font-size:11px' }, '+ ' + money(x.share_pending) + ' لما يدفع') : null) }] : [])] : []),
      ], p.items || [], 'مفيش حالات في الشهر ده')));
}

function monthPicker(month, onChange) {
  return h('input', { type: 'month', value: month, max: today().slice(0, 7), style: 'width:auto', onchange: (e) => e.target.value && onChange(e.target.value) });
}

/** The doctor's own file (route: my-earnings). */
export async function myFilePage() {
  const c = state.clinic.clinic_id, uid = state.user.id;
  let month = today().slice(0, 7);
  const wrap = h('div', {}), box = h('div', {});
  const draw = async () => {
    const [f, t] = range(month);
    const p = await rpc('clinicos_doctor_profile', { p_clinic: c, p_doctor: uid, p_from: f, p_to: t });
    const extra = p.doctor?.kind === 'commission' || p.doctor?.kind === 'both'
      ? h('details', { class: 'card' }, h('summary', { style: 'cursor:pointer;font-weight:600' }, '🧾 سجل النسب والصرف بالتفصيل'), await myEarningsPage()) : null;
    box.replaceChildren(renderDoctorFile(p, { month }), extra || '');
  };
  wrap.append(h('div', { class: 'row', style: 'margin-bottom:8px' }, h('h2', { style: 'margin:0' }, 'ملفي'), h('span', { class: 'spacer' }), monthPicker(month, (v) => { month = v; draw(); })), box);
  await draw();
  return wrap;
}

/** Owner: every doctor's work, real income, what patients still owe, attendance — and each doctor's full file. */
export async function doctorsPage() {
  const c = state.clinic.clinic_id;
  let month = today().slice(0, 7), sel = null;
  const wrap = h('div', {}), box = h('div', {}), fileBox = h('div', {});
  const draw = async () => {
    const [f, t] = range(month);
    const rows = await rpc('clinicos_doctors_overview', { p_clinic: c, p_from: f, p_to: t });
    const tot = (k) => rows.reduce((s, r) => s + +r[k], 0);
    box.replaceChildren(h('div', { class: 'card' },
      h('h3', { style: 'margin-top:0' }, '👨‍⚕️ كل الأطباء — ' + monthName(month)),
      row(stat('إجمالي شغل الأطباء', money(tot('billed'))), stat('اتحصل فعلاً', money(tot('collected')), '#15803d'),
        stat('نصيب الأطباء من اللي اتحصل', money(tot('share_collected')), '#0f766e'), stat('نصيبهم لما المرضى يدفعوا', money(tot('share_pending')), '#b45309')),
      table([
        { t: 'الطبيب', f: (r) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); sel = r.doctor_id; openFile(); } }, h('b', {}, r.name)) },
        { t: 'النظام', f: (r) => KIND[r.kind] || r.kind },
        { t: 'مرضى', f: (r) => String(r.cases) },
        { t: 'الشغل', f: (r) => money(r.billed) },
        { t: 'اتحصل', f: (r) => money(r.collected) },
        { t: 'نصيبه الفعلي', f: (r) => r.kind === 'salary' || r.kind === 'none' ? '—' : h('b', { style: 'color:#0f766e' }, money(r.share_collected)) },
        { t: 'لما المرضى يدفعوا', f: (r) => r.kind === 'salary' || r.kind === 'none' ? '—' : money(r.share_pending) },
        { t: 'حضور / غياب', f: (r) => `${r.present_days} / ${r.absent_days}` },
        { t: '', f: (r) => h('button', { class: 'btn sm', onclick: () => { sel = r.doctor_id; openFile(); } }, 'الملف') }], rows, 'مفيش أطباء')));
    if (sel) await openFile(false);
  };
  const openFile = async (scroll = true) => {
    const [f, t] = range(month);
    const p = await rpc('clinicos_doctor_profile', { p_clinic: c, p_doctor: sel, p_from: f, p_to: t });
    fileBox.replaceChildren(renderDoctorFile(p, { owner: true, month }));
    if (scroll) fileBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  wrap.append(h('div', { class: 'row', style: 'margin-bottom:8px' }, h('h2', { style: 'margin:0' }, 'ملفات الأطباء'), h('span', { class: 'spacer' }), monthPicker(month, (v) => { month = v; draw(); })), box, fileBox);
  await draw();
  return wrap;
}
