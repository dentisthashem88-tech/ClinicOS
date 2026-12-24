/* Online booking times per doctor and day + copy link */
import { sb, state, h, q, run, toast, table, formModal, doctors } from '../core.js?v=c24f2c2-2612240952';

const DAYN = { 6: 'السبت', 0: 'الأحد', 1: 'الإثنين', 2: 'الثلاثاء', 3: 'الأربعاء', 4: 'الخميس', 5: 'الجمعة' };
const ORDER = [6, 0, 1, 2, 3, 4, 5];
const ampm = (t) => { const [H, M] = t.slice(0, 5).split(':').map(Number); return `${H % 12 || 12}:${String(M).padStart(2, '0')} ${H < 12 ? 'ص' : 'م'}`; };

export function copyLink(url) {
  const done = () => toast('✅ اتنسخ رابط الحجز — الصقه في فيسبوك أو انستجرام أو واتساب');
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(done, () => fallback());
  else fallback();
  function fallback() { const t = h('textarea', { style: 'position:fixed;opacity:0' }); t.value = url; document.body.append(t); t.select(); try { document.execCommand('copy'); done(); } catch { prompt('انسخ الرابط:', url); } t.remove(); }
}

export async function onlineSlotsCard(redraw) {
  const c = state.clinic.clinic_id;
  const [rows, docs] = await Promise.all([q(sb.from('clinicos_online_slots').select('*').eq('clinic_id', c).order('dow').order('start_time')), doctors()]);
  const docName = (id) => id ? (docs.find((x) => x.doctor_id === id)?.label || 'طبيب') : 'أي طبيب متاح';
  const brName = (id) => state.clinic.branches?.find((b) => b.id === id)?.name || '';
  const multi = (state.clinic.branches || []).length > 1;
  const add = () => formModal('＋ مواعيد حجز أونلاين', [
    { k: 'doc', t: 'الطبيب', type: 'select', full: true, options: [...docs.map((x) => [x.doctor_id, x.label]), ['', 'أي طبيب متاح (بدون تحديد)']] },
    ...(multi ? [{ k: 'br', t: 'الفرع', type: 'select', options: state.clinic.branches.map((b) => [b.id, b.name]), value: state.branch.id }] : []),
    { full: true, node: h('div', {}, h('div', { style: 'font-size:13px;margin-bottom:4px' }, 'الأيام'), h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' },
      ...ORDER.map((v) => h('label', { class: 'row', style: 'gap:3px' }, h('input', { type: 'checkbox', name: 'd_' + v, style: 'width:auto' }), DAYN[v])))) },
    { k: 'from', t: 'من الساعة', type: 'time', req: true, value: '17:00' }, { k: 'to', t: 'إلى الساعة', type: 'time', req: true, value: '21:00' },
    { k: 'every', t: 'مدة كل حجز (دقيقة)', type: 'number', value: 30 }],
  async (v) => {
    const days = ORDER.filter((x) => v['d_' + x]);
    if (!days.length) throw new Error('اختار يوم واحد على الأقل');
    if (v.to <= v.from) throw new Error('وقت النهاية لازم يكون بعد البداية');
    await q(sb.from('clinicos_online_slots').insert(days.map((dow) => ({ clinic_id: c, branch_id: v.br || state.branch.id, doctor_id: v.doc || null, dow, start_time: v.from, end_time: v.to, slot_minutes: +v.every || 30 }))));
    toast('اتضافت المواعيد'); redraw();
  }, 'إضافة');
  return h('div', { class: 'card' }, h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' }, h('h2', { style: 'margin:0' }, '🗓️ مواعيد الحجز الأونلاين'), h('span', { class: 'spacer' }),
      h('button', { class: 'btn primary', onclick: add }, '＋ إضافة مواعيد')),
    h('p', { class: 'muted', style: 'font-size:13px' }, rows.length
      ? 'المريض بيختار الطبيب ويشوف المواعيد دي بس. أي ميعاد محجوز أو يوم الطبيب فيه إجازة/اعتذار بيختفي تلقائيًا.'
      : '⚠️ لسه ما حددتش مواعيد — صفحة الحجز دلوقتي بتعرض كل مواعيد العمل. ضيف مواعيد هنا عشان يظهر للمريض المواعيد اللي إنت عايزها بس.'),
    table([{ t: 'الطبيب', f: (r) => docName(r.doctor_id) }, { t: 'اليوم', f: (r) => DAYN[r.dow] }, ...(multi ? [{ t: 'الفرع', f: (r) => brName(r.branch_id) }] : []),
      { t: 'من', f: (r) => ampm(r.start_time) }, { t: 'إلى', f: (r) => ampm(r.end_time) }, { t: 'كل', f: (r) => r.slot_minutes + ' د' },
      { t: '', f: (r) => h('div', { class: 'row', style: 'gap:4px' },
        h('button', { class: 'btn sm', onclick: () => run(async () => { await q(sb.from('clinicos_online_slots').update({ active: !r.active }).eq('id', r.id)); redraw(); }, r.active ? 'اتوقف' : 'اتفعّل') }, r.active ? '⏸️ إيقاف' : '▶️ تفعيل'),
        h('button', { class: 'btn sm danger', onclick: () => { if (confirm('حذف المواعيد دي؟')) run(async () => { await q(sb.from('clinicos_online_slots').delete().eq('id', r.id)); redraw(); }, 'اتحذف'); } }, '✕')) }],
      rows, 'مفيش مواعيد محددة'));
}
