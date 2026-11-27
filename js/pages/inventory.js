import { sb, state, can, h, q, rpc, run, toast, table, formModal, confirmReason, money, d, statusBadge, badge, errText } from '../core.js';

export async function inventoryPage() {
  const c = state.clinic.clinic_id, b = state.branch.id;
  const tabs = [['stock', 'رصيد المخزن', can('inventory.read')], ['items', 'الأصناف', can('inventory.read')], ['po', 'أوامر الشراء', can('purchasing.manage')], ['sup', 'الموردين', can('purchasing.manage')]].filter((t) => t[2]);
  let tab = tabs[0][0];
  const bar = h('div', { class: 'tabs' }), body = h('div', {});
  const draw = async () => {
    bar.replaceChildren(...tabs.map(([k, t]) => h('button', { class: k === tab ? 'active' : '', onclick: () => { tab = k; draw(); } }, t)));
    try { body.replaceChildren(await ({ stock, items, po, sup })[tab]()); } catch (e) { body.replaceChildren(h('div', { class: 'empty' }, errText(e))); }
  };
  async function stock() {
    const rows = await q(sb.from('clinicos_stock_levels').select('*').eq('branch_id', b).order('name'));
    const lots = await q(sb.from('clinicos_inventory_lots').select('id,item_id,lot_code,expires_on').eq('branch_id', b));
    const wrap = h('div', {});
    if (can('inventory.write')) wrap.append(h('button', { class: 'btn', style: 'margin-bottom:10px', onclick: async () => {
      const itemsAll = await q(sb.from('clinicos_inventory_items').select('id,name').eq('clinic_id', c).order('name'));
      formModal('حركة مخزن يدوية', [
        { k: 'item', t: 'الصنف', type: 'select', req: true, full: true, options: itemsAll.map((i) => [i.id, i.name]) },
        { k: 'lot', t: 'رقم التشغيلة (Lot)', req: true }, { k: 'exp', t: 'تاريخ الانتهاء', type: 'date' },
        { k: 'reason', t: 'نوع الحركة', type: 'select', options: [['adjustment', 'تسوية جرد'], ['usage', 'صرف/استخدام'], ['return', 'مرتجع'], ['purchase', 'وارد']] },
        { k: 'qty', t: 'الكمية (موجب للإضافة، سالب للخصم)', type: 'number', req: true, step: 'any' }],
        async (v) => {
          let lot = lots.find((l) => l.item_id === v.item && l.lot_code === v.lot);
          if (!lot) lot = (await q(sb.from('clinicos_inventory_lots').insert({ clinic_id: c, branch_id: b, item_id: v.item, lot_code: v.lot, expires_on: v.exp || null }).select()))[0];
          await q(sb.from('clinicos_stock_movements').insert({ clinic_id: c, branch_id: b, lot_id: lot.id, quantity_delta: +v.qty, reason: v.reason }));
          toast('تم تسجيل الحركة'); draw();
        });
    } }, '± حركة مخزن'));
    wrap.append(table([{ t: 'الصنف', k: 'name' }, { t: 'الوحدة', k: 'unit' }, { t: 'الرصيد', f: (r) => h('b', {}, r.on_hand) }, { t: 'الحد الأدنى', k: 'minimum_qty' },
      { t: 'أقرب انتهاء', f: (r) => r.nearest_expiry ? d(r.nearest_expiry) : '—' }, { t: '', f: (r) => r.is_low ? badge('قارب على النفاد', 'bad') : badge('متوفر', 'ok') }], rows, 'لا يوجد رصيد — ابدأ بإضافة أصناف ثم أمر شراء'));
    return wrap;
  }
  async function items() {
    const rows = await q(sb.from('clinicos_inventory_items').select('*').eq('clinic_id', c).order('name'));
    return h('div', {}, can('inventory.write') ? h('button', { class: 'btn primary', style: 'margin-bottom:10px', onclick: () => formModal('صنف جديد', [
      { k: 'name', t: 'اسم الصنف', req: true, full: true }, { k: 'sku', t: 'الكود', req: true }, { k: 'unit', t: 'الوحدة', req: true, ph: 'علبة / أنبوبة / قطعة' },
      { k: 'category', t: 'التصنيف', ph: 'حشو / تخدير / تركيبات…' }, { k: 'min', t: 'الحد الأدنى للتنبيه', type: 'number', value: 1 }],
      async (v) => { await q(sb.from('clinicos_inventory_items').insert({ clinic_id: c, name: v.name, sku: v.sku, unit: v.unit, category: v.category || null, minimum_qty: +v.min || 0 })); draw(); }) }, '＋ صنف جديد') : null,
      table([{ t: 'الكود', k: 'sku' }, { t: 'الصنف', k: 'name' }, { t: 'التصنيف', f: (r) => r.category || '—' }, { t: 'الوحدة', k: 'unit' }, { t: 'الحد الأدنى', k: 'minimum_qty' }], rows, 'لا توجد أصناف'));
  }
  async function sup() {
    const rows = await q(sb.from('clinicos_suppliers').select('*').eq('clinic_id', c).order('name'));
    return h('div', {}, h('button', { class: 'btn primary', style: 'margin-bottom:10px', onclick: () => formModal('مورد جديد', [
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
            { k: 'exp', t: 'تاريخ الانتهاء', type: 'date' }, { k: 'exp_rec', t: 'تسجيلها كمصروف خامات تلقائيًا', type: 'checkbox', value: true }],
            async (v) => { await rpc('clinicos_receive_po_line', { p_line: l.id, p_qty: +v.qty, p_lot_code: v.lot, p_expires: v.exp || null, p_record_expense: !!v.exp_rec }); toast('تم الاستلام وإضافته للمخزن'); draw(); }) }, '📥 استلام') : '' }], ls)));
    }
    if (!rows.length) wrap.append(h('div', { class: 'empty' }, 'لا توجد أوامر شراء'));
    return wrap;
  }
  await draw();
  return h('div', { class: 'card' }, bar, body);
}
