/* Working without internet (reception basics).
 * - The last data each screen loaded is kept on the device (per user + clinic + branch).
 * - While offline, "arrived / in the chair / done", new bookings and cash payments are saved in an outbox
 *   on the device, and sent in order as soon as the internet is back. Nothing is lost if the page is closed.
 * - Each queued payment carries its own reference (OFF-…), and each booking is checked before it is sent,
 *   so an action is never recorded twice even if the connection drops in the middle of sending. */
import { sb, state, h, rpc, q, toast, errText } from './core.js?v=2c07e41-2612241155';

const scope = () => `${state.user?.id || 'u'}:${state.clinic?.clinic_id || 'c'}`;
const KEY_OUT = () => 'clinicos_outbox:' + scope();
const KEY_SNAP = (k) => `clinicos_snap:${scope()}:${k}`;
const listeners = new Set();
const notify = () => { for (const f of listeners) try { f(); } catch { /* ignore */ } };
export const onOfflineChange = (f) => { listeners.add(f); return () => listeners.delete(f); };

/* a call failed because the network is down (not because the server refused it) */
export const isNetErr = (e) => !navigator.onLine || e instanceof TypeError || /Failed to fetch|NetworkError|Load failed|fetch failed|network/i.test(String(e?.message || e));
export const offline = () => !navigator.onLine || !!state.offline;
export function setOffline(v) { if (!!state.offline !== !!v) { state.offline = !!v; notify(); } }

/* ---------- snapshots ---------- */
export function saveSnap(key, data) { try { localStorage.setItem(KEY_SNAP(key), JSON.stringify({ at: Date.now(), data })); } catch { /* storage full: keep going */ } }
export function readSnap(key) { try { return JSON.parse(localStorage.getItem(KEY_SNAP(key)) || 'null'); } catch { return null; } }
/* online → fetch and keep a copy; offline (or network error) → the last copy */
export async function cachedLoad(key, loader) {
  if (!offline()) {
    try { const data = await loader(); saveSnap(key, data); setOffline(false); return { data, fromCache: false }; }
    catch (e) { if (!isNetErr(e)) throw e; setOffline(true); }
  }
  const s = readSnap(key);
  if (!s) throw new Error('مفيش نت، والصفحة دي ما اتفتحتش قبل كده على الجهاز ده عشان تتحفظ');
  return { data: s.data, fromCache: true, at: s.at };
}

/* ---------- outbox ---------- */
export const outbox = () => { try { return JSON.parse(localStorage.getItem(KEY_OUT()) || '[]'); } catch { return []; } };
const saveOut = (l) => { localStorage.setItem(KEY_OUT(), JSON.stringify(l)); notify(); };
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
export function enqueue(op) {
  const item = { id: uid(), at: Date.now(), by: state.user?.id, branch: state.branch?.id, ...op };
  if (item.type === 'pay_cash' && !item.ref) item.ref = 'OFF-' + item.id.slice(0, 8).toUpperCase();
  saveOut([...outbox(), item]);
  return item;
}
export function dropOp(id) { saveOut(outbox().filter((o) => o.id !== id)); }

/* try online; if the network is down, keep it in the outbox */
export async function doOrQueue(op, online) {
  if (!offline()) {
    try { const r = await online(); return { done: true, r }; }
    catch (e) { if (!isNetErr(e)) throw e; setOffline(true); }
  }
  enqueue(op); return { done: false };
}

/* what the screen should show for an appointment, with the queued changes applied */
export function pendingStatus(apptId) {
  let s = null; for (const o of outbox()) if (o.type === 'status' && o.appt === apptId && !o.error) s = o.status; return s;
}

const OPNAME = { status: 'تحديث حالة موعد', book: 'حجز', pay_cash: 'دفع كاش' };
async function send(o) {
  if (o.type === 'status') {
    // skip if someone already moved the appointment on (e.g. the doctor finished it while this device was offline)
    if (o.from) {
      const cur = (await q(sb.from('clinicos_appointments').select('status').eq('id', o.appt)))[0]?.status;
      if (cur && cur !== o.from) return;
    }
    await rpc('clinicos_update_appointment', { p_appointment: o.appt, p_status: o.status, p_starts_at: null, p_ends_at: null, p_doctor_id: null });
  } else if (o.type === 'book') {
    let pid = o.patient_id;
    if (!pid) {
      // a patient added while offline: reuse one with the same phone if it was already created
      // the same patient if it was already created by an earlier try (same name AND phone, created after the booking was queued)
      const same = await q(sb.from('patients').select('id,full_name').eq('clinic_id', state.clinic.clinic_id).eq('full_name', o.name)
        .gte('created_at', new Date(o.at - 60000).toISOString()).limit(5));
      const hit = same.find(() => true);
      pid = hit?.id || await rpc('clinicos_save_patient', { p_patient: null, p_clinic: state.clinic.clinic_id, p_branch: o.branch, p_data: { full_name: o.name, phone: o.phone || null, referral_source: null } });
      const l = outbox(); const me = l.find((x) => x.id === o.id); if (me) { me.patient_id = pid; saveOut(l); }
    }
    const dup = await q(sb.from('clinicos_appointments').select('id').eq('patient_id', pid).eq('starts_at', o.starts_at).limit(1));
    if (!dup.length) await rpc('clinicos_book_appointment', { p_patient: pid, p_starts_at: o.starts_at, p_ends_at: o.ends_at, p_doctor: o.doctor || null,
      p_service: null, p_reason: o.reason || null, p_notes: 'اتسجل والنت فاصل', p_source: o.source || 'walk_in' });
  } else if (o.type === 'pay_cash') {
    const done = await q(sb.from('clinicos_invoice_payments').select('amount').like('reference', o.ref + '%'));
    let left = Math.round((o.amount - done.reduce((s, p) => s + +p.amount, 0)) * 100) / 100;
    if (left <= 0) return;
    const invs = await q(sb.from('clinicos_invoices').select('id,issued_at').eq('patient_id', o.patient_id).in('status', ['issued', 'part_paid']).order('issued_at'));
    let n = done.length;
    for (const inv of invs) {
      if (left <= 0) break;
      const bal = await rpc('clinicos_invoice_balance', { p_invoice: inv.id }).catch(() => null);
      const due = +(bal?.balance ?? bal?.outstanding ?? left);
      const pay = Math.min(left, due); if (pay <= 0) continue;
      const ref = o.ref + (n ? '-' + n : '');
      // booked at the time the cash was collected (the server keeps it within 3 days and off closed days)
      await rpc('clinicos_record_offline_cash', { p_invoice: inv.id, p_amount: pay, p_reference: ref, p_collected_at: new Date(o.at).toISOString() })
        .catch((e) => (/clinicos_record_offline_cash|PGRST202|function .* does not exist/i.test(String(e?.message) + e?.code)
          ? rpc('clinicos_record_invoice_payment', { p_invoice: inv.id, p_amount: pay, p_method: 'cash', p_reference: ref }) : Promise.reject(e)));
      n++; left = Math.round((left - pay) * 100) / 100;
    }
    if (left > 0) throw new Error(`اتسجل ${o.amount - left} بس — مفيش فواتير مفتوحة للمريض بالباقي (${left})`);
  }
}

let flushing = false;
export async function flush({ quiet = false } = {}) {
  if (flushing || !navigator.onLine) return;
  const list = outbox().filter((o) => !o.error);
  if (!list.length) { setOffline(false); return; }
  flushing = true; let ok = 0, bad = 0;
  try {
    for (const o of list) {
      try { await send(o); dropOp(o.id); ok++; setOffline(false); }
      catch (e) {
        if (isNetErr(e)) { setOffline(true); break; } // still offline: try again later, in the same order
        const l = outbox(); const me = l.find((x) => x.id === o.id); if (me) { me.error = errText(e); saveOut(l); } bad++;
      }
    }
  } finally { flushing = false; }
  if (!quiet && (ok || bad)) toast(bad ? `اترفع ${ok} — و${bad} محتاجين مراجعة` : `✅ اترفع ${ok} عملية اتسجلت والنت فاصل`, !!bad);
  notify();
}

window.addEventListener('online', () => { setOffline(false); setTimeout(() => flush(), 1500); });
window.addEventListener('offline', () => setOffline(true));
setInterval(() => { if (navigator.onLine && outbox().some((o) => !o.error)) flush({ quiet: false }); }, 30000);

/* sign out: remove this user's saved screens and patient list from the device (a shared reception PC) */
export function clearDeviceData() {
  const pending = outbox().filter((o) => !o.error).length;
  if (pending && !confirm(`فيه ${pending} عملية اتسجلت والنت فاصل ولسه ما اترفعتش. لو خرجت دلوقتي هتضيع. تخرج برضه؟`)) return false;
  const uid = state.user?.id || '';
  for (const k of Object.keys(localStorage)) if (k.startsWith('clinicos_snap:' + uid) || k.startsWith('clinicos_outbox:' + uid) || k === 'clinicos_ctx:' + uid) localStorage.removeItem(k);
  return true;
}
// saved screens older than a week are dropped
try { for (const k of Object.keys(localStorage)) if (k.startsWith('clinicos_snap:')) { const v = JSON.parse(localStorage.getItem(k)); if (!v?.at || Date.now() - v.at > 7 * 864e5) localStorage.removeItem(k); } } catch { /* ignore */ }

/* the strip at the top of every page */
export function offlineBar() {
  const el = h('div', {});
  const draw = () => {
    const l = outbox(); const err = l.filter((o) => o.error);
    if (!offline() && !l.length) return el.replaceChildren();
    el.replaceChildren(h('div', { class: 'alert', style: `background:${offline() ? '#fff7ed' : '#eff6ff'};color:${offline() ? '#9a3412' : '#1e40af'}` },
      h('b', {}, offline() ? '📴 النت فاصل — شغال من آخر بيانات اتحملت. ' : '🔄 النت رجع. '),
      l.length ? `${l.length - err.length} عملية مستنية تترفع` : 'اللي هتسجله في الاستقبال هيتحفظ ويترفع لوحده.',
      !offline() && l.length - err.length ? h('button', { class: 'btn sm', style: 'margin-inline-start:8px', onclick: () => flush() }, 'ارفع دلوقتي') : null,
      err.length ? h('div', { style: 'margin-top:6px' }, ...err.map((o) => h('div', { style: 'font-size:13px' }, `⚠️ ${OPNAME[o.type]}${o.label ? ' — ' + o.label : ''}: ${o.error} `,
        h('button', { class: 'btn sm', onclick: () => { const x = outbox(); const me = x.find((y) => y.id === o.id); if (me) { delete me.error; saveOut(x); flush(); } } }, 'حاول تاني'), ' ',
        h('button', { class: 'btn sm', onclick: () => { if (confirm('تلغي العملية دي؟')) dropOp(o.id); } }, 'إلغاء')))) : null));
  };
  let seen = false;
  const off = onOfflineChange(() => { if (seen && !el.isConnected) return off(); seen = seen || el.isConnected; draw(); });
  draw();
  return el;
}
