import { sb, state, can, h, q, rpc, run, toast, table, formModal, dt, d, badge, errText, money, doctors } from '../core.js?v=d1e03aa-2612240943';

const LAB_ST = { requested: 'مطلوب', collected: 'تم أخذ العينة/الطبعة', processing: 'جاري التنفيذ', ready: 'جاهز', delivered: 'تم التسليم', cancelled: 'ملغي' };
const NEXT = { requested: ['collected', 'cancelled'], collected: ['processing', 'cancelled'], processing: ['ready'], ready: ['delivered'] };
export const WORK = [['', '—'], ['pfm', 'كراون بورسلين على معدن (PFM)'], ['zirconia', 'زركون'], ['emax', 'إيماكس (E.max)'], ['bridge', 'كوبري'], ['implant_crown', 'تركيبة على زرعة'],
  ['veneer', 'فينير'], ['inlay_onlay', 'إنلاي / أونلاي'], ['post_core', 'دعامة (Post & Core)'], ['complete_denture', 'طقم كامل'], ['partial_denture', 'طقم جزئي'],
  ['flexible', 'طقم مرن (Flexible)'], ['night_guard', 'جارد ليلي'], ['ortho', 'جهاز تقويم / ريتينر'], ['temp', 'تركيبة مؤقتة'], ['other', 'أخرى']];
export const STAGES = [['', '—'], ['impression', 'طبعة / سكان'], ['bite', 'تسجيل عضة'], ['wax', 'بروفة شمع'], ['framework', 'بروفة هيكل / معدن'], ['bisque', 'بروفة بورسلين (Bisque)'],
  ['finish', 'تشطيب نهائي'], ['remake', 'إعادة عمل']];
const WORK_AR = Object.fromEntries(WORK), STAGE_AR = Object.fromEntries(STAGES);
const parseTeeth = (txt) => (String(txt || '').match(/\d{2}/g) || []).map(Number);

async function detailsModal(r, after) {
  const [docs, lines] = await Promise.all([doctors().catch(() => []),
    q(sb.from('clinicos_invoice_items').select('id, description, quantity, unit_price, clinicos_invoices!inner(number, status, patient_id)').eq('clinicos_invoices.patient_id', r.patient_id).neq('clinicos_invoices.status', 'void').order('added_at', { ascending: false }).limit(30)).catch(() => [])]);
  formModal('🦷 تفاصيل شغل المعمل — ' + (r.patients?.full_name || ''), [
    { k: 'teeth', t: 'رقم السن / الأسنان (FDI) — مثلًا 16 15 14', value: (r.teeth || []).join(' ') },
    { k: 'work_type', t: 'نوع الشغل', type: 'select', value: r.work_type || '', options: WORK },
    { k: 'shade', t: 'اللون (Shade)', value: r.shade || '', ph: 'A2 / B1 / 3M2…' },
    { k: 'material', t: 'الخامة / ملاحظات الخامة', value: r.material || '' },
    { k: 'external_lab', t: 'المعمل', value: r.external_lab || '' },
    { k: 'due_at', t: 'معاد الاستلام المتوقع', type: 'date', value: r.due_at ? r.due_at.slice(0, 10) : '' },
    { k: 'stage', t: 'المرحلة الحالية', type: 'select', value: r.stage || '', options: STAGES },
    { k: 'cost', t: 'تكلفة المعمل (اللي العيادة هتدفعها)', type: 'number', step: 'any', value: r.cost ?? '' },
    { k: 'doctor_id', t: 'الطبيب', type: 'select', value: r.doctor_id || '', options: [['', '—'], ...docs.map((x) => [x.doctor_id, x.label])] },
    { k: 'invoice_item_id', t: 'مربوط ببند في فاتورة المريض (عشان تكلفة المعمل تتخصم صح من نسبة الطبيب)', type: 'select', full: true, value: r.invoice_item_id || '',
      options: [['', '— مش مربوط —'], ...lines.map((l) => [l.id, `${l.clinicos_invoices?.number || ''} — ${l.description} — ${money(l.quantity * l.unit_price)}`])] },
    { k: 'notes', t: 'ملاحظات للمعمل', type: 'textarea', full: true, value: r.notes || '' }],
  async (v) => {
    const teeth = parseTeeth(v.teeth);
    await rpc('clinicos_save_lab_details', { p_order: r.id, p_data: { teeth, work_type: v.work_type, shade: v.shade, material: v.material, external_lab: v.external_lab,
      due_at: v.due_at ? v.due_at + 'T12:00:00' : '', stage: v.stage, cost: v.cost === '' ? '' : String(+v.cost), doctor_id: v.doctor_id, invoice_item_id: v.invoice_item_id, notes: v.notes } });
    toast('اتحفظت التفاصيل'); after();
  }, 'حفظ');
}

export async function labPage() {
  let filter = 'open';
  const body = h('div', {});
  const load = async () => {
    let qq = sb.from('clinicos_lab_orders').select('*, patients(full_name)').eq('branch_id', state.branch.id).order('created_at', { ascending: false }).limit(200);
    if (filter === 'open') qq = qq.not('status', 'in', '(delivered,cancelled)');
    const rows = await q(qq);
    const late = (r) => r.due_at && !['delivered', 'cancelled'].includes(r.status) && new Date(r.due_at) < new Date();
    body.replaceChildren(table([
      { t: 'التاريخ', f: (r) => dt(r.created_at) }, { t: 'النوع', f: (r) => badge(r.order_kind === 'radiology' ? 'أشعة' : 'معمل') },
      { t: 'المريض', f: (r) => h('a', { href: '#/patient/' + r.patient_id }, r.patients?.full_name) },
      { t: 'المطلوب', f: (r) => h('div', {}, h('b', {}, r.service), r.work_type ? h('div', { class: 'muted', style: 'font-size:12px' }, WORK_AR[r.work_type] || r.work_type) : null) },
      { t: 'الأسنان / اللون', f: (r) => [(r.teeth || []).length ? '🦷 ' + r.teeth.join('، ') : null, r.shade ? '🎨 ' + r.shade : null].filter(Boolean).join(' · ') || '—' },
      { t: 'المرحلة', f: (r) => r.stage ? badge(STAGE_AR[r.stage] || r.stage, 'info') : '—' },
      { t: 'المعمل / الاستلام', f: (r) => h('div', {}, r.external_lab || '—', r.due_at ? h('div', { style: 'font-size:12px;' + (late(r) ? 'color:#b42318;font-weight:700' : '') }, (late(r) ? '⏰ متأخر — ' : '') + d(r.due_at)) : null) },
      { t: 'التكلفة', f: (r) => r.cost != null ? money(r.cost) + (r.invoice_item_id ? '' : ' ⚠️') : '—' },
      { t: 'الحالة', f: (r) => badge(LAB_ST[r.status] || r.status, r.status === 'ready' ? 'ok' : r.status === 'cancelled' ? 'bad' : 'warn') },
      { t: '', f: (r) => can('lab.write') ? h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' },
        r.order_kind !== 'radiology' ? h('button', { class: 'btn sm', onclick: () => detailsModal(r, load) }, '✏️ التفاصيل') : null,
        ...(NEXT[r.status] || []).map((s) => h('button', { class: 'btn sm' + (s === 'cancelled' ? ' danger' : ''), onclick: () => run(async () => {
          await rpc('clinicos_advance_lab_order', { p_order: r.id, p_new_status: s }); load(); }, 'تم التحديث') }, LAB_ST[s]))) : '' }], rows, 'لا توجد طلبات'),
      rows.some((r) => r.cost != null && !r.invoice_item_id) ? h('p', { class: 'muted', style: 'font-size:12px' }, '⚠️ = تكلفة المعمل مش مربوطة ببند في فاتورة المريض، فمش هتتخصم من نسبة الطبيب (هيتحسب بتكلفة المعمل المسجلة في الخدمة لو موجودة).') : null);
  };
  const sel = h('select', { style: 'width:auto', onchange: (e) => { filter = e.target.value; load(); } }, h('option', { value: 'open' }, 'الطلبات المفتوحة'), h('option', { value: 'all' }, 'الكل'));
  const add = can('lab.write') ? h('button', { class: 'btn primary', onclick: async () => {
    const docs = await doctors().catch(() => []);
    const inp = h('input', { placeholder: 'ابحث عن المريض…' }); const res = h('div', {}); let chosen = null;
    inp.addEventListener('input', async () => {
      const rows = await rpc('clinicos_search_patients', { p_clinic: state.clinic.clinic_id, p_query: inp.value, p_limit: 6 });
      res.replaceChildren(...rows.map((r) => h('div', { style: 'cursor:pointer', onclick: () => { chosen = r; inp.value = r.full_name; res.replaceChildren(); } }, '• ' + r.full_name + ' ' + (r.phone || ''))));
    });
    formModal('طلب معمل / أشعة', [{ k: 'kind', t: 'النوع', type: 'select', options: [['lab', 'معمل (تركيبات/تحاليل)'], ['radiology', 'أشعة']] },
      { k: 'service', t: 'المطلوب', req: true, full: true, ph: 'مثلًا: 3 وحدات زركون' },
      { k: 'teeth', t: 'الأسنان (FDI) — مثلًا 16 15 14' }, { k: 'work_type', t: 'نوع الشغل', type: 'select', options: WORK }, { k: 'shade', t: 'اللون (Shade)' },
      { k: 'external_lab', t: 'المعمل' }, { k: 'due_at', t: 'معاد الاستلام المتوقع', type: 'date' }, { k: 'cost', t: 'تكلفة المعمل', type: 'number', step: 'any' },
      { k: 'doctor_id', t: 'الطبيب', type: 'select', value: docs.find((x) => x.doctor_id === state.user?.id)?.doctor_id || '', options: [['', '—'], ...docs.map((x) => [x.doctor_id, x.label])] }],
      async (v) => {
        if (!chosen) throw new Error('اختر المريض');
        const id = await rpc('clinicos_create_diagnostic_order', { p_clinic: state.clinic.clinic_id, p_branch: state.branch.id, p_patient: chosen.id, p_kind: v.kind, p_service: v.service });
        if (v.kind === 'lab' && id) await rpc('clinicos_save_lab_details', { p_order: id, p_data: { teeth: parseTeeth(v.teeth), work_type: v.work_type, shade: v.shade, external_lab: v.external_lab,
          due_at: v.due_at ? v.due_at + 'T12:00:00' : '', cost: v.cost === '' ? '' : String(+v.cost), doctor_id: v.doctor_id, stage: 'impression' } });
        toast('تم إنشاء الطلب'); load();
      });
    document.querySelector('.modal form').prepend(h('label', { class: 'f full' }, 'المريض', inp, res));
  } }, '＋ طلب جديد') : null;
  await load();
  return h('div', { class: 'card' }, h('div', { class: 'row' }, sel, h('span', { class: 'spacer' }), add), h('div', { style: 'margin-top:12px' }, body));
}
