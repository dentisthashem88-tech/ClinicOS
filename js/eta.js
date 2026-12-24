/* ETA e-invoice (Egyptian Tax Authority) for contract claims.
 * 1) the database builds the invoice document of the claim (clinicos_eta_prepare)
 * 2) the document is serialized the ETA way and signed by the signer on the clinic computer (USB token)
 * 3) the eta-submit function sends it to the tax authority and records the answer. */
import { sb, h, rpc, toast, errText, modal, badge, tr, confirmReason } from './core.js?v=47df7cb-2612241044';

/* ETA serialization: names upper-cased and quoted, values quoted as written, array name repeated before each element */
export function etaSerialize(v, top = true) {
  if (v === null || typeof v !== 'object') return '"' + (typeof v === 'string' ? JSON.stringify(v).slice(1, -1) : JSON.stringify(v)) + '"';
  let out = '';
  for (const [k, val] of Object.entries(v)) {
    if (top && k === 'signatures') continue;
    const K = '"' + k.toUpperCase() + '"';
    if (Array.isArray(val)) { out += K; for (const el of val) out += K + etaSerialize(el, false); }
    else out += K + etaSerialize(val, false);
  }
  return out;
}

export const ETA_STATUS = { prepared: ['جاهزة للإرسال', 'info'], submitting: ['⏳ الإرسال ما اتأكدش', 'warn'], submitted: ['اتبعتت — مستنية المراجعة', 'warn'], valid: ['✅ مقبولة', 'ok'], invalid: ['❌ مرفوضة من المراجعة', 'bad'], rejected: ['❌ اترفضت', 'bad'], cancelled: ['اتلغت', ''] };
export const etaBadge = (st) => st ? badge(...(ETA_STATUS[st] || [st, ''])) : null;

const errList = (e) => {
  if (!e) return '';
  const pick = (x) => x?.message || x?.error || x?.propertyPath && `${x.propertyPath}: ${x.message || ''}` || '';
  const rows = [];
  const walk = (x) => { if (!x || typeof x !== 'object') return; const m = pick(x); if (m) rows.push(m); for (const k of ['details', 'innerError', 'stepResults', 'validationSteps', 'error']) { const c = x[k]; if (Array.isArray(c)) c.forEach(walk); else if (c && typeof c === 'object' && c !== x) walk(c); } };
  walk(e);
  return [...new Set(rows)].slice(0, 8).join(' • ') || JSON.stringify(e).slice(0, 400);
};

async function callFn(body) {
  const { data, error } = await sb.functions.invoke('eta-submit', { body });
  if (error) {
    let msg = error.message;
    try { const j = await error.context?.json?.(); if (j?.error) msg = j.error; } catch { /* ignore */ }
    throw new Error(msg);
  }
  return data;
}

/* check the signer on this computer */
export async function signerPing(url) {
  const r = await fetch(url.replace(/\/$/, '') + '/', { method: 'GET' });
  if (!r.ok) throw new Error('signer ' + r.status);
  return r.json();
}

export async function sendEinvoice(claim, after) {
  const step = h('div', { style: 'font-size:14px;line-height:1.9' });
  const say = (t, tone) => step.append(h('div', { style: tone ? `color:${tone}` : '' }, t));
  const close = modal('🧾 فاتورة إلكترونية — مطالبة #' + claim.claim_number, step, []);
  try {
    say('١. تجهيز الفاتورة…');
    const p = await rpc('clinicos_eta_prepare', { p_claim: claim.id });
    const serialized = etaSerialize(p.document);
    say(`٢. التوقيع بالتوكن على الكمبيوتر ده (هيطلب منك الـ PIN)… — الإجمالي ${p.document.totalAmount} ج.م`);
    let sig;
    try {
      const r = await fetch(p.signer_url.replace(/\/$/, '') + '/sign', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: serialized, label: p.document.internalID }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.signature) throw new Error(j.error || ('signer ' + r.status));
      sig = j.signature;
    } catch (e) {
      throw new Error(e instanceof TypeError ? 'برنامج التوقيع مش شغال على الكمبيوتر ده — شغّل «start-signer» على الكمبيوتر اللي فيه التوكن وجرّب تاني' : 'التوقيع فشل: ' + e.message);
    }
    say('٣. الإرسال لمصلحة الضرائب…');
    const res = await callFn({ action: 'submit', id: p.id, signature: sig });
    if (res.status === 'submitted') {
      say('✅ اتبعتت ومستنية مراجعة المصلحة (عادة دقايق). دوس «تحديث الحالة» بعد شوية.', '#15803d');
      if (res.link) step.append(h('a', { href: res.link, target: '_blank', class: 'btn sm' }, '🔗 الفاتورة على بوابة الضرائب'));
    } else if (res.status === 'unknown') {
      say('⚠️ النت قطع وقت الإرسال، ومش معروف المصلحة استلمتها ولا لأ. ادخل بوابة الضرائب ودوّر على رقم ' + p.document.internalID + ': لو موجودة متبعتهاش تاني. لو مش موجودة، المالك يدوس «مستلمتهاش» قدام المطالبة وبعدين تتبعت تاني.', '#b45309');
    } else say('❌ اترفضت: ' + errList(res.errors), '#b91c1c');
  } catch (e) { say('⚠️ ' + errText(e), '#b91c1c'); }
  step.append(h('div', { style: 'margin-top:10px' }, h('button', { class: 'btn', onclick: () => { close(); after?.(); } }, 'تمام')));
}

export const markNotReceived = (ei, after) => confirmReason('الفاتورة ' + ei.internal_id + ' مش موجودة على بوابة الضرائب؟', async (r) => {
  await rpc('clinicos_eta_mark_not_received', { p_id: ei.id, p_reason: r }); toast('اتعلّمت — تقدر تبعتها تاني'); after?.();
}, 'اتأكدت من البوابة إزاي؟ (مطلوب)');

export async function checkEinvoice(ei, after) {
  try {
    const r = await callFn({ action: 'status', id: ei.id });
    toast(tr('حالة الفاتورة الإلكترونية: ') + tr((ETA_STATUS[r.status] || [r.status])[0]) + (r.errors ? ' — ' + errList(r.errors) : ''), r.status === 'invalid' || r.status === 'rejected');
    if (r.link) window.open(r.link, '_blank');
  } catch (e) { toast(errText(e), true); }
  after?.();
}
export { errList as etaErrors };
