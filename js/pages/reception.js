/* Reception: today's patients on one screen — arrived, in the chair, pay, book the next visit. */
import { sb, state, can, h, q, rpc, run, toast, tm, money, statusBadge, waLink, members } from '../core.js';
import { bookAppointment } from './appointments.js';
import { newPatient } from './patients.js';
import { go } from '../app.js';

export async function receptionPage() {
  const wrap = h('div', {});
  let filter = 'all';
  const draw = async () => {
    const b = state.branch.id;
    const start = new Date(); start.setHours(0, 0, 0, 0); const end = new Date(start); end.setDate(end.getDate() + 1);
    const [appts, ppl, recv, future] = await Promise.all([
      q(sb.from('clinicos_appointments').select('id,starts_at,ends_at,status,doctor_id,patient_id,reason,patients(full_name,phone,file_number)').eq('branch_id', b)
        .gte('starts_at', start.toISOString()).lt('starts_at', end.toISOString()).order('starts_at')),
      members().catch(() => []),
      can('billing.read') ? rpc('clinicos_receivables', { p_clinic: state.clinic.clinic_id, p_branch: b }).catch(() => []) : [],
      q(sb.from('clinicos_appointments').select('patient_id').eq('branch_id', b).gte('starts_at', end.toISOString()).not('status', 'in', '(cancelled,canceled,no_show)').limit(1000)).catch(() => [])]);
    const docName = (u) => { const m = ppl.find((x) => x.user_id === u); return m ? (m.full_name || m.email) : ''; };
    const owes = (pid) => +(recv.find((r) => r.patient_id === pid)?.balance || 0);
    const hasNext = new Set(future.map((x) => x.patient_id));
    const live = appts.filter((a) => !['cancelled', 'canceled'].includes(a.status));
    const G = {
      wait: live.filter((a) => ['scheduled', 'confirmed', 'rescheduled'].includes(a.status)),
      here: live.filter((a) => a.status === 'checked_in'),
      chair: live.filter((a) => a.status === 'in_progress'),
      done: live.filter((a) => a.status === 'completed'),
      no: live.filter((a) => a.status === 'no_show') };
    const set = (a, s, label) => run(async () => { await rpc('clinicos_update_appointment', { p_appointment: a.id, p_status: s, p_starts_at: null, p_ends_at: null, p_doctor_id: null }); draw(); }, label);
    const late = (a) => ['scheduled', 'confirmed', 'rescheduled'].includes(a.status) && Date.now() - new Date(a.starts_at) > 15 * 60000;
    const card = (a) => {
      const p = a.patients || {}; const debt = owes(a.patient_id);
      return h('div', { class: 'card', style: `margin:0 0 8px;padding:10px 12px;${late(a) ? 'border-inline-start:5px solid #f59e0b;border-radius:0 12px 12px 0;' : ''}` },
        h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, h('b', { style: 'font-size:15px;direction:ltr' }, tm(a.starts_at)),
          h('a', { href: '#/patient/' + a.patient_id, style: 'font-weight:700' }, p.full_name || '—'), statusBadge(a.status), h('span', { class: 'spacer' }),
          debt > 0 ? h('span', { class: 'badge warn' }, 'عليه ' + money(debt)) : null),
        h('div', { class: 'muted', style: 'font-size:12px;margin:3px 0' }, [a.doctor_id ? 'د. ' + docName(a.doctor_id).replace(/^د\.?\s*/, '') : null, a.reason, late(a) ? '⏰ متأخر' : null].filter(Boolean).join(' — ')),
        h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;margin-top:6px' },
          ['scheduled', 'confirmed', 'rescheduled'].includes(a.status) ? h('button', { class: 'btn sm primary', onclick: () => set(a, 'checked_in', 'اتسجل وصوله') }, '✅ وصل') : null,
          a.status === 'checked_in' ? h('button', { class: 'btn sm primary', onclick: () => set(a, 'in_progress', 'دخل للدكتور') }, '🦷 دخل للدكتور') : null,
          a.status === 'in_progress' ? h('button', { class: 'btn sm primary', onclick: () => set(a, 'completed', 'خلص') }, '🏁 خلص') : null,
          ['scheduled', 'confirmed'].includes(a.status) && late(a) ? h('button', { class: 'btn sm', onclick: () => set(a, 'no_show', 'اتسجل إنه ماجاش') }, '🚫 ماجاش') : null,
          can('billing.read') && ['checked_in', 'in_progress', 'completed'].includes(a.status) ? h('button', { class: 'btn sm', onclick: () => go('patient/' + a.patient_id + '?tab=charges') }, '💵 الحساب') : null,
          a.status === 'completed' && !hasNext.has(a.patient_id) && can('appointments.write') ? h('button', { class: 'btn sm', onclick: () => bookAppointment({ id: a.patient_id, full_name: p.full_name, phone: p.phone }, draw) }, '📅 الزيارة الجاية') : null,
          a.status === 'completed' && hasNext.has(a.patient_id) ? h('span', { class: 'badge ok' }, '✓ ليه ميعاد جاي') : null,
          p.phone && ['scheduled', 'confirmed'].includes(a.status) ? h('a', { class: 'btn sm', target: '_blank', href: waLink(p.phone, `أهلًا ${(p.full_name || '').split(' ')[0]}، بنفكّرك بميعادك النهارده الساعة ${tm(a.starts_at)} في ${state.settings?.display_name || state.clinic.clinic_name}. مستنيينك 🌷`) }, '💬') : null));
    };
    const tabs = [['all', 'الكل', live.length], ['wait', '⏳ لسه ماوصلوش', G.wait.length], ['here', '🪑 في الانتظار', G.here.length], ['chair', '🦷 مع الدكتور', G.chair.length], ['done', '🏁 خلصوا', G.done.length]];
    const list = filter === 'all' ? live : G[filter];
    const needNext = G.done.filter((a) => !hasNext.has(a.patient_id)).length;
    wrap.replaceChildren(
      h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;margin-bottom:10px' },
        can('patients.write') ? h('button', { class: 'btn', onclick: () => newPatient((id) => go('patient/' + id)) }, '＋ مريض جديد') : null,
        can('appointments.write') ? h('button', { class: 'btn primary', onclick: () => bookAppointment(null, draw) }, '＋ حجز') : null,
        h('span', { class: 'spacer' }), h('button', { class: 'btn sm', onclick: draw }, '🔄 تحديث')),
      h('div', { style: 'display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:10px' },
        ...[['⏳', 'لسه', G.wait.length], ['🪑', 'منتظر', G.here.length], ['🦷', 'مع الدكتور', G.chair.length], ['🏁', 'خلصوا', G.done.length]].map(([i, l, n]) =>
          h('div', { class: 'card', style: 'margin:0;padding:8px;text-align:center' }, h('div', { style: 'font-size:20px;font-weight:700' }, n), h('div', { class: 'muted', style: 'font-size:11px' }, i + ' ' + l)))),
      needNext ? h('div', { class: 'alert', style: 'background:#fff7ed;color:#9a3412' }, `📅 ${needNext} مريض خلصوا النهارده ومالهمش ميعاد جاي — احجزلهم قبل ما يمشوا`) : null,
      h('div', { class: 'tabs', style: 'margin-bottom:8px;overflow-x:auto;flex-wrap:nowrap' }, ...tabs.map(([k, t, n]) => h('button', { class: k === filter ? 'active' : '', onclick: () => { filter = k; draw(); } }, `${t} (${n})`))),
      list.length ? null : h('div', { class: 'card empty' }, filter === 'all' ? 'مفيش مواعيد النهارده' : 'مفيش حد هنا دلوقتي'),
      ...list.map(card));
  };
  await draw();
  const timer = setInterval(() => { if (!document.body.contains(wrap)) return clearInterval(timer); draw().catch(() => {}); }, 60000);
  return wrap;
}
