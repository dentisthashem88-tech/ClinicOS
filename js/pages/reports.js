import { sb, state, h, rpc, table, money, d, today, can, fetchAll, members, services, exportWorkbook, exportBtn } from '../core.js';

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
    // revenue by doctor and by service, from issued invoices in the period
    const end1 = f.period_end ? new Date(new Date(f.period_end).getTime() + 864e5).toISOString().slice(0, 10) : null;
    const lines = f.period_start ? await fetchAll(() => {
      let qq = sb.from('clinicos_invoice_items').select('quantity,unit_price,discount_amount,performed_by,service_id,description,branch_id, clinicos_invoices!inner(status,issued_at)')
        .eq('clinic_id', c).gte('clinicos_invoices.issued_at', f.period_start).lt('clinicos_invoices.issued_at', end1).not('clinicos_invoices.status', 'in', '(draft,void)');
      return branch ? qq.eq('branch_id', branch) : qq;
    }).catch(() => []) : [];
    const [ppl, svcs] = await Promise.all([members().catch(() => []), services().catch(() => [])]);
    const nameOf = (u) => { const m = ppl.find((x) => x.user_id === u); return m ? (m.full_name || m.email) : u ? 'غير معروف' : 'بدون طبيب'; };
    const group = (key, label) => {
      const m = new Map();
      for (const l of lines) { const k = key(l); const r = m.get(k) || { name: label(l), count: 0, total: 0, discount: 0 }; r.count += +l.quantity; r.total += l.quantity * l.unit_price; r.discount += +l.discount_amount || 0; m.set(k, r); }
      return [...m.values()].sort((a, b) => b.total - a.total);
    };
    const byDoc = group((l) => l.performed_by || '-', (l) => nameOf(l.performed_by));
    const bySvc = group((l) => l.service_id || l.description, (l) => (svcs.find((s) => s.id === l.service_id)?.name) || l.description);
    const linesTotal = byDoc.reduce((s, r) => s + r.total, 0);
    // bookings per doctor in the period (all appointment statuses counted, cancellations shown apart)
    const appts = f.period_start && can('appointments.read') ? await fetchAll(() => {
      let qq = sb.from('clinicos_appointments').select('doctor_id,status').eq('clinic_id', c)
        .gte('starts_at', new Date(f.period_start + 'T00:00:00').toISOString()).lt('starts_at', new Date(end1 + 'T00:00:00').toISOString());
      return branch ? qq.eq('branch_id', branch) : qq;
    }).catch(() => []) : [];
    const DONE = ['checked_in', 'in_progress', 'completed'], CANC = ['cancelled', 'canceled'];
    const bk = new Map();
    for (const a of appts) {
      const k = a.doctor_id || '-';
      const r = bk.get(k) || { name: a.doctor_id ? nameOf(a.doctor_id) : 'بدون طبيب', total: 0, done: 0, no_show: 0, cancelled: 0 };
      if (CANC.includes(a.status)) r.cancelled++; else { r.total++; if (DONE.includes(a.status)) r.done++; if (a.status === 'no_show') r.no_show++; }
      bk.set(k, r);
    }
    const byBook = [...bk.values()].sort((a, b) => b.total - a.total || b.done - a.done);
    const topDoc = byBook.find((r) => r.name !== 'بدون طبيب' && r.total > 0);
    const bookTotal = byBook.reduce((s, r) => s + r.total, 0);
    const pct = (v) => linesTotal ? Math.round(v / linesTotal * 100) + '%' : '—';
    const gcols = [{ t: 'الاسم', k: 'name' }, { t: 'عدد', f: (r) => +r.count.toFixed(2) }, { t: 'الإيراد', f: (r) => money(r.total) }, { t: 'الخصومات', f: (r) => money(r.discount) }, { t: 'النسبة', f: (r) => pct(r.total) }];
    const sheetRows = (rows) => rows.map((r) => ({ الاسم: r.name, العدد: +r.count.toFixed(2), الإيراد: +r.total.toFixed(2), الخصومات: +r.discount.toFixed(2) }));
    const xls = exportBtn('تصدير التقرير', async () => exportWorkbook('تقرير_' + period + '_' + (f.period_start || anchor), [
      { name: 'الملخص', cols: ['البند', 'القيمة'], rows: [['من', f.period_start], ['إلى', f.period_end], ['قيمة الفواتير', +f.invoiced || 0], ['المحصّل', +f.collected || 0], ['المستحق على المرضى', +f.outstanding_as_of_end || 0],
        ['المصروفات', expTotal], ['مرتبات مصروفة', +payroll || 0], ['صافي (محصّل − مصروفات)', (+f.collected || 0) - expTotal], ['عدد الفواتير', f.invoice_count ?? 0]].map(([a, v]) => ({ البند: a, القيمة: v })) },
      { name: 'حسب الطبيب', rows: sheetRows(byDoc) },
      { name: 'الحجوزات حسب الطبيب', rows: byBook.map((r) => ({ الطبيب: r.name, الحجوزات: r.total, 'كشف فعلي': r.done, 'لم يحضر': r.no_show, ملغي: r.cancelled })) }, { name: 'حسب الخدمة', rows: sheetRows(bySvc) },
      { name: 'المصروفات', rows: exp.map((r) => ({ البند: r.category, العدد: +r.entries, الإجمالي: +r.total })) }]));
    const stat = (l, v, s) => h('div', { class: 'card stat' }, h('div', { class: 'v', style: s || '' }, v), h('div', { class: 'l' }, l));
    body.replaceChildren(
      h('div', { class: 'row' }, h('p', { class: 'muted', style: 'margin:0' }, 'الفترة: ' + d(f.period_start) + ' — ' + d(f.period_end)), h('span', { class: 'spacer' }), xls),
      h('div', { class: 'grid g4' }, stat('قيمة الفواتير', money(f.invoiced)), stat('المحصّل', money(f.collected)), stat('المستحق على المرضى', money(f.outstanding_as_of_end)),
        stat('صافي (محصّل − مصروفات)', money((+f.collected || 0) - expTotal), (+f.collected || 0) - expTotal < 0 ? 'color:#c2410c' : 'color:#15803d')),
      h('div', { class: 'grid g4' }, stat('عدد الفواتير', f.invoice_count ?? 0), stat('عدد الدفعات', f.payment_count ?? 0), stat('المصروفات', money(expTotal)), stat('مرتبات مصروفة', money(payroll))),
      h('div', { class: 'card' }, h('h2', {}, 'المصروفات حسب البند'), table([{ t: 'البند', k: 'category' }, { t: 'عدد', k: 'entries' }, { t: 'الإجمالي', f: (r) => money(r.total) },
        { t: 'النسبة', f: (r) => expTotal ? Math.round((r.total / expTotal) * 100) + '%' : '—' }], exp, 'لا توجد مصروفات')),
      can('appointments.read') ? h('div', { class: 'card' }, h('h2', {}, '📅 الحجوزات حسب الطبيب'),
        topDoc ? h('div', { class: 'alert', style: 'background:#e6f6f4;color:#0f766e' }, '🥇 أكتر طبيب عليه حجوزات في الفترة دي: ', h('b', {}, topDoc.name), ` — ${topDoc.total} حجز (${topDoc.done} كشف فعلي)`) : null,
        table([{ t: '#', f: (r) => byBook.indexOf(r) + 1 }, { t: 'الطبيب', f: (r) => r === topDoc ? h('b', {}, '🥇 ' + r.name) : r.name }, { t: 'الحجوزات', f: (r) => r.total },
          { t: 'كشف فعلي', f: (r) => r.done }, { t: 'لم يحضر', f: (r) => r.no_show }, { t: 'ملغي', f: (r) => r.cancelled },
          { t: 'النسبة', f: (r) => bookTotal ? Math.round(r.total / bookTotal * 100) + '%' : '—' }], byBook, 'مفيش حجوزات في الفترة دي'),
        h('p', { class: 'muted', style: 'margin:6px 0 0' }, 'الحجوزات = كل المواعيد ما عدا الملغية. «كشف فعلي» = المريض وصل أو اتكشف عليه.')) : null,
      h('div', { class: 'grid g2' },
        h('div', { class: 'card' }, h('h2', {}, '👨‍⚕️ الإيراد حسب الطبيب'), table(gcols, byDoc, 'مفيش فواتير صادرة في الفترة دي')),
        h('div', { class: 'card' }, h('h2', {}, '🦷 الإيراد حسب الخدمة'), table(gcols, bySvc, 'مفيش فواتير صادرة في الفترة دي'))),
      h('p', { class: 'muted' }, 'الإيراد هنا من بنود الفواتير الصادرة في الفترة (بعد الخصم)، والمحصّل فعلًا في الأرقام اللي فوق.'));
  };
  const pSel = h('select', { style: 'width:auto', onchange: (e) => { period = e.target.value; load(); } }, [['daily', 'يومي'], ['weekly', 'أسبوعي'], ['monthly', 'شهري'], ['quarterly', 'ربع سنوي'], ['yearly', 'سنوي']].map(([v, l]) => h('option', { value: v, selected: v === period }, l)));
  const aI = h('input', { type: 'date', value: anchor, style: 'width:auto', onchange: (e) => { anchor = e.target.value; load(); } });
  const bSel = h('select', { style: 'width:auto', onchange: (e) => { branch = e.target.value; load(); } }, h('option', { value: '' }, 'كل الفروع'), state.clinic.branches.map((b) => h('option', { value: b.id, selected: b.id === branch }, b.name)));
  await load();
  return h('div', {}, h('div', { class: 'card' }, h('div', { class: 'row' }, pSel, aI, bSel)), body);
}
