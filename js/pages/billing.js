import { sb, state, can, h, q, rpc, run, doctors, toast, table, formModal, modal, confirmReason, money, d, dt, statusBadge, services, exportCSV, CUR, CUR_NAME, fxMoney, currencyLabel, exportBtn, printDoc, esc, errText, badge, members, waLink, fetchAll } from '../core.js?v=ccc2b68-2612291133';
import { setTitle } from '../app.js?v=ccc2b68-2612291133';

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
  const wa = (r) => waLink(r.phone, `مرحبًا ${r.full_name}، نود تذكيركم بوجود رصيد مستحق قدره ${money(r.balance)} لدى ${state.clinic.clinic_name}. شكرًا لكم.`);
  const cols = [{ t: 'المريض', k: 'full_name' }, { t: 'رقم الملف', k: 'file_number' }, { t: 'الموبايل', k: 'phone' }, { t: 'عدد الفواتير', k: 'invoices' },
    { t: 'الإجمالي', k: 'total' }, { t: 'المدفوع', k: 'paid' }, { t: 'المتبقي', k: 'balance' }, { t: 'أقدم فاتورة (يوم)', f: (r) => days(r.oldest_issue) }];
  const B = [['أقل من 30 يوم', 0, 30, '#15803d'], ['30 – 60 يوم', 31, 60, '#b45309'], ['60 – 90 يوم', 61, 90, '#c2410c'], ['أكتر من 90 يوم', 91, 1e9, '#b91c1c']]
    .map(([l, a, b, c]) => { const list = rows.filter((r) => { const n = days(r.oldest_issue); return n >= a && n <= b; }); return { l, c, n: list.length, v: list.reduce((s, r) => s + +r.balance, 0) }; });
  const aging = h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px' }, ...B.map((x) => h('div', { class: 'card', style: `margin:0;padding:10px;border-inline-start:5px solid ${x.c};border-radius:0 12px 12px 0` },
    h('div', { style: `font-size:17px;font-weight:700;color:${x.c}` }, money(x.v)), h('div', { class: 'muted', style: 'font-size:12px' }, `${x.l} — ${x.n} مريض`))));
  return h('div', {}, aging,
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
  let status = params?.status || '', text = '', from = '', to = '', page = 0;
  const PAGE = 50;
  const body = h('div', {}), more = h('div', { style: 'margin-top:10px;text-align:center' });
  let shown = [];
  const build = () => {
    const byName = text && !/[0-9]/.test(text);
    let qq = sb.from('clinicos_invoices').select(`id,number,status,issued_at,patient_id, patients${byName ? '!inner' : ''}(full_name, file_number), clinicos_invoice_items(quantity,unit_price)`)
      .eq('branch_id', state.branch.id).order('issued_at', { ascending: false, nullsFirst: true }).order('number', { ascending: false });
    if (status) qq = qq.eq('status', status);
    if (text) qq = byName ? qq.ilike('patients.full_name', '%' + text + '%') : qq.ilike('number', '%' + text + '%');
    if (from) qq = qq.gte('issued_at', from);
    if (to) qq = qq.lt('issued_at', new Date(new Date(to).getTime() + 864e5).toISOString().slice(0, 10));
    return qq;
  };
  const sum = (r) => (r.clinicos_invoice_items || []).reduce((s, i) => s + i.quantity * i.unit_price, 0);
  const draw = () => body.replaceChildren(table([
    { t: 'رقم الفاتورة', f: (r) => h('a', { href: '#/invoice/' + r.id }, r.number) },
    { t: 'المريض', f: (r) => h('a', { href: '#/patient/' + r.patient_id }, r.patients?.full_name) },
    { t: 'الإجمالي', f: (r) => money(sum(r)) },
    { t: 'الحالة', f: (r) => statusBadge(r.status) }, { t: 'تاريخ الإصدار', f: (r) => d(r.issued_at) }], shown, text || from || to ? 'مفيش فواتير بالبحث ده' : 'لا توجد فواتير'));
  const load = async (append = false) => {
    page = append ? page + 1 : 0;
    const rows = await q(build().range(page * PAGE, page * PAGE + PAGE - 1));
    shown = append ? shown.concat(rows) : rows; draw();
    more.replaceChildren(rows.length === PAGE ? h('button', { class: 'btn', onclick: () => run(() => load(true)) }, 'عرض فواتير أقدم') : '');
  };
  const sel = h('select', { style: 'width:auto', onchange: (e) => { status = e.target.value; run(() => load()); } },
    [['', 'كل الحالات'], ['draft', 'مسودة'], ['issued', 'صادرة'], ['part_paid', 'مدفوعة جزئيًا'], ['paid', 'مدفوعة'], ['void', 'ملغاة']].map(([v, l]) => h('option', { value: v, selected: v === status }, l)));
  let tmr;
  const search = h('input', { placeholder: '🔍 رقم الفاتورة أو اسم المريض', style: 'width:auto;min-width:220px', oninput: (e) => { clearTimeout(tmr); tmr = setTimeout(() => { text = e.target.value.trim(); run(() => load()); }, 350); } });
  const fromI = h('input', { type: 'date', style: 'width:auto', title: 'من تاريخ', onchange: (e) => { from = e.target.value; run(() => load()); } });
  const toI = h('input', { type: 'date', style: 'width:auto', title: 'إلى تاريخ', onchange: (e) => { to = e.target.value; run(() => load()); } });
  await load();
  const exp = exportBtn('تصدير الفواتير', async () => {
    const rows = await fetchAll(build);
    exportCSV('الفواتير', [{ t: 'رقم الفاتورة', k: 'number' }, { t: 'المريض', f: (r) => r.patients?.full_name }, { t: 'رقم الملف', f: (r) => r.patients?.file_number }, { t: 'الإجمالي', f: (r) => sum(r).toFixed(2) }, { t: 'الحالة', f: (r) => statusBadge(r.status).textContent }, { t: 'تاريخ الإصدار', f: (r) => r.issued_at ? r.issued_at.slice(0, 10) : '' }], rows);
  });
  return h('div', {}, h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px' }, search, sel, h('span', { class: 'muted' }, 'من'), fromI, h('span', { class: 'muted' }, 'إلى'), toI, h('span', { class: 'spacer' }), exp),
    h('p', { class: 'muted', style: 'margin:6px 0 0' }, 'لإنشاء فاتورة افتح ملف المريض ← تبويب الفواتير. التصدير بيطلع كل الفواتير اللي في البحث.'), h('div', { style: 'margin-top:12px' }, body), more);
}

export async function invoicePage({ id, refresh }) {
  const inv = (await q(sb.from('clinicos_invoices').select('*, patients(*)').eq('id', id)))[0];
  if (!inv) return h('div', { class: 'card empty' }, 'الفاتورة غير موجودة');
  setTitle('فاتورة ' + inv.number);
  const [items, pays, bal] = await Promise.all([
    q(sb.from('clinicos_invoice_items').select('*').eq('invoice_id', id)),
    q(sb.from('clinicos_invoice_payments').select('*').eq('invoice_id', id).order('created_at')),
    rpc('clinicos_invoice_balance', { p_invoice: id }).catch(() => null),
  ]);
  const revs = pays.length ? await q(sb.from('clinicos_invoice_payment_reversals').select('payment_id').in('payment_id', pays.map((p) => p.id))) : [];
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
      h('button', { class: 'btn', onclick: async () => {
        const [docs, caseDoc] = await Promise.all([doctors().catch(() => []), rpc('clinicos_patient_case_doctor', { p_patient: inv.patient_id, p_branch: inv.branch_id }).catch(() => null)]);
        const me = docs.find((x) => x.doctor_id === state.user.id);
        const defDoc = me ? me.doctor_id : (docs.some((x) => x.doctor_id === caseDoc) ? caseDoc : '');
        formModal('إضافة خدمة من قائمة الأسعار', [
        { k: 's', t: 'الخدمة', type: 'select', req: true, full: true, options: svc.filter((s) => s.active && s.branch_price != null).map((s) => [s.id, s.name + ' — ' + money(s.branch_price)]) },
        { k: 'qty', t: 'الكمية', type: 'number', value: 1, step: 'any' },
        { k: 'doc', t: defDoc && !me ? 'الطبيب اللي عمل الخدمة (الحالة مسجلة عليه)' : 'الطبيب اللي عمل الخدمة', type: 'select', req: true, value: defDoc, options: [['', '— اختار الطبيب —'], ...docs.map((x) => [x.doctor_id, x.label])] }],
        async (v) => { const item = await rpc('clinicos_add_priced_service', { p_invoice: id, p_service: v.s, p_quantity: +v.qty || 1 });
          if (item && v.doc) await rpc('clinicos_update_visit_item', { p_item: item, p_discount_amount: null, p_discount_note: null, p_on_contract: null, p_doctor: v.doc }); refresh(); }); } }, '＋ خدمة'),
      h('button', { class: 'btn', onclick: () => formModal('إضافة بند حر', [
        { k: 'desc', t: 'الوصف', req: true, full: true }, { k: 'qty', t: 'الكمية', type: 'number', value: 1, step: 'any' }, { k: 'price', t: 'السعر', type: 'number', req: true, step: 'any' }],
        async (v) => { await rpc('clinicos_add_invoice_item', { p_invoice: id, p_description: v.desc, p_quantity: +v.qty || 1, p_unit_price: +v.price }); refresh(); }) }, '＋ بند حر'),
      h('button', { class: 'btn primary', onclick: () => run(async () => { await rpc('clinicos_issue_invoice', { p_invoice: id }); refresh(); }, 'تم إصدار الفاتورة') }, '✔ إصدار الفاتورة'));
  }
  if (['issued', 'part_paid'].includes(inv.status) && can('payments.record')) actions.append(h('button', { class: 'btn primary', onclick: () => payModal(id, est ? patientDue : (patientDue ?? bal?.balance ?? bal?.outstanding), !!est, refresh) }, '💵 تسجيل دفعة'));
  if (!['draft', 'void'].includes(inv.status) && can('claims.manage')) actions.append(h('button', { class: 'btn', onclick: async () => {
    const covs = await q(sb.from('clinicos_patient_coverages').select('id, member_number, clinicos_payer_contracts(clinicos_payers(name))').eq('patient_id', inv.patient_id).eq('active', true));
    if (!covs.length) return toast('المريض غير مربوط بأي تعاقد', true);
    formModal('إنشاء مطالبة', [{ k: 'cov', t: 'التغطية', type: 'select', full: true, options: covs.map((c) => [c.id, c.clinicos_payer_contracts.clinicos_payers.name + ' — ' + (c.member_number || '')]) },
      { k: 'pre', t: 'رقم الموافقة المسبقة (إن وجد)' }], async (v) => {
      const est = await rpc('clinicos_invoice_coverage_estimate', { p_invoice: id, p_coverage: v.cov });
      await rpc('clinicos_create_claim', { p_invoice: id, p_coverage: v.cov, p_preauth: v.pre || null });
      toast(`تم إنشاء المطالبة: نصيب الجهة ${money(est.payer_share)} — نصيب المريض ${money(est.patient_share)}`);
    });
  } }, '🤝 مطالبة تأمين/نقابة'));
  actions.append(h('button', { class: 'btn', onclick: () => printInvoice(inv, items, pays.filter((p) => !reversed.has(p.id)), total, est) }, '🖨️ طباعة'));
  if (inv.status !== 'void' && state.clinic?.role === 'owner') {
    const netPaid = pays.filter((p) => !reversed.has(p.id)).reduce((s, p) => s + +p.amount, 0);
    actions.append(h('button', { class: 'btn danger', onclick: () => formModal('🚫 إلغاء الفاتورة ' + inv.number, [
      { full: true, node: h('div', { class: 'alert', style: 'margin:0' }, netPaid > 0
        ? `المدفوع على الفاتورة ${money(netPaid)} هيتسجل مرتجع للمريض (هيظهر في الخزنة كمرتجع). لو المريض هيدفع تاني على فاتورة مصحّحة، علّم على «افتح نسخة جديدة».`
        : 'الفاتورة هتتلغي ومش هتتحسب في الإيرادات ولا المديونيات.') },
      { k: 'reason', t: 'سبب الإلغاء', req: true, full: true },
      { k: 'reissue', t: 'افتح نسخة جديدة من الفاتورة كمسودة عشان أعدّلها', type: 'checkbox', full: true, value: inv.status !== 'draft' }],
    async (v) => {
      if ((v.reason || '').trim().length < 8) throw new Error('اكتب سبب واضح (8 حروف على الأقل)');
      const r = await rpc('clinicos_void_invoice', { p_invoice: id, p_reason: v.reason, p_reissue: !!v.reissue });
      toast('الفاتورة اتلغت' + (+r.refunded > 0 ? ' — رجّع للمريض ' + money(r.refunded) : ''));
      if (r.new_invoice) location.hash = '#/invoice/' + r.new_invoice; else refresh();
    }, 'إلغاء الفاتورة') }, '🚫 إلغاء الفاتورة'));
  }
  const voidNote = inv.status === 'void' ? h('div', { class: 'alert', style: 'margin-top:10px' }, '🚫 الفاتورة ملغاة' + (inv.voided_at ? ' — ' + dt(inv.voided_at) : '') + (inv.void_reason ? ' — السبب: ' + inv.void_reason : ''),
    inv.replaced_by ? h('span', {}, ' — ', h('a', { href: '#/invoice/' + inv.replaced_by }, 'افتح الفاتورة البديلة')) : null) : null;

  return h('div', {},
    h('div', { class: 'card' }, h('div', { class: 'row' }, h('div', {}, h('b', {}, 'المريض: '), h('a', { href: '#/patient/' + inv.patient_id }, inv.patients?.full_name), ' — ملف ', inv.patients?.file_number),
      h('span', { class: 'spacer' }), statusBadge(inv.status)), voidNote, h('div', { style: 'margin-top:10px' }, actions)),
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
      { t: '', f: (r) => draft && can('billing.write') && (can('billing.edit_items') || (r.added_by === state.user.id && Date.now() - new Date(r.added_at).getTime() < 15 * 60000)) ? h('button', { class: 'btn sm', onclick: () => formModal('خصم على ' + r.description, [
        { k: 'd', t: `الخصم (السعر ${money((r.list_price ?? r.unit_price) * r.quantity)})`, type: 'number', step: 'any', min: 0, value: r.discount_amount }, { k: 'n', t: 'السبب', full: true, value: r.discount_note || '' }],
        async (v) => { await rpc('clinicos_update_visit_item', { p_item: r.id, p_discount_amount: +v.d || 0, p_discount_note: v.n || null, p_on_contract: null, p_doctor: null }); refresh(); }) }, 'خصم') : '' }],
      items, 'لا توجد بنود — أضف خدمة')),
    h('div', { class: 'card' }, h('h2', {}, 'المدفوعات'), table([{ t: 'التاريخ', f: (r) => dt(r.created_at) }, { t: 'المبلغ', f: (r) => r.paid_currency ? h('span', {}, money(r.amount), h('div', { class: 'muted', style: 'font-size:12px' }, `اتدفع ${fxMoney(r.paid_amount, r.paid_currency)} × ${+r.fx_rate}`)) : money(r.amount) }, { t: 'الطريقة', f: (r) => (METHODS.find((m) => m[0] === r.method) || [0, r.method])[1] },
      { t: 'المرجع', k: 'reference' }, { t: '', f: (r) => reversed.has(r.id) ? statusBadge('void') : can('payments.reverse') ? h('button', { class: 'btn sm danger', onclick: () => confirmReason('عكس الدفعة', async (rs) => { await rpc('clinicos_reverse_invoice_payment', { p_payment: r.id, p_reason: rs }); refresh(); }) }, 'عكس') : '' }], pays, 'لا توجد مدفوعات')));
}

function printInvoice(inv, items, pays, total, est) {
  const paid = pays.reduce((s, p) => s + +p.amount, 0);
  const disc = items.reduce((s, i) => s + (+i.discount_amount || 0), 0);
  const insPaid = pays.filter((p) => p.method === 'insurance').reduce((s, p) => s + +p.amount, 0);
  const selfPaid = paid - insPaid;
  const split = est ? `<p>نصيب جهة التعاقد: ${money(est.payer_share)} — نصيب المريض: ${money(est.patient_share)}</p>
  <h3>المدفوع من المريض: ${money(selfPaid)} — المتبقي على المريض: ${money(Math.max(0, +est.patient_share - selfPaid))}</h3>` : '';
  printDoc('فاتورة ' + inv.number, `<h2>فاتورة رقم ${esc(inv.number)}</h2><p>التاريخ: ${d(inv.issued_at || new Date())} — المريض: <b>${esc(inv.patients?.full_name)}</b> (ملف ${inv.patients?.file_number ?? ''})</p>
  <table><tr><th>الوصف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr>${items.map((i) => `<tr><td>${esc(i.description)}</td><td>${i.quantity}</td><td>${money(i.unit_price)}</td><td>${money(i.quantity * i.unit_price)}</td></tr>`).join('')}</table>
  ${pays.some((p) => p.paid_currency) ? `<p>دفعات بعملة أجنبية: ${pays.filter((p) => p.paid_currency).map((p) => `${fxMoney(p.paid_amount, p.paid_currency)} (سعر ${+p.fx_rate}) = ${money(p.amount)}`).join(' — ')}</p>` : ''}
  ${disc > 0 ? `<p>إجمالي الخصومات المطبقة: ${money(disc)}</p>` : ''}
  ${split || `<h3>الإجمالي: ${money(total)} — المدفوع: ${money(paid)} — المتبقي: ${money(total - paid)}</h3>`}${split ? `<p>إجمالي الفاتورة: ${money(total)}</p>` : ''}`);
}

/* payment in the clinic's currency or a foreign one (books stay in the clinic's currency) */
const FX = ['USD', 'EUR', 'SAR', 'AED', 'GBP', 'KWD', 'QAR'];
export async function payModal(invoiceId, due, onContract, after) {
  const base = state.settings?.currency || 'EGP';
  const rates = await q(sb.from('clinicos_fx_rates').select('currency,rate').eq('clinic_id', state.clinic.clinic_id)).catch(() => []);
  const rateOf = (c) => rates.find((r) => r.currency === c)?.rate || '';
  const cur = h('select', {}, h('option', { value: base }, `${CUR_NAME[base] || base} (عملة العيادة)`), ...FX.filter((c) => c !== base).map((c) => h('option', { value: c }, CUR_NAME[c] || c)));
  const amt = h('input', { type: 'number', step: '0.01', min: 0, value: due ?? '' });
  const rate = h('input', { type: 'number', step: 'any', min: 0 });
  const method = h('select', {}, ...METHODS.map(([k, t]) => h('option', { value: k }, t)));
  const ref = h('input', { placeholder: 'رقم الإيصال / التحويل' });
  const hint = h('div', { class: 'muted', style: 'font-size:13px;min-height:18px' });
  const rateRow = h('label', { class: 'f', style: 'display:none' }, 'سعر الصرف', rate);
  const fx = () => cur.value !== base;
  const upd = () => {
    rateRow.style.display = fx() ? '' : 'none';
    rate.placeholder = `1 ${CUR[cur.value] || cur.value} = كام ${currencyLabel()}`;
    if (!fx()) { hint.textContent = due != null ? 'المطلوب: ' + money(due) : ''; return; }
    const r = +rate.value;
    hint.textContent = r > 0 ? `${fxMoney(+amt.value || 0, cur.value)} = ${money(Math.round((+amt.value || 0) * r * 100) / 100)}` + (due != null ? ` — المطلوب ${money(due)} ≈ ${fxMoney(Math.ceil(due / r * 100) / 100, cur.value)}` : '') : 'اكتب سعر الصرف';
  };
  cur.onchange = () => { if (fx()) { rate.value = rateOf(cur.value); if (due != null && +rate.value) amt.value = Math.ceil(due / +rate.value * 100) / 100; } else amt.value = due ?? ''; upd(); };
  amt.oninput = upd; rate.oninput = () => { if (fx() && due != null && +rate.value && document.activeElement === rate) amt.value = Math.ceil(due / +rate.value * 100) / 100; upd(); };
  upd();
  modal('تسجيل دفعة', h('div', {},
    onContract ? h('p', { class: 'muted', style: 'margin-top:0;font-size:13px' }, 'المبلغ المكتوب هو نصيب المريض — الباقي على التعاقد.') : null,
    h('label', { class: 'f' }, 'العملة', cur), h('label', { class: 'f' }, 'المبلغ', amt), rateRow, hint,
    h('label', { class: 'f' }, 'طريقة الدفع', method), h('label', { class: 'f' }, 'رقم مرجعي (إيصال/تحويل)', ref)),
  [{ t: 'تسجيل', cls: 'primary', fn: (close) => run(async () => {
    if (!(+amt.value > 0)) throw new Error('اكتب المبلغ');
    const reference = ref.value || ('CASH-' + Date.now());
    if (fx()) {
      if (!(+rate.value > 0)) throw new Error('اكتب سعر الصرف');
      await rpc('clinicos_record_fx_payment', { p_invoice: invoiceId, p_paid_amount: +amt.value, p_currency: cur.value, p_rate: +rate.value, p_method: method.value, p_reference: reference });
    } else await rpc('clinicos_record_invoice_payment', { p_invoice: invoiceId, p_amount: +amt.value, p_method: method.value, p_reference: reference });
    close(); if (after) after();
  }, 'تم تسجيل الدفعة').catch(() => {}) }]);
}
