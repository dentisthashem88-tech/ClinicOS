/* A doctor's own earnings: commission rules, monthly totals (earned / paid / due) and each service that earned money. */
import { sb, state, h, q, rpc, table, money, d, badge, today, exportBtn, exportCSV } from '../core.js?v=47df7cb-2612241044';

const MODEL = { percent: 'نسبة من قيمة الخدمة', fixed: 'مبلغ ثابت لكل خدمة', mixed: 'نسبة + مبلغ ثابت' };
const monthName = (m) => new Date(m + '-01T12:00:00').toLocaleDateString('ar-EG', { month: 'long', year: 'numeric' });

export async function myEarningsPage() {
  const c = state.clinic.clinic_id, uid = state.user.id;
  let month = today().slice(0, 7);
  const [comps, months, adjs] = await Promise.all([
    q(sb.from('clinicos_compensation').select('*').eq('clinic_id', c).eq('user_id', uid)).catch(() => []),
    rpc('clinicos_my_earnings_months', { p_clinic: c }).catch(() => []),
    rpc('clinicos_my_earning_adjustments', { p_clinic: c }).catch(() => [])]);
  const brName = (id) => (state.clinic.branches || []).find((b) => b.id === id)?.name || '';
  const stat = (l, v, color) => h('div', { class: 'card stat' }, h('div', { class: 'v', style: color ? 'color:' + color : '' }, v), h('div', { class: 'l' }, l));
  const box = h('div', {});

  const load = async () => {
    const end = new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate();
    const rows = await rpc('clinicos_my_earnings', { p_clinic: c, p_from: month + '-01', p_to: month + '-' + String(end).padStart(2, '0') });
    const earned = rows.reduce((s, r) => s + +r.amount, 0), paid = rows.filter((r) => r.paid_at).reduce((s, r) => s + +r.amount, 0);
    box.replaceChildren(
      h('div', { class: 'grid g4' }, stat('مستحقاتك في ' + monthName(month), money(earned)), stat('اتصرف لك', money(paid), '#15803d'),
        stat('لسه ليك', money(earned - paid), earned - paid > 0 ? '#b42318' : ''), stat('عدد الخدمات', rows.length)),
      h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', { style: 'margin:0' }, 'تفاصيل الشهر'), h('span', { class: 'spacer' }),
          exportBtn('تصدير', async () => exportCSV('حساباتي-' + month, [{ t: 'التاريخ', f: (r) => r.recorded_at.slice(0, 10) }, { t: 'المريض', k: 'patient' }, { t: 'الخدمة', k: 'service' },
            { t: 'قيمة الخدمة', k: 'basis' }, { t: 'النسبة %', k: 'percentage' }, { t: 'ثابت', k: 'fixed_component' }, { t: 'نصيبك', k: 'amount' }, { t: 'الصرف', f: (r) => r.paid_at ? 'اتصرف ' + r.paid_at.slice(0, 10) : 'لسه' }], rows))),
        table([{ t: 'التاريخ', f: (r) => d(r.recorded_at) }, { t: 'المريض', k: 'patient' }, { t: 'الخدمة', k: 'service' }, { t: 'قيمة الخدمة', f: (r) => money(r.basis) },
          { t: 'الحساب', f: (r) => [+r.percentage ? r.percentage + '%' : '', +r.fixed_component ? '+ ' + money(r.fixed_component) : ''].filter(Boolean).join(' ') || '—' },
          { t: 'نصيبك', f: (r) => h('b', {}, money(r.amount)) },
          { t: 'الصرف', f: (r) => r.paid_at ? badge('اتصرف ' + d(r.paid_at), 'ok') : badge('لسه', 'warn') }], rows, 'مفيش خدمات متسجلة لك في الشهر ده')));
  };

  const openAdj = adjs.filter((a) => !a.settled_at), openSum = openAdj.reduce((s, a) => s + +a.amount, 0);
  const adjCard = adjs.length ? h('div', { class: 'card' }, h('h2', { style: 'margin-top:0' }, '↩️ خصومات وتسويات'),
    openSum ? h('div', { class: 'alert' }, openSum > 0 ? `عليك ${money(openSum)} هتتخصم من الصرف الجاي (فلوس اترجعت لمريض أو فاتورة اتلغت بعد ما نسبتك اتصرفت).` : `ليك ${money(-openSum)} هترجعلك في الصرف الجاي.`) : null,
    table([{ t: 'التاريخ', f: (a) => d(a.created_at) }, { t: 'الخدمة', f: (a) => (a.service || '—') + (a.invoice_number ? ' — فاتورة ' + a.invoice_number : '') },
      { t: 'المبلغ', f: (a) => h('b', { style: +a.amount > 0 ? 'color:#b42318' : 'color:#15803d' }, (+a.amount > 0 ? '− ' : '+ ') + money(Math.abs(+a.amount))) },
      { t: 'السبب', k: 'reason' }, { t: 'الحالة', f: (a) => a.settled_at ? badge('اتسوّت ' + d(a.settled_at), 'ok') : badge('مفتوحة', 'warn') }], adjs)) : null;
  const mI = h('input', { type: 'month', value: month, style: 'width:auto', onchange: (e) => { month = e.target.value; load(); } });
  await load();
  return h('div', {},
    h('div', { class: 'card' }, h('h2', {}, '📋 نظام حسابك'),
      comps.length ? table([{ t: 'الفرع', f: (r) => brName(r.branch_id) }, { t: 'الطريقة', f: (r) => MODEL[r.model] || r.model },
        { t: 'النسبة', f: (r) => (+r.percentage ? r.percentage + '%' : '—') }, { t: 'مبلغ ثابت', f: (r) => (+r.fixed_amount ? money(r.fixed_amount) : '—') }], comps)
        : h('p', { class: 'muted' }, 'إدارة العيادة لسه ما حددتش نسبتك — اسأل المالك.'),
      h('p', { class: 'muted' }, 'نصيبك بيتسجل على كل خدمة عملتها بعد ما المريض يدفع فاتورتها بالكامل.')),
    adjCard,
    h('div', { class: 'row', style: 'margin:10px 0' }, h('b', {}, 'الشهر:'), mI), box,
    h('div', { class: 'card' }, h('h2', {}, '📅 آخر الشهور'),
      table([{ t: 'الشهر', f: (r) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); month = r.month; mI.value = r.month; load(); } }, monthName(r.month)) },
        { t: 'خدمات', k: 'services' }, { t: 'المستحق', f: (r) => money(r.earned) }, { t: 'اتصرف', f: (r) => money(r.paid) },
        { t: 'الباقي', f: (r) => h('b', { style: +r.unpaid > 0 ? 'color:#b42318' : '' }, money(r.unpaid)) }], months, 'لسه مفيش حسابات')));
}
