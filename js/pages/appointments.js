import { liveOffers, offerOptions, pickOfferModal } from './offers.js?v=2c07e41-2612241155';
import { sb, state, can, h, q, rpc, run, toast, errText, table, modal, form, formData, formModal, confirmReason, tm, dt, statusBadge, services, doctors, st, waLink, medAlerts, alertLine } from '../core.js?v=2c07e41-2612241155';
let apptAlerts = new Map();
import { newPatient } from './patients.js?v=2c07e41-2612241155';
import { copyLink } from './onlineslots.js?v=2c07e41-2612241155';
import { clinicInfo, waComposer, reminderText, confirmText, sendAfterCare } from '../whatsapp.js?v=2c07e41-2612241155';

const NEXT = { scheduled: ['confirmed', 'checked_in', 'no_show'], confirmed: ['checked_in', 'no_show'], rescheduled: ['confirmed', 'checked_in'], checked_in: ['in_progress', 'completed'], in_progress: ['completed'] };
const localInput = (dte) => { const z = new Date(dte.getTime() - dte.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 16); };

export async function bookAppointment(patient, after, startAt) {
  const [docs, svc, offers] = await Promise.all([doctors(), services().catch(() => []), liveOffers().catch(() => [])]);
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
    { k: 'doctor', t: 'الطبيب', type: 'select', req: docs.length > 0, value: docs.find((x) => x.doctor_id === state.user?.id)?.doctor_id || (docs.length === 1 ? docs[0].doctor_id : ''), options: [['', docs.length ? '— اختار الطبيب —' : '— بدون تحديد —'], ...docs.map((x) => [x.doctor_id, x.label])] },
    { k: 'service', t: 'الخدمة', type: 'select', options: [['', '—'], ...svc.filter((s) => s.active).map((s) => [s.id, s.name])] },
    { k: 'source', t: 'مصدر الحجز', type: 'select', options: [['phone', 'تليفون'], ['walk_in', 'حضور مباشر'], ['whatsapp', 'واتساب'], ['facebook', 'فيسبوك'], ['instagram', 'انستجرام'], ['website', 'الموقع'], ['referral', 'ترشيح'], ['other', 'أخرى']] },
    ...(offers.length ? [{ k: 'offer', t: '🎁 حجز على عرض؟', type: 'select', options: offerOptions(offers) }] : []),
    { k: 'reason', t: 'سبب الزيارة' },
    { k: 'notes', t: 'ملاحظات', type: 'textarea', full: true },
  ]);
  f.prepend(pBox);
  modal('حجز موعد', f, [{ t: 'حجز', cls: 'primary', fn: async (close) => {
    if (!chosen) return toast('اختر المريض أولاً', true);
    if (!f.reportValidity()) return;
    const v = formData(f); const s = new Date(v.starts_at); const e = new Date(s.getTime() + (+v.minutes || 30) * 60000);
    try {
      const apptId = await rpc('clinicos_book_appointment', { p_patient: chosen.id, p_starts_at: s.toISOString(), p_ends_at: e.toISOString(), p_doctor: v.doctor || null,
        p_service: v.service || null, p_reason: v.reason || null, p_notes: v.notes || null, p_source: v.source });
      if (v.offer && apptId) await rpc('clinicos_set_appointment_offer', { p_appointment: apptId, p_offer: v.offer }).catch((er) => toast('اتحجز الموعد بس العرض ما اتسجلش: ' + errText(er), true));
      close(); toast('تم الحجز' + (chosen.phone ? ' — سيتم إرسال تذكير للمريض' : '')); after && after();
    } catch (er) { toast(errText(er), true); }
  } }]);
}

export async function appointmentsPage({ params }) {
  let day = params.date ? new Date(params.date) : new Date(); day.setHours(0, 0, 0, 0);
  let doctorFilter = '';
  let mode = params.date ? 'day' : (localStorage.getItem('appt_mode') || (state.clinic.role === 'doctor' ? 'days' : 'day'));
  let from = new Date(day); // summary starts from the chosen day (today by default)
  const docs = await doctors();
  const wrap = h('div', {});
  const body = h('div', {});
  const dateInp = h('input', { type: 'date', style: 'width:auto', value: day.toLocaleDateString('en-CA'), onchange: (e) => { day = new Date(e.target.value); day.setHours(0, 0, 0, 0); load(); } });
  const shift = (n) => { day.setDate(day.getDate() + n); dateInp.value = day.toLocaleDateString('en-CA'); load(); };
  const docSel = h('select', { style: 'width:auto', onchange: (e) => { doctorFilter = e.target.value; reload(); } }, h('option', { value: '' }, 'كل الأطباء'), docs.map((x) => h('option', { value: x.doctor_id }, x.label)));
  const docName = Object.fromEntries(docs.map((x) => [x.doctor_id, x.label]));

  const DAYN = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];
  const hr12 = (x) => { const hh = new Date(x).getHours(); return (hh % 12 || 12) + (hh < 12 ? 'ص' : 'م'); };
  const level = (n) => n === 0 ? ['لا يوجد', '#f1f5f9', '#94a3b8'] : n <= 3 ? ['هادي', '#dcfce7', '#15803d'] : n <= 6 ? ['متوسط', '#fef3c7', '#b45309'] : ['زحمة', '#fee2e2', '#b91c1c'];
  const loadDays = async () => {
    const N = 14, to = new Date(from); to.setDate(to.getDate() + N);
    let qq = sb.from('clinicos_appointments').select('starts_at, ends_at, status, doctor_id').eq('branch_id', state.branch.id)
      .gte('starts_at', from.toISOString()).lt('starts_at', to.toISOString()).order('starts_at');
    if (doctorFilter) qq = qq.eq('doctor_id', doctorFilter);
    const rows = (await q(qq)).filter((r) => !['cancelled', 'canceled', 'no_show'].includes(r.status));
    const today0 = new Date(); today0.setHours(0, 0, 0, 0);
    const byDay = Array.from({ length: N }, (_, i) => { const d0 = new Date(from); d0.setDate(d0.getDate() + i); return { d0, list: [] }; });
    rows.forEach((r) => { const i = Math.floor((new Date(r.starts_at) - from) / 864e5); if (byDay[i]) byDay[i].list.push(r); });
    const max = Math.max(1, ...byDay.map((x) => x.list.length));
    const total = rows.length, busiest = byDay.reduce((a, b) => (b.list.length > a.list.length ? b : a), byDay[0]);
    const week = (k) => byDay.slice(k * 7, k * 7 + 7).map(({ d0, list }) => {
      const n = list.length, [lbl, bg, fg] = level(n), past = d0 < today0, isToday = d0.getTime() === today0.getTime();
      const hours = {}; list.forEach((r) => { const hh = new Date(r.starts_at).getHours(); hours[hh] = (hours[hh] || 0) + 1; });
      return h('div', { class: 'card', style: `margin:0 0 8px;padding:10px 12px;cursor:pointer;border-inline-start:6px solid ${fg};${past ? 'opacity:.55;' : ''}${isToday ? 'box-shadow:0 0 0 2px #0f766e;' : ''}`,
        onclick: () => { day = new Date(d0); dateInp.value = day.toLocaleDateString('en-CA'); setMode('day'); } },
        h('div', { class: 'row', style: 'gap:8px;align-items:center' },
          h('div', { style: 'min-width:86px' }, h('b', {}, DAYN[d0.getDay()]), h('div', { class: 'muted', style: 'font-size:12px' }, d0.getDate() + '/' + (d0.getMonth() + 1) + (isToday ? ' — النهارده' : ''))),
          h('div', { style: 'flex:1' },
            h('div', { style: 'font-size:15px' }, n ? h('b', {}, `${n} ${n === 1 ? 'موعد' : n <= 10 ? 'مواعيد' : 'موعد'}`) : h('span', { class: 'muted' }, 'لا يوجد مواعيد'),
              n ? h('span', { class: 'muted', style: 'font-size:12px' }, `  من ${tm(list[0].starts_at)} لـ ${tm(list[n - 1].ends_at || list[n - 1].starts_at)}`) : null),
            h('div', { style: 'height:7px;background:#eef1f4;border-radius:4px;margin-top:5px' }, h('div', { style: `height:7px;border-radius:4px;background:${fg};width:${Math.round(100 * n / max)}%` })),
            n ? h('div', { style: 'display:flex;flex-wrap:wrap;gap:4px;margin-top:6px' }, ...Object.keys(hours).sort((a, b) => a - b).map((hh) =>
              h('span', { style: 'font-size:11px;background:#f1f5f9;border-radius:10px;padding:1px 7px' }, `${(hh % 12) || 12}${hh < 12 ? 'ص' : 'م'}: ${hours[hh]}`))) : null),
          h('span', { style: `background:${bg};color:${fg};border-radius:12px;padding:3px 10px;font-size:12px;font-weight:700;white-space:nowrap` }, lbl)));
    });
    body.replaceChildren(
      h('div', { class: 'row', style: 'gap:8px;margin-bottom:8px;flex-wrap:wrap' },
        h('button', { class: 'btn sm', onclick: () => { from.setDate(from.getDate() - 7); loadDays(); } }, '→ قبل'),
        h('b', {}, from.getDate() + '/' + (from.getMonth() + 1) + ' — ' + new Date(to - 864e5).getDate() + '/' + (new Date(to - 864e5).getMonth() + 1)),
        h('button', { class: 'btn sm', onclick: () => { from.setDate(from.getDate() + 7); loadDays(); } }, 'بعد ←'),
        h('span', { class: 'spacer' }),
        h('span', { class: 'muted', style: 'font-size:13px' }, `${total} موعد في الـ 14 يوم` + (busiest.list.length ? ` — أزحم يوم ${DAYN[busiest.d0.getDay()]} ${busiest.d0.getDate()}/${busiest.d0.getMonth() + 1}` : ''))),
      h('div', { class: 'muted', style: 'font-size:12px;margin-bottom:6px' }, 'دوس على أي يوم تشوف مواعيده بالتفصيل'),
      ...week(0), h('div', { class: 'muted', style: 'font-size:12px;margin:10px 0 6px;border-top:1px dashed #cbd5e1;padding-top:6px' }, 'الأسبوع اللي بعده'), ...week(1));
  };
  const setMode = (m) => { mode = m; localStorage.setItem('appt_mode', m); modeBar.replaceChildren(...modeBtns()); dayNav.style.display = m === 'day' ? '' : 'none'; (m === 'days' ? loadDays : load)(); };
  const modeBtns = () => [['days', '🗓️ ملخص الأيام'], ['day', '📋 اليوم بالتفصيل']].map(([k, t]) => h('button', { class: k === mode ? 'active' : '', onclick: () => setMode(k) }, t));
  const modeBar = h('div', { class: 'tabs', style: 'margin:0 0 10px' });
  const reload = () => (mode === 'days' ? loadDays() : load());
  const load = async () => {
    const end = new Date(day); end.setDate(end.getDate() + 1);
    let qq = sb.from('clinicos_appointments').select('*, patients!clinicos_appointments_patient_id_fkey(full_name, phone, file_number), clinicos_services(name), clinicos_offers(title)').eq('branch_id', state.branch.id)
      .gte('starts_at', day.toISOString()).lt('starts_at', end.toISOString()).order('starts_at');
    if (doctorFilter) qq = qq.eq('doctor_id', doctorFilter);
    const rows = await q(qq);
    const alerts = await medAlerts(rows.map((r) => r.patient_id)); apptAlerts = alerts;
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
          alerts.get(a.patient_id) ? h('b', { title: alerts.get(a.patient_id), style: 'color:#b42318' }, '⚠️ ') : null, h('b', {}, tm(a.starts_at) + ' ' + (a.patients?.full_name || '')), ' · ', st(a.status), a.doctor_id ? ' · ' + (docName[a.doctor_id] || '') : '', a.reason ? ' · ' + a.reason : ''));
      }
    }
    const outside = rows.filter((r) => { const x = new Date(r.starts_at).getHours(); return x < H0 || x >= H1; });
    body.replaceChildren(
      h('div', { class: 'muted', style: 'margin-bottom:8px' }, `${rows.filter((r) => !['cancelled', 'canceled'].includes(r.status)).length} موعد — اضغط مرتين على أي ساعة للحجز`),
      grid, outside.length ? h('div', { class: 'card', style: 'margin-top:10px' }, h('h2', {}, 'مواعيد خارج ساعات العرض'), list(outside)) : null);
  };
  const list = (rows) => table([{ t: 'الوقت', f: (r) => tm(r.starts_at) }, { t: 'المريض', f: (r) => h('div', {}, h('a', { href: '#/patient/' + r.patient_id }, r.patients?.full_name), alertLine(apptAlerts.get(r.patient_id))) }, { t: 'الحالة', f: (r) => statusBadge(r.status) }, { t: '', f: (r) => h('button', { class: 'btn sm', onclick: () => details(r) }, 'فتح') }], rows);

  const details = (a) => {
    const actions = [];
    if (can('appointments.write')) {
      for (const s of NEXT[a.status] || []) actions.push({ t: st(s), cls: s === 'completed' ? 'primary' : '', fn: async (close) => {
        try { await rpc('clinicos_update_appointment', { p_appointment: a.id, p_status: s, p_starts_at: null, p_ends_at: null, p_doctor_id: null }); close(); toast('تم التحديث'); load(); } catch (e) { toast(errText(e), true); }
      } });
      if (['completed', 'checked_in', 'in_progress'].includes(a.status) && a.patients?.phone) {
        actions.push({ t: '⭐ اطلب تقييم', fn: async (close) => { try {
          const tok = await rpc('clinicos_request_rating', { p_appointment: a.id }); const c = await clinicInfo(); close();
          const url = new URL('rate.html?t=' + tok, location.href.replace(/#.*$/, '').replace(/\?.*$/, '')).href;
          window.open(waLink(a.patients.phone, `أهلًا ${(a.patients.full_name || '').split(' ')[0]}، شكرًا لزيارتك ${c?.display_name || state.clinic.clinic_name}. رأيك يهمنا، قيّم زيارتك في ثانية من هنا: ${url}`), '_blank');
        } catch (e) { toast(errText(e), true); } } });
      }
      if (!['completed', 'cancelled', 'canceled'].includes(a.status)) {
        actions.push({ t: '✏️ تعديل الموعد', fn: async (close) => { close(); const docs = await doctors();
          const mins = Math.round((new Date(a.ends_at) - new Date(a.starts_at)) / 60000);
          formModal('تعديل موعد ' + (a.patients?.full_name || ''), [
            { k: 's', t: 'التاريخ والوقت', type: 'datetime-local', req: true, value: localInput(new Date(a.starts_at)) },
            { k: 'm', t: 'المدة (دقيقة)', type: 'number', min: 5, req: true, value: mins },
            { k: 'doctor', t: 'الطبيب', type: 'select', req: docs.length > 0, value: a.doctor_id || '', options: [['', docs.length ? '— اختار الطبيب —' : '— بدون تحديد —'], ...docs.map((x) => [x.doctor_id, x.label])] }], async (v) => {
            const s = new Date(v.s); const moved = s.getTime() !== new Date(a.starts_at).getTime() || +v.m !== mins;
            await rpc('clinicos_update_appointment', { p_appointment: a.id, p_status: moved ? 'rescheduled' : null,
              p_starts_at: moved ? s.toISOString() : null, p_ends_at: moved ? new Date(s.getTime() + v.m * 60000).toISOString() : null, p_doctor_id: v.doctor && v.doctor !== a.doctor_id ? v.doctor : null });
            toast('تم تعديل الموعد'); load();
            if (moved && a.patients?.phone) { const c = await clinicInfo(); const doc = docs.find((x) => x.doctor_id === (v.doctor || a.doctor_id))?.label;
              return () => waComposer({ title: 'إبلاغ المريض بالموعد الجديد', phone: a.patients.phone, text: confirmText(c, a.patients?.full_name, { starts_at: s.toISOString() }, doc).replace('تم تأكيد موعدك', 'تم تعديل موعدك') }); }
          }); } });
        actions.push({ t: a.offer_id ? '🎁 تغيير العرض' : '🎁 حجز على عرض', fn: (close) => { close(); pickOfferModal(a, load); } });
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
    modal('موعد ' + (a.patients?.full_name || ''), h('div', {}, alertLine(apptAlerts.get(a.patient_id)), waBar,
      h('p', {}, '🕒 ', dt(a.starts_at), ' — ', tm(a.ends_at)), h('p', {}, 'الحالة: ', statusBadge(a.status)),
      a.doctor_id ? h('p', {}, 'الطبيب: ', docName[a.doctor_id] || '') : null, a.clinicos_services ? h('p', {}, 'الخدمة: ', a.clinicos_services.name) : null, a.clinicos_offers ? h('p', {}, '🎁 العرض: ', h('b', {}, a.clinicos_offers.title)) : null,
      a.reason ? h('p', {}, 'السبب: ', a.reason) : null, a.notes ? h('p', {}, 'ملاحظات: ', a.notes) : null, a.cancel_reason ? h('p', {}, 'سبب الإلغاء: ', a.cancel_reason) : null,
      h('p', {}, h('a', { href: '#/patient/' + a.patient_id }, 'فتح ملف المريض ←'))), actions);
  };

  const reqBox = h('div', {});
  const loadReqs = async () => {
    const reqs = await q(sb.from('clinicos_booking_requests').select('*, clinicos_services(name)').eq('branch_id', state.branch.id).eq('status', 'new').order('requested_start')).catch(() => []);
    if (!reqs.length) return reqBox.replaceChildren();
    reqBox.replaceChildren(h('div', { class: 'card', style: 'border-inline-start:5px solid #14b8a6' }, h('h2', {}, `🌐 طلبات حجز أونلاين جديدة (${reqs.length})`),
      table([{ t: 'رقم', k: 'ref_no' }, { t: 'الاسم', k: 'full_name' }, { t: 'الموبايل', f: (r) => h('a', { href: 'tel:' + r.phone }, r.phone) }, { t: 'الموعد المطلوب', f: (r) => dt(r.requested_start) },
        { t: 'الطبيب', f: (r) => r.doctor_id ? (docs.find((x) => x.doctor_id === r.doctor_id)?.label || 'طبيب') : 'أي طبيب متاح' },
        { t: 'الخدمة', f: (r) => r.clinicos_services?.name || 'كشف' }, { t: 'ملاحظات', f: (r) => r.notes || '' },
        { t: '', f: (r) => can('appointments.write') ? h('div', { class: 'row' },
          h('button', { class: 'btn sm primary', onclick: async () => { const offs = await liveOffers().catch(() => []); formModal('تأكيد حجز ' + r.full_name, [
            { k: 's', t: 'الموعد', type: 'datetime-local', req: true, value: localInput(new Date(r.requested_start)) },
            { k: 'doctor', t: 'الطبيب', type: 'select', req: docs.length > 0, value: r.doctor_id || (docs.length === 1 ? docs[0].doctor_id : ''), options: [['', docs.length ? '— اختار الطبيب —' : '— بدون تحديد —'], ...docs.map((x) => [x.doctor_id, x.label])] },
            ...(offs.length ? [{ k: 'offer', t: '🎁 حجز على عرض؟', type: 'select', options: offerOptions(offs) }] : [])], async (v) => {
            const apptId = await rpc('clinicos_confirm_booking', { p_request: r.id, p_starts_at: new Date(v.s).toISOString(), p_doctor: v.doctor || null });
            if (v.offer && apptId) await rpc('clinicos_set_appointment_offer', { p_appointment: apptId, p_offer: v.offer }).catch(() => {});
            toast('تم تأكيد الحجز وإضافة المريض للمواعيد'); loadReqs(); reload();
          }, 'تأكيد'); } }, '✔ تأكيد'),
          h('button', { class: 'btn sm danger', onclick: () => formModal('رفض الطلب', [{ k: 'r', t: 'السبب (اختياري)', full: true }], async (v) => { await rpc('clinicos_reject_booking', { p_request: r.id, p_reason: v.r || null }); loadReqs(); }, 'رفض') }, 'رفض'),
          h('a', { class: 'btn sm', target: '_blank', href: waLink(r.phone) }, '💬')) : '' }], reqs)));
  };
  if (state.clinic.role === 'doctor') wrap.append(h('div', { class: 'alert', style: 'background:#e6f6f4;color:#0f766e' }, '🔒 بتظهر لك مواعيدك إنت بس.'));
  wrap.append(reqBox);
  loadReqs();
  const dayNav = h('span', { class: 'row', style: 'gap:6px' },
    h('button', { class: 'btn', onclick: () => shift(-1) }, '→'), dateInp, h('button', { class: 'btn', onclick: () => shift(1) }, '←'),
    h('button', { class: 'btn', onclick: () => { day = new Date(); day.setHours(0, 0, 0, 0); dateInp.value = day.toLocaleDateString('en-CA'); load(); } }, 'اليوم'));
  modeBar.replaceChildren(...modeBtns()); dayNav.style.display = mode === 'day' ? '' : 'none';
  wrap.append(h('div', { class: 'card' }, modeBar, h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' },
    dayNav, docSel, h('span', { class: 'spacer' }),
    h('button', { class: 'btn', title: 'نسخ رابط الحجز الأونلاين', onclick: async () => {
      const st0 = (await q(sb.from('clinicos_clinic_settings').select('booking_slug,online_booking_enabled').eq('clinic_id', state.clinic.clinic_id)))[0];
      if (!st0?.online_booking_enabled || !st0.booking_slug) return toast('الحجز الأونلاين مش مفعّل — فعّله من الإعدادات', true);
      copyLink(location.origin + location.pathname.replace(/index\.html$/, '') + 'book.html?c=' + st0.booking_slug);
    } }, '🔗 نسخ رابط الحجز'),
    can('appointments.read') ? h('button', { class: 'btn', title: 'رسائل تذكير لمواعيد بكرة', onclick: () => run(() => tomorrowReminders(docName)) }, '📨 تذكيرات بكرة') : null,
    can('appointments.write') ? h('button', { class: 'btn primary', onclick: () => bookAppointment(null, reload) }, '＋ حجز موعد') : null), h('div', { style: 'margin-top:12px' }, body)));
  await reload();
  return wrap;
}

/* tomorrow's reminders: one tap per patient opens WhatsApp with the message ready (works without connecting Meta) */
async function tomorrowReminders(docName) {
  const d0 = new Date(); d0.setHours(0, 0, 0, 0); d0.setDate(d0.getDate() + 1);
  const d1 = new Date(d0); d1.setDate(d1.getDate() + 1);
  const [rows, c] = await Promise.all([q(sb.from('clinicos_appointments').select('id,starts_at,status,doctor_id,patient_id,patients!clinicos_appointments_patient_id_fkey(full_name,phone)')
    .eq('branch_id', state.branch.id).gte('starts_at', d0.toISOString()).lt('starts_at', d1.toISOString()).order('starts_at')), clinicInfo()]);
  const list = rows.filter((a) => !['cancelled', 'canceled', 'no_show'].includes(a.status));
  const sent = new Set(JSON.parse(localStorage.getItem('rem_sent_' + d0.toISOString().slice(0, 10)) || '[]'));
  const mark = (id) => { sent.add(id); localStorage.setItem('rem_sent_' + d0.toISOString().slice(0, 10), JSON.stringify([...sent])); };
  const body = h('div', {}, h('p', { class: 'muted' }, `${list.length} موعد بكرة. اضغط «واتساب» لكل مريض، الرسالة بتتفتح جاهزة وانت بتبعتها من موبايلك.`),
    table([{ t: 'الوقت', f: (a) => tm(a.starts_at) }, { t: 'المريض', f: (a) => a.patients?.full_name || '—' }, { t: 'الطبيب', f: (a) => docName[a.doctor_id] || '—' },
      { t: '', f: (a) => a.patients?.phone ? h('a', { class: 'btn sm' + (sent.has(a.id) ? '' : ' primary'), target: '_blank', href: waLink(a.patients.phone, reminderText(c, a.patients.full_name, a, docName[a.doctor_id])),
        onclick: (e) => { mark(a.id); e.currentTarget.classList.remove('primary'); e.currentTarget.textContent = '✓ اتبعت'; } }, sent.has(a.id) ? '✓ اتبعت' : '💬 واتساب') : h('span', { class: 'muted' }, 'مفيش رقم') }], list, 'مفيش مواعيد بكرة'));
  modal('📨 تذكيرات مواعيد بكرة', body, []);
}
