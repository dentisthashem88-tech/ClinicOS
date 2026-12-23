/* HR extras: leave balances, weekly shift roster, monthly targets with bonus. */
import { sb, state, can, h, q, rpc, run, toast, table, formModal, money, d, badge, waLink } from '../core.js?v=e4d018a-2612240121';

const DAYN = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];
const ymd = (x) => x.toLocaleDateString('en-CA');
const hm = (t) => { if (!t) return ''; const [H, M] = t.split(':').map(Number); return `${(H % 12) || 12}${M ? ':' + String(M).padStart(2, '0') : ''}${H < 12 ? 'ص' : 'م'}`; };
const bar = (v, max, color) => h('div', { style: 'height:7px;background:#eef1f4;border-radius:4px;margin-top:4px;min-width:80px' },
  h('div', { style: `height:7px;border-radius:4px;background:${color};width:${Math.min(100, Math.round(100 * v / Math.max(1, max)))}%` }));

/* ---------- leave balances ---------- */
export async function balancesTab(c) {
  const y = new Date().getFullYear();
  const rows = await rpc('clinicos_leave_balances', { p_clinic: c, p_year: y });
  return h('div', {}, h('p', { class: 'muted', style: 'font-size:13px' }, `رصيد سنة ${y}. الأيام بتتحسب على أيام شغل الموظف بس. تقدر تغيّر رصيد أي موظف من «الموظفين» ← تعديل.`),
    table([{ t: 'الموظف', k: 'full_name' },
      { t: 'اعتيادي', f: (r) => { const left = r.annual_total - r.annual_used; return h('div', {}, h('b', { style: `color:${left < 0 ? '#b91c1c' : left <= 3 ? '#b45309' : '#15803d'}` }, `فاضل ${left}`), h('span', { class: 'muted', style: 'font-size:12px' }, ` من ${r.annual_total}`), bar(r.annual_used, r.annual_total, '#0f766e')); } },
      { t: 'عارضة', f: (r) => { const left = r.casual_total - r.casual_used; return h('div', {}, h('b', { style: `color:${left < 0 ? '#b91c1c' : '#15803d'}` }, `فاضل ${left}`), h('span', { class: 'muted', style: 'font-size:12px' }, ` من ${r.casual_total}`)); } },
      { t: 'مرضي', f: (r) => r.sick_used ? r.sick_used + ' يوم' : '—' }, { t: 'بدون أجر', f: (r) => r.unpaid_used ? r.unpaid_used + ' يوم' : '—' },
      { t: '', f: (r) => r.pending ? badge(`${r.pending} طلب مستني`, 'warn') : '' }], rows, 'مفيش موظفين'));
}
export async function myBalanceCard(c) {
  const r = (await rpc('clinicos_leave_balances', { p_clinic: c, p_year: new Date().getFullYear() }).catch(() => []))[0];
  if (!r) return null;
  return h('div', { class: 'card', style: 'margin:0 0 12px' }, h('b', {}, '🌴 رصيد إجازاتك السنة دي'),
    h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:6px' },
      h('div', {}, h('div', { style: 'font-size:20px;font-weight:700;color:#0f766e' }, r.annual_total - r.annual_used), h('div', { class: 'muted', style: 'font-size:12px' }, `يوم اعتيادي فاضل من ${r.annual_total}`)),
      h('div', {}, h('div', { style: 'font-size:20px;font-weight:700;color:#0f766e' }, r.casual_total - r.casual_used), h('div', { class: 'muted', style: 'font-size:12px' }, `يوم عارضة فاضل من ${r.casual_total}`))));
}

/* ---------- weekly roster ---------- */
export async function rosterTab(c) {
  const wrap = h('div', {});
  const canEdit = can('attendance.manage');
  let from = new Date(); from.setHours(0, 0, 0, 0); from.setDate(from.getDate() - ((from.getDay() + 1) % 7)); // Saturday
  const draw = async () => {
    const rows = await rpc('clinicos_week_roster', { p_clinic: c, p_from: ymd(from) });
    const days = Array.from({ length: 7 }, (_, i) => { const x = new Date(from); x.setDate(x.getDate() + i); return x; });
    const emps = [...new Map(rows.map((r) => [r.employee_id, r])).values()];
    const cell = (e, dd) => rows.find((r) => r.employee_id === e.employee_id && r.work_date === ymd(dd));
    const edit = (e, dd, r) => !canEdit ? null : formModal(`${e.full_name} — ${DAYN[dd.getDay()]} ${dd.getDate()}/${dd.getMonth() + 1}`, [
      { k: 'off', t: 'اليوم ده', type: 'select', value: r?.off ? 'off' : 'on', options: [['on', 'شغال'], ['off', 'إجازة / مش شغال']] },
      { k: 's', t: 'من', type: 'time', value: (r?.start_time || '10:00').slice(0, 5) }, { k: 'e', t: 'لحد', type: 'time', value: (r?.end_time || '18:00').slice(0, 5) },
      { k: 'note', t: 'ملاحظة', full: true, value: r?.source === 'roster' ? r.note || '' : '' },
      { full: true, node: h('p', { class: 'muted', style: 'margin:0;font-size:12px' }, 'الأيام اللي مش متعدلة بتاخد مواعيد الموظف الأساسية من ملفه.') }],
    async (v) => {
      await q(sb.from('clinicos_shift_roster').upsert({ clinic_id: c, employee_id: e.employee_id, work_date: ymd(dd), off: v.off === 'off', start_time: v.off === 'off' ? null : v.s, end_time: v.off === 'off' ? null : v.e, note: v.note || null, updated_by: state.user.id, updated_at: new Date().toISOString() }, { onConflict: 'employee_id,work_date' }));
      toast('اتحفظ'); draw();
    });
    const copyLast = () => run(async () => {
      const prev = new Date(from); prev.setDate(prev.getDate() - 7);
      const old = await q(sb.from('clinicos_shift_roster').select('*').eq('clinic_id', c).gte('work_date', ymd(prev)).lt('work_date', ymd(from)));
      if (!old.length) throw new Error('الأسبوع اللي فات مفيهوش تعديلات تتنسخ');
      await q(sb.from('clinicos_shift_roster').upsert(old.map((r) => { const nd = new Date(r.work_date); nd.setDate(nd.getDate() + 7); return { clinic_id: c, employee_id: r.employee_id, work_date: ymd(nd), off: r.off, start_time: r.start_time, end_time: r.end_time, note: r.note, updated_by: state.user.id }; }), { onConflict: 'employee_id,work_date' }));
      draw();
    }, 'اتنسخ الأسبوع اللي فات');
    const textFor = (e) => `جدولك الأسبوع ده (${days[0].getDate()}/${days[0].getMonth() + 1} — ${days[6].getDate()}/${days[6].getMonth() + 1}):\n` +
      days.map((dd) => { const r = cell(e, dd); return `${DAYN[dd.getDay()]}: ${!r || r.off ? (r?.note || 'إجازة') : hm(r.start_time) + ' – ' + hm(r.end_time)}`; }).join('\n');
    wrap.replaceChildren(
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-bottom:8px' },
        h('button', { class: 'btn sm', onclick: () => { from.setDate(from.getDate() - 7); draw(); } }, '→ قبل'),
        h('b', {}, `${days[0].getDate()}/${days[0].getMonth() + 1} — ${days[6].getDate()}/${days[6].getMonth() + 1}`),
        h('button', { class: 'btn sm', onclick: () => { from.setDate(from.getDate() + 7); draw(); } }, 'بعد ←'),
        h('span', { class: 'spacer' }), canEdit ? h('button', { class: 'btn sm', onclick: copyLast }, '📋 انسخ الأسبوع اللي فات') : null),
      canEdit ? h('p', { class: 'muted', style: 'font-size:12px;margin:0 0 8px' }, 'دوس على أي خانة تعدّلها. الإجازات المعتمدة بتظهر لوحدها.') : null,
      ...emps.map((e) => h('div', { class: 'card', style: 'margin:0 0 8px;padding:10px' },
        h('div', { class: 'row', style: 'gap:8px' }, h('b', {}, e.full_name), h('span', { class: 'muted', style: 'font-size:12px' }, e.job_title || (e.staff_type === 'doctor' ? 'طبيب' : '')), h('span', { class: 'spacer' }),
          canEdit && e.phone ? h('a', { class: 'btn sm', target: '_blank', href: waLink(e.phone, textFor(e)) }, '💬 ابعتله جدوله') : null),
        h('div', { style: 'display:grid;grid-template-columns:repeat(7,1fr);gap:4px;margin-top:6px' }, ...days.map((dd) => {
          const r = cell(e, dd); const off = !r || r.off; const today = ymd(dd) === ymd(new Date());
          return h('div', { onclick: () => edit(e, dd, r), style: `cursor:${canEdit ? 'pointer' : 'default'};text-align:center;border-radius:8px;padding:4px 2px;font-size:11px;line-height:1.3;${today ? 'outline:2px solid #0f766e;' : ''}background:${r?.source === 'leave' ? '#fef3c7' : off ? '#f1f5f9' : r?.source === 'roster' ? '#dbeafe' : '#dcfce7'}` },
            h('div', { style: 'font-weight:700' }, DAYN[dd.getDay()].replace('ال', '')),
            h('div', {}, r?.source === 'leave' ? '🌴 إجازة' : off ? '—' : hm(r.start_time)), off ? null : h('div', {}, hm(r.end_time)));
        })))),
      h('div', { class: 'muted', style: 'font-size:11px;display:flex;gap:10px;flex-wrap:wrap' }, h('span', {}, '🟩 مواعيده العادية'), h('span', {}, '🟦 متعدّل'), h('span', {}, '🟨 إجازة'), h('span', {}, '⬜ مش شغال')));
  };
  await draw();
  return wrap;
}

/* ---------- targets ---------- */
const MET = { bookings: ['📅 حجوزات بيعملها', 'حجز'], visits: ['🩺 كشوفات (للدكتور)', 'كشف'], revenue: ['💰 إيراد خدماته (للدكتور)', 'ج.م'], new_patients: ['🧑 مرضى جداد بيسجلهم', 'مريض'], followups_booked: ['📞 مرضى رجعوا من المتابعة', 'مريض'] };
export async function targetsTab(c) {
  const wrap = h('div', {});
  let month = new Date(); month = new Date(month.getFullYear(), month.getMonth(), 1);
  const draw = async () => {
    const m0 = ymd(month);
    const [rows, emps] = await Promise.all([rpc('clinicos_target_progress', { p_clinic: c, p_month: m0 }), q(sb.from('clinicos_employees').select('id,full_name,staff_type').eq('clinic_id', c).eq('active', true).order('full_name'))]);
    const add = () => formModal('🎯 هدف جديد', [
      { k: 'emp', t: 'الموظف', type: 'select', req: true, options: [['', '— اختار —'], ...emps.map((e) => [e.id, e.full_name])] },
      { k: 'metric', t: 'الهدف في إيه', type: 'select', options: Object.entries(MET).map(([k, [t]]) => [k, t]) },
      { k: 'target', t: 'الرقم المطلوب في الشهر', type: 'number', req: true, min: 1 },
      { k: 'bonus', t: 'المكافأة لو حققه (ج.م)', type: 'number', min: 0, value: 0 },
      { k: 'note', t: 'ملاحظة', full: true }],
    async (v) => { if (!v.emp) throw new Error('اختار الموظف'); await q(sb.from('clinicos_targets').insert({ clinic_id: c, employee_id: v.emp, month: m0, metric: v.metric, target: +v.target, bonus: +v.bonus || 0, note: v.note || null, created_by: state.user.id })); toast('اتضاف الهدف'); draw(); });
    const apply = (r) => run(async () => { await rpc('clinicos_apply_target_bonus', { p_target: r.target_id }); draw(); }, 'المكافأة اتضافت على مرتب الشهر');
    const copyPrev = () => run(async () => {
      const pm = new Date(month); pm.setMonth(pm.getMonth() - 1);
      const old = await q(sb.from('clinicos_targets').select('employee_id,metric,target,bonus,note').eq('clinic_id', c).eq('month', ymd(pm)));
      if (!old.length) throw new Error('الشهر اللي فات مفيهوش أهداف');
      await q(sb.from('clinicos_targets').upsert(old.map((t) => ({ ...t, clinic_id: c, month: m0, created_by: state.user.id })), { onConflict: 'employee_id,month,metric', ignoreDuplicates: true }));
      draw();
    }, 'اتنسخت أهداف الشهر اللي فات');
    wrap.replaceChildren(
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-bottom:8px' },
        h('button', { class: 'btn sm', onclick: () => { month.setMonth(month.getMonth() - 1); draw(); } }, '→'),
        h('b', {}, month.toLocaleDateString('ar-EG', { month: 'long', year: 'numeric' })),
        h('button', { class: 'btn sm', onclick: () => { month.setMonth(month.getMonth() + 1); draw(); } }, '←'),
        h('span', { class: 'spacer' }),
        can('hr.manage') ? h('button', { class: 'btn sm', onclick: copyPrev }, '📋 أهداف الشهر اللي فات') : null,
        can('hr.manage') ? h('button', { class: 'btn primary', onclick: add }, '＋ هدف') : null),
      rows.length ? null : h('div', { class: 'card empty' }, 'مفيش أهداف للشهر ده — ضيف هدف لكل موظف (مثال: الاستقبال 120 حجز، والدكتور 60 كشف)'),
      ...rows.map((r) => {
        const pct = Math.round(100 * r.actual / r.target), done = +r.actual >= +r.target;
        return h('div', { class: 'card', style: 'margin:0 0 8px;padding:10px' },
          h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, h('b', {}, r.full_name), h('span', { class: 'muted', style: 'font-size:13px' }, MET[r.metric]?.[0] || r.metric), h('span', { class: 'spacer' }),
            done ? badge('🎉 حقق الهدف', 'ok') : badge(pct + '%', pct >= 70 ? 'info' : 'warn')),
          h('div', { style: 'font-size:14px;margin-top:4px' }, r.metric === 'revenue' ? `${money(r.actual)} من ${money(r.target)}` : `${+r.actual} من ${+r.target} ${MET[r.metric]?.[1] || ''}`),
          bar(+r.actual, +r.target, done ? '#15803d' : '#0f766e'),
          h('div', { class: 'row', style: 'gap:6px;margin-top:6px;flex-wrap:wrap' },
            +r.bonus ? h('span', { class: 'muted', style: 'font-size:12px' }, 'المكافأة: ' + money(r.bonus)) : null, h('span', { class: 'spacer' }),
            r.applied_at ? badge('✓ اتضافت على المرتب', 'ok')
              : done && +r.bonus && can('payroll.manage') ? h('button', { class: 'btn sm primary', onclick: () => apply(r) }, '💰 ضيف المكافأة للمرتب') : null,
            !r.applied_at && can('hr.manage') ? h('button', { class: 'btn sm', onclick: () => run(async () => { await q(sb.from('clinicos_targets').delete().eq('id', r.target_id)); draw(); }, 'اتمسح') }, '🗑️') : null));
      }),
      h('p', { class: 'muted', style: 'font-size:12px' }, 'الأرقام بتتحسب لوحدها من البرنامج: الحجوزات اللي الموظف عملها، والكشوفات اللي الدكتور خلّصها، وإيراد خدماته. المكافأة بتتضاف على مرتب الشهر بعد ما تعمل كشف المرتبات.'));
  };
  await draw();
  return wrap;
}
export async function myTargetsCard(c) {
  const m = new Date(); const rows = await rpc('clinicos_target_progress', { p_clinic: c, p_month: ymd(new Date(m.getFullYear(), m.getMonth(), 1)) }).catch(() => []);
  const mine = rows.filter((r) => r.user_id === state.user.id);
  if (!mine.length) return null;
  return h('div', { class: 'card', style: 'margin:0 0 12px' }, h('b', {}, '🎯 أهدافك الشهر ده'),
    ...mine.map((r) => h('div', { style: 'margin-top:6px' }, h('div', { style: 'font-size:13px' }, `${MET[r.metric]?.[0] || r.metric}: ${r.metric === 'revenue' ? money(r.actual) + ' من ' + money(r.target) : +r.actual + ' من ' + +r.target}${+r.bonus ? ' — مكافأة ' + money(r.bonus) : ''}`),
      bar(+r.actual, +r.target, +r.actual >= +r.target ? '#15803d' : '#0f766e'))));
}
