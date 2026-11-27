import { state, h, rpc, table, money, d, today, can } from '../core.js';

export async function reportsPage() {
  const c = state.clinic.clinic_id;
  let period = 'monthly', anchor = today(), branch = state.branch.id;
  const body = h('div', {});
  const load = async () => {
    const [fin, pay] = await Promise.all([rpc('clinicos_financial_report', { p_clinic: c, p_period: period, p_anchor: anchor, p_branch: branch || null }),
      can('payroll.manage') ? rpc('clinicos_payroll_expense_report', { p_clinic: c, p_period: period, p_anchor: anchor }).catch(() => []) : []]);
    const f = fin?.[0] || {};
    const exp = can('expenses.read') ? await rpc('clinicos_expense_report', { p_clinic: c, p_from: f.period_start || anchor, p_to: f.period_end || anchor, p_branch: branch || null }).catch(() => []) : [];
    const expTotal = exp.reduce((s, r) => s + +r.total, 0);
    const payroll = pay?.[0]?.amount || 0;
    const stat = (l, v, s) => h('div', { class: 'card stat' }, h('div', { class: 'v', style: s || '' }, v), h('div', { class: 'l' }, l));
    body.replaceChildren(
      h('p', { class: 'muted' }, 'الفترة: ' + d(f.period_start) + ' — ' + d(f.period_end)),
      h('div', { class: 'grid g4' }, stat('قيمة الفواتير', money(f.invoiced)), stat('المحصّل', money(f.collected)), stat('المستحق على المرضى', money(f.outstanding_as_of_end)),
        stat('صافي (محصّل − مصروفات)', money((+f.collected || 0) - expTotal), (+f.collected || 0) - expTotal < 0 ? 'color:#c2410c' : 'color:#15803d')),
      h('div', { class: 'grid g4' }, stat('عدد الفواتير', f.invoice_count ?? 0), stat('عدد الدفعات', f.payment_count ?? 0), stat('المصروفات', money(expTotal)), stat('مرتبات مصروفة', money(payroll))),
      h('div', { class: 'card' }, h('h2', {}, 'المصروفات حسب البند'), table([{ t: 'البند', k: 'category' }, { t: 'عدد', k: 'entries' }, { t: 'الإجمالي', f: (r) => money(r.total) },
        { t: 'النسبة', f: (r) => expTotal ? Math.round((r.total / expTotal) * 100) + '%' : '—' }], exp, 'لا توجد مصروفات')));
  };
  const pSel = h('select', { style: 'width:auto', onchange: (e) => { period = e.target.value; load(); } }, [['daily', 'يومي'], ['weekly', 'أسبوعي'], ['monthly', 'شهري'], ['quarterly', 'ربع سنوي'], ['yearly', 'سنوي']].map(([v, l]) => h('option', { value: v, selected: v === period }, l)));
  const aI = h('input', { type: 'date', value: anchor, style: 'width:auto', onchange: (e) => { anchor = e.target.value; load(); } });
  const bSel = h('select', { style: 'width:auto', onchange: (e) => { branch = e.target.value; load(); } }, h('option', { value: '' }, 'كل الفروع'), state.clinic.branches.map((b) => h('option', { value: b.id, selected: b.id === branch }, b.name)));
  await load();
  return h('div', {}, h('div', { class: 'card' }, h('div', { class: 'row' }, pSel, aI, bSel)), body);
}
