import { sb, state, can, h, q, rpc, run, toast, table, formModal, form, formData, money, members, badge } from '../core.js';

const ask = (msg) => new Promise((res) => formModal('تأكيد', [{ full: true, node: h('p', { style: 'margin:0' }, msg) }], async () => res(true), 'أيوه، احذف'));
import { TEMPLATES, suggestTemplate, templateByKey, libraryPayload } from '../costlib.js';

let svcSearch = '';
const norm = (x) => String(x || '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[\u064B-\u0652\u0640]/g, '').replace(/\s+/g, ' ').trim();

export async function pricingPage() {
  const c = state.clinic.clinic_id, b = state.branch.id;
  const wrap = h('div', {});
  let lastRows = [], lastRecipe = () => {};
  const draw = async () => {
    const [ps, hc, rows, mats, items, archived, bsp] = await Promise.all([
      q(sb.from('clinicos_pricing_settings').select('*').eq('branch_id', b)).then((r) => r[0] || {}),
      rpc('clinicos_hourly_fixed_cost', { p_branch: b }).catch(() => null),
      rpc('clinicos_service_pricing', { p_branch: b }),
      q(sb.from('clinicos_service_materials').select('*').eq('clinic_id', c)),
      q(sb.from('clinicos_inventory_items').select('id,name,unit,pack_price,uses_per_pack,category').eq('clinic_id', c).eq('active', true).order('name')),
      q(sb.from('clinicos_services').select('id,name').eq('clinic_id', c).eq('active', false).order('name')),
      q(sb.from('clinicos_branch_service_prices').select('service_id,manual').eq('branch_id', b))]);
    const manual = new Set(bsp.filter((x) => x.manual).map((x) => x.service_id));
    const useCost = (i) => (+i.pack_price || 0) / (+i.uses_per_pack || 1);
    const f = form([
      { k: 'monthly_capacity_hours', t: 'ساعات العمل في الشهر (كل الكراسي)', type: 'number', value: ps.monthly_capacity_hours },
      { k: 'target_margin_percent', t: 'هامش الربح المستهدف %', type: 'number', value: ps.target_margin_percent },
      { k: 'doctor_share_percent', t: 'نسبة الطبيب من السعر %', type: 'number', value: ps.doctor_share_percent },
      { k: 'overhead_months', t: 'متوسط المصاريف الثابتة لآخر (شهور)', type: 'number', value: ps.overhead_months },
      { k: 'manual_monthly_overhead', t: 'أو اكتب المصاريف الثابتة الشهرية يدويًا (إيجار + فواتير + مرتبات + تسويق)', type: 'number', value: ps.manual_monthly_overhead ?? '' },
      { k: 'equipment_investment', t: 'إجمالي ثمن الأجهزة والتجهيزات (للإهلاك)', type: 'number', value: ps.equipment_investment ?? 0 },
      { k: 'depreciation_years', t: 'تُستهلك على كام سنة', type: 'number', value: ps.depreciation_years ?? 5 },
      { k: 'auto_reprice', t: '🔄 حدّث أسعار الخدمات تلقائيًا لما سعر خامة يتغير أو أعدّل خامات خدمة (الأسعار اليدوية مش بتتغير)', type: 'checkbox', full: true, value: !!ps.auto_reprice },
    ]);
    const noRecipe = rows.filter((r) => !r.materials_count).length;
    // search inside the services list (Arabic letters normalized: أ/إ/آ=ا، ة=ه، ى=ي)
    const svcBox = h('div');
    const drawSvc = () => {
      const k = norm(svcSearch);
      const list = k ? rows.filter((r) => norm(r.service_name).includes(k) || norm(r.cost_basis).includes(k)) : rows;
      svcBox.replaceChildren(k ? h('div', { class: 'muted', style: 'font-size:13px;margin:4px 0' }, `${list.length} من ${rows.length} خدمة`) : '',
        table([{ t: 'الخدمة', f: (r) => h('div', {}, h('b', {}, r.service_name), r.cost_basis ? h('div', { class: 'muted', style: 'font-size:12px' }, 'على أساس: ' + r.cost_basis) : null) },
            { t: 'الخامات', f: (r) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); recipe(r); } }, money(r.material_cost), r.materials_count ? '' : ' ✏️') },
            { t: 'هالك + معمل', f: (r) => money(+r.waste_cost + +r.lab_cost) },
            { t: 'وقت الكرسي', f: (r) => (r.chair_minutes || r.duration_minutes) + ' د = ' + money(r.overhead_cost) },
            { t: 'التكلفة', f: (r) => h('b', {}, money(r.total_cost)) },
            { t: 'السعر الحالي', f: (r) => h('div', {}, money(r.current_price), ps.auto_reprice ? h('div', { class: 'muted', style: 'font-size:11px' }, manual.has(r.service_id) || (!bsp.some((x) => x.service_id === r.service_id) && +r.current_price > 0) ? '✋ يدوي' : '🔄 تلقائي') : null) },
            { t: 'الربح', f: (r) => r.current_margin_percent == null ? '—' : h('span', { style: r.current_margin_percent < 0 ? 'color:#c2410c;font-weight:700' : '' }, r.current_margin_percent + '%') },
            { t: 'المقترح', f: (r) => h('b', {}, money(r.suggested_price)) },
            { t: '', f: (r) => h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' },
              h('button', { class: 'btn sm primary', title: 'بيخلي السعر يمشي مع التكلفة تلقائيًا', onclick: () => run(async () => { await rpc('clinicos_apply_service_price', { p_branch: b, p_service: r.service_id, p_price: null }); draw(); }, 'تم تطبيق السعر المقترح') }, 'تطبيق المقترح'),
              h('button', { class: 'btn sm', onclick: () => formModal('سعر يدوي — ' + r.service_name, [{ k: 'p', t: 'السعر', type: 'number', req: true, value: r.current_price ?? r.suggested_price }],
                async (v) => { await rpc('clinicos_apply_service_price', { p_branch: b, p_service: r.service_id, p_price: +v.p }); toast('تم الحفظ'); draw(); }) }, 'سعر يدوي'),
              h('button', { class: 'btn sm', onclick: () => recipe(r) }, '🧪 الخامات'),
              h('button', { class: 'btn sm', title: 'خدمة جديدة على أساس دي', onclick: () => newService(r) }, '📄 نسخ'),
              h('button', { class: 'btn sm danger', onclick: () => removeService(r) }, '🗑️ حذف')) }],
            list, list === rows ? 'مفيش خدمات — اضغط «＋ خدمة جديدة»' : 'مفيش خدمة بالاسم ده'));
    };
    const searchBox = h('input', { type: 'search', placeholder: '🔍 ابحث عن خدمة بالاسم…', value: svcSearch, style: 'margin:10px 0 4px;width:100%;max-width:420px',
      oninput: (e) => { svcSearch = e.target.value; drawSvc(); } });
    drawSvc();
    wrap.replaceChildren(
      h('div', { class: 'card' }, h('h2', { style: 'margin-top:0' }, '🧮 تكلفة الساعة في العيادة'),
        hc ? h('div', { class: 'grid g4' }, ...[['مصاريف ثابتة / شهر', money(hc.monthly_overhead)], ['إهلاك الأجهزة / شهر', money(hc.monthly_depreciation)], ['ساعات العمل / شهر', hc.hours], ['تكلفة الساعة', money(hc.per_hour)]]
          .map(([l, v]) => h('div', { class: 'card stat' }, h('div', { class: 'v' }, v), h('div', { class: 'l' }, l)))) : null,
        h('p', { class: 'muted' }, 'تكلفة الخدمة = الخامات (سعر العبوة ÷ عدد المرضى اللي بتكفيهم) + الهالك + المعمل + (وقت الكرسي × تكلفة الساعة). السعر المقترح = التكلفة ÷ (1 − هامش الربح − نسبة الطبيب).'),
        f, h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: () => run(async () => {
          const v = formData(f);
          await q(sb.from('clinicos_pricing_settings').update({ monthly_capacity_hours: +v.monthly_capacity_hours, target_margin_percent: +v.target_margin_percent, doctor_share_percent: +v.doctor_share_percent,
            overhead_months: +v.overhead_months, manual_monthly_overhead: v.manual_monthly_overhead === '' ? null : +v.manual_monthly_overhead,
            equipment_investment: +v.equipment_investment || 0, depreciation_years: +v.depreciation_years || 5, auto_reprice: !!v.auto_reprice }).eq('branch_id', b));
          draw();
        }, 'تم الحفظ') }, 'حفظ وإعادة الحساب')),
      h('div', { class: 'card' },
        h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' }, h('h2', { style: 'margin:0' }, '🏷️ الخدمات وأسعارها'), h('span', { class: 'spacer' }),
          h('button', { class: 'btn primary', onclick: () => sheetWizard() }, '📥 التكلفة من شيت التكاليف'),
          h('button', { class: 'btn', onclick: () => newService() }, '＋ خدمة جديدة')),
        noRecipe ? h('div', { class: 'alert', style: 'margin:10px 0' }, `⚠️ ${noRecipe} خدمة لسه مالهاش خامات — اضغط «📥 التكلفة من شيت التكاليف» والبرنامج يقترح أقرب خدمة من الشيت لكل واحدة.`) : null,
        searchBox, svcBox,

        archived.length ? h('details', { style: 'margin-top:10px' }, h('summary', {}, `🗄️ خدمات موقوفة (${archived.length})`),
          h('p', { class: 'muted', style: 'font-size:13px' }, 'دي خدمات اتحذفت بس كان ليها مواعيد أو فواتير قديمة، فاتوقفت بدل ما تتمسح عشان السجلات تفضل سليمة.'),
          table([{ t: 'الخدمة', f: (s) => s.name }, { t: '', f: (s) => h('button', { class: 'btn sm', onclick: () => run(async () => { await rpc('clinicos_restore_service', { p_service: s.id }); draw(); }, 'رجعت الخدمة') }, '↩️ رجّعها') }], archived)) : null),
      can('staff.manage') ? await whoCanPrice() : null);

    function removeService(r) {
      ask(`تحذف خدمة «${r.service_name}»؟ لو ليها مواعيد أو فواتير قديمة هتتوقف بس (وتقدر ترجعها)، ولو جديدة هتتمسح نهائي.`).then(() => run(async () => {
        const res = await rpc('clinicos_remove_service', { p_service: r.service_id });
        toast(res === 'archived' ? 'الخدمة اتوقفت (ليها سجلات قديمة) — تلاقيها تحت في «خدمات موقوفة»' : 'الخدمة اتحذفت'); draw();
      }));
    }

    function newService(from) {
      formModal(from ? '📄 خدمة جديدة على أساس: ' + from.service_name : '＋ خدمة جديدة', [{ k: 'name', t: 'اسم الخدمة', req: true, full: true, value: from ? from.service_name + ' (جديدة)' : '' },
        { k: 'minutes', t: 'مدة الموعد (دقيقة)', type: 'number', value: from?.duration_minutes || 30 },
        { k: 'price', t: 'السعر (ممكن تسيبه وتطبق المقترح بعدين)', type: 'number', value: 0 },
        { k: 'tpl', t: 'احسب تكلفتها على أساس', type: 'select', full: true, value: from ? 'svc:' + from.service_id : 'auto', options: [
          ['auto', '— البرنامج يختار أقرب خدمة من الشيت —'], ['', 'بدون (هحدد الخامات بنفسي)'],
          ...rows.map((x) => ['svc:' + x.service_id, '📄 خدمة عندي: ' + x.service_name + (x.materials_count ? '' : ' (مالهاش خامات)')]),
          ...TEMPLATES.map((t) => [t.key, '📥 من الشيت: ' + t.name])] },
        { k: 'edit', t: 'افتح الخامات بعد الإضافة عشان أزوّد خامة أو أعدّل', type: 'checkbox', value: true }],
      async (v) => {
        const row = (await q(sb.from('clinicos_services').insert({ clinic_id: c, name: v.name, duration_minutes: +v.minutes || 30, price: +v.price || 0, active: true }).select()))[0];
        let basis = null;
        if (v.tpl.startsWith('svc:')) {
          const src = rows.find((x) => x.service_id === v.tpl.slice(4));
          const lines = mats.filter((m) => m.service_id === src.service_id).map((m) => ({ item_id: m.item_id, quantity: +m.quantity }));
          await rpc('clinicos_set_service_recipe', { p_service: row.id, p_lines: lines, p_waste: +src.waste_cost || 0, p_lab: +src.lab_cost || 0,
            p_chair_minutes: src.chair_minutes || +v.minutes || null, p_basis: src.service_name });
          basis = src.service_name;
        } else {
          const t = v.tpl === 'auto' ? suggestTemplate(v.name) : templateByKey(v.tpl);
          if (t) { await applyTemplate(row.id, t); basis = t.name; }
        }
        if (+v.price > 0) await rpc('clinicos_apply_service_price', { p_branch: b, p_service: row.id, p_price: +v.price });
        toast(basis ? 'اتضافت الخدمة وخاماتها على أساس: ' + basis : 'اتضافت الخدمة');
        await draw();
        if (v.edit) return () => { const nr = lastRows.find((x) => x.service_id === row.id); if (nr) lastRecipe(nr); };
      }, 'إضافة');
    }

    lastRows = rows; lastRecipe = recipe;
    let libIds = null;
    async function ensureLibrary() {
      if (!libIds) libIds = (await rpc('clinicos_import_cost_library', { p_clinic: c, p_items: libraryPayload() })).ids;
      return libIds;
    }
    async function applyTemplate(serviceId, t) {
      const ids = await ensureLibrary();
      const lines = t.lines.map(([k, qty]) => ({ item_id: ids[k], quantity: Math.round(qty * 10000) / 10000 })).filter((l) => l.item_id);
      await rpc('clinicos_set_service_recipe', { p_service: serviceId, p_lines: lines, p_waste: t.waste, p_lab: t.lab, p_chair_minutes: t.minutes, p_basis: t.name });
    }

    function sheetWizard() {
      const list = rows.map((r) => ({ r, s: suggestTemplate(r.service_name) }));
      formModal('📥 التكلفة من شيت التكاليف', [
        { full: true, node: h('p', { class: 'muted', style: 'margin:0' }, 'البرنامج هيضيف خامات الشيت للمخزن بأسعارها (لو مش موجودة)، ويحسب تكلفة كل خدمة على أساس أقرب خدمة في الشيت. راجع الاختيار قدام كل خدمة وغيّره لو محتاج. الخدمات اللي ليها خامات بالفعل مش هتتغير إلا لو اخترت لها حاجة.') },
        ...list.map(({ r, s }) => ({ k: 'svc_' + r.service_id, t: r.service_name + (r.materials_count ? ' (ليها خامات)' : ''), type: 'select', full: true,
          value: r.materials_count ? '' : (s?.key || ''), options: [['', r.materials_count ? '— سيبها زي ما هي —' : '— مش موجودة في الشيت (هحددها بعدين) —'], ...TEMPLATES.map((t) => [t.key, (s?.key === t.key ? '⭐ ' : '') + t.name])] })),
        { k: 'addMissing', t: 'ضيف كمان خدمات الشيت اللي مش عندي كخدمات جديدة', type: 'checkbox', value: !rows.length }],
      async (v) => {
        let n = 0;
        for (const { r } of list) { const t = templateByKey(v['svc_' + r.service_id]); if (t) { await applyTemplate(r.service_id, t); n++; } }
        if (v.addMissing) {
          const used = new Set(list.map(({ r }) => v['svc_' + r.service_id]).filter(Boolean));
          for (const t of TEMPLATES.filter((t) => !used.has(t.key) && t.key !== 'final')) {
            const row = (await q(sb.from('clinicos_services').insert({ clinic_id: c, name: t.name, duration_minutes: Math.max(5, t.minutes), price: 0, active: true }).select()))[0];
            await applyTemplate(row.id, t); n++;
          }
        }
        if (!n) await ensureLibrary();
        toast(`تم — اتحسبت تكلفة ${n} خدمة. راجع «المقترح» واضغط «تطبيق المقترح» أو حط سعرك.`); draw();
      }, 'احسب التكلفة');
    }

    function recipe(r) {
      const mine = mats.filter((m) => m.service_id === r.service_id);
      const byCat = {};
      items.forEach((i) => (byCat[i.category || 'أخرى'] ||= []).push(i));
      formModal('🧪 خامات: ' + r.service_name, [
        { full: true, node: h('p', { class: 'muted', style: 'margin:0' }, 'اكتب كام «استخدام» من كل خامة في الحالة الواحدة (1 = مريض واحد حسب عدد المرضى اللي العبوة بتكفيهم، 0.5 = نص، 3 = تلات مرات). سيبها فاضية لو مش مستخدمة.') },
        { k: 'chair', t: 'وقت الكرسي (دقيقة)', type: 'number', value: r.chair_minutes || r.duration_minutes },
        { k: 'waste', t: 'هالك (جنيه)', type: 'number', step: 'any', value: r.waste_cost || 0 },
        { k: 'lab', t: 'تكلفة المعمل (جنيه)', type: 'number', step: 'any', value: r.lab_cost || 0 },
        { k: 'basis', t: 'محسوبة على أساس', value: r.cost_basis || '' },
        ...Object.entries(byCat).flatMap(([cat, list]) => [{ full: true, node: h('h4', { style: 'margin:8px 0 0' }, cat) },
          ...list.map((i) => ({ k: 'i_' + i.id, t: `${i.name} — ${money(useCost(i))} للاستخدام`, type: 'number', step: 'any', value: mine.find((m) => m.item_id === i.id)?.quantity ?? '' }))])],
      async (v) => {
        const lines = items.filter((i) => v['i_' + i.id] !== '' && +v['i_' + i.id] > 0).map((i) => ({ item_id: i.id, quantity: +v['i_' + i.id] }));
        await rpc('clinicos_set_service_recipe', { p_service: r.service_id, p_lines: lines, p_waste: +v.waste || 0, p_lab: +v.lab || 0, p_chair_minutes: +v.chair || null, p_basis: v.basis || null });
        toast('اتحفظت الخامات'); draw();
      }, 'حفظ');
      if (!items.length) toast('مفيش خامات في المخزن لسه — استخدم «📥 التكلفة من شيت التكاليف» الأول', true);
    }
  };

  async function whoCanPrice() {
    const [mem, matrix, overrides] = await Promise.all([members(true), q(sb.from('clinicos_role_permissions').select('*').eq('permission', 'pricing.manage')),
      q(sb.from('clinicos_member_permissions').select('*').eq('clinic_id', c).eq('permission', 'pricing.manage'))]);
    const has = (m) => { const ov = overrides.find((o) => o.user_id === m.user_id); return ov ? ov.granted : m.role === 'owner' || matrix.some((x) => x.role === m.role); };
    return h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, '👥 مين يقدر يضيف خدمات ويسعّرها'),
      h('p', { class: 'muted', style: 'font-size:13px' }, 'فعّل الصلاحية لأي موظف عشان يقدر يضيف خدمة ويحسب تكلفتها ويحط سعرها. (نفس الصلاحية موجودة في «المستخدمين والصلاحيات» باسم «الخدمات والتسعير»)'),
      table([{ t: 'الاسم', f: (m) => m.full_name || m.email }, { t: 'الدور', f: (m) => m.role === 'owner' ? badge('المالك', 'info') : m.role },
        { t: 'الخدمات والتسعير', f: (m) => m.role === 'owner' ? '✔ دايمًا' : h('label', { class: 'row', style: 'gap:6px' },
          h('input', { type: 'checkbox', style: 'width:auto', checked: has(m), onchange: (e) => run(() => rpc('clinicos_set_member_permission', { p_clinic: c, p_user: m.user_id, p_perm: 'pricing.manage', p_granted: e.target.checked }), e.target.checked ? 'اتدّت الصلاحية' : 'اتشالت الصلاحية') }),
          has(m) ? 'مسموح' : 'ممنوع') }], mem.filter((m) => m.active !== false)));
  }

  await draw();
  return wrap;
}
