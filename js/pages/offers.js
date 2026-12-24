// Offers / promotions: write each offer, tag bookings with it, and see which offer brought the most patients.
import { sb, state, can, h, q, rpc, run, toast, table, formModal, money, d, badge } from '../core.js?v=2c07e41-2612241155';

export const CHANNELS = [['', '—'], ['facebook', 'فيسبوك'], ['instagram', 'انستجرام'], ['tiktok', 'تيك توك'], ['whatsapp', 'واتساب'], ['google', 'جوجل'], ['flyer', 'فلاير / يافطة'], ['referral', 'ترشيح'], ['other', 'أخرى']];
const CH = Object.fromEntries(CHANNELS);
const todayStr = () => new Date().toLocaleDateString('en-CA');

let cache = null, cacheAt = 0;
/** all offers of the clinic (cached 60s) */
export async function allOffers(force = false) {
  if (!force && cache && Date.now() - cacheAt < 60000) return cache;
  cache = await q(sb.from('clinicos_offers').select('*').eq('clinic_id', state.clinic.clinic_id).order('created_at', { ascending: false })).catch(() => []);
  cacheAt = Date.now(); return cache;
}
/** offers that can be chosen now (active and within their dates); keeps `keep` in the list even if it ended */
export async function liveOffers(keep) {
  const t = todayStr();
  return (await allOffers()).filter((o) => o.id === keep || (o.active && (!o.starts_on || o.starts_on <= t) && (!o.ends_on || o.ends_on >= t)));
}
export const offerOptions = (list) => [['', '— بدون عرض —'], ...list.map((o) => [o.id, '🎁 ' + o.title + (o.price_note ? ' (' + o.price_note + ')' : '')])];

/** small modal to set / change the offer of one appointment */
export async function pickOfferModal(appt, after) {
  const list = await liveOffers(appt.offer_id);
  if (!list.length) return toast('مفيش عروض شغالة — ضيف عرض من صفحة «🎁 العروض»', true);
  formModal('🎁 العرض اللي حجز عليه المريض', [{ k: 'o', t: 'العرض', type: 'select', full: true, value: appt.offer_id || '', options: offerOptions(list) }],
    async (v) => { await rpc('clinicos_set_appointment_offer', { p_appointment: appt.id, p_offer: v.o || null }); toast(v.o ? 'اتسجل العرض على الموعد' : 'اتشال العرض من الموعد'); after && after(); }, 'حفظ');
}

const offerForm = (o = {}) => [
  { k: 'title', t: 'اسم العرض', req: true, full: true, value: o.title, ph: 'مثال: تبييض الأسنان بنص التمن' },
  { k: 'price_note', t: 'السعر في العرض (اختياري)', value: o.price_note, ph: '1500 بدل 3000' },
  { k: 'channel', t: 'اتنشر فين', type: 'select', value: o.channel || '', options: CHANNELS },
  { k: 'starts_on', t: 'يبدأ من', type: 'date', value: o.starts_on || todayStr() },
  { k: 'ends_on', t: 'ينتهي في (اختياري)', type: 'date', value: o.ends_on || '' },
  { k: 'details', t: 'تفاصيل العرض (اللي اتكتب في الإعلان)', type: 'textarea', full: true, value: o.details },
  ...(o.id ? [{ k: 'active', t: 'العرض شغال', type: 'checkbox', value: o.active }] : []),
];

export async function offersPage() {
  const c = state.clinic.clinic_id;
  const manage = can('offers.manage'), fin = can('reports.financial');
  const wrap = h('div', {});
  let period = 'all';
  const range = () => { const t = new Date(); const f = (x) => x.toLocaleDateString('en-CA');
    if (period === 'month') return [f(new Date(t.getFullYear(), t.getMonth(), 1)), f(t)];
    if (period === '3m') { const x = new Date(t); x.setMonth(x.getMonth() - 3); return [f(x), f(t)]; }
    if (period === 'year') return [f(new Date(t.getFullYear(), 0, 1)), f(t)];
    return [null, null]; };
  const draw = async () => {
    const [from, to] = range();
    const [offers, rep] = await Promise.all([allOffers(true), rpc('clinicos_offers_report', { p_clinic: c, p_from: from, p_to: to }).catch(() => [])]);
    const byId = Object.fromEntries(rep.map((r) => [r.offer_id, r]));
    const used = rep.filter((r) => r.bookings > 0);
    const maxP = Math.max(1, ...rep.map((r) => r.patients));
    const best = used[0];
    const t = todayStr();
    const state_ = (o) => !o.active ? badge('متوقف', '') : o.ends_on && o.ends_on < t ? badge('انتهى', 'warn') : o.starts_on && o.starts_on > t ? badge('لسه ما بدأش', 'info') : badge('شغال', 'ok');
    const save = (o) => formModal(o ? 'تعديل العرض' : '🎁 عرض جديد', offerForm(o || {}), async (v) => {
      await rpc('clinicos_save_offer', { p_clinic: c, p_offer: o?.id || null, p_data: { ...v, active: o ? !!v.active : true } });
      toast(o ? 'تم حفظ العرض' : 'اتضاف العرض — اختاره من «الحجز» لما المريض يحجز عليه'); draw();
    }, 'حفظ');
    const periodBar = h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' }, ...[['all', 'من الأول'], ['month', 'الشهر ده'], ['3m', 'آخر 3 شهور'], ['year', 'السنة دي']]
      .map(([k, l]) => h('button', { class: 'btn sm' + (period === k ? ' primary' : ''), onclick: () => { period = k; draw(); } }, l)));
    const bar = (n) => h('div', { style: 'display:flex;align-items:center;gap:6px;min-width:120px' },
      h('div', { style: `height:10px;border-radius:5px;background:#14b8a6;width:${Math.round((n / maxP) * 100)}%;min-width:${n ? 6 : 0}px` }), h('b', {}, String(n)));
    wrap.replaceChildren(
      h('div', { class: 'card' },
        h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px' }, h('h2', { style: 'margin:0' }, '📊 العروض جابت كام مريض'), h('span', { class: 'spacer' }), periodBar),
        best && best.patients ? h('div', { class: 'alert', style: 'background:#e6f6f4;color:#0f766e;margin:10px 0' },
          '🏆 أكتر عرض جاب مرضى: ', h('b', {}, best.title), ` — ${best.patients} مريض` + (best.new_patients ? ` (منهم ${best.new_patients} جديد)` : '') + (fin && best.revenue ? ` ودفعوا ${money(best.revenue)}` : '')) : null,
        used.length ? table([
          { t: 'العرض', f: (r) => h('div', {}, h('b', {}, r.title), r.channel ? h('div', { class: 'muted', style: 'font-size:12px' }, CH[r.channel]) : null) },
          { t: 'مرضى', f: (r) => bar(r.patients) },
          { t: 'جداد', f: (r) => String(r.new_patients) },
          { t: 'حجوزات', f: (r) => String(r.bookings) },
          { t: 'حضروا', f: (r) => r.patients ? `${r.attended} (${Math.round((r.attended / r.patients) * 100)}%)` : '0' },
          { t: 'ما جوش / لغوا', f: (r) => `${r.no_show} / ${r.cancelled}` },
          ...(fin ? [{ t: 'دفعوا', f: (r) => h('b', {}, money(r.revenue)) }, { t: 'متوسط المريض', f: (r) => r.patients ? money(r.revenue / r.patients) : '—' }] : []),
        ], used) : h('div', { class: 'empty muted', style: 'padding:14px' }, offers.length ? 'لسه مفيش حجوزات على أي عرض في الفترة دي. لما تحجز لمريض اختار العرض في خانة «🎁 العرض».' : 'ضيف أول عرض من تحت، وبعدين اختاره وإنت بتحجز للمريض.'),
        h('p', { class: 'muted', style: 'font-size:12px;margin-bottom:0' }, 'مرضى = عدد المرضى المختلفين اللي حجزوا على العرض. جداد = أول مرة يحجزوا في العيادة. ' + (fin ? 'دفعوا = كل اللي دفعه مرضى العرض من أول ما حجزوا عليه (مش بس الخدمة اللي في العرض).' : ''))),
      h('div', { class: 'card' },
        h('div', { class: 'row' }, h('h2', { style: 'margin:0' }, '🎁 العروض'), h('span', { class: 'spacer' }), manage ? h('button', { class: 'btn primary', onclick: () => save() }, '＋ عرض جديد') : null),
        table([
          { t: 'العرض', f: (o) => h('div', {}, h('b', {}, o.title), o.price_note ? h('div', { style: 'color:#0f766e;font-size:13px' }, o.price_note) : null, o.details ? h('div', { class: 'muted', style: 'font-size:12px;white-space:pre-wrap' }, o.details) : null) },
          { t: 'اتنشر فين', f: (o) => CH[o.channel] || '—' },
          { t: 'المدة', f: (o) => (o.starts_on ? d(o.starts_on) : '—') + ' ← ' + (o.ends_on ? d(o.ends_on) : 'مفتوح') },
          { t: 'الحالة', f: (o) => state_(o) },
          { t: 'مرضى', f: (o) => String(byId[o.id]?.patients ?? 0) },
          { t: '', f: (o) => manage ? h('div', { class: 'row', style: 'gap:4px' },
            h('button', { class: 'btn sm', onclick: () => save(o) }, 'تعديل'),
            h('button', { class: 'btn sm', onclick: () => run(async () => { await rpc('clinicos_save_offer', { p_clinic: c, p_offer: o.id, p_data: { ...o, active: !o.active } }); draw(); }, o.active ? 'اتوقف العرض' : 'رجع العرض شغال') }, o.active ? '⏸️ وقّف' : '▶️ شغّل')) : '' }],
        offers, 'لسه مفيش عروض')));
  };
  await draw();
  return wrap;
}
