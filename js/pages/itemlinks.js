import { sb, state, h, q, rpc, toast, formModal, money } from '../core.js?v=e4d018a-2612240121';
import { MATERIALS, TEMPLATES, suggestTemplate } from '../costlib.js?v=e4d018a-2612240121';

const norm = (s) => String(s || '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim().toLowerCase();

// Link one material to the services that use it (quantity per case). Prefills a suggestion from the cost sheet.
export async function linkServicesModal(item, after) {
  const c = state.clinic.clinic_id;
  const [svcs, links] = await Promise.all([
    q(sb.from('clinicos_services').select('id,name,cost_basis').eq('clinic_id', c).eq('active', true).order('name')),
    q(sb.from('clinicos_service_materials').select('service_id,quantity').eq('item_id', item.id))]);
  if (!svcs.length) return toast('مفيش خدمات لسه — ضيفها من «التسعير»', true);
  const key = MATERIALS.find((m) => norm(m[1]) === norm(item.name))?.[0];
  const sheetQty = (s) => {
    if (!key) return null;
    const t = TEMPLATES.find((x) => norm(x.name) === norm(s.cost_basis)) || suggestTemplate(s.name);
    const l = t?.lines.find(([k]) => k === key);
    return l ? Math.round(l[1] * 10000) / 10000 : null;
  };
  const per = (+item.pack_price || 0) / (+item.uses_per_pack || 1);
  let suggested = 0;
  const fields = svcs.map((s) => {
    const cur = links.find((l) => l.service_id === s.id)?.quantity;
    const sq = cur == null ? sheetQty(s) : null;
    if (sq) suggested++;
    return { k: 's_' + s.id, t: (sq ? '⭐ ' : '') + s.name, type: 'number', step: 'any', value: cur ?? sq ?? '' };
  });
  formModal('🔗 «' + item.name + '» بتستخدم في أنهي خدمات؟', [
    { full: true, node: h('p', { class: 'muted', style: 'margin:0' },
      `اكتب كام استخدام في الحالة الواحدة (1 = مريض واحد، 0.5 = نص). تكلفة الاستخدام الواحد ${money(per)}. سيبها فاضية للخدمات اللي مش بتستخدمها.` +
      (suggested ? ` ⭐ = مقترح من شيت التكاليف (${suggested}) — راجعه قبل الحفظ.` : '')) },
    ...fields],
  async (v) => {
    const lines = svcs.filter((s) => v['s_' + s.id] !== '' && +v['s_' + s.id] > 0).map((s) => ({ service_id: s.id, quantity: +v['s_' + s.id] }));
    const n = await rpc('clinicos_set_item_services', { p_item: item.id, p_lines: lines });
    toast(`اتربطت الخامة بـ ${n} خدمة واتحسبت تكلفتها` + (n ? ' (والأسعار اتحدثت لو التحديث التلقائي شغال)' : ''));
    if (after) after();
  }, 'حفظ');
}
