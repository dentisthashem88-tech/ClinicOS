/* Services performed in the visit → priced lines on the patient's open invoice (doctor & reception), contract vs patient. */
import { state, can, h, rpc, run, toast, table, formModal, money, dt, badge, services, doctors, errText } from '../core.js?v=da804cb-2612272126';
import { go } from '../app.js?v=da804cb-2612272126';

export const payerOf = (p) => rpc('clinicos_patient_payer', { p_patient: p.id }).catch(() => null);

export function payerBadge(payer) {
  return payer ? badge('🤝 تعاقد: ' + payer.payer + (payer.member_number ? ' (' + payer.member_number + ')' : ''), 'info') : badge('🏥 مريض عيادة', '');
}

/** Link to a contract or switch back to clinic patient (reception / owner). */
export async function changePayer(p, payer, after) {
  if (payer) {
    if (!confirm('تحويل المريض لمريض عيادة؟ هيتوقف التعاقد، والخدمات اللي لسه في الفاتورة المفتوحة هتتحسب على المريض.')) return;
    return run(async () => { await rpc('clinicos_make_clinic_patient', { p_patient: p.id }); after?.(); }, 'بقى مريض عيادة');
  }
  const ch = await rpc('clinicos_contract_choices', { p_clinic: state.clinic.clinic_id }).catch(() => []);
  if (!ch.length) return toast('مفيش تعاقدات نشطة — ضيفها من «التعاقدات والمطالبات»', true);
  formModal('ربط المريض بتعاقد', [
    { k: 'c', t: 'التعاقد', type: 'select', req: true, full: true, options: ch.map((x) => [x.contract_id, x.label + ' — تغطية ' + x.coverage_percent + '%']) },
    { k: 'm', t: 'رقم العضوية / الكارنيه' },
    { k: 'r', t: 'صلة القرابة', type: 'select', options: [['self', 'العضو نفسه'], ['spouse', 'زوج/زوجة'], ['child', 'ابن/ابنة'], ['parent', 'والد/والدة'], ['other', 'أخرى']] },
    { k: 'to', t: 'ساري حتى (اختياري)', type: 'date' }],
    async (v) => { await rpc('clinicos_link_patient_contract', { p_patient: p.id, p_contract: v.c, p_member: v.m || null, p_relation: v.r, p_valid_to: v.to || null }); toast('تم الربط بالتعاقد'); after?.(); });
}

/** Form to record a performed service (used by the doctor and by reception). */
export async function addServiceModal(p, payer, after) {
  const [svc, docs, caseDoc] = await Promise.all([services().catch(() => []), doctors(), rpc('clinicos_patient_case_doctor', { p_patient: p.id, p_branch: state.branch.id }).catch(() => null)]);
  const priced = svc.filter((s) => s.active && s.branch_price != null);
  if (!priced.length) return toast('مفيش خدمات متسعّرة في الفرع ده — ضيفها من الإعدادات ← الخدمات', true);
  const me = docs.find((d) => d.doctor_id === state.user.id);
  const fields = [
    { k: 's', t: 'الخدمة', type: 'select', req: true, full: true, options: priced.map((s) => [s.id, s.name + ' — ' + money(s.branch_price)]) },
    { k: 'qty', t: 'العدد', type: 'number', value: 1, min: 1, step: 1 },
    { k: 'tooth', t: 'رقم السن (اختياري)', ph: 'مثال: 36' },
    { k: 'dt', t: 'خصم؟', type: 'select', options: [['', 'بدون خصم'], ['pct', 'نسبة %'], ['amt', 'مبلغ']] },
    { k: 'dv', t: 'قيمة الخصم', type: 'number', step: 'any', min: 0 },
    { k: 'dn', t: 'سبب الخصم (بيظهر للاستقبال)', full: true },
    { k: 'xv', t: '➕ سعر إضافي (اختياري)', type: 'number', step: 'any', min: 0, ph: 'مثال: 500' },
    { k: 'xn', t: 'سبب السعر الإضافي', ph: 'مثال: بناء دعامة / تخدير إضافي' },
  ];
  if (payer) fields.push({ k: 'on', t: 'الحساب', type: 'select', full: true, options: [['', 'تلقائي (على التعاقد لو الخدمة مغطاة)'], ['1', 'على التعاقد: ' + payer.payer], ['0', 'على حساب المريض (خدمة خارج التعاقد)']] });
  const defDoc = me ? me.doctor_id : (docs.some((d) => d.doctor_id === caseDoc) ? caseDoc : '');
  fields.unshift({ k: 'doc', t: defDoc && !me ? 'الطبيب اللي عمل الخدمة (الحالة مسجلة عليه)' : 'الطبيب اللي عمل الخدمة', type: 'select', req: true, full: true, value: defDoc,
    options: [['', '— اختار الطبيب —'], ...docs.map((d) => [d.doctor_id, d.label])] });
  formModal('＋ خدمة اتعملت للمريض', fields, async (v) => {
    const dv = v.dv === '' ? null : +v.dv;
    const r = await rpc('clinicos_add_visit_service', { p_patient: p.id, p_branch: state.branch.id, p_service: v.s, p_quantity: +v.qty || 1,
      p_discount_percent: v.dt === 'pct' ? dv : null, p_discount_amount: v.dt === 'amt' ? dv : null, p_discount_note: v.dn || null,
      p_on_contract: v.on === '1' ? true : v.on === '0' ? false : null, p_tooth: v.tooth || null, p_doctor: v.doc || null });
    let extra = '';
    if (+v.xv > 0) {
      const sn = priced.find((s) => s.id === v.s)?.name || 'الخدمة';
      const x = await rpc('clinicos_add_visit_custom', { p_patient: p.id, p_branch: state.branch.id, p_quantity: 1, p_unit_price: +v.xv, p_doctor: v.doc || null,
        p_description: '➕ إضافة على ' + sn + (v.tooth ? ' - سن ' + v.tooth : '') + ': ' + (v.xn?.trim() || 'سعر إضافي') })
        .catch((er) => { toast('الخدمة اتسجلت بس السعر الإضافي ما اتسجلش: ' + errText(er), true); return null; });
      if (x) extra = ' + إضافي ' + money(x.net);
    }
    toast(`اتسجلت: ${money(r.net)}${+r.discount ? ' بعد خصم ' + money(r.discount) : ''}${extra} — ${r.on_contract ? 'على التعاقد' : 'على المريض'}`);
    after?.();
  }, 'تسجيل');
}

/** Free line with its own description and price on the patient's open invoice. */
export async function addCustomModal(p, after) {
  const [docs, caseDoc] = await Promise.all([doctors(), rpc('clinicos_patient_case_doctor', { p_patient: p.id, p_branch: state.branch.id }).catch(() => null)]);
  const me = docs.find((d) => d.doctor_id === state.user.id);
  const fields = [
    { k: 'd', t: 'اسم البند', req: true, full: true, ph: 'مثال: أشعة بانوراما / تركيب مؤقت / مصاريف معمل إضافية' },
    { k: 'qty', t: 'العدد', type: 'number', value: 1, min: 1, step: 1 },
    { k: 'price', t: 'السعر للواحد', type: 'number', req: true, step: 'any', min: 0 },
  ];
  if (!me) fields.push({ k: 'doc', t: 'الطبيب (لو البند ليه نسبة طبيب)', type: 'select', full: true, value: docs.some((d) => d.doctor_id === caseDoc) ? caseDoc : '', options: [['', '— بدون طبيب —'], ...docs.map((d) => [d.doctor_id, d.label])] });
  formModal('＋ بند بسعر', fields, async (v) => {
    const r = await rpc('clinicos_add_visit_custom', { p_patient: p.id, p_branch: state.branch.id, p_description: v.d, p_quantity: +v.qty || 1, p_unit_price: +v.price, p_doctor: v.doc || null });
    toast('اتضاف البند: ' + money(r.net)); after?.();
  }, 'إضافة');
}

export async function chargesTab(p, redraw) {
  const [payer, rows] = await Promise.all([payerOf(p), rpc('clinicos_patient_open_charges', { p_patient: p.id }).catch((e) => { throw e; })]);
  const canBill = can('billing.write');
  const edit = (r) => formModal('تعديل ' + r.description, [
    { k: 'd', t: `الخصم (السعر ${money(r.list_price * r.quantity)})`, type: 'number', step: 'any', min: 0, value: r.discount_amount },
    { k: 'n', t: 'سبب الخصم', full: true, value: r.discount_note || '' },
    ...(payer ? [{ k: 'on', t: 'الحساب', type: 'select', full: true, value: r.on_contract ? '1' : '0', options: [['1', 'على التعاقد: ' + payer.payer], ['0', 'على حساب المريض']] }] : [])],
    async (v) => { await rpc('clinicos_update_visit_item', { p_item: r.item_id, p_discount_amount: +v.d || 0, p_discount_note: v.n || null, p_on_contract: payer ? v.on === '1' : null, p_doctor: null }); toast('تم التعديل'); redraw(); });
  const total = rows.reduce((s, r) => s + +r.net, 0), onContract = rows.filter((r) => r.on_contract).reduce((s, r) => s + +r.net, 0);
  const invoiceId = rows[0]?.invoice_id;
  return h('div', {},
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px;margin-bottom:10px' }, payerBadge(payer),
      can('patients.write') || can('insurance.manage') ? h('button', { class: 'btn sm', onclick: () => changePayer(p, payer, redraw) }, payer ? '↩️ تحويل لمريض عيادة' : '🤝 ربط بتعاقد') : null,
      h('span', { class: 'spacer' }),
      can('clinical.write') || canBill ? h('button', { class: 'btn', onclick: () => addCustomModal(p, redraw) }, '＋ بند بسعر') : null,
      can('clinical.write') || canBill ? h('button', { class: 'btn primary', onclick: () => addServiceModal(p, payer, redraw) }, '＋ خدمة اتعملت') : null),
    table([{ t: 'الخدمة', k: 'description' }, { t: 'الطبيب', f: (r) => r.doctor_name || '—' }, { t: 'العدد', k: 'quantity' },
      { t: 'السعر', f: (r) => money(r.list_price * r.quantity) },
      { t: 'الخصم', f: (r) => +r.discount_amount ? h('span', {}, h('b', { style: 'color:#b42318' }, '− ' + money(r.discount_amount)), r.discount_note ? h('div', { class: 'muted', style: 'font-size:12px' }, r.discount_note) : '') : '—' },
      { t: 'الصافي', f: (r) => h('b', {}, money(r.net)) },
      { t: 'على', f: (r) => r.on_contract ? badge('🤝 ' + (r.payer_name || 'التعاقد'), 'info') : badge('المريض', '') },
      { t: '', f: (r) => canBill || r.mine ? h('div', { class: 'row', style: 'gap:4px' },
        h('button', { class: 'btn sm', onclick: () => edit(r) }, 'تعديل'),
        h('button', { class: 'btn sm danger', onclick: () => { if (confirm('شيل "' + r.description + '" من الحساب؟')) run(async () => { await rpc('clinicos_remove_visit_item', { p_item: r.item_id }); redraw(); }, 'اتشالت'); } }, '✕')) : '' }],
      rows, 'مفيش خدمات مفتوحة على المريض — اضغط «＋ خدمة اتعملت»'),
    rows.length ? h('div', { class: 'row', style: 'margin-top:10px;flex-wrap:wrap;gap:10px' },
      h('b', {}, 'الإجمالي: ' + money(total)), payer ? h('span', {}, 'منها على التعاقد: ' + money(onContract) + ' — على المريض: ' + money(total - onContract)) : null,
      h('span', { class: 'spacer' }),
      can('billing.read') && invoiceId ? h('button', { class: 'btn primary', onclick: () => go('invoice/' + invoiceId) }, '🧾 الفاتورة والتحصيل') : null) : null,
    h('p', { class: 'muted', style: 'font-size:12px' }, 'الخدمات بتتسجل على فاتورة المريض المفتوحة، والاستقبال بيشوفها جاهزة للتحصيل. السعر بييجي من قائمة أسعار الفرع. نسبة الطبيب بتتسجل لوحدها لما الفاتورة تتدفع بالكامل.'));
}
