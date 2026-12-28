/* Services performed in the visit → priced lines on the patient's open invoice (doctor & reception), contract vs patient. */
import { sb, q, d, state, can, h, rpc, run, toast, table, formModal, money, dt, badge, services, doctors, errText } from '../core.js?v=b3b49b3-2612281335';
import { go } from '../app.js?v=b3b49b3-2612281335';
import { payModal } from './billing.js?v=b3b49b3-2612281335';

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
  // editing / removing a line needs the edit permission; whoever added it can fix it within 15 minutes
  const canEditItem = (r) => (canBill || r.mine) && (can('billing.edit_items') || (r.mine && Date.now() - new Date(r.added_at).getTime() < 15 * 60000));
  const edit = (r) => run(async () => {
    const [x, svc, docs] = await Promise.all([rpc('clinicos_visit_item_detail', { p_item: r.item_id }), services().catch(() => []), doctors()]);
    const priced = svc.filter((s) => s.active && s.branch_price != null);
    const locked = x.plan_linked || x.package_linked;
    const fields = [
      ...(x.service_id && !locked ? [{ k: 's', t: 'الخدمة', type: 'select', full: true, value: x.service_id,
        options: [...(priced.some((s) => s.id === x.service_id) ? [] : [[x.service_id, x.description]]), ...priced.map((s) => [s.id, s.name + ' — ' + money(s.branch_price)])] }] : []),
      { k: 'desc', t: 'التفاصيل (اللي بتظهر في الفاتورة)', full: true, value: x.description, req: true },
      { k: 'qty', t: 'العدد', type: 'number', min: 1, step: 'any', value: x.quantity },
      { k: 'price', t: 'السعر للواحد' + (x.official_price != null ? ' (سعر القائمة ' + money(x.official_price) + ')' : ''), type: 'number', step: 'any', min: 0, value: x.price, req: true },
      { k: 'd', t: 'الخصم (مبلغ)', type: 'number', step: 'any', min: 0, value: x.discount },
      { k: 'n', t: 'سبب الخصم', value: x.discount_note || '' },
      { k: 'doc', t: 'الطبيب اللي عمل الخدمة', type: 'select', full: true, req: !!x.service_id, value: x.doctor || '', options: [['', x.service_id ? '— اختار الطبيب —' : '— بدون طبيب —'], ...docs.map((d) => [d.doctor_id, d.label])] },
      ...(payer ? [{ k: 'on', t: 'الحساب', type: 'select', full: true, value: r.on_contract ? '1' : '0', options: [['1', 'على التعاقد: ' + payer.payer], ['0', 'على حساب المريض']] }] : [])];
    if (locked) toast('البند مربوط بخطة علاج أو باقة — تقدر تعدّل السعر والتفاصيل، بس الخدمة نفسها ما تتغيرش');
    formModal('✏️ تعديل البند', fields, async (v) => {
      const svcChanged = x.service_id && v.s && v.s !== x.service_id;
      const res = await rpc('clinicos_edit_visit_item', { p_item: r.item_id, p_service: svcChanged ? v.s : null,
        p_quantity: +v.qty || 1,
        p_price: svcChanged && +v.price === +x.price ? null : +v.price,
        p_description: svcChanged && v.desc === x.description ? null : v.desc,
        p_discount: svcChanged && +v.d === +x.discount ? null : (+v.d || 0),
        p_discount_note: v.n ?? '', p_doctor: v.doc || null });
      if (payer && (v.on === '1') !== !!r.on_contract) await rpc('clinicos_update_visit_item', { p_item: r.item_id, p_discount_amount: null, p_discount_note: null, p_on_contract: v.on === '1', p_doctor: null });
      toast('تم تعديل البند — الصافي ' + money(res?.net)); redraw();
    }, 'حفظ التعديل');
  });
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
      { t: '', f: (r) => canEditItem(r) ? h('div', { class: 'row', style: 'gap:4px' },
        h('button', { class: 'btn sm', onclick: () => edit(r) }, 'تعديل'),
        h('button', { class: 'btn sm danger', onclick: () => { if (confirm('شيل "' + r.description + '" من الحساب؟')) run(async () => { await rpc('clinicos_remove_visit_item', { p_item: r.item_id }); redraw(); }, 'اتشالت'); } }, '✕')) : '' }],
      rows, 'مفيش خدمات مفتوحة على المريض — اضغط «＋ خدمة اتعملت»'),
    rows.length ? h('div', { class: 'row', style: 'margin-top:10px;flex-wrap:wrap;gap:10px' },
      h('b', {}, 'الإجمالي: ' + money(total)), payer ? h('span', {}, 'منها على التعاقد: ' + money(onContract) + ' — على المريض: ' + money(total - onContract)) : null,
      h('span', { class: 'spacer' }),
      can('billing.read') && invoiceId ? h('button', { class: 'btn primary', onclick: () => go('invoice/' + invoiceId) }, '🧾 الفاتورة والتحصيل') : null) : null,
    can('billing.read') ? await paymentsCard(p, payer, rows, total - onContract, invoiceId, redraw) : null,
    h('p', { class: 'muted', style: 'font-size:12px' }, 'الخدمات بتتسجل على فاتورة المريض المفتوحة، والاستقبال بيشوفها جاهزة للتحصيل. السعر بييجي من قائمة أسعار الفرع. نسبة الطبيب بتتسجل لوحدها لما الفاتورة تتدفع بالكامل.'));
}

const METHOD_AR = { cash: 'نقدي', card: 'بطاقة', bank: 'تحويل', wallet: 'محفظة', insurance: 'تأمين' };

/** Payments next to the services: what is due now, earlier unpaid invoices, and quick pay (full or part). */
async function paymentsCard(p, payer, rows, openDue, draftId, redraw) {
  const canPay = can('payments.record'), canIssue = can('billing.write');
  const unpaid = await q(sb.from('clinicos_invoices').select('id, number, status, issued_at, branch_id').eq('patient_id', p.id).in('status', ['issued', 'part_paid']).order('issued_at')).catch(() => []);
  const bals = await Promise.all(unpaid.map((i) => rpc('clinicos_invoice_balance', { p_invoice: i.id }).catch(() => null)));
  const open = unpaid.map((i, k) => ({ ...i, total: +(bals[k]?.total || 0), paid: +(bals[k]?.paid || 0), balance: Math.max(0, +(bals[k]?.balance || 0)) })).filter((i) => i.balance > 0.004);
  const oldDue = open.reduce((s, i) => s + i.balance, 0);
  const pays = await q(sb.from('clinicos_invoice_payments').select('id, amount, method, created_at, clinicos_invoices!inner(number, patient_id)')
    .eq('clinicos_invoices.patient_id', p.id).order('created_at', { ascending: false }).limit(8)).catch(() => []);
  const revs = pays.length ? await q(sb.from('clinicos_invoice_payment_reversals').select('payment_id').in('payment_id', pays.map((x) => x.id))).catch(() => []) : [];
  const reversed = new Set(revs.map((r) => r.payment_id));
  const nowDue = rows.length ? openDue : 0;
  const grand = nowDue + oldDue;

  // pay the services just recorded: issue the open invoice, then take the money on it
  const payOpen = (full) => run(async () => {
    if (!draftId) return;
    await rpc('clinicos_issue_invoice', { p_invoice: draftId });
    if (payer) { toast('اتصدرت الفاتورة — كمّل التحصيل (نصيب المريض والتعاقد) من صفحة الفاتورة'); return go('invoice/' + draftId); }
    payModal(draftId, full ? nowDue : null, false, redraw);
    redraw();
  });
  const payOld = (i, full) => payModal(i.id, full ? i.balance : null, false, redraw);

  const btns = (onFull, onPart, disabled) => canPay ? h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
    h('button', { class: 'btn primary', disabled, onclick: onFull }, '💵 دفع المبلغ كامل'),
    h('button', { class: 'btn', disabled, onclick: onPart }, '💳 دفعة جزء')) : null;

  return h('div', { class: 'card', style: 'margin-top:12px;border:2px solid #14b8a6' },
    h('h3', { style: 'margin-top:0' }, '💰 المدفوعات والتحصيل'),
    h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-bottom:10px' },
      h('div', { class: 'pstat' }, h('div', { class: 'muted' }, 'الخدمات اللي اتسجلت دلوقتي'), h('b', {}, money(nowDue))),
      h('div', { class: 'pstat' }, h('div', { class: 'muted' }, 'باقي من فواتير قبل كده'), h('b', { style: oldDue ? 'color:#b45309' : '' }, money(oldDue))),
      h('div', { class: 'pstat', style: 'background:#e6f6f4' }, h('div', { class: 'muted' }, 'المطلوب من المريض'), h('b', { style: 'color:#0f766e;font-size:18px' }, money(grand)))),
    rows.length ? h('div', { style: 'margin-bottom:10px' },
      h('div', { style: 'font-weight:600;margin-bottom:6px' }, 'الخدمات الجديدة' + (payer ? ' (نصيب المريض بعد التعاقد ' + money(nowDue) + ')' : '') + ':'),
      canPay && canIssue ? btns(() => payOpen(true), () => payOpen(false), false) : h('div', { class: 'muted', style: 'font-size:13px' }, 'التحصيل بيكون من الاستقبال.'),
      canPay && canIssue ? h('div', { class: 'muted', style: 'font-size:12px;margin-top:4px' }, 'لما تدفع، الخدمات دي بتتقفل في فاتورة. لو اتعملت خدمات تانية بعد كده بتنزل في فاتورة جديدة.') : null) : null,
    open.length ? h('div', { style: 'margin-bottom:10px' }, h('div', { style: 'font-weight:600;margin-bottom:6px' }, 'فواتير لسه عليها فلوس:'),
      ...open.map((i) => h('div', { style: 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 0;border-top:1px solid #eef2f6' },
        h('div', { style: 'flex:1 1 180px' }, h('a', { href: '#/invoice/' + i.id }, 'فاتورة #' + i.number), h('span', { class: 'muted', style: 'font-size:12px' }, ' · ' + d(i.issued_at)),
          h('div', { style: 'font-size:13px' }, 'الإجمالي ' + money(i.total) + ' · اتدفع ' + money(i.paid) + ' · ', h('b', { style: 'color:#b45309' }, 'الباقي ' + money(i.balance)))),
        canPay ? h('div', { class: 'row', style: 'gap:4px' },
          h('button', { class: 'btn sm primary', onclick: () => payOld(i, true) }, 'ادفع الباقي'),
          h('button', { class: 'btn sm', onclick: () => payOld(i, false) }, 'دفعة')) : null))) : null,
    !rows.length && !open.length ? h('div', { class: 'muted', style: 'margin-bottom:8px' }, '✅ مفيش فلوس مطلوبة من المريض دلوقتي.') : null,
    pays.length ? h('details', {}, h('summary', { style: 'cursor:pointer' }, 'آخر المدفوعات (' + pays.length + ')'),
      table([
        { t: 'التاريخ', f: (x) => dt(x.created_at) },
        { t: 'المبلغ', f: (x) => reversed.has(x.id) ? h('s', { class: 'muted' }, money(x.amount)) : h('b', {}, money(x.amount)) },
        { t: 'الطريقة', f: (x) => METHOD_AR[x.method] || x.method },
        { t: 'الفاتورة', f: (x) => '#' + (x.clinicos_invoices?.number ?? '') },
        { t: '', f: (x) => reversed.has(x.id) ? badge('مرتجع', 'warn') : '' }], pays)) : null);
}
