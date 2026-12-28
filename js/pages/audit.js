import { state, h, rpc, table, dt, members, ROLE_AR } from '../core.js?v=5e1c298-2612281535';

const ACT = {
  'patient.created': 'إضافة مريض', 'patient.updated': 'تعديل مريض', 'patient.medical_profile_saved': 'تعديل التاريخ المرضي', 'dental_chart.recorded': 'تسجيل في رسم الأسنان',
  'treatment_plan.created': 'إنشاء خطة علاج', 'treatment_plan.status': 'تغيير حالة خطة', 'treatment_plan.item_done': 'تنفيذ بند علاج', 'treatment_plan.item_cancelled': 'إلغاء بند علاج',
  'appointment.booked': 'حجز موعد', 'appointment.cancelled': 'إلغاء موعد', 'claim.created': 'إنشاء مطالبة', 'claim.status': 'تحديث مطالبة',
  'expense.recorded': 'تسجيل مصروف', 'inventory.shortage': '⚠️ خامات ناقصة في المخزن عند إصدار فاتورة', 'invoice.void': '🚫 إلغاء فاتورة', 'payroll.refreshed': '🔄 تحديث كشف المرتبات', 'record_payroll_paid': '💸 تسجيل صرف المرتبات', 'pay.set': '💼 تعديل مرتب / نسبة', 'visit.item_edited': '✏️ تعديل بند على فاتورة المريض', 'visit.custom_added': '➕ بند بسعر على فاتورة المريض', 'offer.created': '🎁 عرض جديد', 'offer.updated': '🎁 تعديل عرض', 'appointment.offer': '🎁 تسجيل عرض على موعد', 'perio.created': '🩸 فحص لثة', 'perio.updated': '🩸 تعديل فحص لثة', 'settings.max_discount': '🏷️ تغيير أقصى خصم', 'cash.reopened': 'إعادة فتح يوم الخزنة', 'supplier.paid': 'سداد لمورد', 'earning.adjustment_settled': 'تسوية خصم طبيب', 'expense.voided': 'إلغاء مصروف', 'purchase_order.created': 'أمر شراء', 'purchase_order.status': 'تحديث أمر شراء', 'purchase_order.received': 'استلام بضاعة',
  'pricing.applied': 'تعديل سعر', 'attendance.manual': 'تعديل حضور يدوي', 'leave.decided': 'قرار إجازة', 'permission.set': 'تعديل صلاحية', 'membership.role_changed': 'تغيير دور',
  'settings.updated': 'تعديل الإعدادات', 'settings.whatsapp_token_set': 'ربط واتساب',
};

export async function auditPage() {
  const c = state.clinic.clinic_id;
  const mem = await members();
  let days = 7, actor = '';
  const body = h('div', {});
  const load = async () => {
    const rows = await rpc('clinicos_audit_log', { p_clinic: c, p_from: new Date(Date.now() - days * 86400000).toISOString(), p_to: new Date().toISOString(), p_actor: actor || null, p_entity: null, p_limit: 500 });
    body.replaceChildren(table([{ t: 'الوقت', f: (r) => dt(r.created_at) }, { t: 'المستخدم', f: (r) => r.actor_email || '—' }, { t: 'الإجراء', f: (r) => ACT[r.action] || r.action },
      { t: 'التفاصيل', f: (r) => r.details ? h('code', { style: 'font-size:12px' }, JSON.stringify(r.details)) : '' }, { t: 'السبب', f: (r) => r.reason || '' }], rows, 'لا توجد عمليات في هذه الفترة'));
  };
  const dSel = h('select', { style: 'width:auto', onchange: (e) => { days = +e.target.value; load(); } }, [[1, 'اليوم'], [7, 'آخر أسبوع'], [30, 'آخر شهر'], [90, 'آخر 3 شهور']].map(([v, l]) => h('option', { value: v, selected: v === days }, l)));
  const aSel = h('select', { style: 'width:auto', onchange: (e) => { actor = e.target.value; load(); } }, h('option', { value: '' }, 'كل المستخدمين'), mem.map((m) => h('option', { value: m.user_id }, m.email + ' (' + (ROLE_AR[m.role] || m.role) + ')')));
  await load();
  return h('div', { class: 'card' }, h('div', { class: 'row' }, dSel, aSel, h('span', { class: 'muted' }, 'السجل لا يمكن تعديله أو حذفه')), h('div', { style: 'margin-top:12px' }, body));
}
