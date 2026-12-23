import { linkServicesModal } from './itemlinks.js?v=8defb3c-2612240121';
import { sb, state, can, h, q, rpc, run, toast, table, formModal, confirmReason, money, d, statusBadge, badge, errText } from '../core.js?v=8defb3c-2612240121';

export async function inventoryPage() {
  const c = state.clinic.clinic_id, b = state.branch.id;
  const tabs = [['stock', 'رصيد المخزن', can('inventory.read')], ['month', '📊 حركة الشهر والمصروفات', can('inventory.read')], ['items', 'الأصناف وأسعارها', can('inventory.read')], ['po', 'أوامر الشراء', can('purchasing.manage')], ['sup', 'الموردين', can('purchasing.manage') || can('expenses.write')]].filter((t) => t[2]);
  let tab = tabs[0][0];
  const bar = h('div', { class: 'tabs' }), body = h('div', {});
  const draw = async () => {
    bar.replaceChildren(...tabs.map(([k, t]) => h('button', { class: k === tab ? 'active' : '', onclick: () => { tab = k; draw(); } }, t)));
    try { body.replaceChildren(await ({ stock, month, items, po, sup })[tab]()); } catch (e) { body.replaceChildren(h('div', { class: 'empty' }, errText(e))); }
  };
  const LOC = { store: '🏬 المخزن', clinic: '🦷 العيادة' };
  const PAYM = [['cash', '💵 كاش من الخزنة'], ['bank_transfer', '🏦 تحويل بنكي'], ['card', '💳 كارت'], ['wallet', '📱 محفظة'], ['cheque', '🧾 شيك'], ['credit', '🕒 آجل (على حساب المورد)']];

  const unitCost = (r) => (+r.pack_price || 0);
  async function stockIn(itemsAll, preset) {
    const sups = await q(sb.from('clinicos_suppliers').select('id,name').eq('clinic_id', c).eq('active', true).order('name')).catch(() => []);
    formModal('📥 إضافة للمخزن (شراء / رصيد أول المدة)', [
      { k: 'item', t: 'الصنف', type: 'select', req: true, full: true, value: preset, options: itemsAll.map((i) => [i.id, i.name + ' (' + i.unit + ')']) },
      { k: 'qty', t: 'الكمية (بالعبوة)', type: 'number', req: true, step: 'any', value: 1 },
      { k: 'price', t: 'سعر العبوة', type: 'number', step: 'any', value: itemsAll.find((i) => i.id === preset)?.pack_price ?? '' },
      { k: 'loc', t: 'يتحط فين', type: 'select', options: [['store', '🏬 المخزن (احتياطي)'], ['clinic', '🦷 في العيادة على طول']] },
      { k: 'exp', t: 'تاريخ الانتهاء', type: 'date' }, { k: 'lot', t: 'رقم التشغيلة (اختياري)' },
      { k: 'rec', t: 'سجّلها كمصروف «خامات ومستلزمات» تلقائيًا', type: 'checkbox', value: true },
      { k: 'sup', t: 'المورد', type: 'select', options: [['', '— بدون —'], ...sups.map((x) => [x.id, x.name])] },
      { k: 'pm', t: 'اتدفعت إزاي', type: 'select', value: 'cash', options: PAYM }],
    async (v) => {
      const r = await rpc('clinicos_stock_in', { p_branch: b, p_item: v.item, p_qty: +v.qty, p_unit_price: v.price === '' ? null : +v.price, p_lot: v.lot || null, p_expires: v.exp || null,
        p_record_expense: !!v.rec, p_supplier: v.sup || null, p_location: v.loc, p_note: null, p_payment_method: v.pm || 'cash' });
      toast('اتضاف للمخزن' + (r.expense ? ' واتسجل مصروف ' + money(r.amount) : r.bill ? ' واتسجل ' + money(r.amount) + ' على حساب المورد' : '')); draw();
    }, 'إضافة');
  }
  function move(r, from, to) {
    const T = { 'store>clinic': '📤 صرف للعيادة', 'clinic>store': '↩️ رجوع للمخزن', 'clinic>used': '✔ اتستخدم في العيادة', 'store>waste': '🗑️ تالف / منتهي من المخزن', 'clinic>waste': '🗑️ تالف في العيادة' };
    const max = from === 'store' ? +r.store_qty : +r.clinic_qty;
    formModal(T[from + '>' + to] + ' — ' + r.name, [
      { full: true, node: h('p', { class: 'muted', style: 'margin:0' }, `الموجود في ${LOC[from]}: ${max} ${r.unit}`) },
      { k: 'qty', t: 'الكمية', type: 'number', req: true, step: 'any', value: Math.min(1, max) || '' },
      { k: 'note', t: to === 'waste' ? 'السبب (مطلوب)' : 'ملاحظة (اختياري)', full: true, req: to === 'waste' }],
    async (v) => {
      const res = await rpc('clinicos_move_stock', { p_branch: b, p_item: r.item_id, p_qty: +v.qty, p_from: from, p_to: to, p_note: v.note || null });
      toast('تم — قيمة الحركة ' + money(res.value)); draw();
    }, 'تسجيل');
  }
  async function stock() {
    const [rows, itemsAll] = await Promise.all([q(sb.from('clinicos_stock_levels').select('*').eq('branch_id', b).order('name')),
      q(sb.from('clinicos_inventory_items').select('id,name,unit,pack_price').eq('clinic_id', c).eq('active', true).order('name'))]);
    const w = can('inventory.write');
    const tot = (k) => rows.reduce((s, r) => s + (+r[k] || 0), 0);
    return h('div', {},
      w ? h('div', { class: 'row', style: 'gap:6px;margin-bottom:10px;flex-wrap:wrap' },
        h('button', { class: 'btn primary', onclick: () => itemsAll.length ? stockIn(itemsAll) : toast('ضيف الأصناف الأول من تبويب «الأصناف»', true) }, '📥 إضافة للمخزن / شراء')) : null,
      h('div', { class: 'grid g3', style: 'margin-bottom:10px' }, ...[['قيمة الموجود كله', money(tot('stock_value'))], ['أصناف قاربت تخلص', rows.filter((r) => r.is_low).length], ['أصناف في المخزن', rows.length]]
        .map(([l, v]) => h('div', { class: 'card stat' }, h('div', { class: 'v' }, v), h('div', { class: 'l' }, l)))),
      h('p', { class: 'muted', style: 'font-size:13px' }, '«المخزن» = الاحتياطي. «العيادة» = اللي اتصرف واستُخدم في العيادة. الصرف بيطلّع الأقدم انتهاءً الأول.'),
      table([{ t: 'الصنف', f: (r) => h('div', {}, h('b', {}, r.name), h('div', { class: 'muted', style: 'font-size:12px' }, r.unit + (r.pack_price ? ' — ' + money(r.pack_price) : ''))) },
        { t: '🏬 المخزن', f: (r) => h('b', {}, +r.store_qty) }, { t: '🦷 العيادة', f: (r) => +r.clinic_qty },
        { t: 'القيمة', f: (r) => money(r.stock_value) },
        { t: 'أقرب انتهاء', f: (r) => r.nearest_expiry ? d(r.nearest_expiry) : '—' }, { t: '', f: (r) => r.is_low ? badge('قارب يخلص', 'bad') : badge('متوفر', 'ok') },
        { t: '', f: (r) => w ? h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' },
          +r.store_qty > 0 ? h('button', { class: 'btn sm primary', onclick: () => move(r, 'store', 'clinic') }, '📤 صرف للعيادة') : null,
          +r.clinic_qty > 0 ? h('button', { class: 'btn sm', onclick: () => move(r, 'clinic', 'used') }, '✔ اتستخدم') : null,
          +r.clinic_qty > 0 ? h('button', { class: 'btn sm', onclick: () => move(r, 'clinic', 'store') }, '↩️ رجوع') : null,
          h('button', { class: 'btn sm', onclick: () => stockIn(itemsAll, r.item_id) }, '📥'),
          +r.store_qty + +r.clinic_qty > 0 ? h('button', { class: 'btn sm danger', onclick: () => move(r, +r.store_qty > 0 ? 'store' : 'clinic', 'waste') }, '🗑️') : null) : '' }],
        rows, 'المخزن فاضي — ضيف الأصناف ثم «📥 إضافة للمخزن»'));
  }
  async function month() {
    let m = new Date().toISOString().slice(0, 7);
    const box = h('div', {});
    const load = async () => {
      const rows = await rpc('clinicos_inventory_month', { p_branch: b, p_month: m + '-01' });
      const exp = await q(sb.from('clinicos_expenses').select('amount, clinicos_expense_categories!inner(bucket)').eq('branch_id', b).eq('status', 'recorded')
        .eq('clinicos_expense_categories.bucket', 'materials').gte('expense_date', m + '-01').lt('expense_date', nextMonth(m) + '-01')).catch(() => []);
      const s = (k) => rows.reduce((a, r) => a + (+r[k] || 0), 0);
      box.replaceChildren(
        h('div', { class: 'grid g4' }, ...[['مشتريات الخامات (مصروفات)', money(exp.reduce((a, e) => a + +e.amount, 0))], ['قيمة المصروف للعيادة', money(s('issued_value'))],
          ['تالف / منتهي (كمية)', s('waste_qty')], ['قيمة الباقي (احتياطي + عيادة)', money(s('stock_value'))]]
          .map(([l, v]) => h('div', { class: 'card stat' }, h('div', { class: 'v' }, v), h('div', { class: 'l' }, l)))),
        h('p', { class: 'muted', style: 'font-size:13px' }, 'المشتريات بتتسجل في «المصروفات» تحت «خامات ومستلزمات». «المصروف للعيادة» هو التكلفة الفعلية للخامات اللي اتصرفت الشهر ده، والباقي في المخزن احتياطي.'),
        table([{ t: 'الصنف', k: 'name' }, { t: 'اشترينا', f: (r) => +r.bought_qty ? `${+r.bought_qty} (${money(r.bought_value)})` : '—' },
          { t: 'صرفنا للعيادة', f: (r) => +r.issued_qty ? `${+r.issued_qty} (${money(r.issued_value)})` : '—' }, { t: 'اتستخدم', f: (r) => +r.used_qty || '—' },
          { t: 'تالف', f: (r) => +r.waste_qty || '—' }, { t: '🏬 الباقي', f: (r) => +r.store_qty }, { t: '🦷 العيادة', f: (r) => +r.clinic_qty }], rows, 'مفيش حركة'));
    };
    const mi = h('input', { type: 'month', value: m, style: 'width:auto', onchange: (e) => { m = e.target.value; run(load); } });
    await load();
    return h('div', {}, h('div', { class: 'row', style: 'margin-bottom:8px' }, h('b', {}, 'الشهر: '), mi), box);
  }
  const nextMonth = (m) => { const [y, mo] = m.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; };
  async function items() {
    const rows = await q(sb.from('clinicos_inventory_items').select('*').eq('clinic_id', c).order('name'));
    const itemForm = (i = {}) => [
      { k: 'name', t: 'اسم الصنف', req: true, full: true, value: i.name }, { k: 'sku', t: 'الكود', req: true, value: i.sku || 'M-' + (rows.length + 1) },
      { k: 'unit', t: 'الوحدة', req: true, ph: 'علبة / أنبوبة / سرنجة', value: i.unit },
      { k: 'price', t: 'سعر العبوة', type: 'number', step: 'any', value: i.pack_price ?? '' },
      { k: 'uses', t: 'العبوة بتكفي كام مريض/استخدام', type: 'number', step: 'any', value: i.uses_per_pack ?? 1 },
      { k: 'category', t: 'التصنيف', ph: 'حشو / تخدير / تركيبات…', value: i.category }, { k: 'min', t: 'الحد الأدنى للتنبيه', type: 'number', value: i.minimum_qty ?? 1 }];
    const vals = (v) => ({ name: v.name, sku: v.sku, unit: v.unit, category: v.category || null, minimum_qty: +v.min || 0, pack_price: v.price === '' ? null : +v.price, uses_per_pack: +v.uses > 0 ? +v.uses : 1 });
    const w = can('inventory.write');
    const lp = can('pricing.manage');
    return h('div', {}, w ? h('button', { class: 'btn primary', style: 'margin-bottom:10px', onclick: () => formModal('صنف جديد',
      itemForm().concat(lp ? [{ k: 'link', t: 'اربطها بالخدمات اللي بتستخدمها بعد الإضافة', type: 'checkbox', value: true }] : []),
      async (v) => { const row = (await q(sb.from('clinicos_inventory_items').insert({ clinic_id: c, ...vals(v) }).select()))[0]; toast('اتضاف الصنف — ضيف كميته من «📥 إضافة للمخزن»'); draw();
        if (v.link && row) return () => linkServicesModal(row, draw); }) }, '＋ صنف جديد') : null,
      table([{ t: 'الكود', k: 'sku' }, { t: 'الصنف', k: 'name' }, { t: 'التصنيف', f: (r) => r.category || '—' }, { t: 'الوحدة', k: 'unit' },
        { t: 'سعر العبوة', f: (r) => r.pack_price == null ? h('span', { class: 'muted' }, 'مش محدد') : money(r.pack_price) },
        { t: 'تكفي', f: (r) => (+r.uses_per_pack || 1) + ' مريض' }, { t: 'تكلفة المريض', f: (r) => r.pack_price == null ? '—' : money(r.pack_price / (r.uses_per_pack || 1)) },
        { t: 'الحد الأدنى', k: 'minimum_qty' },
        { t: '', f: (r) => h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' },
          w ? h('button', { class: 'btn sm', onclick: () => formModal('تعديل ' + r.name, itemForm(r), async (v) => {
            await q(sb.from('clinicos_inventory_items').update(vals(v)).eq('id', r.id));
            const changed = (v.price === '' ? null : +v.price) !== (r.pack_price == null ? null : +r.pack_price) || (+v.uses > 0 ? +v.uses : 1) !== +(r.uses_per_pack || 1);
            toast(changed ? 'تم الحفظ — تكلفة الخدمات اللي بتستخدمها اتحسبت من جديد (والأسعار اتحدثت لو التحديث التلقائي شغال)' : 'تم الحفظ'); draw(); }) }, 'تعديل') : null,
          lp ? h('button', { class: 'btn sm', onclick: () => linkServicesModal(r, draw) }, '🔗 الخدمات') : null) }],
        rows, 'مفيش أصناف — ضيفها هنا أو من «التسعير ← 📥 التكلفة من شيت التكاليف»'));
  }
  async function sup() {
    const [rows, bals] = await Promise.all([q(sb.from('clinicos_suppliers').select('*').eq('clinic_id', c).order('name')), rpc('clinicos_supplier_balances', { p_branch: b }).catch(() => [])]);
    const owed = bals.reduce((a, x) => a + +x.balance, 0);
    const balCard = bals.length ? h('div', { class: 'card', style: 'margin-bottom:10px' }, h('h3', { style: 'margin-top:0' }, '🧾 حسابات الموردين (فرع ' + state.branch.name + ')' + (owed > 0 ? ' — عليك ' + money(owed) : '')),
      table([{ t: 'المورد', k: 'supplier' }, { t: 'مشتريات آجل', f: (x) => money(x.billed) }, { t: 'اتدفع', f: (x) => money(x.paid) },
        { t: 'الباقي عليك', f: (x) => h('b', { style: +x.balance > 0 ? 'color:#b42318' : '' }, money(x.balance)) },
        { t: '', f: (x) => +x.balance > 0 && (can('purchasing.manage') || can('expenses.write')) ? h('button', { class: 'btn sm primary', onclick: () => formModal('💸 سداد للمورد ' + x.supplier, [
          { k: 'amt', t: 'المبلغ', type: 'number', req: true, step: 'any', value: x.balance },
          { k: 'pm', t: 'طريقة الدفع', type: 'select', value: 'cash', options: PAYM.filter((m) => m[0] !== 'credit') },
          { k: 'ref', t: 'رقم الإيصال / التحويل (اختياري)' }, { k: 'note', t: 'ملاحظة', full: true }],
          async (v) => { await rpc('clinicos_pay_supplier', { p_branch: b, p_supplier: x.supplier_id, p_amount: +v.amt, p_method: v.pm, p_reference: v.ref || null, p_note: v.note || null }); toast('اتسجل السداد كمصروف'); draw(); }, 'سداد') }, '💸 سداد') : '' }], bals)) : null;
    return h('div', {}, balCard, h('button', { class: 'btn primary', style: 'margin-bottom:10px', onclick: () => formModal('مورد جديد', [
      { k: 'name', t: 'الاسم', req: true, full: true }, { k: 'phone', t: 'التليفون' }, { k: 'email', t: 'البريد', type: 'email' }, { k: 'address', t: 'العنوان', full: true }],
      async (v) => { await q(sb.from('clinicos_suppliers').insert({ clinic_id: c, name: v.name, phone: v.phone || null, email: v.email || null, address: v.address || null })); draw(); }) }, '＋ مورد'),
      table([{ t: 'المورد', k: 'name' }, { t: 'التليفون', f: (r) => r.phone || '—' }, { t: 'البريد', f: (r) => r.email || '—' }, { t: 'العنوان', f: (r) => r.address || '—' }], rows, 'لا يوجد موردين'));
  }
  async function po() {
    const [rows, lines, sups, itemsAll] = await Promise.all([
      q(sb.from('clinicos_purchase_orders').select('*, clinicos_suppliers(name)').eq('branch_id', b).order('created_at', { ascending: false })),
      q(sb.from('clinicos_purchase_order_lines').select('*, clinicos_inventory_items(name, unit)').eq('branch_id', b)),
      q(sb.from('clinicos_suppliers').select('id,name').eq('clinic_id', c).eq('active', true)),
      q(sb.from('clinicos_inventory_items').select('id,name,unit').eq('clinic_id', c).eq('active', true).order('name'))]);
    const wrap = h('div', {}, h('button', { class: 'btn primary', onclick: () => {
      if (!sups.length || !itemsAll.length) return toast('أضف موردين وأصناف أولاً', true);
      const linesBox = h('div', { class: 'full' });
      const addLine = () => linesBox.append(h('div', { class: 'row', style: 'margin-bottom:6px' },
        h('select', { 'data-k': 'item', style: 'flex:2' }, itemsAll.map((i) => h('option', { value: i.id }, i.name + ' (' + i.unit + ')'))),
        h('input', { 'data-k': 'quantity', type: 'number', placeholder: 'الكمية', style: 'flex:1', step: 'any' }),
        h('input', { 'data-k': 'unit_cost', type: 'number', placeholder: 'سعر الوحدة', style: 'flex:1', step: 'any' })));
      addLine();
      formModal('أمر شراء جديد', [{ k: 'sup', t: 'المورد', type: 'select', req: true, options: sups.map((s) => [s.id, s.name]) }, { k: 'exp', t: 'متوقع الاستلام', type: 'date' }, { k: 'notes', t: 'ملاحظات', full: true }],
        async (v) => {
          const ls = [...linesBox.children].map((r) => ({ item_id: r.querySelector('[data-k=item]').value, quantity: +r.querySelector('[data-k=quantity]').value, unit_cost: +r.querySelector('[data-k=unit_cost]').value })).filter((l) => l.quantity > 0);
          if (!ls.length) throw new Error('أضف صنفًا واحدًا على الأقل بكمية');
          await rpc('clinicos_create_purchase_order', { p_branch: b, p_supplier: v.sup, p_lines: ls, p_expected: v.exp || null, p_notes: v.notes || null }); toast('تم إنشاء أمر الشراء'); draw();
        });
      const f = document.querySelector('.modal form'); f.append(h('div', { class: 'full muted' }, 'الأصناف:'), linesBox, h('button', { class: 'btn sm full', type: 'button', onclick: addLine }, '＋ صنف آخر'));
    } }, '＋ أمر شراء'));
    for (const p of rows) {
      const ls = lines.filter((l) => l.po_id === p.id);
      const total = ls.reduce((s, l) => s + l.quantity * l.unit_cost, 0);
      wrap.append(h('div', { class: 'card', style: 'margin-top:12px' },
        h('div', { class: 'row' }, h('b', {}, 'أمر شراء #' + p.po_number), h('span', {}, p.clinicos_suppliers?.name), statusBadge(p.status), h('span', { class: 'muted' }, d(p.created_at)), h('span', { class: 'spacer' }), h('b', {}, money(total)),
          p.status === 'draft' ? h('button', { class: 'btn sm primary', onclick: () => run(async () => { await rpc('clinicos_set_purchase_order_status', { p_po: p.id, p_status: 'ordered', p_reason: null }); draw(); }, 'تم اعتماد الطلب') }, 'اعتماد وإرسال') : null,
          ['draft', 'ordered'].includes(p.status) ? h('button', { class: 'btn sm danger', onclick: () => confirmReason('إلغاء أمر الشراء', async (r) => { await rpc('clinicos_set_purchase_order_status', { p_po: p.id, p_status: 'cancelled', p_reason: r }); draw(); }) }, 'إلغاء') : null),
        table([{ t: 'الصنف', f: (l) => l.clinicos_inventory_items?.name }, { t: 'المطلوب', k: 'quantity' }, { t: 'المستلم', k: 'received_qty' }, { t: 'سعر الوحدة', f: (l) => money(l.unit_cost) },
          { t: '', f: (l) => ['ordered', 'partially_received'].includes(p.status) && l.received_qty < l.quantity ? h('button', { class: 'btn sm', onclick: () => formModal('استلام ' + l.clinicos_inventory_items?.name, [
            { k: 'qty', t: 'الكمية المستلمة', type: 'number', req: true, value: l.quantity - l.received_qty, step: 'any' }, { k: 'lot', t: 'رقم التشغيلة', req: true, value: 'PO' + p.po_number },
            { k: 'exp', t: 'تاريخ الانتهاء', type: 'date' }, { k: 'exp_rec', t: 'تسجيلها كمصروف خامات تلقائيًا', type: 'checkbox', value: true },
            { k: 'pm', t: 'اتدفعت إزاي', type: 'select', value: p.supplier_id ? 'credit' : 'cash', options: p.supplier_id ? PAYM : PAYM.filter((x) => x[0] !== 'credit') }],
            async (v) => { await rpc('clinicos_receive_po_line', { p_line: l.id, p_qty: +v.qty, p_lot_code: v.lot, p_expires: v.exp || null, p_record_expense: !!v.exp_rec, p_payment_method: v.pm || 'credit' }); toast('تم الاستلام وإضافته للمخزن'); draw(); }) }, '📥 استلام') : '' }], ls)));
    }
    if (!rows.length) wrap.append(h('div', { class: 'empty' }, 'لا توجد أوامر شراء'));
    return wrap;
  }
  await draw();
  return h('div', { class: 'card' }, bar, body);
}
