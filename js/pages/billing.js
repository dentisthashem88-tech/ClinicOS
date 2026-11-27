import { sb, state, can, h, q, rpc, run, toast, table, formModal, confirmReason, money, d, dt, statusBadge, services } from '../core.js';
import { setTitle } from '../app.js';

const METHODS = [['cash', 'نقدي'], ['card', 'بطاقة'], ['bank', 'تحويل بنكي / إنستاباي'], ['wallet', 'محفظة إلكترونية'], ['insurance', 'تأمين / نقابة']];

export async function billingPage({ params }) {
  let status = params.status || '';
  const body = h('div', {});
  const load = async () => {
    let qq = sb.from('clinicos_invoices').select('*, patients(full_name, file_number)').eq('branch_id', state.branch.id).order('issued_at', { ascending: false, nullsFirst: true }).limit(200);
    if (status) qq = qq.eq('status', status);
    const rows = await q(qq);
    body.replaceChildren(table([
      { t: 'رقم الفاتورة', f: (r) => h('a', { href: '#/invoice/' + r.id }, r.number) },
      { t: 'المريض', f: (r) => h('a', { href: '#/patient/' + r.patient_id }, r.patients?.full_name) },
      { t: 'الحالة', f: (r) => statusBadge(r.status) }, { t: 'تاريخ الإصدار', f: (r) => d(r.issued_at) }], rows, 'لا توجد فواتير'));
  };
  const sel = h('select', { style: 'width:auto', onchange: (e) => { status = e.target.value; load(); } },
    [['', 'كل الحالات'], ['draft', 'مسودة'], ['issued', 'صادرة'], ['part_paid', 'مدفوعة جزئيًا'], ['paid', 'مدفوعة'], ['void', 'ملغاة']].map(([v, l]) => h('option', { value: v, selected: v === status }, l)));
  await load();
  return h('div', { class: 'card' }, h('div', { class: 'row' }, sel, h('span', { class: 'spacer' }), h('span', { class: 'muted' }, 'لإنشاء فاتورة افتح ملف المريض ← تبويب الفواتير')), h('div', { style: 'margin-top:12px' }, body));
}

export async function invoicePage({ id, refresh }) {
  const inv = (await q(sb.from('clinicos_invoices').select('*, patients(*)').eq('id', id)))[0];
  if (!inv) return h('div', { class: 'card empty' }, 'الفاتورة غير موجودة');
  setTitle('فاتورة ' + inv.number);
  const [items, pays, revs, bal] = await Promise.all([
    q(sb.from('clinicos_invoice_items').select('*').eq('invoice_id', id)),
    q(sb.from('clinicos_invoice_payments').select('*').eq('invoice_id', id).order('created_at')),
    q(sb.from('clinicos_invoice_payment_reversals').select('*').eq('clinic_id', inv.clinic_id)).catch(() => []),
    rpc('clinicos_invoice_balance', { p_invoice: id }).catch(() => null),
  ]);
  const reversed = new Set(revs.map((r) => r.payment_id));
  const total = items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
  const draft = inv.status === 'draft';
  const actions = h('div', { class: 'row' });
  if (draft && can('billing.write')) {
    const svc = await services().catch(() => []);
    actions.append(
      h('button', { class: 'btn', onclick: () => formModal('إضافة خدمة من قائمة الأسعار', [
        { k: 's', t: 'الخدمة', type: 'select', req: true, full: true, options: svc.filter((s) => s.active && s.branch_price != null).map((s) => [s.id, s.name + ' — ' + money(s.branch_price)]) },
        { k: 'qty', t: 'الكمية', type: 'number', value: 1, step: 'any' }], async (v) => { await rpc('clinicos_add_priced_service', { p_invoice: id, p_service: v.s, p_quantity: +v.qty || 1 }); refresh(); }) }, '＋ خدمة'),
      h('button', { class: 'btn', onclick: () => formModal('إضافة بند حر', [
        { k: 'desc', t: 'الوصف', req: true, full: true }, { k: 'qty', t: 'الكمية', type: 'number', value: 1, step: 'any' }, { k: 'price', t: 'السعر', type: 'number', req: true, step: 'any' }],
        async (v) => { await rpc('clinicos_add_invoice_item', { p_invoice: id, p_description: v.desc, p_quantity: +v.qty || 1, p_unit_price: +v.price }); refresh(); }) }, '＋ بند حر'),
      h('button', { class: 'btn primary', onclick: () => run(async () => { await rpc('clinicos_issue_invoice', { p_invoice: id }); refresh(); }, 'تم إصدار الفاتورة') }, '✔ إصدار الفاتورة'));
  }
  if (['issued', 'part_paid'].includes(inv.status) && can('payments.record')) actions.append(h('button', { class: 'btn primary', onclick: () => formModal('تسجيل دفعة', [
    { k: 'amount', t: 'المبلغ', type: 'number', req: true, step: '0.01', value: bal?.balance ?? bal?.outstanding ?? '' },
    { k: 'method', t: 'طريقة الدفع', type: 'select', options: METHODS }, { k: 'ref', t: 'رقم مرجعي (إيصال/تحويل)', full: true }],
    async (v) => { await rpc('clinicos_record_invoice_payment', { p_invoice: id, p_amount: +v.amount, p_method: v.method, p_reference: v.ref || ('CASH-' + Date.now()) }); toast('تم تسجيل الدفعة'); refresh(); }) }, '💵 تسجيل دفعة'));
  if (inv.status !== 'draft' && can('claims.manage')) actions.append(h('button', { class: 'btn', onclick: async () => {
    const covs = await q(sb.from('clinicos_patient_coverages').select('id, member_number, clinicos_payer_contracts(clinicos_payers(name))').eq('patient_id', inv.patient_id).eq('active', true));
    if (!covs.length) return toast('المريض غير مربوط بأي تعاقد', true);
    formModal('إنشاء مطالبة', [{ k: 'cov', t: 'التغطية', type: 'select', full: true, options: covs.map((c) => [c.id, c.clinicos_payer_contracts.clinicos_payers.name + ' — ' + (c.member_number || '')]) },
      { k: 'pre', t: 'رقم الموافقة المسبقة (إن وجد)' }], async (v) => {
      const est = await rpc('clinicos_invoice_coverage_estimate', { p_invoice: id, p_coverage: v.cov });
      await rpc('clinicos_create_claim', { p_invoice: id, p_coverage: v.cov, p_preauth: v.pre || null });
      toast(`تم إنشاء المطالبة: نصيب الجهة ${money(est.payer_share)} — نصيب المريض ${money(est.patient_share)}`);
    });
  } }, '🤝 مطالبة تأمين/نقابة'));
  actions.append(h('button', { class: 'btn', onclick: () => printInvoice(inv, items, pays.filter((p) => !reversed.has(p.id)), total) }, '🖨️ طباعة'));

  return h('div', {},
    h('div', { class: 'card' }, h('div', { class: 'row' }, h('div', {}, h('b', {}, 'المريض: '), h('a', { href: '#/patient/' + inv.patient_id }, inv.patients?.full_name), ' — ملف ', inv.patients?.file_number),
      h('span', { class: 'spacer' }), statusBadge(inv.status)), h('div', { style: 'margin-top:10px' }, actions)),
    h('div', { class: 'grid g3' },
      h('div', { class: 'card stat' }, h('div', { class: 'v' }, money(total)), h('div', { class: 'l' }, 'إجمالي الفاتورة')),
      h('div', { class: 'card stat' }, h('div', { class: 'v' }, money(bal?.paid ?? pays.filter((p) => !reversed.has(p.id)).reduce((s, p) => s + +p.amount, 0))), h('div', { class: 'l' }, 'المدفوع')),
      h('div', { class: 'card stat' }, h('div', { class: 'v' }, money(bal?.balance ?? bal?.outstanding ?? null)), h('div', { class: 'l' }, 'المتبقي'))),
    h('div', { class: 'card' }, h('h2', {}, 'البنود'), table([{ t: 'الوصف', k: 'description' }, { t: 'الكمية', k: 'quantity' }, { t: 'السعر', f: (r) => money(r.unit_price) }, { t: 'الإجمالي', f: (r) => money(r.quantity * r.unit_price) }], items, 'لا توجد بنود — أضف خدمة')),
    h('div', { class: 'card' }, h('h2', {}, 'المدفوعات'), table([{ t: 'التاريخ', f: (r) => dt(r.created_at) }, { t: 'المبلغ', f: (r) => money(r.amount) }, { t: 'الطريقة', f: (r) => (METHODS.find((m) => m[0] === r.method) || [0, r.method])[1] },
      { t: 'المرجع', k: 'reference' }, { t: '', f: (r) => reversed.has(r.id) ? statusBadge('void') : can('payments.reverse') ? h('button', { class: 'btn sm danger', onclick: () => confirmReason('عكس الدفعة', async (rs) => { await rpc('clinicos_reverse_invoice_payment', { p_payment: r.id, p_reason: rs }); refresh(); }) }, 'عكس') : '' }], pays, 'لا توجد مدفوعات')));
}

function printInvoice(inv, items, pays, total) {
  const paid = pays.reduce((s, p) => s + +p.amount, 0);
  const w = window.open('', '_blank');
  w.document.write(`<html dir="rtl"><head><title>فاتورة ${inv.number}</title><style>body{font-family:Cairo,Arial;padding:30px}table{width:100%;border-collapse:collapse}td,th{border:1px solid #ccc;padding:6px;text-align:right}h1{color:#0f766e}</style></head><body>
  <h1>${state.clinic.clinic_name}</h1><p>فاتورة رقم <b>${inv.number}</b> — ${d(inv.issued_at || new Date())}</p><p>المريض: <b>${inv.patients?.full_name}</b> (ملف ${inv.patients?.file_number})</p>
  <table><tr><th>الوصف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr>${items.map((i) => `<tr><td>${i.description}</td><td>${i.quantity}</td><td>${money(i.unit_price)}</td><td>${money(i.quantity * i.unit_price)}</td></tr>`).join('')}</table>
  <h3>الإجمالي: ${money(total)} — المدفوع: ${money(paid)} — المتبقي: ${money(total - paid)}</h3></body></html>`);
  w.document.close(); w.print();
}
