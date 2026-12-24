import { sb, state, can, h, q, rpc, run, toast, table, formModal, confirmReason, money, d, statusBadge, badge, services, today } from '../core.js?v=946a788-2612241126';
import { sendEinvoice, checkEinvoice, etaBadge, etaErrors, markNotReceived } from '../eta.js?v=946a788-2612241126';

const KIND = { syndicate: 'نقابة', insurance: 'شركة تأمين', company: 'شركة', government: 'جهة حكومية', other: 'أخرى' };

export async function insurancePage() {
  const c = state.clinic.clinic_id;
  let tab = can('insurance.manage') ? 'payers' : 'claims';
  const body = h('div', {}); const bar = h('div', { class: 'tabs' });
  const tabs = [['payers', 'الجهات والتعاقدات', can('insurance.manage')], ['claims', 'المطالبات', can('claims.manage')], ['aging', 'أعمار الديون', can('claims.manage') || can('reports.financial')]].filter((t) => t[2]);
  const draw = async () => {
    bar.replaceChildren(...tabs.map(([k, t]) => h('button', { class: k === tab ? 'active' : '', onclick: () => { tab = k; draw(); } }, t)));
    body.replaceChildren(await ({ payers, claims, aging })[tab]());
  };

  async function payers() {
    const [ps, cts] = await Promise.all([q(sb.from('clinicos_payers').select('*').eq('clinic_id', c).order('name')), q(sb.from('clinicos_payer_contracts').select('*').eq('clinic_id', c))]);
    const wrap = h('div', {}, h('button', { class: 'btn primary', onclick: () => formModal('جهة جديدة', [
      { k: 'name', t: 'الاسم', req: true, full: true, ph: 'مثال: نقابة المهندسين' }, { k: 'kind', t: 'النوع', type: 'select', options: Object.entries(KIND) },
      { k: 'terms', t: 'مدة السداد (يوم)', type: 'number', value: 30 }, { k: 'contact', t: 'مسؤول التواصل' }, { k: 'phone', t: 'التليفون' }, { k: 'email', t: 'البريد', type: 'email' }],
      async (v) => { await q(sb.from('clinicos_payers').insert({ clinic_id: c, name: v.name, kind: v.kind, payment_terms_days: +v.terms || 30, contact_person: v.contact || null, phone: v.phone || null, email: v.email || null })); draw(); }) }, '＋ جهة جديدة'));
    if (!ps.length) wrap.append(h('div', { class: 'empty' }, 'أضف النقابات وشركات التأمين المتعاقد معها'));
    for (const p of ps) {
      const mine = cts.filter((x) => x.payer_id === p.id);
      wrap.append(h('div', { class: 'card', style: 'margin-top:12px' },
        h('div', { class: 'row' }, h('b', {}, p.name), badge(KIND[p.kind]), h('span', { class: 'muted' }, `سداد خلال ${p.payment_terms_days} يوم`), p.phone ? h('span', { class: 'muted' }, '☎ ' + p.phone) : null,
          p.tax_rin ? badge('🧾 ' + p.tax_rin, 'info') : null, h('span', { class: 'spacer' }),
          h('button', { class: 'btn sm', onclick: () => formModal('🧾 بيانات الضرائب — ' + p.name, [
            { full: true, node: h('p', { class: 'muted', style: 'margin:0;font-size:12px' }, 'مطلوبة عشان الفاتورة الإلكترونية تتبعت باسم الجهة (من البطاقة الضريبية بتاعتها).') },
            { k: 'rin', t: 'الرقم الضريبي (9 أرقام)', value: p.tax_rin || '' }, { k: 'gov', t: 'المحافظة', value: p.governate || '' },
            { k: 'city', t: 'المدينة / الحي', value: p.region_city || '' }, { k: 'street', t: 'الشارع', value: p.street || '' }, { k: 'bld', t: 'رقم العقار', value: p.building_number || '' }],
          async (v) => {
            if (v.rin && !/^\d{9}$/.test(v.rin.trim())) throw new Error('الرقم الضريبي لازم يكون 9 أرقام');
            await q(sb.from('clinicos_payers').update({ tax_rin: v.rin.trim() || null, governate: v.gov.trim() || null, region_city: v.city.trim() || null, street: v.street.trim() || null, building_number: v.bld.trim() || null }).eq('id', p.id));
            toast('اتحفظ'); draw();
          }) }, '🧾 بيانات الضرائب'),
          h('button', { class: 'btn sm', onclick: () => formModal('تعاقد جديد مع ' + p.name, [
            { k: 'ref', t: 'رقم/مرجع العقد' }, { k: 'cov', t: 'نسبة التغطية الافتراضية %', type: 'number', value: 100, min: 0 },
            { k: 'disc', t: 'خصم على الأسعار %', type: 'number', value: 0, min: 0 }, { k: 'limit', t: 'حد سنوي لكل مريض (اختياري)', type: 'number' },
            { k: 'from', t: 'يبدأ من', type: 'date', req: true, value: today() }, { k: 'to', t: 'ينتهي في', type: 'date' },
            { k: 'method', t: 'طريقة الحساب (إزاي بنحاسب التعاقد ده)', type: 'textarea', full: true, ph: 'مثال: 80% على النقابة و20% على المريض، المطالبة آخر كل شهر بكشف مجمّع، السداد خلال 45 يوم' },
            { k: 'pre', t: 'محتاج موافقة مسبقة قبل الخدمة', type: 'checkbox' },
            { k: 'notes', t: 'ملاحظات', type: 'textarea', full: true }],
            async (v) => { await q(sb.from('clinicos_payer_contracts').insert({ clinic_id: c, payer_id: p.id, reference: v.ref || null, default_coverage_percent: +v.cov, discount_percent: +v.disc || 0,
              annual_limit_per_patient: v.limit ? +v.limit : null, starts_on: v.from, ends_on: v.to || null, notes: v.notes || null, accounting_method: v.method || null, requires_preauth: !!v.pre })); toast('تم — ضيف الأوراق المطلوبة من زرار «📋 الأوراق»'); draw(); }) }, '＋ تعاقد')),
        table([{ t: 'المرجع', f: (r) => r.reference || '—' }, { t: 'التغطية', f: (r) => r.default_coverage_percent + '%' }, { t: 'الخصم', f: (r) => r.discount_percent + '%' },
          { t: 'الحد السنوي', f: (r) => money(r.annual_limit_per_patient) }, { t: 'المدة', f: (r) => d(r.starts_on) + ' ← ' + (r.ends_on ? d(r.ends_on) : 'مفتوح') }, { t: 'الحالة', f: (r) => statusBadge(r.status) },
          { t: 'طريقة الحساب', f: (r) => h('span', { style: 'font-size:12px;white-space:pre-wrap' }, r.accounting_method || '—', r.requires_preauth ? h('div', {}, badge('موافقة مسبقة', 'warn')) : '') },
          { t: '', f: (r) => h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' }, h('button', { class: 'btn sm', onclick: () => contractServices(r) }, 'تغطية الخدمات'),
            h('button', { class: 'btn sm', onclick: () => contractDocs(r) }, '📋 الأوراق'),
            h('button', { class: 'btn sm', onclick: () => editContract(r) }, 'تعديل'),
            h('button', { class: 'btn sm', onclick: () => run(async () => { await q(sb.from('clinicos_payer_contracts').update({ status: r.status === 'active' ? 'suspended' : 'active' }).eq('id', r.id)); draw(); }) }, r.status === 'active' ? 'إيقاف' : 'تفعيل')) }],
          mine, 'لا توجد تعاقدات')));
    }
    return wrap;
  }
  function editContract(r) {
    formModal('تعديل التعاقد', [
      { k: 'ref', t: 'رقم/مرجع العقد', value: r.reference || '' }, { k: 'cov', t: 'نسبة التغطية %', type: 'number', value: r.default_coverage_percent, min: 0 },
      { k: 'disc', t: 'خصم على الأسعار %', type: 'number', value: r.discount_percent, min: 0 }, { k: 'limit', t: 'حد سنوي لكل مريض', type: 'number', value: r.annual_limit_per_patient ?? '' },
      { k: 'to', t: 'ينتهي في', type: 'date', value: r.ends_on || '' },
      { k: 'method', t: 'طريقة الحساب', type: 'textarea', full: true, value: r.accounting_method || '' },
      { k: 'pre', t: 'محتاج موافقة مسبقة قبل الخدمة', type: 'checkbox', value: r.requires_preauth },
      { k: 'notes', t: 'ملاحظات', type: 'textarea', full: true, value: r.notes || '' }],
      async (v) => { await q(sb.from('clinicos_payer_contracts').update({ reference: v.ref || null, default_coverage_percent: +v.cov, discount_percent: +v.disc || 0, annual_limit_per_patient: v.limit === '' ? null : +v.limit,
        ends_on: v.to || null, accounting_method: v.method || null, requires_preauth: !!v.pre, notes: v.notes || null }).eq('id', r.id)); toast('تم الحفظ'); draw(); });
  }
  async function contractDocs(ct) {
    const list = h('div', {});
    const load = async () => {
      const rows = await q(sb.from('clinicos_contract_documents').select('*').eq('contract_id', ct.id).order('sort'));
      list.replaceChildren(table([{ t: 'الورقة', k: 'name' }, { t: 'مطلوبة؟', f: (d) => h('input', { type: 'checkbox', style: 'width:auto', checked: d.required,
          onchange: (e) => run(async () => { await q(sb.from('clinicos_contract_documents').update({ required: e.target.checked }).eq('id', d.id)); }) }) },
        { t: '', f: (d) => h('button', { class: 'btn sm danger', onclick: () => run(async () => { await q(sb.from('clinicos_contract_documents').delete().eq('id', d.id)); load(); }) }, '✕') }],
        rows, 'لسه مفيش أوراق — ضيف اللي التعاقد بيطلبه'));
    };
    const name = h('input', { placeholder: 'مثال: صورة الكارنيه / خطاب التحويل / روشتة الطبيب', style: 'flex:1' });
    const add = () => run(async () => { if (!name.value.trim()) return; const n = (await q(sb.from('clinicos_contract_documents').select('id').eq('contract_id', ct.id))).length;
      await q(sb.from('clinicos_contract_documents').insert({ clinic_id: c, contract_id: ct.id, name: name.value.trim(), required: true, sort: n + 1 })); name.value = ''; load(); });
    await load();
    formModal('📋 الأوراق المطلوبة — ' + (ct.reference || 'التعاقد'), [{ full: true, node: h('div', {},
      h('div', { class: 'row', style: 'gap:6px' }, name, h('button', { class: 'btn primary', type: 'button', onclick: add }, '＋ إضافة')), h('div', { style: 'margin-top:8px' }, list),
      h('p', { class: 'muted', style: 'font-size:12px' }, 'الأوراق «المطلوبة» بتظهر كقائمة علامات في فاتورة مريض التعاقد، ومينفعش تتعمل مطالبة غير لما تتعلّم كلها.')) }], async () => {}, 'تم');
  }
  async function contractServices(ct) {
    const [svc, rows] = await Promise.all([services(), q(sb.from('clinicos_payer_contract_services').select('*').eq('contract_id', ct.id))]);
    const map = Object.fromEntries(rows.map((r) => [r.service_id, r]));
    formModal('تغطية الخدمات — اتركها فارغة لتطبيق النسبة الافتراضية (' + ct.default_coverage_percent + '%)',
      svc.filter((s) => s.active).flatMap((s) => [
        { k: 'p_' + s.id, t: s.name + ' — نسبة %', type: 'number', value: map[s.id]?.coverage_percent ?? '' },
        { k: 'x_' + s.id, t: 'غير مغطاة', type: 'checkbox', value: map[s.id]?.excluded }]),
      async (v) => {
        for (const s of svc.filter((x) => x.active)) {
          const pct = v['p_' + s.id], ex = v['x_' + s.id];
          if (pct === '' && !ex && !map[s.id]) continue;
          await q(sb.from('clinicos_payer_contract_services').upsert({ contract_id: ct.id, clinic_id: c, service_id: s.id, coverage_percent: pct === '' ? null : +pct, excluded: !!ex }));
        }
        toast('تم الحفظ');
      });
  }
  async function claims() {
    const [rows, eis, etaOn] = await Promise.all([
      q(sb.from('clinicos_claims').select('*, clinicos_payers(name), patients(full_name), clinicos_invoices(number)').eq('clinic_id', c).order('created_at', { ascending: false }).limit(300)),
      q(sb.from('clinicos_einvoices').select('id,claim_id,internal_id,status,errors,eta_uuid,eta_long_id,env').eq('clinic_id', c)).catch(() => []),
      q(sb.from('clinicos_eta_settings').select('enabled').eq('clinic_id', c)).then((r) => !!r[0]?.enabled).catch(() => false)]);
    const eiOf = (r) => eis.find((x) => x.claim_id === r.id);
    const eCol = (r) => {
      const ei = eiOf(r);
      if (!etaOn && !ei) return '';
      const can2 = !['draft', 'cancelled', 'rejected'].includes(r.status);
      return h('div', { style: 'display:flex;flex-direction:column;gap:4px;align-items:flex-start' },
        ei ? etaBadge(ei.status) : null,
        ei?.errors && ['invalid', 'rejected'].includes(ei.status) ? h('div', { class: 'muted', style: 'font-size:11px;max-width:220px' }, etaErrors(ei.errors)) : null,
        etaOn && can2 && (!ei || ['prepared', 'rejected', 'invalid'].includes(ei.status)) ? h('button', { class: 'btn sm primary', onclick: () => sendEinvoice(r, draw) }, ei ? '🔁 إرسال تاني' : '🧾 إرسال إلكتروني') : null,
        ei && ei.eta_uuid ? h('button', { class: 'btn sm', onclick: () => checkEinvoice(ei, draw) }, '🔄 تحديث الحالة') : null,
        ei && ei.status === 'submitting' && !ei.eta_uuid && can('settings.manage') ? h('button', { class: 'btn sm', onclick: () => markNotReceived(ei, draw) }, 'مستلمتهاش') : null);
    };
    const act = (r) => {
      const b = [];
      if (r.status === 'draft') b.push(['submitted', 'تقديم'], ['cancelled', 'إلغاء']);
      if (r.status === 'submitted') b.push(['approved', 'اعتماد'], ['partially_approved', 'اعتماد جزئي'], ['rejected', 'رفض']);
      if (['approved', 'partially_approved'].includes(r.status)) b.push(['paid', 'تسجيل السداد']);
      if (r.status === 'rejected') b.push(['draft', 'إعادة كمسودة']);
      return h('div', { class: 'row' }, b.map(([s, l]) => h('button', { class: 'btn sm', onclick: () => update(r, s) }, l)));
    };
    const update = (r, s) => {
      const fields = s === 'approved' || s === 'partially_approved' ? [{ k: 'approved', t: 'المبلغ المعتمد', type: 'number', req: true, step: '0.01', value: r.claimed_amount }]
        : s === 'paid' ? [{ k: 'paid', t: 'المبلغ المسدد', type: 'number', req: true, step: '0.01', value: r.approved_amount ?? r.claimed_amount }, { k: 'ref', t: 'رقم الشيك/التحويل', req: true }]
        : s === 'rejected' ? [{ k: 'reason', t: 'سبب الرفض', type: 'textarea', req: true, full: true }] : [];
      const go = async (v = {}) => { await rpc('clinicos_update_claim', { p_claim: r.id, p_status: s, p_approved: v.approved ? +v.approved : null, p_paid: v.paid ? +v.paid : null, p_reference: v.ref || null, p_reason: v.reason || null }); toast('تم التحديث'); draw(); };
      fields.length ? formModal('تحديث المطالبة #' + r.claim_number, fields, go) : run(go);
    };
    return table([{ t: '#', k: 'claim_number' }, { t: 'الجهة', f: (r) => r.clinicos_payers?.name }, { t: 'المريض', f: (r) => h('a', { href: '#/patient/' + r.patient_id }, r.patients?.full_name) },
      { t: 'الفاتورة', f: (r) => h('a', { href: '#/invoice/' + r.invoice_id }, r.clinicos_invoices?.number) }, { t: 'المطلوب', f: (r) => money(r.claimed_amount) },
      { t: 'المعتمد', f: (r) => money(r.approved_amount) }, { t: 'المسدد', f: (r) => money(r.paid_amount) }, { t: 'الحالة', f: (r) => statusBadge(r.status) },
      { t: 'تاريخ التقديم', f: (r) => d(r.submitted_at) }, { t: 'فاتورة إلكترونية', f: eCol }, { t: '', f: act }], rows, 'لا توجد مطالبات — أنشئها من صفحة الفاتورة');
  }
  async function aging() {
    const rows = await q(sb.from('clinicos_claims_aging').select('*').eq('clinic_id', c));
    return table([{ t: 'الجهة', k: 'payer_name' }, { t: 'عدد المطالبات', k: 'open_claims' }, { t: 'إجمالي المستحق', f: (r) => money(r.outstanding) },
      { t: '0-30 يوم', f: (r) => money(r.d0_30) }, { t: '31-60', f: (r) => money(r.d31_60) }, { t: '61-90', f: (r) => money(r.d61_90) }, { t: 'أكثر من 90', f: (r) => h('b', { style: 'color:#c2410c' }, money(r.d90_plus)) }], rows, 'لا توجد مستحقات مفتوحة');
  }
  await draw();
  return h('div', { class: 'card' }, bar, body);
}
