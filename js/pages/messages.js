import { sb, state, h, q, rpc, run, toast, table, formModal, dt, statusBadge } from '../core.js?v=9219907-2612252111';

const KIND = { reminder: 'تذكير موعد', confirmation: 'تأكيد حجز', cancellation: 'إلغاء موعد', follow_up: 'متابعة', birthday: 'عيد ميلاد', balance_due: 'رصيد مستحق', custom: 'رسالة خاصة' };

export async function messagesPage() {
  const c = state.clinic.clinic_id;
  const wrap = h('div', {});
  const draw = async () => {
    const [settings, tpls, queue] = await Promise.all([q(sb.from('clinicos_clinic_settings').select('*').eq('clinic_id', c)).then((r) => r[0] || {}),
      q(sb.from('clinicos_message_templates').select('*').eq('clinic_id', c).order('kind')),
      q(sb.from('clinicos_message_queue').select('*, patients(full_name)').eq('clinic_id', c).order('scheduled_for', { ascending: false }).limit(200))]);
    const ready = settings.whatsapp_phone_number_id;
    wrap.replaceChildren(
      !ready ? h('div', { class: 'alert' }, '⚠️ واتساب غير مربوط بعد — الرسائل تتجهز وتنتظر في الطابور، وستُرسل تلقائيًا فور ربط رقم WhatsApp Business من صفحة الإعدادات.') : null,
      h('div', { class: 'card' }, h('h2', {}, 'قوالب الرسائل'), h('p', { class: 'muted' }, 'المتغيرات المتاحة: {patient_name} {clinic_name} {date} {time} {doctor_name} {clinic_phone} {amount}'),
        table([{ t: 'النوع', f: (r) => KIND[r.kind] || r.kind }, { t: 'النص', k: 'body' }, { t: 'مفعّل', f: (r) => r.active ? '✔' : '✕' },
          { t: '', f: (r) => h('button', { class: 'btn sm', onclick: () => formModal('تعديل قالب ' + KIND[r.kind], [{ k: 'body', t: 'النص', type: 'textarea', req: true, full: true, value: r.body }, { k: 'active', t: 'مفعّل', type: 'checkbox', value: r.active }],
            async (v) => { await q(sb.from('clinicos_message_templates').update({ body: v.body, active: v.active }).eq('id', r.id)); toast('تم الحفظ'); draw(); }) }, 'تعديل') }], tpls)),
      h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', {}, 'طابور الرسائل'), h('span', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: () => {
          const inp = h('input', { placeholder: 'ابحث عن المريض…' }); const res = h('div', {}); let chosen = null;
          inp.addEventListener('input', async () => { const rows = await rpc('clinicos_search_patients', { p_clinic: c, p_query: inp.value, p_limit: 6 });
            res.replaceChildren(...rows.map((r) => h('div', { style: 'cursor:pointer', onclick: () => { chosen = r; inp.value = r.full_name; res.replaceChildren(); } }, '• ' + r.full_name + ' ' + (r.phone || '')))); });
          formModal('رسالة لمريض', [{ k: 'kind', t: 'النوع', type: 'select', options: [['custom', 'رسالة خاصة'], ['follow_up', 'متابعة'], ['balance_due', 'رصيد مستحق'], ['birthday', 'عيد ميلاد']] },
            { k: 'body', t: 'النص', type: 'textarea', req: true, full: true }], async (v) => {
            if (!chosen) throw new Error('اختر المريض'); await rpc('clinicos_queue_custom_message', { p_patient: chosen.id, p_body: v.body, p_kind: v.kind }); toast('تمت إضافة الرسالة للطابور'); draw();
          });
          document.querySelector('.modal form').prepend(h('label', { class: 'f full' }, 'المريض', inp, res));
        } }, '✉️ رسالة لمريض')),
        table([{ t: 'موعد الإرسال', f: (r) => dt(r.scheduled_for) }, { t: 'المريض', f: (r) => r.patients?.full_name }, { t: 'النوع', f: (r) => KIND[r.kind] || r.kind },
          { t: 'الرقم', k: 'to_phone' }, { t: 'الحالة', f: (r) => statusBadge(r.status) }, { t: 'النص', f: (r) => h('span', { class: 'muted', title: r.body }, r.body.slice(0, 60) + '…') },
          { t: 'خطأ', f: (r) => r.last_error ? h('span', { style: 'color:#c2410c', title: r.last_error }, '⚠') : '' }], queue, 'لا توجد رسائل')));
  };
  await draw();
  return wrap;
}
