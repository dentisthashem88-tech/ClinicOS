import { sb, state, can, h, q, rpc, run, toast, table, formModal, confirmReason, money, d, dt, statusBadge, services, exportCSV, exportBtn, printDoc, esc, errText, badge, members } from '../core.js';
import { setTitle } from '../app.js';

const METHODS = [['cash', 'نقدي'], ['card', 'بطاقة'], ['bank', 'تحويل بنكي / إنستاباي'], ['wallet', 'محفظة إلكترونية'], ['insurance', 'تأمين / نقابة']];

export async function billingPage({ params }) {
  let view = params.view || 'invoices';
  const holder = h('div', {});
  const bar = h('div', { class: 'tabs' });
  const draw = async () => {
    bar.replaceChildren(h('button', { class: view === 'invoices' ? 'active' : '', onclick: () => { view = 'invoices'; draw(); } }, 'الفواتير'),
      h('button', { class: view === 'debts' ? 'active' : '', onclick: () => { view = 'debts'; draw(); } }, 'متأخرات المرضى'));
    holder.replaceChildren(h('div', { class: 'empty' }, 'جارِ التحميل…'));
    try { holder.replaceChildren(view === 'debts' ? await receivablesView() : await invoicesView(params)); } catch (e) { holder.replaceChildren(h('div', { class: 'empty' }, errText(e))); }
  };
  await draw();
  return h('div', { class: 'card' }, bar, holder);
}

async function receivablesView() {
  const rows = await rpc('clinicos_receivables', { p_clinic: state.clinic.clinic_id, p_branch: state.branch.id });
  const total = rows.reduce((s, r) => s + +r.balance, 0);
  const days = (t) => t ? Math.floor((Date.now() - new Date(t)) / 864e5) : 0;
  const remind = (r) => run(async () => {
    const body = `مرحبًا ${r.full_name}، نود تذكيركم بوجود رصيد مستحق قدره ${money(r.balance)} لدى ${state.clinic.clinic_name}. شكرًا لتعاونكم.`;
    await rpc('clinicos_queue_custom_message', { p_patient: r.patient_id, p_body: body, p_kind: 'balance_due' });
  }, 'تمت إضافة التذكير لطابور واتساب');
  const wa = (r) => 'https://wa.me/' + String(r.phone || '').replace(/^0/, '20').replace(/^\+/, '') + '?text=' + encodeURIComponent(`مرحبًا ${r.full_name}، نود تذكيركم بوجود رصيد مستحق قدره ${money(r.balance)} لدى ${state.clinic.clinic_name}. شكرًا لكم.`);
  const cols = [{ t: 'المريض', k: 'full_name' }, { t: 'رقم الملف', k: 'file_number' }, { t: 'الموبايل', k: 'phone' }, { t: 'عدد الفواتير', k: 'invoices' },
    { t: 'الإجمالي', k: 'total' }, { t: 'المدفوع', k: 'paid' }, { t: 'المتبقي', k: 'balance' }, { t: 'أقدم فاتورة (يوم)', f: (r) => days(r.oldest_issue) }];
  return h('div', {},
    h('div', { class: 'row', style: 'margin-bottom:10px' }, h('div', { class: 'card stat', style: 'margin:0' }, h('div', { class: 'v', style: 'color:#c2410c' }, money(total)), h('div', { class: 'l' }, `إجمالي المتأخرات (${rows.length} مريض)`)),
      h('span', { class: 'spacer' }), exportBtn('تصدير المتأخرات', () => exportCSV('متأخرات_المرضى', cols, rows))),
    table([{ t: 'المريض', f: (r) => h('a', { href: '#/patient/' + r.patient_id + '?tab=bills' }, r.full_name) }, { t: 'الموبايل', f: (r) => r.phone || '—' }, { t: 'فواتير', k: 'invoices' },
      { t: 'الإجمالي', f: (r) => money(r.total) }, { t: 'المدفوع', f: (r) => money(r.paid) }, { t: 'المتبقي', f: (r) => h('b', { style: 'color:#c2410c' }, money(r.balance)) },
      { t: 'منذ', f: (r) => { const n = days(r.oldest_issue); return h('span', { class: 'badge ' + (n > 60 ? 'bad' : n > 30 ? 'warn' : '') }, n + ' يوم'); } },
      { t: 'آخر دفعة', f: (r) => d(r.last_payment) },
      { t: '', f: (r) => r.phone ? h('div', { class: 'row' }, can('reminders.manage') ? h('button', { class: 'btn sm', onclick: () => remind(r) }, '📨 تذكير تلقائي') : null,
        h('a', { class: 'btn sm', href: wa(r), target: '_blank' }, '💬 واتساب')) : '' }], rows, 'لا توجد متأخرات 🎉'));
}

async function invoicesView(params) {
  let status = params?.status || '';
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
  const exp = exportBtn('تصدير الفواتير', async () => {
    const rows = await q(sb.from('clinicos_invoices').select('number,status,issued_at, patients(full_name,file_number)').eq('branch_id', state.branch.id).order('issued_at', { ascending: false }).limit(5000));
    exportCSV('الفواتير', [{ t: 'رقم الفاتورة', k: 'number' }, { t: 'المريض', f: (r) => r.patients?.full_name }, { t: 'رقم الملف', f: (r) => r.patients?.file_number }, { t: 'الحالة', f: (r) => statusBadge(r.status).textContent }, { t: 'تاريخ الإصدار', f: (r) => r.issued_at ? r.issued_at.slice(0, 10) : '' }], rows);
  });
  return h('div', {}, h('div', { class: 'row' }, sel, h('span', { class: 'spacer' }), exp, h('span', { class: 'muted' }, 'لإنشاء فاتورة افتح ملف المريض ← تبويب الفواتير')), h('div', { style: 'margin-top:12px' }, body));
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
  // contract split + documents checklist
  const covId = items.find((i) => i.coverage_id)?.coverage_id;
  const [payer, ppl, est, docs, checks] = await Promise.all([
    rpc('clinicos_patient_payer', { p_patient: inv.patient_id }).catch(() => null), members().catch(() => []),
    covId ? rpc('clinicos_invoice_coverage_estimate', { p_invoice: id, p_coverage: covId }).catch(() => null) : null,
    covId ? q(sb.from('clinicos_patient_coverages').select('contract_id').eq('id', covId)).then((r) => r[0] ? q(sb.from('clinicos_contract_documents').select('*').eq('contract_id', r[0].contract_id).order('sort')) : []).catch(() => []) : [],
    covId ? q(sb.from('clinicos_invoice_document_checks').select('*').eq('invoice_id', id)).catch(() => []) : []]);
  const who = (u) => { const m = ppl.find((x) => x.user_id === u); return m ? (m.full_name || m.email) : '—'; };
  const insPaid = pays.filter((p) => !reversed.has(p.id) && p.method === 'insurance').reduce((s, p) => s + +p.amount, 0);
  const selfPaid = pays.filter((p) => !reversed.has(p.id) && p.method !== 'insurance').reduce((s, p) => s + +p.amount, 0);
  const patientDue = est ? Math.max(0, +est.patient_share - selfPaid) : null;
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
    { k: 'amount', t: est ? `المبلغ (المطلوب من المريض ${money(patientDue)} — الباقي على التعاقد)` : 'المبلغ', type: 'number', req: true, step: '0.01', value: patientDue ?? bal?.balance ?? bal?.outstanding ?? '' },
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
    est ? h('div', { class: 'grid g3' },
      h('div', { class: 'card stat' }, h('div', { class: 'v', style: 'color:#0f766e' }, money(est.payer_share)), h('div', { class: 'l' }, 'على التعاقد' + (payer ? ' (' + payer.payer + ')' : '') + (insPaid ? ' — اتدفع ' + money(insPaid) : ''))),
      h('div', { class: 'card stat' }, h('div', { class: 'v' }, money(est.patient_share)), h('div', { class: 'l' }, 'على المريض')),
      h('div', { class: 'card stat' }, h('div', { class: 'v', style: patientDue ? 'color:#b42318' : '' }, money(patientDue)), h('div', { class: 'l' }, 'لسه على المريض'))) : null,
    docs.length ? h('div', { class: 'card' }, h('h2', {}, '📋 الأوراق المطلوبة للتعاقد'),
      ...docs.map((dc) => h('label', { class: 'row', style: 'gap:8px;padding:4px 0' }, h('input', { type: 'checkbox', style: 'width:auto', checked: checks.some((c) => c.document_id === dc.id),
        disabled: !(can('billing.write') || can('claims.manage')),
        onchange: (e) => run(async () => { await rpc('clinicos_set_invoice_document', { p_invoice: id, p_document: dc.id, p_checked: e.target.checked }); }, e.target.checked ? 'اتعلّم ✓' : 'اتشال') }),
        dc.name, dc.required ? badge('مطلوب', 'warn') : badge('اختياري', ''))),
      h('p', { class: 'muted', style: 'font-size:12px' }, 'مينفعش تعمل مطالبة للتعاقد غير لما كل الأوراق المطلوبة تتعلّم.')) : null,
    h('div', { class: 'card' }, h('h2', {}, 'البنود'), table([{ t: 'الوصف', k: 'description' }, { t: 'الطبيب', f: (r) => r.performed_by ? who(r.performed_by) : '—' }, { t: 'العدد', k: 'quantity' },
      { t: 'السعر', f: (r) => money((r.list_price ?? r.unit_price) * r.quantity) },
      { t: 'الخصم', f: (r) => +r.discount_amount ? h('span', {}, h('b', { style: 'color:#b42318' }, '− ' + money(r.discount_amount)), r.discount_note ? h('div', { class: 'muted', style: 'font-size:12px' }, r.discount_note) : '') : '—' },
      { t: 'الصافي', f: (r) => h('b', {}, money(r.quantity * r.unit_price)) },
      { t: 'على', f: (r) => {
        const lab = r.coverage_id ? badge('🤝 التعاقد', 'info') : badge('المريض', '');
        if (!draft || !payer || !can('billing.write')) return lab;
        return h('button', { class: 'btn sm', title: 'تحويل', onclick: () => run(async () => { await rpc('clinicos_update_visit_item', { p_item: r.id, p_discount_amount: null, p_discount_note: null, p_on_contract: !r.coverage_id, p_doctor: null }); refresh(); }, r.coverage_id ? 'اتحولت على المريض' : 'اتحولت على التعاقد') }, lab, ' ⇄');
      } },
      { t: '', f: (r) => draft && can('billing.write') ? h('button', { class: 'btn sm', onclick: () => formModal('خصم على ' + r.description, [
        { k: 'd', t: `الخصم (السعر ${money((r.list_price ?? r.unit_price) * r.quantity)})`, type: 'number', step: 'any', min: 0, value: r.discount_amount }, { k: 'n', t: 'السبب', full: true, value: r.discount_note || '' }],
        async (v) => { await rpc('clinicos_update_visit_item', { p_item: r.id, p_discount_amount: +v.d || 0, p_discount_note: v.n || null, p_on_contract: null, p_doctor: null }); refresh(); }) }, 'خصم') : '' }],
      items, 'لا توجد بنود — أضف خدمة')),
    h('div', { class: 'card' }, h('h2', {}, 'المدفوعات'), table([{ t: 'التاريخ', f: (r) => dt(r.created_at) }, { t: 'المبلغ', f: (r) => money(r.amount) }, { t: 'الطريقة', f: (r) => (METHODS.find((m) => m[0] === r.method) || [0, r.method])[1] },
      { t: 'المرجع', k: 'reference' }, { t: '', f: (r) => reversed.has(r.id) ? statusBadge('void') : can('payments.reverse') ? h('button', { class: 'btn sm danger', onclick: () => confirmReason('عكس الدفعة', async (rs) => { await rpc('clinicos_reverse_invoice_payment', { p_payment: r.id, p_reason: rs }); refresh(); }) }, 'عكس') : '' }], pays, 'لا توجد مدفوعات')));
}

function printInvoice(inv, items, pays, total) {
  const paid = pays.reduce((s, p) => s + +p.amount, 0);
  printDoc('فاتورة ' + inv.number, `<h2>فاتورة رقم ${esc(inv.number)}</h2><p>التاريخ: ${d(inv.issued_at || new Date())} — المريض: <b>${esc(inv.patients?.full_name)}</b> (ملف ${inv.patients?.file_number ?? ''})</p>
  <table><tr><th>الوصف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr>${items.map((i) => `<tr><td>${esc(i.description)}</td><td>${i.quantity}</td><td>${money(i.unit_price)}</td><td>${money(i.quantity * i.unit_price)}</td></tr>`).join('')}</table>
  <h3>الإجمالي: ${money(total)} — المدفوع: ${money(paid)} — المتبقي: ${money(total - paid)}</h3>`);
}
