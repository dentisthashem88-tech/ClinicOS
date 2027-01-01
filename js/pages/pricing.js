import { sb, state, can, h, q, rpc, run, toast, table, formModal, form, formData, money, members, badge } from '../core.js?v=97e3fb0-2701012340';

const ask = (msg, yes = 'أيوه، احذف') => new Promise((res) => formModal('تأكيد', [{ full: true, node: h('p', { style: 'margin:0' }, msg) }], async () => res(true), yes));
import { TEMPLATES, suggestTemplate, templateByKey, libraryPayload } from '../costlib.js?v=97e3fb0-2701012340';

let svcSearch = '', svcGroup = '', svcFlag = '';
const svcSel = new Set();
const norm = (x) => String(x || '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/[\u064B-\u0652\u0640]/g, '').replace(/\s+/g, ' ').trim();

export async function pricingPage() {
  const c = state.clinic.clinic_id, b = state.branch.id;
  const wrap = h('div', {});
  let lastRows = [], lastRecipe = () => {};
  const draw = async () => {
    const [ps, hc, rows, mats, items, archived, bsp, svcCats] = await Promise.all([
      q(sb.from('clinicos_pricing_settings').select('*').eq('branch_id', b)).then((r) => r[0] || {}),
      rpc('clinicos_hourly_fixed_cost', { p_branch: b }).catch(() => null),
      rpc('clinicos_service_pricing', { p_branch: b }),
      q(sb.from('clinicos_service_materials').select('*').eq('clinic_id', c)),
      q(sb.from('clinicos_inventory_items').select('id,name,unit,pack_price,uses_per_pack,category').eq('clinic_id', c).eq('active', true).order('name')),
      q(sb.from('clinicos_services').select('id,name').eq('clinic_id', c).eq('active', false).order('name')),
      q(sb.from('clinicos_branch_service_prices').select('service_id,manual').eq('branch_id', b)),
      q(sb.from('clinicos_services').select('id,category').eq('clinic_id', c).eq('active', true))]);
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
      { k: 'auto_consume', t: '📦 اخصم خامات الخدمة من المخزن تلقائيًا لما الفاتورة تتصدر (من العيادة الأول، والأقدم صلاحية، ومش بيصرف منتهي)', type: 'checkbox', full: true, value: ps.auto_consume !== false },
    ]);
    const noRecipe = rows.filter((r) => !r.materials_count).length;
    // net profit for the clinic after every cost AND the doctor's share of the price
    const share = +(hc?.doctor_share ?? ps.doctor_share_percent ?? 0), target = +(hc?.margin ?? ps.target_margin_percent ?? 0);
    const netOf = (price, r) => { price = +price || 0; if (!price) return null; const doc = price * share / 100; const net = price - +r.total_cost - doc; return { price, doc, net, pct: net / price * 100 }; };
    const flagOf = (r) => { const n = netOf(r.current_price, r); if (!n) return ''; return n.net < 0 ? 'loss' : n.pct < target - 0.05 ? 'low' : ''; };
    const lossN = rows.filter((r) => flagOf(r) === 'loss').length, lowN = rows.filter((r) => flagOf(r) === 'low').length;
    if (svcFlag && !rows.some((r) => flagOf(r) === svcFlag)) svcFlag = '';
    // services list: search, groups, multi-select with bulk actions (Arabic letters normalized: أ/إ/آ=ا، ة=ه، ى=ي)
    const cat = Object.fromEntries(svcCats.map((x) => [x.id, x.category || '']));
    const groups = [...new Set(Object.values(cat).filter(Boolean))].sort((a, z) => a.localeCompare(z, 'ar'));
    if (svcGroup && svcGroup !== '__none' && !groups.includes(svcGroup)) svcGroup = '';
    for (const id of [...svcSel]) if (!rows.some((r) => r.service_id === id)) svcSel.delete(id);
    const svcBox = h('div');
    const picked = () => rows.filter((r) => svcSel.has(r.service_id));
    const eachLimit = async (arr, fn, n = 4) => { let i = 0; const out = []; await Promise.all(Array.from({ length: Math.min(n, arr.length) }, async () => { while (i < arr.length) { const k = i++; out[k] = await fn(arr[k]); } })); return out; };
    const roundTo = (x, step) => Math.max(0, Math.round(x / step) * step);
    const bulkGroup = () => formModal(`📁 مجموعة لـ ${svcSel.size} خدمة`, [
      { k: 'g', t: 'اسم المجموعة (اكتب اسم جديد أو اختار من الموجود)', full: true, list: groups, value: svcGroup && svcGroup !== '__none' ? svcGroup : '' },
      { full: true, node: h('p', { class: 'muted', style: 'margin:0;font-size:12px' }, 'سيبها فاضية عشان تشيل الخدمات دي من أي مجموعة.') }],
    async (v) => {
      const g = (v.g || '').trim() || null;
      await q(sb.from('clinicos_services').update({ category: g }).in('id', [...svcSel]).eq('clinic_id', c).select('id'));
      toast(g ? `اتحطوا في مجموعة «${g}»` : 'اتشالوا من المجموعة'); svcSel.clear(); if (g) svcGroup = g; draw();
    }, 'حفظ');
    const bulkSuggested = () => ask(`تطبّق السعر المقترح على ${svcSel.size} خدمة؟ السعر هيمشي مع التكلفة تلقائيًا بعد كده.`, 'أيوه، طبّق').then(() => run(async () => {
      await eachLimit(picked(), (r) => rpc('clinicos_apply_service_price', { p_branch: b, p_service: r.service_id, p_price: null })); svcSel.clear(); draw();
    }, 'تم تطبيق السعر المقترح'));
    const bulkPercent = () => formModal(`٪ تغيير سعر ${svcSel.size} خدمة بنسبة`, [
      { k: 'p', t: 'النسبة % (مثلًا 10 للزيادة أو ‎-5 للتخفيض)', type: 'number', req: true, step: 'any' },
      { k: 'r', t: 'قرّب السعر لأقرب', type: 'select', value: '10', options: [['1', 'جنيه'], ['5', '5 جنيه'], ['10', '10 جنيه'], ['50', '50 جنيه'], ['100', '100 جنيه']] }],
    async (v) => {
      const pct = +v.p, step = +v.r || 1;
      await eachLimit(picked(), (r) => rpc('clinicos_apply_service_price', { p_branch: b, p_service: r.service_id, p_price: roundTo((+r.current_price || +r.suggested_price || 0) * (1 + pct / 100), step) }));
      toast(`اتغيّر سعر ${svcSel.size} خدمة`); svcSel.clear(); draw();
    }, 'تطبيق');
    const bulkPrice = () => formModal(`✏️ سعر واحد لـ ${svcSel.size} خدمة`, [{ k: 'p', t: 'السعر', type: 'number', req: true, min: 0 }],
      async (v) => { await eachLimit(picked(), (r) => rpc('clinicos_apply_service_price', { p_branch: b, p_service: r.service_id, p_price: +v.p })); toast('تم الحفظ'); svcSel.clear(); draw(); }, 'حفظ');
    const bulkDelete = () => ask(`تحذف ${svcSel.size} خدمة؟ اللي ليها مواعيد أو فواتير قديمة هتتوقف بس (وتقدر ترجعها)، والجديدة هتتمسح نهائي.`).then(() => run(async () => {
      const res = await eachLimit(picked(), (r) => rpc('clinicos_remove_service', { p_service: r.service_id }));
      const arch = res.filter((x) => x === 'archived').length;
      toast(`اتحذف ${res.length - arch}` + (arch ? ` — و${arch} اتوقفت عشان ليها سجلات قديمة (تحت في «خدمات موقوفة»)` : '')); svcSel.clear(); draw();
    }));
    const chip = (val, label, n) => h('button', { class: 'btn sm' + (svcGroup === val ? ' primary' : ''), onclick: () => { svcGroup = val; drawSvc(); } }, `${label} (${n})`);
    const mkTable = (list, empty) => {
      const allOn = list.length > 0 && list.every((r) => svcSel.has(r.service_id));
      const headCb = h('input', { type: 'checkbox', title: 'اختار الكل', 'aria-label': 'اختار الكل', style: 'width:18px;height:18px', checked: allOn,
        onchange: (e) => { list.forEach((r) => (e.target.checked ? svcSel.add(r.service_id) : svcSel.delete(r.service_id))); drawSvc(); } });
      return table([{ t: headCb, f: (r) => h('input', { type: 'checkbox', 'aria-label': 'اختار ' + r.service_name, style: 'width:18px;height:18px', checked: svcSel.has(r.service_id),
            onchange: (e) => { e.target.checked ? svcSel.add(r.service_id) : svcSel.delete(r.service_id); drawSvc(); } }) },
          { t: 'الخدمة', f: (r) => h('div', {}, h('b', {}, r.service_name), cat[r.service_id] && svcGroup !== cat[r.service_id] ? h('span', { class: 'badge', style: 'margin-inline-start:6px;font-size:11px' }, '📁 ' + cat[r.service_id]) : null,
            r.cost_basis ? h('div', { class: 'muted', style: 'font-size:12px' }, 'على أساس: ' + r.cost_basis) : null) },
          { t: 'الخامات', f: (r) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); recipe(r); } }, money(r.material_cost), r.materials_count ? '' : ' ✏️') },
          { t: 'هالك + معمل + زرعة', f: (r) => money(+r.waste_cost + +r.lab_cost) },
          { t: 'وقت الكرسي', f: (r) => (r.chair_minutes || r.duration_minutes) + ' د = ' + money(r.overhead_cost) },
          { t: 'التكلفة', f: (r) => h('b', {}, money(r.total_cost)) },
          { t: 'السعر الحالي', f: (r) => h('div', {}, money(r.current_price), ps.auto_reprice ? h('div', { class: 'muted', style: 'font-size:11px' }, manual.has(r.service_id) || (!bsp.some((x) => x.service_id === r.service_id) && +r.current_price > 0) ? '✋ يدوي' : '🔄 تلقائي') : null) },
          { t: 'صافي ليك (بعد الطبيب)', f: (r) => { const n = netOf(r.current_price, r); if (!n) return '—'; const fl = flagOf(r);
            return h('div', { title: `السعر ${money(n.price)} − التكلفة ${money(r.total_cost)} − الطبيب ${share}% (${money(n.doc)}) = ${money(n.net)}` },
              h('b', { style: 'color:' + (fl === 'loss' ? '#b91c1c' : fl === 'low' ? '#c2410c' : '#15803d') }, money(n.net) + ' · ' + n.pct.toFixed(0) + '%'),
              h('div', { style: 'font-size:11px' }, fl === 'loss' ? '🔴 بتخسر' : fl === 'low' ? `🟠 أقل من هدفك ${target}%` : '🟢 تمام'),
              h('div', { class: 'muted', style: 'font-size:11px' }, 'للطبيب ' + money(n.doc))); } },
          { t: 'المقترح', f: (r) => { const n = netOf(r.suggested_price, r); return h('div', {}, h('b', {}, money(r.suggested_price)),
            n ? h('div', { class: 'muted', style: 'font-size:11px' }, `للطبيب ${money(n.doc)} · صافي ليك ${money(n.net)}`) : null); } },
          { t: '', f: (r) => h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' },
            h('button', { class: 'btn sm primary', title: 'بيخلي السعر يمشي مع التكلفة تلقائيًا', onclick: () => run(async () => { await rpc('clinicos_apply_service_price', { p_branch: b, p_service: r.service_id, p_price: null }); draw(); }, 'تم تطبيق السعر المقترح') }, 'تطبيق المقترح'),
            h('button', { class: 'btn sm', onclick: () => formModal('سعر يدوي — ' + r.service_name, [{ k: 'p', t: 'السعر', type: 'number', req: true, value: r.current_price ?? r.suggested_price }],
              async (v) => { await rpc('clinicos_apply_service_price', { p_branch: b, p_service: r.service_id, p_price: +v.p }); toast('تم الحفظ'); draw(); }) }, 'سعر يدوي'),
            h('button', { class: 'btn sm', onclick: () => recipe(r) }, '🧪 الخامات'),
            h('button', { class: 'btn sm', title: 'خدمة جديدة على أساس دي', onclick: () => newService(r) }, '📄 نسخ'),
            h('button', { class: 'btn sm danger', onclick: () => removeService(r) }, '🗑️ حذف')) }],
        list, empty);
    };
    const drawSvc = () => {
      const k = norm(svcSearch);
      let list = rows;
      if (svcGroup === '__none') list = list.filter((r) => !cat[r.service_id]); else if (svcGroup) list = list.filter((r) => cat[r.service_id] === svcGroup);
      if (svcFlag) list = list.filter((r) => flagOf(r) === svcFlag);
      if (k) list = list.filter((r) => norm(r.service_name).includes(k) || norm(r.cost_basis).includes(k) || norm(cat[r.service_id]).includes(k));
      const noneN = rows.filter((r) => !cat[r.service_id]).length;
      const chips = groups.length ? h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;margin:6px 0' }, chip('', 'الكل', rows.length),
        ...groups.map((g) => chip(g, '📁 ' + g, rows.filter((r) => cat[r.service_id] === g).length)), noneN ? chip('__none', 'بدون مجموعة', noneN) : null) : null;
      const bar = svcSel.size ? h('div', { class: 'alert', style: 'position:sticky;top:0;z-index:5;display:flex;gap:6px;flex-wrap:wrap;align-items:center;background:#e6f6f4;color:#0f766e;margin:8px 0' },
        h('b', {}, `✔ ${svcSel.size} خدمة متحددة`), h('span', { class: 'spacer' }),
        h('button', { class: 'btn sm', onclick: bulkGroup }, '📁 حطها في مجموعة'),
        h('button', { class: 'btn sm primary', onclick: bulkSuggested }, 'تطبيق المقترح'),
        h('button', { class: 'btn sm', onclick: bulkPercent }, '٪ زوّد / قلّل السعر'),
        h('button', { class: 'btn sm', onclick: bulkPrice }, '✏️ سعر واحد للكل'),
        h('button', { class: 'btn sm danger', onclick: bulkDelete }, '🗑️ حذف'),
        h('button', { class: 'btn sm', onclick: () => { svcSel.clear(); drawSvc(); } }, '✕ إلغاء الاختيار')) : null;
      const hint = !groups.length && rows.length > 3 ? h('div', { class: 'muted', style: 'font-size:13px;margin:4px 0' }, '💡 علّم على أكتر من خدمة واضغط «📁 حطها في مجموعة» عشان تجمّع الخدمات (حشو، تركيبات، زراعة…) وتسعّرها مع بعض.') : null;
      const counter = k || svcGroup || svcFlag ? h('div', { class: 'muted', style: 'font-size:13px;margin:4px 0' }, `${list.length} من ${rows.length} خدمة`) : null;
      const emptyMsg = list === rows ? 'مفيش خدمات — اضغط «＋ خدمة جديدة»' : 'مفيش خدمة بالاسم ده';
      let body;
      if (!k && !svcGroup && !svcFlag && groups.length) {
        const secs = [...groups.map((g) => [g, rows.filter((r) => cat[r.service_id] === g)]), ['', rows.filter((r) => !cat[r.service_id])]].filter(([, l]) => l.length);
        body = secs.map(([g, l]) => h('div', { style: 'margin-top:12px' }, h('h3', { style: 'margin:0 0 4px;font-size:16px' }, g ? `📁 ${g} (${l.length})` : `بدون مجموعة (${l.length})`), mkTable(l, '')));
      } else body = [mkTable(list, emptyMsg)];
      svcBox.replaceChildren(...[chips, hint, counter, bar, ...body].filter(Boolean));
    };
    const searchBox = h('input', { type: 'search', placeholder: '🔍 ابحث عن خدمة بالاسم…', value: svcSearch, style: 'margin:10px 0 4px;width:100%;max-width:420px',
      oninput: (e) => { svcSearch = e.target.value; drawSvc(); } });
    drawSvc();
    wrap.replaceChildren(
      h('div', { class: 'card' }, h('h2', { style: 'margin-top:0' }, '🧮 تكلفة الساعة في العيادة'),
        hc ? h('div', { class: 'grid g4' }, ...[['مصاريف ثابتة / شهر', money(hc.monthly_overhead)], ['إهلاك الأجهزة / شهر', money(hc.monthly_depreciation)], ['ساعات العمل / شهر', hc.hours], ['تكلفة الساعة', money(hc.per_hour)]]
          .map(([l, v]) => h('div', { class: 'card stat' }, h('div', { class: 'v' }, v), h('div', { class: 'l' }, l)))) : null,
        h('p', { class: 'muted' }, 'تكلفة الخدمة = الخامات (سعر العبوة ÷ عدد المرضى اللي بتكفيهم) + الهالك + المعمل + (وقت الكرسي × تكلفة الساعة). السعر المقترح = التكلفة ÷ (1 − هامش الربح − نسبة الطبيب).'),
        hc ? h('div', { style: 'background:#f8fafc;border:1px solid #e3e8ee;border-radius:10px;padding:8px 12px;font-size:13px;line-height:1.9' },
          h('b', {}, '✅ اللي داخل في السعر المقترح: '),
          'الخامات · الهالك · المعمل · الإيجار والفواتير والمرتبات والتسويق (المصاريف الثابتة) · إهلاك الأجهزة · ', h('b', {}, `نصيب الطبيب ${share}%`), ' · ', h('b', {}, `ربحك ${target}%`),
          +hc.max_doctor_share > +hc.doctor_share_setting ? h('div', { style: 'color:#c2410c' }, `⚠️ فيه طبيب نسبته ${hc.max_doctor_share}% وده أعلى من النسبة المكتوبة (${hc.doctor_share_setting}%) — البرنامج بيسعّر على ${share}% عشان السعر يغطي أعلى نسبة.`) : null,
          hc.manual && +hc.salaries > +hc.monthly_overhead ? h('div', { style: 'color:#b91c1c' }, `⚠️ مرتبات الموظفين لوحدها ${money(hc.salaries)} في الشهر، أكبر من المصاريف الثابتة اللي كاتبها (${money(hc.monthly_overhead)}) — زوّد الرقم عشان يشمل المرتبات والإيجار والفواتير.`) : null,
          hc.manual && +hc.salaries > 0 && +hc.salaries <= +hc.monthly_overhead ? h('div', { class: 'muted' }, `اتأكد إن المصاريف الثابتة (${money(hc.monthly_overhead)}) شاملة المرتبات (${money(hc.salaries)} في الشهر) + الإيجار + الكهربا والمياه والنت + التسويق + الصيانة.`) : null) : null,
        f, h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: () => run(async () => {
          const v = formData(f);
          await q(sb.from('clinicos_pricing_settings').update({ monthly_capacity_hours: +v.monthly_capacity_hours, target_margin_percent: +v.target_margin_percent, doctor_share_percent: +v.doctor_share_percent,
            overhead_months: +v.overhead_months, manual_monthly_overhead: v.manual_monthly_overhead === '' ? null : +v.manual_monthly_overhead,
            equipment_investment: +v.equipment_investment || 0, depreciation_years: +v.depreciation_years || 5, auto_reprice: !!v.auto_reprice, auto_consume: !!v.auto_consume }).eq('branch_id', b));
          draw();
        }, 'تم الحفظ') }, 'حفظ وإعادة الحساب')),
      h('div', { class: 'card' },
        h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' }, h('h2', { style: 'margin:0' }, '🏷️ الخدمات وأسعارها'), h('span', { class: 'spacer' }),
          h('button', { class: 'btn primary', onclick: () => sheetWizard() }, '📥 التكلفة من شيت التكاليف'),
          h('button', { class: 'btn', onclick: () => newService() }, '＋ خدمة جديدة')),
        lossN || lowN ? h('div', { class: 'alert', style: 'margin:10px 0;display:flex;gap:6px;flex-wrap:wrap;align-items:center' },
          h('div', { style: 'flex:1 1 260px' }, lossN ? h('div', {}, h('b', { style: 'color:#b91c1c' }, `🔴 ${lossN} خدمة سعرها مش مغطي التكلفة + نصيب الطبيب — يعني بتخسر فيها.`)) : null,
            lowN ? h('div', {}, `🟠 ${lowN} خدمة بتكسب بس أقل من هدفك ${target}%.`) : null),
          lossN ? h('button', { class: 'btn sm' + (svcFlag === 'loss' ? ' primary' : ''), onclick: () => { svcFlag = svcFlag === 'loss' ? '' : 'loss'; drawSvc(); } }, svcFlag === 'loss' ? '✕ اعرض الكل' : 'اعرض الخسرانة') : null,
          lowN ? h('button', { class: 'btn sm' + (svcFlag === 'low' ? ' primary' : ''), onclick: () => { svcFlag = svcFlag === 'low' ? '' : 'low'; drawSvc(); } }, svcFlag === 'low' ? '✕ اعرض الكل' : 'اعرض الأقل من الهدف') : null,
          lossN ? h('button', { class: 'btn sm primary', onclick: () => ask(`تطبّق السعر المقترح على ${lossN} خدمة خسرانة؟ السعر المقترح بيغطي كل التكاليف ونصيب الطبيب وربحك.`, 'أيوه، طبّق').then(() => run(async () => {
            await eachLimit(rows.filter((r) => flagOf(r) === 'loss'), (r) => rpc('clinicos_apply_service_price', { p_branch: b, p_service: r.service_id, p_price: null })); svcFlag = ''; draw();
          }, 'اتطبّق السعر المقترح على الخدمات الخسرانة')) }, 'طبّق المقترح على الخسرانة') : null) : null,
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
        { k: 'cat', t: 'المجموعة (اختياري)', list: groups, value: from ? cat[from.service_id] || '' : (svcGroup && svcGroup !== '__none' ? svcGroup : '') },
        { k: 'price', t: 'السعر (ممكن تسيبه وتطبق المقترح بعدين)', type: 'number', value: 0 },
        { k: 'tpl', t: 'احسب تكلفتها على أساس', type: 'select', full: true, value: from ? 'svc:' + from.service_id : 'auto', options: [
          ['auto', '— البرنامج يختار أقرب خدمة من الشيت —'], ['', 'بدون (هحدد الخامات بنفسي)'],
          ...rows.map((x) => ['svc:' + x.service_id, '📄 خدمة عندي: ' + x.service_name + (x.materials_count ? '' : ' (مالهاش خامات)')]),
          ...TEMPLATES.map((t) => [t.key, '📥 من الشيت: ' + t.name])] },
        { k: 'edit', t: 'افتح الخامات بعد الإضافة عشان أزوّد خامة أو أعدّل', type: 'checkbox', value: true }],
      async (v) => {
        const row = (await q(sb.from('clinicos_services').insert({ clinic_id: c, name: v.name, duration_minutes: +v.minutes || 30, price: +v.price || 0, active: true, category: (v.cat || '').trim() || null }).select()))[0];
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

    async function recipe(r) {
      const sv = (await q(sb.from('clinicos_services').select('lab_cost, implant_cost, waste_cost').eq('id', r.service_id)))[0] || {};
      const mine = mats.filter((m) => m.service_id === r.service_id);
      const byCat = {};
      items.forEach((i) => (byCat[i.category || 'أخرى'] ||= []).push(i));
      formModal('🧪 خامات: ' + r.service_name, [
        { full: true, node: h('p', { class: 'muted', style: 'margin:0' }, 'اكتب كام «استخدام» من كل خامة في الحالة الواحدة (1 = مريض واحد حسب عدد المرضى اللي العبوة بتكفيهم، 0.5 = نص، 3 = تلات مرات). سيبها فاضية لو مش مستخدمة.') },
        { k: 'chair', t: 'وقت الكرسي (دقيقة)', type: 'number', value: r.chair_minutes || r.duration_minutes },
        { k: 'waste', t: 'هالك (جنيه)', type: 'number', step: 'any', value: r.waste_cost || 0 },
        { k: 'lab', t: 'تكلفة المعمل (جنيه)', type: 'number', step: 'any', value: sv.lab_cost ?? r.lab_cost ?? 0 },
        { k: 'implant', t: '🔩 تكلفة الزرعة / المكونات (جنيه) — بتتخصم قبل نسبة الطبيب زي المعمل', type: 'number', step: 'any', min: 0, value: sv.implant_cost || 0 },
        { k: 'basis', t: 'محسوبة على أساس', value: r.cost_basis || '' },
        ...Object.entries(byCat).flatMap(([cat, list]) => [{ full: true, node: h('h4', { style: 'margin:8px 0 0' }, cat) },
          ...list.map((i) => ({ k: 'i_' + i.id, t: `${i.name} — ${money(useCost(i))} للاستخدام`, type: 'number', step: 'any', value: mine.find((m) => m.item_id === i.id)?.quantity ?? '' }))])],
      async (v) => {
        const lines = items.filter((i) => v['i_' + i.id] !== '' && +v['i_' + i.id] > 0).map((i) => ({ item_id: i.id, quantity: +v['i_' + i.id] }));
        await rpc('clinicos_set_service_recipe', { p_service: r.service_id, p_lines: lines, p_waste: +v.waste || 0, p_lab: +v.lab || 0, p_chair_minutes: +v.chair || null, p_basis: v.basis || null });
        if (+v.implant !== +(sv.implant_cost || 0)) await rpc('clinicos_set_service_implant_cost', { p_service: r.service_id, p_cost: +v.implant || 0 });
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
