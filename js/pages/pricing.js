import { sb, state, h, q, rpc, run, toast, table, formModal, form, formData, money } from '../core.js';

export async function pricingPage() {
  const c = state.clinic.clinic_id, b = state.branch.id;
  const wrap = h('div', {});
  const draw = async () => {
    const [ps, rows, mats, items] = await Promise.all([
      q(sb.from('clinicos_pricing_settings').select('*').eq('branch_id', b)).then((r) => r[0] || {}),
      rpc('clinicos_service_pricing', { p_branch: b }),
      q(sb.from('clinicos_service_materials').select('*, clinicos_inventory_items(name, unit)').eq('clinic_id', c)),
      q(sb.from('clinicos_inventory_items').select('id,name,unit').eq('clinic_id', c).order('name'))]);
    const f = form([
      { k: 'monthly_capacity_hours', t: 'ساعات العمل المتاحة شهريًا (كل الكراسي)', type: 'number', value: ps.monthly_capacity_hours },
      { k: 'target_margin_percent', t: 'هامش الربح المستهدف %', type: 'number', value: ps.target_margin_percent },
      { k: 'doctor_share_percent', t: 'نسبة الطبيب من السعر %', type: 'number', value: ps.doctor_share_percent },
      { k: 'overhead_months', t: 'متوسط المصاريف لآخر (شهور)', type: 'number', value: ps.overhead_months },
      { k: 'manual_monthly_overhead', t: 'أو اكتب المصاريف الثابتة الشهرية يدويًا', type: 'number', value: ps.manual_monthly_overhead ?? '' },
    ]);
    wrap.replaceChildren(
      h('div', { class: 'card' }, h('h2', {}, 'معادلة التسعير'),
        h('p', { class: 'muted' }, 'السعر المقترح = (تكلفة الخامات + نصيب الخدمة من المصاريف الثابتة حسب مدتها) ÷ (1 − هامش الربح − نسبة الطبيب). المصاريف الثابتة تُحسب تلقائيًا من المصروفات المسجلة (إيجار، مرتبات، مرافق…).'),
        f, h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: () => run(async () => {
          const v = formData(f);
          await q(sb.from('clinicos_pricing_settings').update({ monthly_capacity_hours: +v.monthly_capacity_hours, target_margin_percent: +v.target_margin_percent, doctor_share_percent: +v.doctor_share_percent,
            overhead_months: +v.overhead_months, manual_monthly_overhead: v.manual_monthly_overhead === '' ? null : +v.manual_monthly_overhead }).eq('branch_id', b));
          draw();
        }, 'تم الحفظ') }, 'حفظ وإعادة الحساب')),
      h('div', { class: 'card' }, h('h2', {}, 'الأسعار المقترحة للخدمات'),
        table([{ t: 'الخدمة', k: 'service_name' }, { t: 'المدة', f: (r) => r.duration_minutes + ' د' },
          { t: 'الخامات', f: (r) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); editMaterials(r); } }, money(r.material_cost)) },
          { t: 'مصاريف ثابتة', f: (r) => money(r.overhead_cost) }, { t: 'التكلفة', f: (r) => money(r.total_cost) },
          { t: 'السعر الحالي', f: (r) => money(r.current_price) }, { t: 'الهامش الحالي', f: (r) => r.current_margin_percent == null ? '—' : h('span', { style: r.current_margin_percent < 0 ? 'color:#c2410c;font-weight:700' : '' }, r.current_margin_percent + '%') },
          { t: 'المقترح', f: (r) => h('b', {}, money(r.suggested_price)) },
          { t: '', f: (r) => h('div', { class: 'row' },
            h('button', { class: 'btn sm primary', onclick: () => run(async () => { await rpc('clinicos_apply_service_price', { p_branch: b, p_service: r.service_id, p_price: null }); draw(); }, 'تم تطبيق السعر المقترح') }, 'تطبيق'),
            h('button', { class: 'btn sm', onclick: () => formModal('سعر يدوي — ' + r.service_name, [{ k: 'p', t: 'السعر', type: 'number', req: true, value: r.current_price ?? r.suggested_price }],
              async (v) => { await rpc('clinicos_apply_service_price', { p_branch: b, p_service: r.service_id, p_price: +v.p }); toast('تم الحفظ'); draw(); }) }, 'يدوي')) }],
          rows, 'لا توجد خدمات — أضفها من الإعدادات'),
        h('p', { class: 'muted' }, 'اضغط على تكلفة الخامات لتحديد الخامات المستخدمة في كل خدمة (تُحسب من آخر أسعار الشراء).')));
    function editMaterials(r) {
      const mine = mats.filter((m) => m.service_id === r.service_id);
      formModal('خامات خدمة: ' + r.service_name, items.map((i) => ({ k: i.id, t: i.name + ' (' + i.unit + ') — الكمية لكل خدمة', type: 'number', step: 'any', value: mine.find((m) => m.item_id === i.id)?.quantity ?? '' })),
        async (v) => {
          for (const i of items) {
            const val = v[i.id]; const ex = mine.find((m) => m.item_id === i.id);
            if (val === '' || +val === 0) { if (ex) await q(sb.from('clinicos_service_materials').delete().eq('service_id', r.service_id).eq('item_id', i.id)); }
            else await q(sb.from('clinicos_service_materials').upsert({ service_id: r.service_id, clinic_id: c, item_id: i.id, quantity: +val }));
          }
          toast('تم الحفظ'); draw();
        });
    }
  };
  await draw();
  return wrap;
}
