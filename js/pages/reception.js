/* Reception: today's patients on one screen — arrived, in the chair, pay, book the next visit. */
import { sb, state, can, h, q, rpc, run, toast, tm, money, statusBadge, waLink, members, doctors, formModal, fetchAll, medAlerts, alertLine } from '../core.js?v=946a788-2612241126';
import { cachedLoad, doOrQueue, enqueue, pendingStatus, offline, outbox, onOfflineChange, readSnap, saveSnap } from '../offline.js?v=946a788-2612241126';
import { bookAppointment } from './appointments.js?v=946a788-2612241126';
import { newPatient } from './patients.js?v=946a788-2612241126';
import { go } from '../app.js?v=946a788-2612241126';

export async function receptionPage() {
  const wrap = h('div', {});
  let filter = 'all';
  const draw = async () => {
    const b = state.branch.id;
    const start = new Date(); start.setHours(0, 0, 0, 0); const end = new Date(start); end.setDate(end.getDate() + 1);
    const day = start.toLocaleDateString('en-CA');
    const res = await cachedLoad(`reception:${b}:${day}`, async () => {
      const [appts, ppl, recv, future, docs] = await Promise.all([
        q(sb.from('clinicos_appointments').select('id,starts_at,ends_at,status,doctor_id,patient_id,reason,patients!clinicos_appointments_patient_id_fkey(full_name,phone,file_number)').eq('branch_id', b)
          .gte('starts_at', start.toISOString()).lt('starts_at', end.toISOString()).order('starts_at')),
        members().catch(() => []),
        can('billing.read') ? rpc('clinicos_receivables', { p_clinic: state.clinic.clinic_id, p_branch: b }) : [],
        q(sb.from('clinicos_appointments').select('patient_id').eq('branch_id', b).gte('starts_at', end.toISOString()).not('status', 'in', '(cancelled,canceled,no_show)').limit(1000)),
        doctors()]);
      return { appts, ppl: ppl.map((m) => ({ user_id: m.user_id, full_name: m.full_name, email: m.email })), recv, future, docs };
    });
    let { appts, ppl, recv, future, docs } = res.data;
    // the patient list for booking while offline (refreshed at most every 6 hours)
    if (!res.fromCache && Date.now() - (readSnap('patients')?.at || 0) > 6 * 3600e3)
      fetchAll(() => sb.from('patients').select('id,full_name,phone,file_number').eq('clinic_id', state.clinic.clinic_id).order('file_number')).then((r) => saveSnap('patients', r)).catch(() => {});
    // queued changes made while offline
    appts = appts.map((a) => { const ps = pendingStatus(a.id); return ps ? { ...a, status: ps, queued: true } : a; });
    for (const o of outbox()) if (o.type === 'book' && !o.error && o.starts_at >= start.toISOString() && o.starts_at < end.toISOString())
      appts.push({ id: 'q:' + o.id, starts_at: o.starts_at, ends_at: o.ends_at, status: 'scheduled', doctor_id: o.doctor, patient_id: o.patient_id, reason: o.reason, queued: true, local: true, patients: { full_name: o.name, phone: o.phone } });
    appts.sort((x, y) => x.starts_at.localeCompare(y.starts_at));
    const paidOff = {}; for (const o of outbox()) if (o.type === 'pay_cash' && !o.error) paidOff[o.patient_id] = (paidOff[o.patient_id] || 0) + o.amount;
    const docName = (u) => { const m = ppl.find((x) => x.user_id === u); return m ? (m.full_name || m.email) : ''; };
    const alerts = offline() ? new Map() : await medAlerts(appts.map((a) => a.patient_id));
    const owes = (pid) => Math.max(0, +(recv.find((r) => r.patient_id === pid)?.balance || 0) - (paidOff[pid] || 0));
    const hasNext = new Set(future.map((x) => x.patient_id));
    const live = appts.filter((a) => !['cancelled', 'canceled'].includes(a.status));
    const G = {
      wait: live.filter((a) => ['scheduled', 'confirmed', 'rescheduled'].includes(a.status)),
      here: live.filter((a) => a.status === 'checked_in'),
      chair: live.filter((a) => a.status === 'in_progress'),
      done: live.filter((a) => a.status === 'completed'),
      no: live.filter((a) => a.status === 'no_show') };
    const set = (a, s, label) => {
      if (a.local) return toast('الحجز ده لسه ما اترفعش — استنى لما النت يرجع', true);
      return run(async () => {
        const r = await doOrQueue({ type: 'status', appt: a.id, from: a.status, status: s, label: (a.patients?.full_name || '') + ' ' + tm(a.starts_at) },
          () => rpc('clinicos_update_appointment', { p_appointment: a.id, p_status: s, p_starts_at: null, p_ends_at: null, p_doctor_id: null }));
        if (!r.done) toast('📴 اتسجل على الجهاز — هيترفع لما النت يرجع');
        draw();
      }, offline() ? null : label).catch(() => {});
    };
    const payCash = (a) => formModal('💵 دفع كاش — ' + (a.patients?.full_name || ''), [
      { k: 'amt', t: 'المبلغ', type: 'number', req: true, step: '0.01', min: 0.01, value: owes(a.patient_id) || '' },
      { full: true, node: h('p', { class: 'muted', style: 'margin:0;font-size:12px' }, 'النت فاصل: الدفعة هتتسجل على الجهاز وتتوزع على فواتير المريض المفتوحة أول ما النت يرجع. اكتب للمريض إيصال ورقي برقم العملية.') }],
      async (v) => { const o = enqueue({ type: 'pay_cash', patient_id: a.patient_id, amount: Math.round(+v.amt * 100) / 100, label: a.patients?.full_name }); toast('📴 اتسجلت الدفعة — رقم الإيصال ' + o.ref); draw(); });
    const late = (a) => ['scheduled', 'confirmed', 'rescheduled'].includes(a.status) && Date.now() - new Date(a.starts_at) > 15 * 60000;
    const card = (a) => {
      const p = a.patients || {}; const debt = owes(a.patient_id);
      return h('div', { class: 'card', style: `margin:0 0 8px;padding:10px 12px;${late(a) ? 'border-inline-start:5px solid #f59e0b;border-radius:0 12px 12px 0;' : ''}` },
        h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, h('b', { style: 'font-size:15px;direction:ltr' }, tm(a.starts_at)),
          h('a', { href: '#/patient/' + a.patient_id, 'data-notr': '', style: 'font-weight:700' }, p.full_name || '—'), statusBadge(a.status), h('span', { class: 'spacer' }),
          debt > 0 ? h('span', { class: 'badge warn' }, 'عليه ' + money(debt)) : null),
        alertLine(alerts.get(a.patient_id)),
        h('div', { class: 'muted', style: 'font-size:12px;margin:3px 0' }, [a.doctor_id ? 'د. ' + docName(a.doctor_id).replace(/^د\.?\s*/, '') : null, a.reason, late(a) ? '⏰ متأخر' : null].filter(Boolean).join(' — ')),
        h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;margin-top:6px' },
          ['scheduled', 'confirmed', 'rescheduled'].includes(a.status) ? h('button', { class: 'btn sm primary', onclick: () => set(a, 'checked_in', 'اتسجل وصوله') }, '✅ وصل') : null,
          a.status === 'checked_in' ? h('button', { class: 'btn sm primary', onclick: () => set(a, 'in_progress', 'دخل للدكتور') }, '🦷 دخل للدكتور') : null,
          a.status === 'in_progress' ? h('button', { class: 'btn sm primary', onclick: () => set(a, 'completed', 'خلص') }, '🏁 خلص') : null,
          ['scheduled', 'confirmed'].includes(a.status) && late(a) ? h('button', { class: 'btn sm', onclick: () => set(a, 'no_show', 'اتسجل إنه ماجاش') }, '🚫 ماجاش') : null,
          can('billing.read') && !offline() && ['checked_in', 'in_progress', 'completed'].includes(a.status) ? h('button', { class: 'btn sm', onclick: () => go('patient/' + a.patient_id + '?tab=charges') }, '💵 الحساب') : null,
          can('payments.record') && offline() && a.patient_id && !a.local && owes(a.patient_id) > 0 ? h('button', { class: 'btn sm', onclick: () => payCash(a) }, '💵 دفع كاش') : null,
          a.queued ? h('span', { class: 'badge warn' }, '📴 مستني يترفع') : null,
          a.status === 'completed' && !hasNext.has(a.patient_id) && can('appointments.write') && !a.local ? h('button', { class: 'btn sm', onclick: () => offline() ? offlineBook({ id: a.patient_id, full_name: p.full_name, phone: p.phone }) : bookAppointment({ id: a.patient_id, full_name: p.full_name, phone: p.phone }, draw) }, '📅 الزيارة الجاية') : null,
          a.status === 'completed' && hasNext.has(a.patient_id) ? h('span', { class: 'badge ok' }, '✓ ليه ميعاد جاي') : null,
          p.phone && ['scheduled', 'confirmed'].includes(a.status) ? h('a', { class: 'btn sm', target: '_blank', href: waLink(p.phone, `أهلًا ${(p.full_name || '').split(' ')[0]}، بنفكّرك بميعادك النهارده الساعة ${tm(a.starts_at)} في ${state.settings?.display_name || state.clinic.clinic_name}. مستنيينك 🌷`) }, '💬') : null));
    };
    const offlineBook = (patient) => {
      const pts = readSnap('patients')?.data || [];
      const sel = h('select', {}, h('option', { value: '' }, '— مريض جديد —'), ...pts.slice(0, 3000).map((x) => h('option', { value: x.id, selected: patient?.id === x.id }, `${x.full_name}${x.file_number ? ' (' + x.file_number + ')' : ''}`)));
      const nm = h('input', { placeholder: 'اسم المريض الجديد' }), ph = h('input', { type: 'tel', placeholder: 'الموبايل' });
      const newBox = h('div', {}, h('label', { class: 'f' }, 'الاسم', nm), h('label', { class: 'f' }, 'الموبايل', ph));
      const sync = () => { newBox.style.display = sel.value ? 'none' : ''; }; sel.onchange = sync; sync();
      const t0 = new Date(Date.now() + 15 * 60000); t0.setMinutes(Math.ceil(t0.getMinutes() / 15) * 15, 0, 0);
      const when = h('input', { type: 'datetime-local', value: new Date(t0 - t0.getTimezoneOffset() * 60000).toISOString().slice(0, 16) });
      const mins = h('input', { type: 'number', value: 30, min: 5, step: 5 });
      const doc = h('select', {}, h('option', { value: '' }, (docs || []).length ? '— اختار الطبيب —' : '— بدون تحديد —'), ...(docs || []).map((x) => h('option', { value: x.doctor_id, selected: (docs || []).length === 1 }, x.label)));
      const why = h('input', { placeholder: 'سبب الزيارة (اختياري)' });
      formModal('📅 حجز والنت فاصل', [{ full: true, node: h('div', {},
        h('p', { class: 'muted', style: 'margin-top:0;font-size:12px' }, 'الحجز هيتحفظ على الجهاز ويترفع أول ما النت يرجع. لو الميعاد اتاخد في الوقت ده هيظهرلك تنبيه.'),
        h('label', { class: 'f' }, 'المريض', sel), newBox, h('label', { class: 'f' }, 'الميعاد', when), h('label', { class: 'f' }, 'المدة (دقيقة)', mins),
        h('label', { class: 'f' }, 'الطبيب', doc), h('label', { class: 'f' }, 'السبب', why)) }],
      async () => {
        const pid = sel.value || null; const px = pts.find((x) => x.id === pid);
        if (!pid && !nm.value.trim()) throw new Error('اختار المريض أو اكتب اسم المريض الجديد');
        if ((docs || []).length && !doc.value) throw new Error('اختار الطبيب — كل موعد لازم يبقى على طبيب عشان يظهر عنده');
        const s0 = new Date(when.value); if (isNaN(s0)) throw new Error('اختار الميعاد');
        const s1 = new Date(s0.getTime() + (+mins.value || 30) * 60000);
        enqueue({ type: 'book', patient_id: pid, name: px?.full_name || nm.value.trim(), phone: px?.phone || ph.value.trim() || null, starts_at: s0.toISOString(), ends_at: s1.toISOString(),
          doctor: doc.value || null, reason: why.value || null, source: 'walk_in', label: (px?.full_name || nm.value.trim()) + ' ' + tm(s0.toISOString()) });
        toast('📴 اتسجل الحجز على الجهاز'); draw();
      });
    };
    const tabs = [['all', 'الكل', live.length], ['wait', '⏳ لسه ماوصلوش', G.wait.length], ['here', '🪑 في الانتظار', G.here.length], ['chair', '🦷 مع الدكتور', G.chair.length], ['done', '🏁 خلصوا', G.done.length]];
    const list = filter === 'all' ? live : G[filter];
    const needNext = G.done.filter((a) => !hasNext.has(a.patient_id)).length;
    wrap.replaceChildren(
      h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;margin-bottom:10px' },
        can('patients.write') && !offline() ? h('button', { class: 'btn', onclick: () => newPatient((id) => go('patient/' + id)) }, '＋ مريض جديد') : null,
        can('appointments.write') ? h('button', { class: 'btn primary', onclick: () => offline() ? offlineBook(null) : bookAppointment(null, draw) }, '＋ حجز') : null,
        h('span', { class: 'spacer' }), h('button', { class: 'btn sm', onclick: draw }, '🔄 تحديث')),
      res.fromCache ? h('div', { class: 'muted', style: 'font-size:12px;margin:-4px 0 8px' }, '📴 بيانات آخر تحميل: ' + new Date(res.at).toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit' })) : null,
      h('div', { style: 'display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:10px' },
        ...[['⏳', 'لسه', G.wait.length], ['🪑', 'منتظر', G.here.length], ['🦷', 'مع الدكتور', G.chair.length], ['🏁', 'خلصوا', G.done.length]].map(([i, l, n]) =>
          h('div', { class: 'card', style: 'margin:0;padding:8px;text-align:center' }, h('div', { style: 'font-size:20px;font-weight:700' }, n), h('div', { class: 'muted', style: 'font-size:11px' }, i + ' ' + l)))),
      needNext ? h('div', { class: 'alert', style: 'background:#fff7ed;color:#9a3412' }, `📅 ${needNext} مريض خلصوا النهارده ومالهمش ميعاد جاي — احجزلهم قبل ما يمشوا`) : null,
      h('div', { class: 'tabs', style: 'margin-bottom:8px;overflow-x:auto;flex-wrap:nowrap' }, ...tabs.map(([k, t, n]) => h('button', { class: k === filter ? 'active' : '', onclick: () => { filter = k; draw(); } }, `${t} (${n})`))),
      list.length ? null : h('div', { class: 'card empty' }, filter === 'all' ? 'مفيش مواعيد النهارده' : 'مفيش حد هنا دلوقتي'),
      ...list.map(card));
  };
  await draw();
  const offSub = onOfflineChange(() => { if (!document.body.contains(wrap)) return offSub(); draw().catch(() => {}); });
  const timer = setInterval(() => { if (!document.body.contains(wrap)) return clearInterval(timer); draw().catch(() => {}); }, 60000);
  return wrap;
}
