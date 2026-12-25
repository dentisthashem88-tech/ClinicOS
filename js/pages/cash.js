/* Daily cash drawer closing: what should be in the drawer vs what was counted. */
import { fxMoney, sb, state, can, h, q, rpc, run, toast, table, formModal, money, d, dt, badge, confirmReason } from '../core.js?v=9219907-2612252111';

const METHOD = { cash: 'كاش', card: 'فيزا', bank: 'تحويل بنكي', wallet: 'محفظة', insurance: 'تأمين/تعاقد' };
const todayStr = () => new Date().toLocaleDateString('en-CA');

export async function cashPage() {
  const wrap = h('div', {});
  let day = todayStr();
  const dateInp = h('input', { type: 'date', value: day, max: todayStr(), onchange: (e) => { day = e.target.value; draw(); } });
  const draw = async () => {
    const b = state.branch.id;
    const [s, hist] = await Promise.all([rpc('clinicos_cash_day', { p_branch: b, p_day: day }),
      q(sb.from('clinicos_cash_closings').select('*').eq('branch_id', b).order('day', { ascending: false }).limit(31))]);
    const cl = s.closing;
    const stat = (l, v, tone) => h('div', { class: 'card', style: 'margin:0;padding:10px' }, h('div', { style: `font-size:18px;font-weight:700;${tone ? 'color:' + tone : ''}` }, v), h('div', { class: 'muted', style: 'font-size:12px' }, l));
    const other = Object.entries(s.methods || {}).filter(([m, v]) => m !== 'cash' && +v);
    const diffTone = (x) => +x === 0 ? '#15803d' : +x < 0 ? '#b91c1c' : '#b45309';
    const closeBox = () => {
      const counted = h('input', { type: 'number', step: 'any', min: 0, placeholder: 'اكتب المبلغ اللي عدّيته في الدرج', style: 'font-size:18px' });
      const handed = h('input', { type: 'number', step: 'any', min: 0, value: 0 });
      const note = h('input', { placeholder: 'لو فيه فرق لازم تكتب السبب' });
      const live = h('div', { style: 'font-size:15px;margin:6px 0' });
      const upd = () => {
        if (counted.value === '') return live.replaceChildren();
        const diff = Math.round((+counted.value - s.expected) * 100) / 100;
        live.replaceChildren(diff === 0 ? h('b', { style: 'color:#15803d' }, '✅ مظبوط — مفيش فرق')
          : h('b', { style: `color:${diffTone(diff)}` }, (diff < 0 ? '⚠️ ناقص ' : '⚠️ زيادة ') + money(Math.abs(diff))),
          h('div', { class: 'muted', style: 'font-size:13px' }, 'هيفضل في الدرج لبكرة: ' + money(Math.max(0, +counted.value - (+handed.value || 0)))));
      };
      counted.addEventListener('input', upd); handed.addEventListener('input', upd);
      return h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, '🔐 تقفيل خزنة ' + (day === todayStr() ? 'النهارده' : d(day))),
        h('label', { class: 'f' }, 'الكاش اللي في الدرج فعلًا', counted), live,
        h('label', { class: 'f' }, 'اتسلّم لصاحب العيادة / البنك (اختياري)', handed),
        h('label', { class: 'f' }, 'ملاحظة', note),
        h('button', { class: 'btn primary', style: 'width:100%;justify-content:center;margin-top:8px', onclick: () => run(async () => {
          if (counted.value === '') throw new Error('اكتب المبلغ اللي عدّيته');
          const r = await rpc('clinicos_close_cash_day', { p_branch: b, p_day: day, p_counted: +counted.value, p_handed_over: +handed.value || 0, p_note: note.value || null });
          toast(+r.difference === 0 ? 'اتقفلت الخزنة — مظبوطة ✅' : 'اتقفلت الخزنة — الفرق ' + money(r.difference) + ' اتسجل'); draw();
        }) }, '🔐 تقفيل الخزنة'));
    };
    wrap.replaceChildren(
      h('div', { class: 'card' }, h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, h('b', {}, 'اليوم:'), dateInp, h('span', { class: 'spacer' }),
        cl ? badge('اتقفلت ✅', 'ok') : badge('لسه ما اتقفلتش', 'warn')),
        h('p', { class: 'muted', style: 'margin:8px 0 0;font-size:13px' }, 'آخر اليوم عدّ الكاش اللي في الدرج واكتبه هنا. البرنامج بيقارنه باللي المفروض يكون موجود، وأي فرق بيتسجل باسم اللي قفل.')),
      +s.unclosed_days > 0 ? h('div', { class: 'alert', style: 'background:#fff7ed;color:#9a3412' }, `⚠️ فيه ${s.unclosed_days} يوم قبل النهارده ما اتقفلوش — الكاش بتاعهم محسوب في رصيد أول اليوم. الأحسن تقفلهم بالترتيب.`) : null,
      h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px' }, stat('رصيد أول اليوم', money(s.opening)), stat('كاش دخل', money(s.cash_in), '#15803d'),
        stat('مرتجعات كاش', money(s.cash_refunds)), stat('مصروفات كاش', money(s.cash_expenses))),
      h('div', { class: 'card', style: 'text-align:center' }, h('div', { class: 'muted' }, 'المفروض يكون في الدرج'), h('div', { style: 'font-size:28px;font-weight:700' }, money(s.expected)),
        other.length ? h('div', { class: 'muted', style: 'font-size:13px;margin-top:6px' }, 'غير الكاش النهارده: ' + other.map(([m, v]) => `${METHOD[m] || m} ${money(v)}`).join(' — ')) : null),
      Object.keys(s.foreign_cash || {}).length ? h('div', { class: 'card', style: 'background:#eff6ff' }, h('b', {}, '💱 كاش بعملات أجنبية (يتعدّ لوحده)'),
        ...Object.entries(s.foreign_cash).map(([c, x]) => h('div', { style: 'margin-top:4px;font-size:15px' }, h('b', {}, fxMoney(x.amount, c)), h('span', { class: 'muted', style: 'font-size:12px' }, ' — اتحسب في الفواتير ' + money(x.booked)))),
        h('div', { class: 'muted', style: 'font-size:12px;margin-top:4px' }, 'العملات الأجنبية مش داخلة في «المفروض يكون في الدرج» فوق.')) : null,
      cl ? h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'تقفيل اليوم'),
        h('div', { class: 'grid g2', style: 'font-size:14px' },
          h('div', {}, 'اتعدّ: ', h('b', {}, money(cl.counted))), h('div', {}, 'الفرق: ', h('b', { style: `color:${diffTone(cl.difference)}` }, +cl.difference === 0 ? 'مظبوط' : money(cl.difference))),
          h('div', {}, 'اتسلّم: ', h('b', {}, money(cl.handed_over))), h('div', {}, 'فضل في الدرج: ', h('b', {}, money(cl.left_in_drawer)))),
        cl.note ? h('p', {}, '📝 ' + cl.note) : null, h('div', { class: 'muted', style: 'font-size:12px' }, 'قفلها: ' + (cl.closed_by_name || '—') + ' — ' + dt(cl.closed_at)),
        can('reports.financial') ? h('button', { class: 'btn sm', style: 'margin-top:8px', onclick: () => confirmReason('إعادة فتح الخزنة', async (r) => { await rpc('clinicos_reopen_cash_day', { p_branch: b, p_day: day, p_reason: r }); toast('اتفتحت تاني'); draw(); }) }, '↩️ إعادة فتح') : null)
        : can('payments.record') ? closeBox() : null,
      h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'آخر التقفيلات'),
        table([{ t: 'اليوم', f: (r) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); day = r.day; dateInp.value = day; draw(); } }, d(r.day)) },
          { t: 'المفروض', f: (r) => money(r.expected) }, { t: 'اتعدّ', f: (r) => money(r.counted) },
          { t: 'الفرق', f: (r) => h('b', { style: `color:${diffTone(r.difference)}` }, +r.difference === 0 ? '✓' : money(r.difference)) },
          { t: 'اتسلّم', f: (r) => money(r.handed_over) }], hist, 'لسه مفيش تقفيلات')));
  };
  await draw();
  return wrap;
}
