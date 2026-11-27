import { sb, state, can, h, q, rpc, run, toast, table, formModal, dt, statusBadge, badge, errText } from '../core.js';

const LAB_ST = { requested: 'مطلوب', collected: 'تم أخذ العينة/الطبعة', processing: 'جاري التنفيذ', ready: 'جاهز', delivered: 'تم التسليم', cancelled: 'ملغي' };
const NEXT = { requested: ['collected', 'cancelled'], collected: ['processing', 'cancelled'], processing: ['ready'], ready: ['delivered'] };

export async function labPage() {
  let filter = 'open';
  const body = h('div', {});
  const load = async () => {
    let qq = sb.from('clinicos_lab_orders').select('*, patients(full_name)').eq('branch_id', state.branch.id).order('created_at', { ascending: false }).limit(200);
    if (filter === 'open') qq = qq.not('status', 'in', '(delivered,cancelled)');
    const rows = await q(qq);
    body.replaceChildren(table([
      { t: 'التاريخ', f: (r) => dt(r.created_at) }, { t: 'النوع', f: (r) => badge(r.order_kind === 'radiology' ? 'أشعة' : 'معمل') },
      { t: 'المريض', f: (r) => h('a', { href: '#/patient/' + r.patient_id }, r.patients?.full_name) }, { t: 'المطلوب', k: 'service' },
      { t: 'المعمل الخارجي', f: (r) => r.external_lab || '—' }, { t: 'الحالة', f: (r) => badge(LAB_ST[r.status] || r.status, r.status === 'ready' ? 'ok' : r.status === 'cancelled' ? 'bad' : 'warn') },
      { t: '', f: (r) => can('lab.write') ? h('div', { class: 'row' }, (NEXT[r.status] || []).map((s) => h('button', { class: 'btn sm' + (s === 'cancelled' ? ' danger' : ''), onclick: () => run(async () => {
        await rpc('clinicos_advance_lab_order', { p_order: r.id, p_new_status: s }); load(); }, 'تم التحديث') }, LAB_ST[s]))) : '' }], rows, 'لا توجد طلبات'));
  };
  const sel = h('select', { style: 'width:auto', onchange: (e) => { filter = e.target.value; load(); } }, h('option', { value: 'open' }, 'الطلبات المفتوحة'), h('option', { value: 'all' }, 'الكل'));
  const add = can('lab.write') ? h('button', { class: 'btn primary', onclick: () => {
    const inp = h('input', { placeholder: 'ابحث عن المريض…' }); const res = h('div', {}); let chosen = null;
    inp.addEventListener('input', async () => {
      const rows = await rpc('clinicos_search_patients', { p_clinic: state.clinic.clinic_id, p_query: inp.value, p_limit: 6 });
      res.replaceChildren(...rows.map((r) => h('div', { style: 'cursor:pointer', onclick: () => { chosen = r; inp.value = r.full_name; res.replaceChildren(); } }, '• ' + r.full_name + ' ' + (r.phone || ''))));
    });
    formModal('طلب معمل / أشعة', [{ k: 'kind', t: 'النوع', type: 'select', options: [['lab', 'معمل (تركيبات/تحاليل)'], ['radiology', 'أشعة']] }, { k: 'service', t: 'المطلوب', req: true, full: true, ph: 'مثال: كراون زيركون سن 36' }],
      async (v) => {
        if (!chosen) throw new Error('اختر المريض');
        await rpc('clinicos_create_diagnostic_order', { p_clinic: state.clinic.clinic_id, p_branch: state.branch.id, p_patient: chosen.id, p_kind: v.kind, p_service: v.service });
        toast('تم إنشاء الطلب'); load();
      });
    document.querySelector('.modal form').prepend(h('label', { class: 'f full' }, 'المريض', inp, res));
  } }, '＋ طلب جديد') : null;
  await load();
  return h('div', { class: 'card' }, h('div', { class: 'row' }, sel, h('span', { class: 'spacer' }), add), h('div', { style: 'margin-top:12px' }, body));
}
