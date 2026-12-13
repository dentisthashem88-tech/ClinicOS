import { sb, state, can, h, q, rpc, run, toast, errText, table, modal, form, formData, formModal, confirmReason, tm, dt, statusBadge, services, doctors, st } from '../core.js';
import { newPatient } from './patients.js';
import { copyLink } from './onlineslots.js';
import { clinicInfo, waComposer, reminderText, confirmText, sendAfterCare } from '../whatsapp.js';

const NEXT = { scheduled: ['confirmed', 'checked_in', 'no_show'], confirmed: ['checked_in', 'no_show'], rescheduled: ['confirmed', 'checked_in'], checked_in: ['in_progress', 'completed'], in_progress: ['completed'] };
const localInput = (dte) => { const z = new Date(dte.getTime() - dte.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 16); };

export async function bookAppointment(patient, after, startAt) {
  const [docs, svc] = await Promise.all([doctors(), services().catch(() => [])]);
  let chosen = patient || null;
  const pBox = h('div', { class: 'full' });
  const pickPatient = () => {
    if (chosen) { pBox.replaceChildren(h('div', { class: 'row' }, h('b', {}, chosen.full_name), h('span', { class: 'muted' }, chosen.phone || ''), !patient ? h('button', { class: 'btn sm', onclick: () => { chosen = null; pickPatient(); } }, 'تغيير') : null)); return; }
    const inp = h('input', { placeholder: 'ابحث عن المريض بالاسم أو الموبايل…' });
    const res = h('div', {});
    let t; inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(async () => {
      const rows = await rpc('clinicos_search_patients', { p_clinic: state.clinic.clinic_id, p_query: inp.value.trim(), p_limit: 8 });
      res.replaceChildren(...rows.map((r) => h('div', { class: 'row', style: 'padding:4px 0;cursor:pointer', onclick: () => { chosen = r; pickPatient(); } }, '• ', h('b', {}, r.full_name), h('span', { class: 'muted' }, r.phone || ''))));
    }, 250); });
    pBox.replaceChildren(h('label', { class: 'f' }, 'المريض', inp), res, h('button', { class: 'btn sm', onclick: () => newPatient((id) => { q(sb.from('patients').select('*').eq('id', id)).then((r) => { chosen = r[0]; bookAppointment(chosen, after, startAt); }); }) }, '＋ مريض جديد'));
  };
  pickPatient();
  const start = startAt || (() => { const x = new Date(); x.setMinutes(x.getMinutes() < 30 ? 30 : 60, 0, 0); return x; })();
  const f = form([
    { k: 'starts_at', t: 'الموعد', type: 'datetime-local', req: true, value: localInput(start) },
    { k: 'minutes', t: 'المدة (دقيقة)', type: 'number', value: 30, min: 5 },
    { k: 'doctor', t: 'الطبيب', type: 'select', options: [['', '— بدون تحديد —'], ...docs.map((x) => [x.doctor_id, x.label])] },
    { k: 'service', t: 'الخدمة', type: 'select', options: [['', '—'], ...svc.filter((s) => s.active).map((s) => [s.id, s.name])] },
    { k: 'source', t: 'مصدر الحجز', type: 'select', options: [['phone', 'تليفون'], ['walk_in', 'حضور مباشر'], ['whatsapp', 'واتساب'], ['facebook', 'فيسبوك'], ['instagram', 'انستجرام'], ['website', 'الموقع'], ['referral', 'ترشيح'], ['other', 'أخرى']] },
    { k: 'reason', t: 'سبب الزيارة' },
    { k: 'notes', t: 'ملاحظات', type: 'textarea', full: true },
  ]);
  f.prepend(pBox);
  modal('حجز موعد', f, [{ t: 'حجز', cls: 'primary', fn: async (close) => {
    if (!chosen) return toast('اختر المريض أولاً', true);
    if (!f.reportValidity()) return;
    const v = formData(f); const s = new Date(v.starts_at); const e = new Date(s.getTime() + (+v.minutes || 30) * 60000);
    try {
      await rpc('clinicos_book_appointment', { p_patient: chosen.id, p_starts_at: s.toISOString(), p_ends_at: e.toISOString(), p_doctor: v.doctor || null,
        p_service: v.service || null, p_reason: v.reason || null, p_notes: v.notes || null, p_source: v.source });
      close(); toast('تم الحجز' + (chosen.phone ? ' — سيتم إرسال تذكير للمريض' : '')); after && after();
    } catch (er) { toast(errText(er), true); }
  } }]);
}

export async function appointmentsPage({ params }) {
  let day = params.date ? new Date(params.date) : new Date(); day.setHours(0, 0, 0, 0);
  let doctorFilter = '';
  const docs = await doctors();
  const wrap = h('div', {});
  const body = h('div', {});
  const dateInp = h('input', { type: 'date', style: 'width:auto', value: day.toLocaleDateString('en-CA'), onchange: (e) => { day = new Date(e.target.value); day.setHours(0, 0, 0, 0); load(); } });
  const shift = (n) => { day.setDate(day.getDate() + n); dateInp.value = day.toLocaleDateString('en-CA'); load(); };
  const docSel = h('select', { style: 'width:auto', onchange: (e) => { doctorFilter = e.target.value; load(); } }, h('option', { value: '' }, 'كل الأطباء'), docs.map((x) => h('option', { value: x.doctor_id }, x.label)));
  const docName = Object.fromEntries(docs.map((x) => [x.doctor_id, x.label]));

  const load = async () => {
    const end = new Date(day); end.setDate(end.getDate() + 1);
    let qq = sb.from('clinicos_appointments').select('*, patients!clinicos_appointments_patient_id_fkey(full_name, phone, file_number), clinicos_services(name)').eq('branch_id', state.branch.id)
      .gte('starts_at', day.toISOString()).lt('starts_at', end.toISOString()).order('starts_at');
    if (doctorFilter) qq = qq.eq('doctor_id', doctorFilter);
    const rows = await q(qq);
    const grid = h('div', { class: 'day-grid' });
    const H0 = 9, H1 = 23;
    for (let hr = H0; hr < H1; hr++) {
      const slotStart = new Date(day); slotStart.setHours(hr);
      const slot = h('div', { class: 'slot', ondblclick: () => can('appointments.write') && bookAppointment(null, load, slotStart) });
      grid.append(h('div', { class: 'h' }, `${hr % 12 || 12}:00 ${hr < 12 ? 'ص' : 'م'}`), slot);
      for (const a of rows.filter((r) => new Date(r.starts_at).getHours() === hr)) {
        const s = new Date(a.starts_at), e = new Date(a.ends_at);
        const top = (s.getMinutes() / 60) * 56, height = Math.max(22, ((e - s) / 3600000) * 56 - 2);
        slot.append(h('div', { class: 'appt ' + a.status, style: `top:${top}px;height:${height}px`, onclick: () => details(a) },
          h('b', {}, tm(a.starts_at) + ' ' + (a.patients?.full_name || '')), ' · ', st(a.status), a.doctor_id ? ' · ' + (docName[a.doctor_id] || '') : '', a.reason ? ' · ' + a.reason : ''));
      }
    }
    const outside = rows.filter((r) => { const x = new Date(r.starts_at).getHours(); return x < H0 || x >= H1; });
    body.replaceChildren(
      h('div', { class: 'muted', style: 'margin-bottom:8px' }, `${rows.filter((r) => !['cancelled', 'canceled'].includes(r.status)).length} موعد — اضغط مرتين على أي ساعة للحجز`),
      grid, outside.length ? h('div', { class: 'card', style: 'margin-top:10px' }, h('h2', {}, 'مواعيد خارج ساعات العرض'), list(outside)) : null);
  };
  const list = (rows) => table([{ t: 'الوقت', f: (r) => tm(r.starts_at) }, { t: 'المريض', f: (r) => h('a', { href: '#/patient/' + r.patient_id }, r.patients?.full_name) }, { t: 'الحالة', f: (r) => statusBadge(r.status) }, { t: '', f: (r) => h('button', { class: 'btn sm', onclick: () => details(r) }, 'فتح') }], rows);

  const details = (a) => {
    const actions = [];
    if (can('appointments.write')) {
      for (const s of NEXT[a.status] || []) actions.push({ t: st(s), cls: s === 'completed' ? 'primary' : '', fn: async (close) => {
        try { await rpc('clinicos_update_appointment', { p_appointment: a.id, p_status: s, p_starts_at: null, p_ends_at: null, p_doctor_id: null }); close(); toast('تم التحديث'); load(); } catch (e) { toast(errText(e), true); }
      } });
      if (!['completed', 'cancelled', 'canceled'].includes(a.status)) {
        actions.push({ t: '✏️ تعديل الموعد', fn: async (close) => { close(); const docs = await doctors();
          const mins = Math.round((new Date(a.ends_at) - new Date(a.starts_at)) / 60000);
          formModal('تعديل موعد ' + (a.patients?.full_name || ''), [
            { k: 's', t: 'التاريخ والوقت', type: 'datetime-local', req: true, value: localInput(new Date(a.starts_at)) },
            { k: 'm', t: 'المدة (دقيقة)', type: 'number', min: 5, req: true, value: mins },
            { k: 'doctor', t: 'الطبيب', type: 'select', value: a.doctor_id || '', options: [['', '— بدون تحديد —'], ...docs.map((x) => [x.doctor_id, x.label])] }], async (v) => {
            const s = new Date(v.s); const moved = s.getTime() !== new Date(a.starts_at).getTime() || +v.m !== mins;
            await rpc('clinicos_update_appointment', { p_appointment: a.id, p_status: moved ? 'rescheduled' : null,
              p_starts_at: moved ? s.toISOString() : null, p_ends_at: moved ? new Date(s.getTime() + v.m * 60000).toISOString() : null, p_doctor_id: v.doctor && v.doctor !== a.doctor_id ? v.doctor : null });
            toast('تم تعديل الموعد'); load();
            if (moved && a.patients?.phone) { const c = await clinicInfo(); const doc = docs.find((x) => x.doctor_id === (v.doctor || a.doctor_id))?.label;
              return () => waComposer({ title: 'إبلاغ المريض بالموعد الجديد', phone: a.patients.phone, text: confirmText(c, a.patients?.full_name, { starts_at: s.toISOString() }, doc).replace('تم تأكيد موعدك', 'تم تعديل موعدك') }); }
          }); } });
        actions.push({ t: 'إلغاء / حذف الموعد', cls: 'danger', fn: (close) => { close(); confirmReason('سبب الإلغاء', async (r) => { await rpc('clinicos_cancel_appointment', { p_appointment: a.id, p_reason: r }); toast('تم الإلغاء'); load(); }); } });
      }
    }
    const phone = a.patients?.phone || '';
    const wa = async (kind) => { const c = await clinicInfo(); const doc = docName[a.doctor_id];
      if (kind === 'after') return sendAfterCare(a.patients || {});
      waComposer({ title: kind === 'remind' ? 'تذكير بالموعد' : 'تأكيد الموعد', phone, text: (kind === 'remind' ? reminderText : confirmText)(c, a.patients?.full_name, a, doc) }); };
    const waBar = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px;margin-top:10px' },
      h('button', { class: 'btn sm', onclick: () => wa('remind') }, '💬 تذكير بالموعد'),
      h('button', { class: 'btn sm', onclick: () => wa('confirm') }, '💬 تأكيد الموعد'),
      h('button', { class: 'btn sm', onclick: () => wa('after') }, '💬 تعليمات بعد الإجراء'),
      phone ? null : h('span', { class: 'muted', style: 'font-size:12px' }, 'لا يوجد رقم موبايل للمريض — اكتبه في الرسالة'));
    modal('موعد ' + (a.patients?.full_name || ''), h('div', {}, waBar,
      h('p', {}, '🕒 ', dt(a.starts_at), ' — ', tm(a.ends_at)), h('p', {}, 'الحالة: ', statusBadge(a.status)),
      a.doctor_id ? h('p', {}, 'الطبيب: ', docName[a.doctor_id] || '') : null, a.clinicos_services ? h('p', {}, 'الخدمة: ', a.clinicos_services.name) : null,
      a.reason ? h('p', {}, 'السبب: ', a.reason) : null, a.notes ? h('p', {}, 'ملاحظات: ', a.notes) : null, a.cancel_reason ? h('p', {}, 'سبب الإلغاء: ', a.cancel_reason) : null,
      h('p', {}, h('a', { href: '#/patient/' + a.patient_id }, 'فتح ملف المريض ←'))), actions);
  };

  const reqBox = h('div', {});
  const loadReqs = async () => {
    const reqs = await q(sb.from('clinicos_booking_requests').select('*, clinicos_services(name)').eq('branch_id', state.branch.id).eq('status', 'new').order('requested_start')).catch(() => []);
    if (!reqs.length) return reqBox.replaceChildren();
    reqBox.replaceChildren(h('div', { class: 'card', style: 'border-inline-start:5px solid #14b8a6' }, h('h2', {}, `🌐 طلبات حجز أونلاين جديدة (${reqs.length})`),
      table([{ t: 'رقم', k: 'ref_no' }, { t: 'الاسم', k: 'full_name' }, { t: 'الموبايل', f: (r) => h('a', { href: 'tel:' + r.phone }, r.phone) }, { t: 'الموعد المطلوب', f: (r) => dt(r.requested_start) },
        { t: 'الطبيب', f: (r) => r.doctor_id ? (docs.find((x) => x.doctor_id === r.doctor_id)?.label || 'طبيب') : '—' },
        { t: 'الخدمة', f: (r) => r.clinicos_services?.name || '—' }, { t: 'ملاحظات', f: (r) => r.notes || '' },
        { t: '', f: (r) => can('appointments.write') ? h('div', { class: 'row' },
          h('button', { class: 'btn sm primary', onclick: () => formModal('تأكيد حجز ' + r.full_name, [
            { k: 's', t: 'الموعد', type: 'datetime-local', req: true, value: localInput(new Date(r.requested_start)) },
            { k: 'doctor', t: 'الطبيب', type: 'select', value: r.doctor_id || '', options: [['', '— بدون تحديد —'], ...docs.map((x) => [x.doctor_id, x.label])] }], async (v) => {
            await rpc('clinicos_confirm_booking', { p_request: r.id, p_starts_at: new Date(v.s).toISOString(), p_doctor: v.doctor || null });
            toast('تم تأكيد الحجز وإضافة المريض للمواعيد'); loadReqs(); load();
          }, 'تأكيد') }, '✔ تأكيد'),
          h('button', { class: 'btn sm danger', onclick: () => formModal('رفض الطلب', [{ k: 'r', t: 'السبب (اختياري)', full: true }], async (v) => { await rpc('clinicos_reject_booking', { p_request: r.id, p_reason: v.r || null }); loadReqs(); }, 'رفض') }, 'رفض'),
          h('a', { class: 'btn sm', target: '_blank', href: 'https://wa.me/' + r.phone.replace(/^0/, '20').replace(/^\+/, '') }, '💬')) : '' }], reqs)));
  };
  if (state.clinic.role === 'doctor') wrap.append(h('div', { class: 'alert', style: 'background:#e6f6f4;color:#0f766e' }, '🔒 بتظهر لك مواعيدك إنت بس.'));
  wrap.append(reqBox);
  loadReqs();
  wrap.append(h('div', { class: 'card' }, h('div', { class: 'row' },
    h('button', { class: 'btn', onclick: () => shift(-1) }, '→'), dateInp, h('button', { class: 'btn', onclick: () => shift(1) }, '←'),
    h('button', { class: 'btn', onclick: () => { day = new Date(); day.setHours(0, 0, 0, 0); dateInp.value = day.toLocaleDateString('en-CA'); load(); } }, 'اليوم'),
    docSel, h('span', { class: 'spacer' }),
    h('button', { class: 'btn', title: 'نسخ رابط الحجز الأونلاين', onclick: async () => {
      const st0 = (await q(sb.from('clinicos_clinic_settings').select('booking_slug,online_booking_enabled').eq('clinic_id', state.clinic.clinic_id)))[0];
      if (!st0?.online_booking_enabled || !st0.booking_slug) return toast('الحجز الأونلاين مش مفعّل — فعّله من الإعدادات', true);
      copyLink(location.origin + location.pathname.replace(/index\.html$/, '') + 'book.html?c=' + st0.booking_slug);
    } }, '🔗 نسخ رابط الحجز'),
    can('appointments.write') ? h('button', { class: 'btn primary', onclick: () => bookAppointment(null, load) }, '＋ حجز موعد') : null), h('div', { style: 'margin-top:12px' }, body)));
  await load();
  return wrap;
}
