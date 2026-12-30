/* Attendance rules: location / QR check-in, late-early-overtime-absence adjustments with owner approval. */
import { sb, state, h, q, rpc, run, toast, table, form, formData, formModal, modal, money, d, statusBadge, badge, today, daysAgo, errText, printDoc, esc, exportBtn, exportCSV, dw, tm } from '../core.js?v=ccc2b68-2612291133';

/* ---------- phone helpers ---------- */
export function getPos() {
  return new Promise((res) => {
    if (!navigator.geolocation) return res({ error: 'unsupported' });
    navigator.geolocation.getCurrentPosition(
      (p) => res({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }),
      (e) => res({ error: e.code === 1 ? 'denied' : 'unavailable' }),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  });
}
const POS_ERR = {
  denied: 'الموبايل رافض يدّي الموقع. على الآيفون: الإعدادات ← الخصوصية ← خدمات الموقع ← Safari ← "أثناء الاستخدام"، وبعدين حاول تاني.',
  unavailable: 'مش قادر يحدد موقعك دلوقتي — شغّل الـ GPS وحاول تاني جنب الشباك.',
  unsupported: 'المتصفح ده مش بيدعم تحديد الموقع.',
};
const QR_KEY = (b) => 'clinicos_qr_' + b;
const QR_TTL = 15 * 60 * 1000;           // a scan is valid for 15 minutes
export const saveScan = (b, t) => sessionStorage.setItem(QR_KEY(b), JSON.stringify({ t, at: Date.now() }));
const scanned = (b) => { try { const s = JSON.parse(sessionStorage.getItem(QR_KEY(b)) || 'null'); return s && Date.now() - s.at < QR_TTL ? s.t : null; } catch { return null; } };

/* ---------- in-app QR scanner ----------
   The phone's own camera app often won't open the poster link (or opens it in another browser where the
   staff member isn't signed in), so check-in/out can read the poster QR right inside the app. */
let jsqrP = null;
const loadJsQR = () => (jsqrP ||= import('https://esm.sh/jsqr@1.4.0').then((m) => m.default || m).catch(() => { jsqrP = null; return null; }));
/** token from a scanned poster link (#/checkin?b=..&t=..) when it belongs to this branch */
function tokenFromQr(text, branch) {
  try {
    const u = new URL(String(text).trim());
    const p = new URLSearchParams((u.hash.split('?')[1]) || u.search.slice(1));
    if (p.get('t') && (!branch || !p.get('b') || p.get('b') === branch)) return p.get('t');
  } catch { /* not a link */ }
  return null;
}
/** Opens the camera inside the app and resolves with the clinic QR token (or null if closed). */
export function scanQrInApp(branch) {
  return new Promise(async (resolve) => {
    if (!navigator.mediaDevices?.getUserMedia) return resolve(null);
    const video = h('video', { playsinline: true, muted: true, autoplay: true, style: 'width:100%;max-height:60vh;border-radius:10px;background:#000' });
    video.muted = true; video.setAttribute('playsinline', '');
    const msg = h('p', { class: 'muted', style: 'text-align:center' }, 'وجّه الكاميرا على كود QR المعلّق في العيادة…');
    let stream = null, done = false;
    const finish = (tok) => {
      if (done) return; done = true;
      try { stream?.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
      close(); resolve(tok);
    };
    const close = modal('📷 امسح كود العيادة', h('div', {}, video, msg));
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    } catch (e) {
      msg.textContent = 'الموبايل رافض يفتح الكاميرا. اسمح للبرنامج بالكاميرا من إعدادات المتصفح (رمز القفل جنب العنوان ← الكاميرا ← سماح) وحاول تاني.';
      done = true; resolve(null); return;
    }
    video.srcObject = stream;
    try { await video.play(); } catch { /* autoplay handles it */ }
    let detector = null;
    try { if ('BarcodeDetector' in window) detector = new window.BarcodeDetector({ formats: ['qr_code'] }); } catch { detector = null; }
    const jsQR = detector ? null : await loadJsQR();
    if (!detector && !jsQR) { msg.textContent = 'مش قادر أشغّل قارئ الكود — اتأكد إن النت شغال وحاول تاني.'; }
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true });
    let wrong = false;
    const tick = async () => {
      if (done) return;
      if (!video.isConnected) return finish(null);           // window closed with «إغلاق»
      try {
        if (video.readyState >= 2 && video.videoWidth) {
          let text = null;
          if (detector) { const r = await detector.detect(video); text = r?.[0]?.rawValue || null; }
          else if (jsQR) {
            const w = Math.min(640, video.videoWidth), hh = Math.round(video.videoHeight * w / video.videoWidth);
            canvas.width = w; canvas.height = hh; ctx.drawImage(video, 0, 0, w, hh);
            const img = ctx.getImageData(0, 0, w, hh); text = jsQR(img.data, w, hh, { inversionAttempts: 'dontInvert' })?.data || null;
          }
          if (text) {
            const tok = tokenFromQr(text, branch);
            if (tok) { saveScan(branch, tok); return finish(tok); }
            if (!wrong) { wrong = true; msg.textContent = 'الكود ده مش كود حضور العيادة — وجّه الكاميرا على الكود المعلّق جنب الباب.'; }
          }
        }
      } catch { /* keep trying */ }
      setTimeout(tick, 250);
    };
    tick();
  });
}

/** Check in or out, collecting location and QR proof when the branch requires them. */
export async function punch(kind, clinic, branch) {
  const rules = await rpc('clinicos_branch_checkin_rules', { p_branch: branch }).catch(() => null) || {};
  let token = scanned(branch);
  if (rules.require_qr && !token) token = await scanQrInApp(branch);
  if (rules.require_qr && !token) throw new Error('scan the clinic QR code');
  let pos = {};
  if (rules.require_location) {
    toast('جارِ تحديد موقعك…');
    pos = await getPos();
    if (pos.error) throw new Error(POS_ERR[pos.error]);
  }
  const loc = { p_lat: pos.lat ?? null, p_lng: pos.lng ?? null, p_accuracy: pos.acc ?? null, p_token: token };
  if (kind === 'in') await rpc('clinicos_check_in', { p_clinic: clinic, p_branch: branch, ...loc });
  else await rpc('clinicos_check_out', { p_clinic: clinic, ...loc });
}

/* ---------- #/checkin?b=..&t=.. — the page the QR poster opens ---------- */
export async function checkinPage({ params }) {
  const b = params.b;
  if (b && params.t) { saveScan(b, params.t); history.replaceState(null, '', '#/checkin?b=' + b); }
  const ctx = state.contexts.find((c) => (c.branches || []).some((x) => x.id === b));
  if (!ctx) return h('div', { class: 'card empty' }, 'الكود ده مش تابع لعيادة حسابك مسجّل فيها.');
  if (ctx.clinic_id !== state.clinic.clinic_id) { localStorage.setItem('clinic', ctx.clinic_id); localStorage.setItem('branch', b); location.reload(); return h('div', {}); }
  const br = ctx.branches.find((x) => x.id === b);
  const mine = (await q(sb.from('clinicos_employees').select('id, full_name').eq('clinic_id', ctx.clinic_id).eq('user_id', state.user.id)))[0];
  if (!mine) return h('div', { class: 'card empty' }, 'حسابك غير مرتبط بملف موظف — اطلب من الإدارة إضافتك.');
  const todayRow = (await q(sb.from('clinicos_attendance').select('*').eq('employee_id', mine.id).eq('work_date', today())))[0];
  const box = h('div', { class: 'card', style: 'text-align:center;max-width:460px;margin:auto' });
  const btn = (txt, kind, cls) => h('button', { class: 'btn ' + cls, style: 'font-size:22px;padding:18px;width:100%;margin:8px 0', onclick: (e) => {
    e.target.disabled = true;
    run(async () => { try { await punch(kind, ctx.clinic_id, b); } finally { e.target.disabled = false; } location.hash = '#/hr'; }, kind === 'in' ? '✅ تم تسجيل الحضور' : '🚪 تم تسجيل الانصراف');
  } }, txt);
  box.append(h('h2', {}, '🕒 ' + br.name), h('p', {}, 'أهلاً ' + mine.full_name),
    todayRow?.check_out ? h('p', { class: 'muted' }, 'سجلت حضورك وانصرافك النهارده بالفعل ✅')
      : todayRow?.check_in ? btn('🚪 تسجيل الانصراف', 'out', 'danger') : btn('✅ تسجيل الحضور', 'in', 'primary'),
    h('p', { class: 'muted', style: 'font-size:13px' }, 'هيطلب منك الموبايل إذن الموقع — اختار "سماح".'));
  return box;
}

/* ---------- HR tab: adjustments for the owner ---------- */
const KIND = { late: '⏰ تأخير', early: '🏃 انصراف مبكر', absence: '❌ غياب', overtime: '➕ وقت إضافي' };
const ADJ_ST = { pending: ['في انتظار قرارك', 'warn'], approved: ['مؤكد', 'ok'], waived: ['ملغي', ''] };
export async function adjustmentsTab({ c, emps, draw }) {
  const isOwner = state.clinic.role === 'owner';
  let month = today().slice(0, 7), filter = 'pending', emp = '';
  const empSel = h('select', { style: 'width:auto', onchange: (e) => { emp = e.target.value; load(); } }, h('option', { value: '' }, '👥 كل الموظفين'));
  const box = h('div', {});
  const range = () => { const m0 = month + '-01'; const end = new Date(+month.slice(0, 4), +month.slice(5, 7), 0).getDate(); return [m0, month + '-' + String(end).padStart(2, '0')]; };
  const load = async () => {
    const [from, to] = range();
    let [rows, es, att] = await Promise.all([q(sb.from('clinicos_attendance_adjustments').select('*').eq('clinic_id', c).gte('work_date', from).lte('work_date', to).order('work_date')), emps(),
      q(sb.from('clinicos_attendance').select('employee_id,work_date,check_in,check_out').eq('clinic_id', c).gte('work_date', from).lte('work_date', to)).catch(() => [])]);
    const names = Object.fromEntries(es.map((e) => [e.id, e.full_name]));
    if (empSel.options.length === 1) for (const e of es.slice().sort((a, b) => (a.full_name || '').localeCompare(b.full_name || '', 'ar'))) empSel.append(h('option', { value: e.id }, e.full_name));
    if (emp) rows = rows.filter((r) => r.employee_id === emp);
    const punch = Object.fromEntries(att.map((a) => [a.employee_id + '|' + a.work_date, a]));
    const inT = (r) => tm(punch[r.employee_id + '|' + r.work_date]?.check_in) || '—', outT = (r) => tm(punch[r.employee_id + '|' + r.work_date]?.check_out) || '—';
    const shown = filter === 'all' ? rows : rows.filter((r) => r.status === filter);
    const decide = (ids, action, amount = null, note = null) => run(async () => { await rpc('clinicos_hr_decide', { p_ids: ids, p_action: action, p_amount: amount, p_note: note }); load(); },
      { approve: 'تم التأكيد', waive: 'تم الإلغاء', reopen: 'رجع للمراجعة' }[action]);
    const reduce = (r) => formModal('تخفيض ' + KIND[r.kind] + ' — ' + names[r.employee_id], [
      { k: 'a', t: `المبلغ بعد التخفيض (المحسوب ${money(r.computed_amount)})`, type: 'number', step: 'any', req: true, value: r.approved_amount ?? r.computed_amount },
      { k: 'n', t: 'ملاحظة (اختياري)', full: true }],
      async (v) => { await rpc('clinicos_hr_decide', { p_ids: [r.id], p_action: 'approve', p_amount: +v.a, p_note: v.n || null }); toast('تم'); load(); });
    // per employee totals (approved only)
    const tot = {};
    for (const r of rows) {
      const t = tot[r.employee_id] ||= { ded: 0, ot: 0, pend: 0 };
      if (r.status === 'pending') t.pend++;
      if (r.status === 'approved') r.kind === 'overtime' ? (t.ot += +r.approved_amount) : (t.ded += +r.approved_amount);
    }
    const pendIds = rows.filter((r) => r.status === 'pending').map((r) => r.id);
    box.replaceChildren(
      h('h3', {}, emp ? 'الإجمالي المؤكد — ' + (names[emp] || '') : 'الإجمالي المؤكد لكل موظف'),
      table([{ t: 'الموظف', f: (e) => names[e] }, { t: 'خصومات مؤكدة', f: (e) => h('b', { style: 'color:#b42318' }, money(tot[e].ded)) },
        { t: 'إضافي مؤكد', f: (e) => h('b', { style: 'color:#15803d' }, money(tot[e].ot)) }, { t: 'بنود معلّقة', f: (e) => tot[e].pend || '' }], Object.keys(tot), 'مفيش تأخير ولا إضافي في الشهر ده — اضغط "احسب الشهر"'),
      h('div', { class: 'row', style: 'margin:14px 0 6px;flex-wrap:wrap' }, h('h3', { style: 'margin:0' }, 'البنود'),
        h('select', { style: 'width:auto', onchange: (e) => { filter = e.target.value; load(); } },
          [['pending', 'المعلّقة'], ['approved', 'المؤكدة'], ['waived', 'الملغية'], ['all', 'الكل']].map(([v, t]) => h('option', { value: v, selected: v === filter }, t))),
        h('span', { class: 'spacer' }),
        isOwner && pendIds.length ? h('button', { class: 'btn primary', onclick: () => { if (confirm(`تأكيد كل البنود المعلّقة (${pendIds.length}) بالمبالغ المحسوبة؟`)) decide(pendIds, 'approve'); } }, `✅ تأكيد كل المعلّق (${pendIds.length})`) : null,
        exportBtn('تصدير', async () => exportCSV('attendance-adjustments-' + month + (emp ? '-' + (names[emp] || '').replace(/\s+/g, '_') : ''), [{ t: 'الموظف', f: (r) => names[r.employee_id] }, { t: 'اليوم', f: (r) => dw(r.work_date) }, { t: 'حضور', f: inT }, { t: 'انصراف', f: outT }, { t: 'النوع', f: (r) => KIND[r.kind] },
          { t: 'دقائق', k: 'minutes' }, { t: 'المحسوب', k: 'computed_amount' }, { t: 'المعتمد', k: 'approved_amount' }, { t: 'الحالة', f: (r) => ADJ_ST[r.status][0] }, { t: 'ملاحظة', k: 'note' }], rows))),
      table([{ t: 'الموظف', f: (r) => names[r.employee_id] }, { t: 'اليوم', f: (r) => dw(r.work_date) }, { t: 'حضور', f: inT }, { t: 'انصراف', f: outT }, { t: 'النوع', f: (r) => KIND[r.kind] },
        { t: 'المدة', f: (r) => r.kind === 'absence' ? 'يوم' : r.minutes + ' د' },
        { t: 'المحسوب', f: (r) => money(r.computed_amount) },
        { t: 'المعتمد', f: (r) => r.status === 'pending' ? '—' : h('b', {}, money(r.approved_amount)) },
        { t: 'الحالة', f: (r) => h('span', {}, badge(...ADJ_ST[r.status]), r.payroll_run_id ? ' ' : '', r.payroll_run_id ? badge('في المرتب', 'info') : '', r.note ? h('div', { class: 'muted', style: 'font-size:12px' }, r.note) : '') },
        { t: '', f: (r) => !isOwner ? '' : r.status === 'pending' ? h('div', { class: 'row', style: 'gap:4px' },
          h('button', { class: 'btn sm primary', onclick: () => decide([r.id], 'approve') }, 'تأكيد'),
          h('button', { class: 'btn sm', onclick: () => reduce(r) }, r.kind === 'overtime' ? 'تعديل' : 'تخفيض'),
          h('button', { class: 'btn sm danger', onclick: () => decide([r.id], 'waive') }, 'إلغاء'))
          : h('button', { class: 'btn sm', onclick: () => decide([r.id], 'reopen') }, '↩️ مراجعة تاني') }], shown, 'لا توجد بنود'));
  };
  const mI = h('input', { type: 'month', value: month, style: 'width:auto', onchange: (e) => { month = e.target.value; load(); } });
  const compute = h('button', { class: 'btn', onclick: () => run(async () => { const [f, t] = range(); await rpc('clinicos_hr_compute', { p_clinic: c, p_from: f, p_to: t }); await load(); }, 'تم الحساب') }, '🔄 احسب الشهر');
  await rpc('clinicos_hr_compute', { p_clinic: c, p_from: range()[0], p_to: range()[1] }).catch(() => {});   // keep it fresh on open
  await load();
  return h('div', {}, h('div', { class: 'row', style: 'flex-wrap:wrap' }, mI, empSel, compute),
    h('p', { class: 'muted' }, isOwner ? 'البرنامج بيحسب التأخير والانصراف المبكر والغياب والوقت الإضافي من الحضور والشيفت. أي بند مش بيتخصم أو يتضاف للمرتب غير لما تأكده. الأيام اللي فيها إذن أو إجازة معتمدة مش بتتحسب.'
      : 'القرار (تأكيد / تخفيض / إلغاء) لمالك العيادة فقط.'), box);
}

/** "My adjustments" list for the employee's own tab. */
export async function myAdjustments(empId) {
  const [rows, att] = await Promise.all([q(sb.from('clinicos_attendance_adjustments').select('*').eq('employee_id', empId).gte('work_date', daysAgo(62)).order('work_date', { ascending: false })),
    q(sb.from('clinicos_attendance').select('work_date,check_in,check_out').eq('employee_id', empId).gte('work_date', daysAgo(62))).catch(() => [])]);
  const punch = Object.fromEntries(att.map((a) => [a.work_date, a]));
  return h('div', {}, h('h3', {}, 'الخصومات والإضافي (آخر شهرين)'),
    table([{ t: 'اليوم', f: (r) => dw(r.work_date) }, { t: 'حضور', f: (r) => tm(punch[r.work_date]?.check_in) || '—' }, { t: 'انصراف', f: (r) => tm(punch[r.work_date]?.check_out) || '—' },
      { t: 'النوع', f: (r) => KIND[r.kind] }, { t: 'المدة', f: (r) => r.kind === 'absence' ? 'يوم' : r.minutes + ' د' },
      { t: 'المبلغ', f: (r) => money(r.status === 'pending' ? r.computed_amount : r.approved_amount) }, { t: 'الحالة', f: (r) => badge(...ADJ_ST[r.status]) }], rows, 'لا يوجد'));
}

export const PROOF = { qr: '📷 QR', gps: '📍 موقع', 'qr+gps': '📷📍 QR + موقع', self: 'ذاتي' };

/* ---------- Settings: per-branch check-in rules + QR poster ---------- */
let qrMod = null, qrP = null;
const loadQr = () => (qrP ||= import('https://esm.sh/qrcode-generator@1.4.4').then((m) => (qrMod = m.default || m)).catch(() => { qrP = null; return null; }));
const checkinUrl = (b, t) => location.origin + location.pathname.replace(/index\.html$/, '') + '#/checkin?b=' + b + '&t=' + t;

export async function branchCheckinCard() {
  const c = state.clinic.clinic_id;
  loadQr();                                               // preload so printing stays inside the tap (iPhone)
  const card = h('div', { class: 'card' });
  const draw = async () => {
    const rows = await q(sb.from('clinicos_branch_checkin').select('*').eq('clinic_id', c));
    const branches = (state.clinic.branches || []).filter((b) => b.status === 'active');
    const one = (b) => {
      const k = rows.find((r) => r.branch_id === b.id) || {};
      const f = form([{ k: 'geo_radius_m', t: 'المسافة المسموحة حوالين العيادة (متر)', type: 'number', value: k.geo_radius_m ?? 150 },
        { k: 'require_location', t: 'لازم يكون في العيادة (الموقع)', type: 'checkbox', value: !!k.require_location },
        { k: 'require_qr', t: 'لازم يمسح كود QR المعلّق في العيادة', type: 'checkbox', value: !!k.require_qr }]);
      const save = (extra = {}) => rpc('clinicos_set_branch_checkin', { p_branch: b.id, p_data: { ...formData(f), geo_radius_m: +formData(f).geo_radius_m || 150, ...extra } });
      const poster = () => {
        if (!k.token) return toast('احفظ الإعدادات الأول', true);
        const lib = qrMod;
        if (!lib) { loadQr(); return toast('جارِ تجهيز الكود — اضغط طباعة تاني بعد ثانية', true); }
        const url = checkinUrl(b.id, k.token);
        let svg = '';
        if (lib) { const qr = lib(0, 'M'); qr.addData(url); qr.make(); svg = qr.createSvgTag({ cellSize: 9, margin: 2, scalable: true }); }
        printDoc('كود الحضور — ' + b.name, `<div style="text-align:center">
          <h2 style="font-size:30px;margin:6px">📲 تسجيل الحضور والانصراف</h2><p style="font-size:20px">${esc(b.name)}</p>
          <div style="width:360px;margin:16px auto">${svg}</div>
          <p style="font-size:20px">افتح كاميرا الموبايل ووجّهها على الكود، واضغط على الرابط اللي يظهر</p>
          <p style="font-size:15px;color:#888">الكود ده خاص بالعيادة — ممنوع تصويره أو مشاركته</p></div>`);
      };
      return h('div', { style: 'border:1px solid #e3e8ee;border-radius:10px;padding:12px;margin-top:10px' },
        h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' }, h('b', {}, b.name),
          k.geo_lat != null ? badge('📍 الموقع متسجّل', 'ok') : badge('📍 الموقع مش متحدد', 'warn'),
          k.require_location ? badge('الموقع مطلوب', 'info') : null, k.require_qr ? badge('QR مطلوب', 'info') : null,
          k.geo_lat != null ? h('a', { href: `https://maps.google.com/?q=${k.geo_lat},${k.geo_lng}`, target: '_blank' }, 'عرض على الخريطة') : null),
        f,
        h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;margin-top:8px' },
          h('button', { class: 'btn', onclick: () => run(async () => {
            toast('جارِ تحديد موقعك — خليك جوه العيادة…');
            const p = await getPos(); if (p.error) throw new Error(POS_ERR[p.error]);
            if (p.acc > 100 && !confirm(`دقة الموقع ضعيفة (±${Math.round(p.acc)} متر). تحفظه برضه؟ الأفضل تقرّب من الشباك وتحاول تاني.`)) return;
            await save({ geo_lat: p.lat, geo_lng: p.lng }); await draw();
          }, 'تم حفظ موقع العيادة') }, '📍 حدد موقع العيادة من مكاني الحالي'),
          h('button', { class: 'btn primary', onclick: () => run(async () => { await save(); await draw(); }, 'تم الحفظ') }, 'حفظ'),
          k.token ? h('button', { class: 'btn', onclick: poster }, '🖨️ طباعة كود QR') : null,
          k.token ? h('button', { class: 'btn danger', onclick: () => { if (confirm('تغيير الكود هيوقف الكود المطبوع القديم، ولازم تطبع الجديد وتعلّقه. متأكد؟')) run(async () => { await save({ rotate_token: true }); await draw(); }, 'تم تغيير الكود — اطبع الجديد'); } }, '🔄 تغيير الكود') : null));
    };
    card.replaceChildren(h('h2', {}, '📍 الحضور بالموقع وكود QR'),
      h('p', { class: 'muted' }, 'من جوه العيادة: اضغط "حدد موقع العيادة"، فعّل الشروط اللي عايزها، واطبع كود QR وعلّقه جنب الباب. الموظف يسجّل حضوره وانصرافه من موبايله، والبرنامج يرفض لو كان بعيد عن العيادة أو ما مسحش الكود.'),
      ...branches.map(one));
  };
  await draw();
  return card;
}

/* ---------- Settings: HR policy (owner) ---------- */
export function hrPolicyCard(s) {
  if (state.clinic.role !== 'owner') return null;
  const f = form([
    { k: 'hr_month_days', t: 'أيام الشغل في الشهر (لحساب قيمة الدقيقة)', type: 'number', value: s.hr_month_days ?? 26 },
    { k: 'hr_late_factor', t: 'معامل خصم التأخير (1 = بقيمة الوقت)', type: 'number', step: 'any', value: s.hr_late_factor ?? 1 },
    { k: 'hr_early_factor', t: 'معامل خصم الانصراف المبكر', type: 'number', step: 'any', value: s.hr_early_factor ?? 1 },
    { k: 'hr_overtime_factor', t: 'معامل الوقت الإضافي (1.5 = ساعة ونص)', type: 'number', step: 'any', value: s.hr_overtime_factor ?? 1.5 },
    { k: 'hr_overtime_min_minutes', t: 'أقل وقت إضافي يتحسب (دقيقة)', type: 'number', value: s.hr_overtime_min_minutes ?? 15 },
    { k: 'hr_absence_deduct', t: 'خصم يوم الغياب بدون إذن', type: 'checkbox', value: s.hr_absence_deduct ?? true }]);
  return h('div', { class: 'card' }, h('h2', {}, '⏱️ قواعد الخصم والإضافي'),
    h('p', { class: 'muted' }, 'قيمة الدقيقة = المرتب ÷ (أيام الشغل × ساعات الشيفت). التأخير والانصراف المبكر بيتحسبوا بعد سماحية الموظف. راجع النسب مع محاسب أو محامي حسب قانون العمل.'),
    f, h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: () => run(async () => {
      const v = formData(f);
      await rpc('clinicos_save_hr_policy', { p_clinic: state.clinic.clinic_id, p_data: { ...v, hr_month_days: +v.hr_month_days, hr_late_factor: +v.hr_late_factor, hr_early_factor: +v.hr_early_factor,
        hr_overtime_factor: +v.hr_overtime_factor, hr_overtime_min_minutes: +v.hr_overtime_min_minutes } });
    }, 'تم الحفظ') }, 'حفظ'));
}
