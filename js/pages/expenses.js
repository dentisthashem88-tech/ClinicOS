import { sb, state, can, h, q, rpc, run, toast, table, formModal, confirmReason, money, d, statusBadge, today, exportCSV, exportBtn } from '../core.js';

const BUCKET = { rent: 'إيجار', salaries: 'مرتبات', materials: 'خامات', lab: 'معمل', utilities: 'مرافق', marketing: 'تسويق', maintenance: 'صيانة', equipment: 'أجهزة', taxes: 'ضرائب', other: 'أخرى' };
const PAY = [['cash', 'نقدي'], ['bank_transfer', 'تحويل'], ['card', 'بطاقة'], ['wallet', 'محفظة'], ['cheque', 'شيك']];

export async function expensesPage() {
  const c = state.clinic.clinic_id, b = state.branch.id;
  const first = new Date(); first.setDate(1);
  let from = first.toISOString().slice(0, 10), to = today();
  const cats = await q(sb.from('clinicos_expense_categories').select('*').eq('clinic_id', c).eq('active', true).order('name'));
  const body = h('div', {}), summary = h('div', {});
  const load = async () => {
    const [rows, rep] = await Promise.all([
      q(sb.from('clinicos_expenses').select('*, clinicos_expense_categories(name, bucket)').eq('branch_id', b).gte('expense_date', from).lte('expense_date', to).order('expense_date', { ascending: false })),
      rpc('clinicos_expense_report', { p_clinic: c, p_from: from, p_to: to, p_branch: b })]);
    const total = rep.reduce((s, r) => s + +r.total, 0);
    summary.replaceChildren(h('div', { class: 'grid g4' }, h('div', { class: 'card stat' }, h('div', { class: 'v' }, money(total)), h('div', { class: 'l' }, 'إجمالي المصروفات')),
      ...rep.slice(0, 3).map((r) => h('div', { class: 'card stat' }, h('div', { class: 'v' }, money(r.total)), h('div', { class: 'l' }, r.category)))));
    body.replaceChildren(table([{ t: 'التاريخ', f: (r) => d(r.expense_date) }, { t: 'البند', f: (r) => r.clinicos_expense_categories?.name }, { t: 'الوصف', k: 'description' },
      { t: 'المبلغ', f: (r) => money(r.amount) }, { t: 'الدفع', f: (r) => (PAY.find((p) => p[0] === r.payment_method) || [0, r.payment_method])[1] }, { t: 'الحالة', f: (r) => statusBadge(r.status) },
      { t: '', f: (r) => r.status === 'recorded' && can('expenses.write') ? h('button', { class: 'btn sm danger', onclick: () => confirmReason('إلغاء المصروف', async (rs) => { await rpc('clinicos_void_expense', { p_expense: r.id, p_reason: rs }); load(); }) }, 'إلغاء') : (r.void_reason || '') }],
      rows, 'لا توجد مصروفات في هذه الفترة'));
  };
  const fromI = h('input', { type: 'date', value: from, style: 'width:auto', onchange: (e) => { from = e.target.value; load(); } });
  const toI = h('input', { type: 'date', value: to, style: 'width:auto', onchange: (e) => { to = e.target.value; load(); } });
  const add = can('expenses.write') ? h('button', { class: 'btn primary', onclick: () => formModal('تسجيل مصروف', [
    { k: 'cat', t: 'البند', type: 'select', req: true, options: cats.map((x) => [x.id, x.name + ' (' + BUCKET[x.bucket] + ')']) },
    { k: 'amount', t: 'المبلغ', type: 'number', req: true, step: '0.01' }, { k: 'date', t: 'التاريخ', type: 'date', value: today() },
    { k: 'method', t: 'طريقة الدفع', type: 'select', options: PAY }, { k: 'desc', t: 'الوصف', req: true, full: true }, { k: 'ref', t: 'رقم الإيصال', full: true }],
    async (v) => { await rpc('clinicos_record_expense', { p_branch: b, p_category: v.cat, p_amount: +v.amount, p_description: v.desc, p_date: v.date, p_method: v.method, p_reference: v.ref || null, p_supplier: null }); toast('تم التسجيل'); load(); }) }, '＋ مصروف') : null;
  const addCat = can('expenses.write') ? h('button', { class: 'btn', onclick: () => formModal('بند مصروفات جديد', [{ k: 'name', t: 'الاسم', req: true }, { k: 'bucket', t: 'النوع', type: 'select', options: Object.entries(BUCKET) },
    { k: 'oh', t: 'يدخل في التكاليف الثابتة (للتسعير)', type: 'checkbox', value: true }], async (v) => { await q(sb.from('clinicos_expense_categories').insert({ clinic_id: c, name: v.name, bucket: v.bucket, is_overhead: v.oh })); location.reload(); }) }, 'بند جديد') : null;
  await load();
  const exp = exportBtn('تصدير', async () => {
    const rows = await q(sb.from('clinicos_expenses').select('*, clinicos_expense_categories(name)').eq('branch_id', b).gte('expense_date', from).lte('expense_date', to).order('expense_date'));
    exportCSV('المصروفات', [{ t: 'التاريخ', k: 'expense_date' }, { t: 'البند', f: (r) => r.clinicos_expense_categories?.name }, { t: 'الوصف', k: 'description' }, { t: 'المبلغ', k: 'amount' }, { t: 'الدفع', k: 'payment_method' }, { t: 'المرجع', k: 'reference' }, { t: 'الحالة', f: (r) => r.status === 'void' ? 'ملغي' : 'مسجل' }], rows);
  });
  return h('div', {}, h('div', { class: 'card' }, h('div', { class: 'row' }, 'من', fromI, 'إلى', toI, h('span', { class: 'spacer' }), exp, addCat, add)), summary, h('div', { class: 'card' }, body));
}
