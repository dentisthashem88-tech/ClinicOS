/* One clear place for how every employee and doctor is paid: salary, commission percentage or fixed amount,
   and what each one is due this month. Saving updates the employee file and the commission rule together,
   so payroll, doctor files and commissions all use the same numbers. */
import { state, h, rpc, run, toast, table, formModal, money, badge, today } from '../core.js?v=5e1c298-2612281535';

const PT = { salary: 'مرتب', commission: 'نسبة / عمولة', both: 'مرتب + نسبة' };
const MODEL = { percent: 'نسبة من قيمة الخدمة', fixed: 'مبلغ ثابت لكل خدمة', mixed: 'نسبة + مبلغ ثابت' };
const monthName = (m) => new Date(m + '-01T12:00:00').toLocaleDateString('ar-EG', { month: 'long', year: 'numeric' });

export async function payTab(c, b) {
  const owner = state.clinic.role === 'owner';
  let month = today().slice(0, 7);
  const wrap = h('div', {}), box = h('div', {});
  const draw = async () => {
    const rows = await rpc('clinicos_pay_overview', { p_clinic: c, p_branch: b, p_month: month + '-01' });
    const totalOf = (r) => (r.pay_type !== 'commission' ? +r.base_salary : 0) + +r.commission + +r.overtime + +r.bonuses - +r.att_deductions - +r.slip_deductions;
    const sum = (f) => rows.reduce((s, r) => s + f(r), 0);
    const ruleText = (r) => {
      if (r.pay_type === 'salary') return '—';
      if (!r.model) return h('span', { style: 'color:#b91c1c' }, 'مفيش نسبة متحددة');
      const t = r.model === 'percent' ? r.percentage + '%' : r.model === 'fixed' ? money(r.fixed_amount) + ' للخدمة' : r.percentage + '% + ' + money(r.fixed_amount);
      return h('div', {}, h('b', {}, t), r.deduct_lab ? h('div', { class: 'muted', style: 'font-size:11px' }, 'بعد خصم المعمل والزرعة') : null);
    };
    const edit = (r) => {
      const fields = [
        { k: 'pt', t: 'نظام الحساب', type: 'select', full: true, value: r.pay_type, options: Object.entries(PT).filter(([k]) => r.employee_id || k === 'commission') },
        { k: 'sal', t: 'المرتب الشهري (للمرتب أو مرتب + نسبة)', type: 'number', step: 'any', min: 0, value: +r.base_salary || '' },
        ...(owner ? [
          { k: 'model', t: 'طريقة النسبة (للنسبة أو مرتب + نسبة)', type: 'select', value: r.model || 'percent', options: Object.entries(MODEL) },
          { k: 'pct', t: 'النسبة % من قيمة الخدمة', type: 'number', step: 'any', min: 0, max: 100, value: r.percentage ?? '' },
          { k: 'fixed', t: 'مبلغ ثابت لكل خدمة', type: 'number', step: 'any', min: 0, value: r.fixed_amount ?? '' },
          { k: 'lab', t: '🦷 احسب النسبة بعد خصم تكلفة المعمل والزرعة', type: 'checkbox', full: true, value: r.model ? !!r.deduct_lab : true }] : []),
      ];
      formModal('💼 حساب ' + r.name, fields, async (v) => {
        if (!owner && v.pt !== 'salary') throw new Error('النسب والعمولات المالك بس اللي يحددها');
        await rpc('clinicos_set_pay', { p_clinic: c, p_branch: b, p_employee: r.employee_id || null, p_user: r.user_id || null, p_pay_type: v.pt,
          p_salary: +v.sal || 0, p_model: v.model || 'percent', p_percentage: +v.pct || 0, p_fixed: +v.fixed || 0, p_deduct_lab: !!v.lab });
        toast('اتحفظ — المرتبات والنسب وملف الطبيب كلهم هيمشوا على الحساب ده'); draw();
      }, 'حفظ');
    };
    const bad = rows.filter((r) => r.mismatch);
    box.replaceChildren(
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-bottom:8px' },
        h('div', { class: 'pstat', style: 'flex:1 1 140px' }, h('div', { class: 'muted' }, 'المرتبات'), h('b', {}, money(sum((r) => r.pay_type !== 'commission' ? +r.base_salary : 0)))),
        h('div', { class: 'pstat', style: 'flex:1 1 140px' }, h('div', { class: 'muted' }, 'النسب من اللي اتحصل'), h('b', { style: 'color:#0f766e' }, money(sum((r) => +r.commission)))),
        h('div', { class: 'pstat', style: 'flex:1 1 140px' }, h('div', { class: 'muted' }, 'إضافي + مكافآت'), h('b', { style: 'color:#15803d' }, money(sum((r) => +r.overtime + +r.bonuses)))),
        h('div', { class: 'pstat', style: 'flex:1 1 140px' }, h('div', { class: 'muted' }, 'خصومات'), h('b', { style: 'color:#b91c1c' }, money(sum((r) => +r.att_deductions + +r.slip_deductions)))),
        h('div', { class: 'pstat', style: 'flex:1 1 140px;background:#e6f6f4' }, h('div', { class: 'muted' }, 'إجمالي المستحق للشهر'), h('b', { style: 'font-size:18px;color:#0f766e' }, money(sum(totalOf))))),
      bad.length ? h('div', { class: 'alert', style: 'margin-bottom:8px' }, h('b', {}, '⚠️ لازم تظبط: '),
        ...bad.map((r) => h('div', {}, h('a', { href: '#', onclick: (e) => { e.preventDefault(); edit(r); } }, r.name), ' — ' + r.mismatch))) : null,
      table([
        { t: 'الاسم', f: (r) => h('div', {}, h('b', {}, r.name), h('div', { class: 'muted', style: 'font-size:12px' }, r.job_title || (r.staff_type === 'doctor' ? 'طبيب' : ''))) },
        { t: 'النظام', f: (r) => badge(PT[r.pay_type] || r.pay_type, r.mismatch ? 'warn' : r.pay_type === 'salary' ? '' : 'info') },
        { t: 'المرتب', f: (r) => r.pay_type === 'commission' ? '—' : money(r.base_salary) },
        { t: 'النسبة', f: ruleText },
        { t: 'نسب الشهر', f: (r) => r.pay_type === 'salary' ? '—' : h('div', {}, h('b', { style: 'color:#0f766e' }, money(r.commission)),
          +r.commission_pending ? h('div', { class: 'muted', style: 'font-size:11px' }, '+ ' + money(r.commission_pending) + ' لما المرضى يدفعوا') : null,
          r.cases ? h('div', { class: 'muted', style: 'font-size:11px' }, r.cases + ' مريض') : null) },
        { t: 'إضافي / مكافآت', f: (r) => +r.overtime + +r.bonuses ? h('span', { style: 'color:#15803d' }, money(+r.overtime + +r.bonuses)) : '—' },
        { t: 'خصومات', f: (r) => +r.att_deductions + +r.slip_deductions ? h('span', { style: 'color:#b91c1c' }, money(+r.att_deductions + +r.slip_deductions)) : '—' },
        { t: 'المستحق', f: (r) => h('b', {}, money(totalOf(r))) },
        { t: '', f: (r) => h('button', { class: 'btn sm', onclick: () => edit(r) }, 'تعديل') }], rows, 'مفيش موظفين'),
      h('p', { class: 'muted', style: 'font-size:12px' },
        'المستحق = المرتب + النسب من الفلوس اللي اتحصلت فعلاً + الإضافي والمكافآت − الخصومات اللي اتأكدت. ',
        'أي تعديل هنا بيسري على كشف المرتبات وعلى حساب نسبة الطبيب في الفواتير وعلى «ملفات الأطباء». ',
        owner ? '' : 'النسب والعمولات المالك بس اللي يقدر يغيرها.'));
  };
  const mI = h('input', { type: 'month', value: month, max: today().slice(0, 7), style: 'width:auto', onchange: (e) => { if (e.target.value) { month = e.target.value; title.textContent = '💼 المرتبات والنسب — ' + monthName(month); draw(); } } });
  const title = h('h3', { style: 'margin:0' }, '💼 المرتبات والنسب — ' + monthName(month));
  wrap.append(h('div', { class: 'card' }, h('div', { class: 'row', style: 'margin-bottom:8px;flex-wrap:wrap' }, title, h('span', { class: 'spacer' }), mI), box));
  await draw();
  return wrap;
}
