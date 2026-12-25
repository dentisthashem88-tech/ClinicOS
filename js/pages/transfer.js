/* Permanent transfer of a patient from one doctor to another: request with a short case summary → approval. */
import { sb, state, can, h, q, rpc, run, toast, table, formModal, money, d, dt, badge, statusBadge, doctors, members } from '../core.js?v=9219907-2612252111';

const ST = { pending: ['في انتظار الموافقة', 'warn'], approved: ['اتوافق ✅', 'ok'], rejected: ['اترفض', 'bad'], cancelled: ['اتلغى', ''] };

function summaryView(s) {
  if (!s) return '';
  return h('div', { style: 'font-size:13px;line-height:1.8' },
    h('div', {}, '🦷 اتعمل مع الطبيب: ', s.done?.length ? s.done.map((x) => x.what).join('، ') : 'مفيش'),
    h('div', {}, `🧾 خدمات اتحسبت عليه: ${money(s.services_billed)} — إجمالي فواتير المريض ${money(s.invoiced)} — اتدفع ${money(s.paid)} — `, h('b', {}, 'الباقي على المريض ' + money(+s.invoiced - +s.paid))),
    h('div', {}, `📋 خطة علاج مفتوحة: ${s.open_plan_items} بند بقيمة ${money(s.open_plan_value)} — 📅 مواعيد جاية: ${s.future_appointments}`),
    s.last_note ? h('div', { class: 'muted' }, '📝 آخر ملاحظة: ' + s.last_note) : null);
}

export async function transferTab(p, redraw) {
  const [rows, docs, ppl, canApprove, lastAppt] = await Promise.all([
    q(sb.from('clinicos_doctor_transfers').select('*').eq('patient_id', p.id).order('created_at', { ascending: false })).catch(() => []),
    doctors(), members().catch(() => []), rpc('clinicos_can_approve_transfer', { p_clinic: p.clinic_id }).catch(() => false),
    q(sb.from('clinicos_appointments').select('doctor_id').eq('patient_id', p.id).not('doctor_id', 'is', null).order('starts_at', { ascending: false }).limit(1)).catch(() => [])]);
  const name = (u) => docs.find((x) => x.doctor_id === u)?.label || ppl.find((m) => m.user_id === u)?.full_name || ppl.find((m) => m.user_id === u)?.email || '—';
  const request = () => formModal('🔁 تحويل المريض لطبيب تاني بشكل دائم', [
    { k: 'from', t: 'من الطبيب', type: 'select', req: true, value: lastAppt[0]?.doctor_id || state.user.id, options: docs.map((x) => [x.doctor_id, x.label]) },
    { k: 'to', t: 'إلى الطبيب', type: 'select', req: true, options: [['', '—'], ...docs.map((x) => [x.doctor_id, x.label])] },
    { k: 'reason', t: 'سبب التحويل', type: 'textarea', req: true, full: true, ph: 'مثال: المريض محتاج أخصائي جراحة / طلب المريض' }],
    async (v) => {
      if (!v.to || v.to === v.from) throw new Error('اختار طبيب مختلف');
      const s = await rpc('clinicos_patient_doctor_summary', { p_patient: p.id, p_doctor: v.from });
      const txt = `ملخص الحالة مع ${name(v.from)}:\n• اتعمل: ${s.done.length ? s.done.map((x) => x.what).join('، ') : 'مفيش'}\n• إجمالي الفواتير ${money(s.invoiced)} — اتدفع ${money(s.paid)} — الباقي ${money(+s.invoiced - +s.paid)}\n• خطة مفتوحة: ${s.open_plan_items} بند (${money(s.open_plan_value)})\n• مواعيد جاية: ${s.future_appointments}\n\nإرسال طلب التحويل لـ ${name(v.to)} للموافقة؟`;
      if (!confirm(txt)) return;
      await rpc('clinicos_request_doctor_transfer', { p_patient: p.id, p_from: v.from, p_to: v.to, p_reason: v.reason });
      toast('اتبعت الطلب — المالك / المدير وصله تنبيه للموافقة'); redraw();
    }, 'معاينة وإرسال');
  const decide = (r, ok) => formModal(ok ? 'الموافقة على التحويل' : 'رفض التحويل', [{ k: 'n', t: ok ? 'ملاحظة (اختياري)' : 'سبب الرفض', full: true, req: !ok }],
    async (v) => { const res = await rpc('clinicos_decide_doctor_transfer', { p_request: r.id, p_approve: ok, p_note: v.n || null });
      toast(ok ? `اتحوّل: ${res.appointments} موعد، ${res.plans} خطة علاج، ${res.open_lines} بند حساب لسه ما اتدفعش` : 'اترفض الطلب'); redraw(); });
  return h('div', {},
    can('appointments.write') || can('clinical.write') ? h('button', { class: 'btn primary', style: 'margin-bottom:10px', onclick: request }, '🔁 طلب تحويل لطبيب تاني') : null,
    h('p', { class: 'muted', style: 'font-size:13px' }, 'بعد الموافقة: المواعيد الجاية وخطط العلاج المفتوحة وأي حساب لسه ما اتدفعش بيتحوّلوا للطبيب الجديد، والنسبة اللي الطبيب القديم استحقها عن شغل اتعمل واتدفع بتفضل له.'),
    ...(rows.length ? rows.map((r) => h('div', { class: 'card', style: 'margin-top:8px' },
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' }, h('b', {}, name(r.from_doctor) + ' ← ' + name(r.to_doctor)), badge(...ST[r.status]), h('span', { class: 'muted' }, dt(r.created_at)), h('span', { class: 'spacer' }),
        r.status === 'pending' && canApprove ? h('button', { class: 'btn sm primary', onclick: () => decide(r, true) }, '✅ موافقة') : null,
        r.status === 'pending' && canApprove ? h('button', { class: 'btn sm danger', onclick: () => decide(r, false) }, 'رفض') : null),
      h('p', { style: 'margin:6px 0' }, h('b', {}, 'السبب: '), r.reason), summaryView(r.summary),
      r.decision_note ? h('p', { class: 'muted' }, 'رد الإدارة: ' + r.decision_note) : null,
      r.result ? h('p', { class: 'muted' }, `اتحوّل ${r.result.appointments} موعد، ${r.result.plans} خطة، ${r.result.open_lines} بند حساب`) : null))
      : [h('div', { class: 'empty' }, 'مفيش طلبات تحويل للمريض ده')]));
}
