/* Patient follow-up: recall after a service, treatment plans not started, package sessions due. */
import { sb, state, can, h, q, rpc, run, toast, table, formModal, money, d, dt, badge, waLink, services } from '../core.js?v=e4d018a-2612240121';
import { bookAppointment } from './appointments.js?v=e4d018a-2612240121';
import { payInstallment } from './installments.js?v=e4d018a-2612240121';

const KIND = { recall: ['📣', 'ميعاد متابعة / استدعاء'], plan: ['🦷', 'خطط علاج ما بدأتش'], package: ['🎟️', 'جلسات باكدج متأخرة'], installment: ['💳', 'أقساط مستحقة'] };
const OUT = { called: '📞 اتكلمنا', no_answer: '📵 ما ردش', booked: '✅ حجز', declined: '❌ مش عايز', later: '⏰ يتكلم بعدين', whatsapp: '💬 اتبعتله واتساب' };
const daysAgo = (x) => Math.max(0, Math.round((Date.now() - new Date(x)) / 864e5));

export async function followupPage() {
  const wrap = h('div', {});
  let tab = 'due';
  const draw = async () => {
    const tabs = h('div', { class: 'tabs' }, ...[['due', '📞 محتاجين متابعة'], ...(can('reminders.manage') ? [['rules', '⚙️ قواعد الاستدعاء']] : [])]
      .map(([k, t]) => h('button', { class: k === tab ? 'active' : '', onclick: () => { tab = k; draw(); } }, t)));
    wrap.replaceChildren(tabs, h('div', { class: 'muted', style: 'padding:10px' }, 'جاري التحميل…'));
    wrap.lastChild.replaceWith(tab === 'due' ? await duePane(draw) : await rulesPane(draw));
  };
  await draw();
  return wrap;
}

async function duePane(redraw) {
  const rows = await rpc('clinicos_followups_due', { p_branch: state.branch.id });
  const clinicName = state.settings?.display_name || state.clinic.clinic_name;
  const msgFor = (r) => {
    const first = (r.patient_name || '').split(' ')[0];
    if (r.message) return r.message.replace(/\{name\}/g, first).replace(/\{clinic\}/g, clinicName);
    if (r.kind === 'plan') return `أهلًا ${first}، معاك ${clinicName}. حبينا نطمن عليك ونحجزلك ميعاد تبدأ فيه خطة العلاج اللي اتفقنا عليها. يناسبك يوم إيه؟`;
    if (r.kind === 'installment') return `أهلًا ${first}، معاك ${clinicName}. حبينا نفكّرك بميعاد ${r.title.split(' — ')[1] || 'القسط'} بمبلغ ${money(r.amount)}. شكرًا ليك.`;
    if (r.kind === 'package') return `أهلًا ${first}، معاك ${clinicName}. ميعاد جلستك الجاية من الباكدج جه، تحب نحجزلك يوم إيه؟`;
    return `أهلًا ${first}، معاك ${clinicName}. ميعاد المتابعة بتاعك جه، تحب نحجزلك يوم إيه؟`;
  };
  const log = (r, outcome, note, next) => rpc('clinicos_log_followup', { p_patient: r.patient_id, p_kind: r.kind, p_ref: r.ref_id, p_outcome: outcome, p_note: note || null, p_next: next || null });
  const result = (r) => formModal('نتيجة المتابعة — ' + r.patient_name, [
    { k: 'o', t: 'حصل إيه؟', type: 'select', value: 'called', options: Object.entries(OUT).filter(([k]) => k !== 'whatsapp') },
    { k: 'next', t: 'أكلمه تاني يوم (لو «يتكلم بعدين»)', type: 'date' },
    { k: 'note', t: 'ملاحظة', full: true }],
  async (v) => { await log(r, v.o, v.note, v.next); toast(v.o === 'booked' || v.o === 'declined' ? 'اتسجل واتشال من القايمة' : 'اتسجل'); redraw(); });
  const card = (r) => h('div', { class: 'card', style: 'margin:0 0 8px;padding:10px 12px' },
    h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' },
      h('a', { href: '#/patient/' + r.patient_id, style: 'font-weight:700' }, r.patient_name), h('span', { class: 'muted', style: 'font-size:13px' }, r.phone || 'مفيش موبايل'),
      h('span', { class: 'spacer' }), r.amount ? badge(money(r.amount), 'info') : null),
    h('div', { style: 'font-size:14px;margin:4px 0' }, r.title),
    h('div', { class: 'muted', style: 'font-size:12px' }, (r.kind === 'installment' ? 'مستحق' : 'متأخر ' + daysAgo(r.due_on) + ' يوم') + (r.last_outcome ? ` — آخر محاولة: ${OUT[r.last_outcome] || r.last_outcome} ${dt(r.last_at)}${r.last_note ? ' (' + r.last_note + ')' : ''}` : '')),
    h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;margin-top:8px' },
      r.phone ? h('a', { class: 'btn sm primary', target: '_blank', href: waLink(r.phone, msgFor(r)), onclick: () => log(r, 'whatsapp').catch(() => {}) }, '💬 واتساب') : null,
      r.phone ? h('a', { class: 'btn sm', href: 'tel:' + r.phone }, '📞 اتصال') : null,
      r.kind === 'installment' && can('payments.record') ? h('button', { class: 'btn sm', onclick: () => payInstallment({ id: r.ref_id, amount: r.amount, seq: /المقدم/.test(r.title) ? 0 : 1 }, redraw) }, '💵 تحصيل') : null,
      r.kind !== 'installment' && can('appointments.write') ? h('button', { class: 'btn sm', onclick: () => bookAppointment({ id: r.patient_id, full_name: r.patient_name, phone: r.phone }, async () => { await log(r, 'booked', 'اتحجز من شاشة المتابعة').catch(() => {}); redraw(); }) }, '📅 احجز') : null,
      h('button', { class: 'btn sm', onclick: () => result(r) }, '✍️ النتيجة')));
  const groups = Object.keys(KIND).map((k) => [k, rows.filter((r) => r.kind === k)]).filter(([, l]) => l.length);
  const planValue = rows.filter((r) => r.kind === 'plan').reduce((s, r) => s + +(r.amount || 0), 0);
  return h('div', {},
    h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:10px 0' },
      h('div', { class: 'card', style: 'margin:0;padding:10px' }, h('div', { style: 'font-size:20px;font-weight:700' }, rows.length), h('div', { class: 'muted', style: 'font-size:12px' }, 'مريض محتاج متابعة')),
      h('div', { class: 'card', style: 'margin:0;padding:10px' }, h('div', { style: 'font-size:20px;font-weight:700;color:#b45309' }, money(planValue)), h('div', { class: 'muted', style: 'font-size:12px' }, 'قيمة خطط علاج ما بدأتش'))),
    rows.some((r) => r.kind === 'installment') ? h('div', { class: 'muted', style: 'font-size:13px' }, '💳 أقساط مستحقة: ' + money(rows.filter((r) => r.kind === 'installment').reduce((s, r) => s + +r.amount, 0))) : null,
    h('p', { class: 'muted', style: 'font-size:13px' }, 'ابعت واتساب أو اتصل، وسجّل النتيجة. اللي يحجز أو يرفض بيتشال من القايمة، و«ما ردش» بيرجع بعد يومين.'),
    rows.length ? null : h('div', { class: 'card empty' }, '🎉 مفيش حد محتاج متابعة دلوقتي'),
    ...groups.map(([k, list]) => h('div', {}, h('h3', { style: 'margin:14px 0 8px' }, `${KIND[k][0]} ${KIND[k][1]} (${list.length})`), ...list.map(card))));
}

async function rulesPane(redraw) {
  const c = state.clinic.clinic_id;
  const [rules, svc] = await Promise.all([q(sb.from('clinicos_recall_rules').select('*, clinicos_services(name)').eq('clinic_id', c).order('created_at')), services().catch(() => [])]);
  const fields = (r = {}) => [
    { k: 'svc', t: 'بعد خدمة', type: 'select', req: true, full: true, value: r.service_id || '', options: [['', '— اختار الخدمة —'], ...svc.map((s) => [s.id, s.name])] },
    { k: 'days', t: 'نستدعي المريض بعد كام يوم', type: 'number', req: true, min: 7, value: r.after_days ?? 180 },
    { k: 'msg', t: 'رسالة الواتساب (اختياري)', type: 'textarea', full: true, value: r.message || '', ph: 'أهلًا {name}، معاك {clinic}. ميعاد تنظيف الأسنان الدوري جه، تحب نحجزلك؟' }];
  const add = () => formModal('＋ قاعدة استدعاء', fields(), async (v) => {
    if (!v.svc) throw new Error('اختار الخدمة');
    await q(sb.from('clinicos_recall_rules').insert({ clinic_id: c, service_id: v.svc, after_days: +v.days, message: v.msg || null })); toast('اتضافت'); redraw();
  });
  const SUG = [['تنظيف', 180], ['جير', 180], ['كشف', 365], ['تبييض', 365], ['حشو', 365], ['ليزر', 30], ['بوتكس', 120], ['فيلر', 270], ['تقويم', 30]];
  const norm = (x) => String(x || '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه');
  const suggestions = svc.filter((s) => !rules.some((r) => r.service_id === s.id)).map((s) => [s, SUG.find(([w]) => norm(s.name).includes(norm(w)))]).filter(([, m]) => m).slice(0, 6);
  return h('div', {},
    h('div', { class: 'card' }, h('div', { class: 'row' }, h('h3', { style: 'margin:0' }, '⚙️ قواعد الاستدعاء'), h('span', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: add }, '＋ قاعدة')),
      h('p', { class: 'muted', style: 'font-size:13px' }, 'مثال: بعد «تنظيف جير» بـ 180 يوم، المريض يظهر في «محتاجين متابعة» لو ما حجزش من ساعتها. تقدر تكتب {name} و{clinic} في الرسالة.'),
      table([{ t: 'الخدمة', f: (r) => h('b', { style: r.active ? '' : 'opacity:.5;text-decoration:line-through' }, r.clinicos_services?.name || '—') }, { t: 'بعد', f: (r) => r.after_days + ' يوم' },
        { t: '', f: (r) => h('div', { class: 'row', style: 'gap:4px' },
          h('button', { class: 'btn sm', onclick: () => formModal('تعديل القاعدة', fields(r), async (v) => { await q(sb.from('clinicos_recall_rules').update({ service_id: v.svc, after_days: +v.days, message: v.msg || null }).eq('id', r.id)); toast('تم'); redraw(); }) }, 'تعديل'),
          h('button', { class: 'btn sm', onclick: () => run(async () => { await q(sb.from('clinicos_recall_rules').update({ active: !r.active }).eq('id', r.id)); redraw(); }) }, r.active ? 'إيقاف' : 'تشغيل'),
          h('button', { class: 'btn sm danger', onclick: () => run(async () => { await q(sb.from('clinicos_recall_rules').delete().eq('id', r.id)); redraw(); }, 'اتمسحت') }, '🗑️')) }],
        rules, 'لسه مفيش قواعد — ضيف واحدة أو استخدم الاقتراحات تحت')),
    suggestions.length ? h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, '💡 اقتراحات سريعة'),
      ...suggestions.map(([s, [, days]]) => h('div', { class: 'row', style: 'gap:8px;margin:4px 0' }, h('span', {}, `${s.name} ← بعد ${days} يوم`), h('span', { class: 'spacer' }),
        h('button', { class: 'btn sm', onclick: () => run(async () => { await q(sb.from('clinicos_recall_rules').insert({ clinic_id: state.clinic.clinic_id, service_id: s.id, after_days: days })); redraw(); }, 'اتضافت') }, '＋ ضيف')))) : null);
}
