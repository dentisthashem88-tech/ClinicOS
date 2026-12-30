import { LEGAL_VERSION } from './legal.js?v=bee14b3-2612302009';
/* supabase-js 2.45.4 is served from our own site (js/vendor) so an outside CDN outage can't stop the app */
const { createClient } = window.supabase;
import { SUPABASE_URL, SUPABASE_KEY, CURRENCY } from './config.js?v=bee14b3-2612302009';

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });

/* ---------- language: Arabic (default) or English ----------
 * The screens are written in Arabic. In English mode every Arabic phrase that appears on screen is swapped for its
 * English text from js/i18n/en.js (a watcher translates text as it is drawn), the page turns left-to-right, and
 * numbers and dates use English digits. What people type (names, notes) is never changed. */
export const lang = () => (localStorage.getItem('lang') === 'en' ? 'en' : 'ar');
export function setLang(l) { localStorage.setItem('lang', l); location.reload(); }
let DICT = null; const memo = new Map();
const RUN = /[\u0600-\u06FF«(][\u0600-\u06FF\u064B-\u065F\s«»،؛؟:.,()/!\-–—+%'"]*/g;
const EDGE = " \t\n\r:.,،(—–-/!+%'\"";
const isEdge = (c) => EDGE.includes(c) || /\s/.test(c);
export function tr(s) {
  if (!DICT || typeof s !== 'string' || !/[\u0600-\u06FF]/.test(s)) return s;
  const hit = memo.get(s); if (hit !== undefined) return hit;
  let out = s.replace(RUN, (m) => {
    let a = 0, b = m.length; while (a < b && isEdge(m[a])) a++; while (b > a && isEdge(m[b - 1])) b--;
    const k = m.slice(a, b); const t = DICT[k] ?? trPieces(k); return t == null ? m : m.slice(0, a) + t + m.slice(b);
  });
  out = out.replace(/«/g, '“').replace(/»/g, '”').replace(/،/g, ',').replace(/؟/g, '?').replace(/؛/g, ';');
  out = out.replace(/^(\s*[^\w\s]*\s*)([a-z])/, (m, p, c) => p + c.toUpperCase());
  if (memo.size > 20000) memo.clear();
  memo.set(s, out); return out;
}
/* a phrase built from pieces (e.g. "label: value"): translate each piece, then known word groups (longest first) */
const SEP = /(\s*[:،,—–()«»/]+\s*)/;
function trWords(k) {
  const w = k.split(/\s+/); const out = []; let hit = false;
  for (let i = 0; i < w.length;) {
    let done = false;
    for (let j = Math.min(w.length, i + 8); j > i; j--) { const t = DICT[w.slice(i, j).join(' ')]; if (t != null && t !== '') { out.push(t); i = j; done = hit = true; break; } }
    if (!done) { if (/[\u0600-\u06FF]/.test(w[i])) return null; out.push(w[i++]); } // only when every Arabic word is known (names stay as typed)
  }
  return hit ? out.join(' ') : null;
}
function trPieces(k) {
  const parts = k.split(SEP); let hit = false;
  const out = parts.map((p, i) => { if (i % 2) return p; const q = p.trim(); if (!q) return p; const t = DICT[q] ?? trWords(q); if (t == null) return p; hit = true; return p.replace(q, t); });
  return hit ? out.join('') : null;
}
export const trHTML = (html) => (DICT ? String(html).replace(/(^|>)([^<]+)/g, (m, a, t) => a + tr(t)) : html);
const SKIP = 'textarea,[contenteditable],[data-notr],script,style';
const ATTRS = ['placeholder', 'title', 'aria-label'];
function trTree(n) {
  if (n.nodeType === 3) {
    const p = n.parentElement; if (!p || p.closest(SKIP)) return;
    const t = tr(n.data); if (t !== n.data) n.data = t; return;
  }
  if (n.nodeType !== 1 || n.closest?.('[data-notr],script,style')) return;
  for (const el of [n, ...n.querySelectorAll('[placeholder],[title],[aria-label]')]) for (const a of ATTRS) {
    const v = el.getAttribute?.(a); if (v && /[\u0600-\u06FF]/.test(v)) { const t = tr(v); if (t !== v) el.setAttribute(a, t); }
  }
  if (n.matches?.(SKIP)) return;
  const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
  for (let x = w.nextNode(); x; x = w.nextNode()) { const p = x.parentElement; if (p && !p.closest(SKIP)) { const t = tr(x.data); if (t !== x.data) x.data = t; } }
}
export const i18nReady = (async () => {
  if (lang() !== 'en') return;
  try { DICT = (await import('./i18n/en.js?v=bee14b3-2612302009')).default; } catch { return; }
  const de = document.documentElement; de.lang = 'en'; de.dir = 'ltr'; de.classList.add('lang-en');
  // English digits and month names everywhere the screens format numbers and dates
  for (const [P, m] of [[Number.prototype, 'toLocaleString'], [Date.prototype, 'toLocaleString'], [Date.prototype, 'toLocaleDateString'], [Date.prototype, 'toLocaleTimeString']]) {
    const o = P[m]; P[m] = function (loc, ...r) { return o.call(this, loc === 'ar-EG' || loc === 'ar' ? 'en-GB' : loc, ...r); };
  }
  const run = () => { trTree(document.body); if (/[\u0600-\u06FF]/.test(document.title)) document.title = tr(document.title); };
  new MutationObserver((list) => {
    for (const r of list) {
      if (r.type === 'characterData') trTree(r.target);
      else if (r.type === 'attributes') trTree(r.target);
      else for (const n of r.addedNodes) trTree(n);
    }
  }).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  if (document.body) run(); else document.addEventListener('DOMContentLoaded', run);
  const origConfirm = window.confirm.bind(window), origAlert = window.alert.bind(window), origPrompt = window.prompt.bind(window);
  window.confirm = (m) => origConfirm(tr(String(m))); window.alert = (m) => origAlert(tr(String(m))); window.prompt = (m, d) => origPrompt(tr(String(m)), d);
})();

/* ignore null/false children so conditional UI pieces never render the word "null" */
for (const m of ['replaceChildren', 'append', 'prepend']) {
  const orig = Element.prototype[m];
  Element.prototype[m] = function (...nodes) { return orig.apply(this, nodes.filter((n) => n != null && n !== false)); };
}

/* ---------- global state ---------- */
export const state = { user: null, contexts: [], clinic: null, branch: null, settings: {} };
/* per-clinic locale (Settings ← بيانات العيادة): currency, time zone, phone country code */
export const CUR = { EGP: 'ج.م', SAR: 'ر.س', AED: 'د.إ', KWD: 'د.ك', QAR: 'ر.ق', OMR: 'ر.ع', BHD: 'د.ب', JOD: 'د.أ', USD: '$', EUR: '€', GBP: '£' };
export const CUR_NAME = { EGP: 'جنيه مصري', USD: 'دولار أمريكي', EUR: 'يورو', SAR: 'ريال سعودي', AED: 'درهم إماراتي', GBP: 'جنيه إسترليني', KWD: 'دينار كويتي', QAR: 'ريال قطري', OMR: 'ريال عماني', BHD: 'دينار بحريني', JOD: 'دينار أردني' };
export const fxMoney = (v, cur) => Number(v).toLocaleString('ar-EG', { maximumFractionDigits: 2 }) + ' ' + (lang() === 'en' ? cur : CUR[cur] || cur);
export const currencyLabel = () => (lang() === 'en' ? (state.settings?.currency || 'EGP') : CUR[state.settings?.currency] || state.settings?.currency || CURRENCY);
export const tz = () => state.settings?.timezone || 'Africa/Cairo';
export const countryCode = () => String(state.settings?.phone_country_code || '20').replace(/[^0-9]/g, '') || '20';
export const can = (perm) => !!state.clinic && (state.clinic.role === 'owner' || (state.clinic.permissions || []).includes(perm));
export const writable = () => ['active', 'trial'].includes(state.clinic?.subscription?.status) && new Date(state.clinic?.subscription?.expires_at) > new Date();

/* ---------- error translation ---------- */
const ERR = {
  '42501': 'ليس لديك صلاحية لهذا الإجراء',
  '23505': 'السجل موجود بالفعل',
  '23P01': 'يوجد تعارض في المواعيد',
  '23514': 'البيانات لا تحقق شروط النظام',
  '22023': 'بيانات غير صحيحة',
};
const MSG = {
  'owner permission required': 'العملية دي للمالك بس',
  'void reason required': 'اكتب سبب واضح للإلغاء (8 حروف على الأقل)',
  'invoice already void': 'الفاتورة دي ملغاة بالفعل',
  'refund payments before voiding': 'لازم الفلوس المدفوعة ترجع الأول',
  'use clinicos_void_invoice': 'الإلغاء بيتم من زرار «إلغاء الفاتورة» بس',
  'voided invoice is final': 'الفاتورة الملغاة مينفعش تتعدل',
  'invoice is in an insurance claim; cancel the claim first': 'الفاتورة داخلة في مطالبة تأمين — ألغِ المطالبة الأول',
  'e-invoice already sent to the tax authority': 'الفاتورة اتبعتت للضرائب إلكترونيًا — لازم تتلغي من منظومة الضرائب الأول',
  'already settled': 'الخصم ده اتسوّى قبل كده',
  'reference required': 'اكتب مرجع (رقم إيصال أو ملاحظة)',
  'supplier required for credit purchase': 'الشراء الآجل لازم يكون على مورد — اختار المورد',
  'amount exceeds supplier balance': 'المبلغ أكبر من اللي عليك للمورد ده',
  'supplier not found': 'المورد مش موجود',
  'invalid payment method': 'طريقة دفع غير صحيحة',
  'expired stock — move it to waste': 'الكمية دي منتهية الصلاحية — اعملها «تالف / منتهي» بدل ما تتصرف',
  'invalid tooth number': 'رقم السن غلط — استخدم الترقيم الدولي (11–48 للدائم، 51–85 للّبني)',
  'invoice line not for this patient': 'البند ده مش في فاتورة نفس المريض',
  'lab order closed': 'الطلب ده اتقفل',
  'not authorized for lab order': 'مش مسموحلك تعدّل طلبات المعمل',
  'doctor compensation missing': 'حدد نسبة الطبيب الأول',
  'doctor required': 'اختار الطبيب — كل موعد لازم يبقى على طبيب عشان يظهر عنده',
  'discount above allowed limit': 'الخصم أكبر من الحد المسموح في العيادة — اطلب من المالك يعمله أو يرفع الحد من الإعدادات',
  'invalid perio data': 'فيه رقم غلط في شارت اللثة — عمق الجيب من 0 لـ 20 مم، والحركة والفيركيشن من 0 لـ 3',
  'perio exam locked': 'فحص اللثة ده عدى عليه أكتر من أسبوع — اعمل فحص جديد (المالك بس يقدر يعدّل القديم)',
  'offers not permitted': 'مش عندك صلاحية العروض — اطلبها من المالك',
  'offer title required': 'اكتب اسم العرض',
  'offer not found': 'العرض ده مش موجود',
  'item description required': 'اكتب اسم البند (حرفين على الأقل)',
  'invalid item price': 'اكتب سعر صحيح أكبر من صفر',
  'service doctor required': 'اختار الطبيب اللي عمل الخدمة — المريض ملوش موعد النهارده ولا خطة علاج على اسم طبيب',
  'linked item: service cannot change': 'البند ده مربوط بخطة علاج أو باقة — ما ينفعش تغيّر الخدمة، تقدر تعدّل السعر والتفاصيل بس',
  'edit items permission required': 'تعديل أو إلغاء الخدمات والأسعار محتاج صلاحية «تعديل وإلغاء الخدمات والأسعار» — اطلبها من المالك (اللي سجّل البند يقدر يصلّحه خلال ربع ساعة بس)',
  'salary required': 'اكتب المرتب الشهري (أكبر من صفر)',
  'salary needs an employee file': 'المرتب محتاج ملف موظف — ضيفه الأول من تبويب «الموظفين»',
  'commission needs a login account': 'النسبة محتاجة الموظف يكون له حساب دخول مربوط بملفه',
  'Missing compensation': 'اكتب النسبة أو المبلغ الثابت حسب طريقة الحساب',
  'independent owner required to record payment': 'فيه حد تاني في العيادة عنده صلاحية المرتبات — هو اللي يسجّل الصرف (اللي اعتمد ما يسجّلش الصرف بنفسه)',
  'cash day closed': 'يوم الخزنة ده اتقفل — افتحه الأول من «الخزنة» (إعادة فتح اليوم) وبعدين سجّل الحركة',
  'package sessions already used': 'الباقة اللي على الفاتورة دي اتاخد منها جلسات — ألغي الجلسات الأول من صفحة الباقات',
  'invalid timezone': 'التوقيت ده مش معروف',
  'later day already closed': 'فيه يوم بعده اتقفل قبل كده — مينفعش تقفل يوم قديم بعده',
  'eta not enabled': 'الفاتورة الإلكترونية مش مفعّلة — فعّلها من الإعدادات',
  'eta settings incomplete': 'بيانات الممول ناقصة في إعدادات الفاتورة الإلكترونية (الرقم الضريبي والنشاط والعنوان)',
  'payer tax data missing': 'جهة التعاقد مالهاش رقم ضريبي أو عنوان — من «التعاقدات والمطالبات» ← «🧾 بيانات الضرائب»',
  'service without eta code': 'فيه خدمة مالهاش كود في بوابة الضرائب — حدده من الإعدادات ← الفاتورة الإلكترونية',
  'claim not billable': 'المطالبة لازم تتقدم الأول (مش مسودة أو ملغية)',
  'einvoice already submitted': 'الفاتورة الإلكترونية للمطالبة دي اتبعتت قبل كده',
  'nothing covered on this claim': 'مفيش ولا خدمة على التعاقد في المطالبة دي',
  'eta credentials missing': 'بيانات الربط مع بوابة الضرائب مش محفوظة — من الإعدادات ← الفاتورة الإلكترونية',
  'eta login failed': 'بوابة الضرائب رفضت بيانات الربط — راجع Client ID و Secret',
  'invalid credentials': 'بيانات الربط مش مظبوطة',
  'invalid currency': 'اختار عملة غير عملة العيادة الأساسية',
  'bonus already applied': 'المكافأة دي اتضافت قبل كده',
  'no bonus set': 'الهدف ده مالوش مكافأة',
  'target not reached': 'الهدف لسه ما اتحققش',
  'payroll run not created': 'اعمل كشف مرتبات الشهر ده الأول من «المرتبات»، وبعدين ضيف المكافأة',
  'payslip not found': 'الموظف مش موجود في كشف مرتبات الشهر',
  'installments not permitted': 'ليس لديك صلاحية على الأقساط',
  'invalid installment plan': 'بيانات خطة التقسيط مش مظبوطة (المقدم لازم يكون أقل من الكلي)',
  'installment already paid': 'القسط ده اتدفع قبل كده',
  'plan not active': 'الخطة دي مش شغالة',
  'amount exceeds balance': 'مبلغ القسط أكبر من المتبقي على المريض — راجع فواتيره',
  'invalid rating': 'التقييم غير صحيح',
  'cash not permitted': 'ليس لديك صلاحية على الخزنة',
  'day already closed': 'اليوم ده اتقفل قبل كده',
  'later day closed': 'لازم تفتح الأيام اللي بعده الأول',
  'invalid amount': 'المبلغ غير صحيح',
  'invalid day': 'التاريخ غير صحيح',
  'followups not permitted': 'ليس لديك صلاحية متابعة المرضى',
  'too many messages': 'بعت ملاحظات كتير — جرّب بعد شوية',
  'booking_slug_check': 'اسم رابط الحجز لازم يكون حروف إنجليزي صغيرة وأرقام وشرطة (-) بس، من 3 لـ 40 حرف — مثال: dr-ahmed-dental',
  'booking_slug_key': 'اسم رابط الحجز ده مستخدم لعيادة تانية — اختار اسم تاني',
  'packages not permitted': 'ليس لديك صلاحية على الباكدجات',
  'package not found': 'الباكدج مش موجود أو متوقف',
  'package not active': 'الباكدج مش شغال (خلص أو اتلغى)',
  'package expired': 'الباكدج انتهت صلاحيته',
  'no sessions left': 'مفيش جلسات فاضلة في الباكدج',
  'already reversed': 'الجلسة دي اترجعت قبل كده',
  'aesthetic not permitted': 'ليس لديك صلاحية تسجيل جلسات التجميل',
  'session not found': 'الجلسة مش موجودة',
  'invalid map': 'خريطة المكان فيها مشكلة',
  'invalid stage': 'نوع الصورة غير صحيح',
  'patient consent required': 'لازم تسجيل موافقة المريض على حفظ بياناته قبل فتح الملف',
  'consent method required': 'اختر طريقة الموافقة',
  'terms not accepted': 'يجب الموافقة على شروط الاستخدام وسياسة الخصوصية أولًا',
  'cancellation reason required': 'يجب كتابة سبب الإلغاء',
  'doctor already has an overlapping appointment': 'الطبيب لديه موعد آخر في نفس الوقت',
  'insufficient stock': 'الكمية غير متوفرة في المخزن',
  'plan must be accepted before treatment': 'يجب اعتماد خطة العلاج أولاً',
  'invoice must be issued first': 'يجب إصدار الفاتورة أولاً',
  'already checked in today': 'تم تسجيل الحضور اليوم بالفعل',
  'no open check-in for today': 'لا يوجد تسجيل حضور مفتوح اليوم',
  'reason required': 'يجب كتابة السبب',
  'a reason (5+ characters) is required': 'يجب كتابة سبب (5 أحرف على الأقل)',
  'not an employee': 'حسابك غير مرتبط بملف موظف',
  'scan the clinic QR code': '📷 لازم تمسح كود QR المعلّق في العيادة: اضغط حضور أو انصراف تاني والبرنامج هيفتح الكاميرا، أو امسحه بكاميرا الموبايل واضغط الرابط اللي يظهر',
  'location required': '📍 لازم تسمح للبرنامج بمعرفة موقعك عشان تسجّل',
  'you just checked in': 'سجلت حضورك من لحظات — الانصراف بعد دقيقتين على الأقل',
  'set the branch location first': 'حدد موقع العيادة الأول قبل ما تفعّل شرط الموقع',
  'owner only': 'القرار ده لمالك العيادة فقط',
  'already in an approved payroll': 'البند ده دخل في مسير مرتبات معتمد ومينفعش يتعدّل',
  'draft payroll required': 'المسير لازم يكون مسودة (قبل الاعتماد)',
  'deductions exceed salary': 'الخصومات أكبر من مرتب أحد الموظفين — خفّضها الأول',
  'service not priced for invoice branch': 'الخدمة دي مالهاش سعر في الفرع ده — حدد سعرها من الإعدادات ← الخدمات',
  'no active contract': 'المريض مش مربوط بتعاقد ساري',
  'invalid discount': 'قيمة الخصم غير صحيحة (لازم تكون بين صفر وسعر الخدمة)',
  'preauthorization number required': 'التعاقد ده محتاج رقم موافقة مسبقة',
  'linked to a treatment plan item': 'البند ده جاي من خطة علاج — شيله من الخطة',
  'invoice items locked after issuance': 'الفاتورة اتصدرت — مينفعش تعديل البنود',
  'nothing covered by this contract': 'مفيش ولا خدمة في الفاتورة دي على التعاقد',
  'contract or coverage not active': 'التعاقد أو تغطية المريض مش سارية',
  'choose another doctor': 'اختار طبيب تاني غير الحالي',
  'insufficient stock': 'الكمية المطلوبة أكبر من الموجود',
  'reason required': 'لازم تكتب السبب',
  'invalid movement': 'حركة مخزن غير صحيحة',
  'inventory not permitted': 'مش عندك صلاحية حركات المخزن',
  'pricing not permitted': 'مش عندك صلاحية الخدمات والتسعير',
  'pricing settings missing': 'إعدادات التسعير للفرع ده ناقصة — احفظ «معادلة التسعير» الأول',
  'request already decided': 'الطلب ده اتاخد فيه قرار قبل كده',
  'cannot review yourself': 'مينفعش تقيّم نفسك',
  'amount and reason required': 'لازم تكتب المبلغ والسبب',
  'attendance management not permitted': 'تسجيل الحضور للآخرين للمالك أو المدير فقط',
  'already checked out': 'اتسجل انصرافه بالفعل',
  'doctor overlapping appointment': 'الطبيب البديل عنده موعد في نفس الوقت',
  'employee has history': 'الملف ده عليه حضور أو مرتبات أو إجازات — استخدم "إيقاف" بدل الحذف عشان السجل يفضل محفوظ',
  'invalid period': 'الفترة غير صحيحة (أقصى مدة شهرين)',
  'Invalid login credentials': 'البريد أو كلمة المرور غير صحيحة',
};
export function errText(e) {
  if (!e) return 'خطأ غير معروف';
  const m = e.message || String(e);
  const docs = m.match(/missing contract documents: (.+)/);
  if (docs) return '📋 لازم تعلّم الأوراق المطلوبة الأول: ' + docs[1];
  const far = m.match(/you are (\d+) m away from the clinic/);
  if (far) return `📍 إنت بعيد عن العيادة بحوالي ${far[1]} متر — لازم تكون جوه العيادة عشان تسجّل`;
  for (const k in MSG) if (m.includes(k)) return MSG[k];
  return ERR[e.code] ? `${ERR[e.code]} (${m})` : m;
}

/* ---------- data helpers ---------- */
export async function rpc(fn, args = {}) {
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw error;
  return data;
}
export async function q(builder) {
  const { data, error } = await builder;
  if (error) throw error;
  return data;
}
export async function run(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(okMsg); return r; }
  catch (e) { console.error(e); toast(errText(e), true); throw e; }
}

/* ---------- formatting ---------- */
export const money = (v) => (v == null ? '—' : Number(v).toLocaleString('ar-EG', { maximumFractionDigits: 2 }) + ' ' + currencyLabel());
/* times are shown in the clinic's own time zone (Settings ← clinic details), whatever device is looking */
const safeTz = () => { try { new Intl.DateTimeFormat('en', { timeZone: tz() }); return tz(); } catch { return undefined; } };
export const dt = (v) => (v ? new Date(v).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short', timeZone: safeTz() }) : '—');
export const d = (v) => (v ? new Date(v).toLocaleDateString('ar-EG', { dateStyle: 'medium', timeZone: /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? 'UTC' : safeTz() }) : '—');
export const tm = (v) => (v ? new Date(v).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', timeZone: safeTz() }) : '');
export const deviceTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } };
export const TIMEZONES = [['Africa/Cairo', 'مصر (القاهرة)'], ['Asia/Riyadh', 'السعودية (الرياض)'], ['Asia/Dubai', 'الإمارات (دبي)'], ['Asia/Kuwait', 'الكويت'], ['Asia/Qatar', 'قطر'],
  ['Asia/Muscat', 'عُمان'], ['Asia/Bahrain', 'البحرين'], ['Asia/Amman', 'الأردن'], ['Asia/Baghdad', 'العراق'], ['Asia/Beirut', 'لبنان'], ['Asia/Damascus', 'سوريا'],
  ['Asia/Gaza', 'فلسطين'], ['Africa/Tripoli', 'ليبيا'], ['Africa/Tunis', 'تونس'], ['Africa/Algiers', 'الجزائر'], ['Africa/Casablanca', 'المغرب'], ['Africa/Khartoum', 'السودان'],
  ['Asia/Aden', 'اليمن'], ['Europe/Istanbul', 'تركيا'], ['Europe/London', 'بريطانيا'], ['Europe/Berlin', 'ألمانيا'], ['Europe/Paris', 'فرنسا'], ['America/New_York', 'أمريكا (نيويورك)'],
  ['America/Chicago', 'أمريكا (شيكاغو)'], ['America/Los_Angeles', 'أمريكا (لوس أنجلوس)'], ['America/Toronto', 'كندا (تورونتو)'], ['Australia/Sydney', 'أستراليا (سيدني)']];
export const tzLabel = (z) => (TIMEZONES.find((x) => x[0] === z) || [z, z])[1];
/** the calendar day in the clinic's own time zone (not UTC), as YYYY-MM-DD */
export const dayISO = (date = new Date()) => new Date(date).toLocaleDateString('en-CA', { timeZone: tz() });
export const today = () => dayISO();
export const daysAgo = (n) => dayISO(Date.now() - n * 864e5);
/** reads every row of a query page by page (the server returns at most 1000 rows per request) */
export async function fetchAll(make, pageSize = 1000) {
  const out = [];
  for (let from = 0; ; from += pageSize) {
    const rows = await q(make().range(from, from + pageSize - 1));
    out.push(...rows);
    if (rows.length < pageSize) return out;
  }
}
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- DOM helpers ---------- */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
export function toast(msg, err = false) {
  const t = h('div', { class: 'toast' + (err ? ' err' : '') }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), err ? 6000 : 3000);
}
export function badge(text, kind = '') { return h('span', { class: 'badge ' + kind }, text); }

export function table(cols, rows, empty = 'لا توجد بيانات') {
  if (!rows?.length) return h('div', { class: 'empty' }, empty);
  return h('div', { class: 'tbl-wrap' }, h('table', {},
    h('thead', {}, h('tr', {}, cols.map((c) => h('th', {}, c.t)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, cols.map((c) => h('td', {}, c.f ? c.f(r) : r[c.k] ?? '—')))))));
}

/* modal with a form. fields: [{k,t,type,options,req,full,value}] */
export function modal(title, body, actions = []) {
  const root = document.getElementById('modal-root');
  const close = () => root.innerHTML = '';
  const box = h('div', { class: 'modal' }, h('h3', {}, title), body,
    h('div', { class: 'actions' }, ...actions.map((a) => h('button', { class: 'btn ' + (a.cls || ''), onclick: () => a.fn(close) }, a.t)),
      h('button', { class: 'btn', onclick: close }, 'إغلاق')));
  const bg = h('div', { class: 'modal-bg', onclick: (e) => { if (e.target === bg) close(); } }, box);
  root.innerHTML = ''; root.append(bg);
  return close;
}
export function field(f) {
  if (f.node) return h('div', { class: 'f' + (f.full ? ' full' : '') }, f.node);
  let input;
  if (f.type === 'select') {
    input = h('select', { name: f.k }, (f.options || []).map((o) => {
      const [v, l] = Array.isArray(o) ? o : [o, o];
      return h('option', { value: v, selected: String(f.value ?? '') === String(v) }, l);
    }));
  } else if (f.type === 'textarea') input = h('textarea', { name: f.k }, f.value ?? '');
  else if (f.type === 'checkbox') input = h('input', { type: 'checkbox', name: f.k, checked: !!f.value, style: 'width:auto' });
  else input = h('input', { name: f.k, type: f.type || 'text', value: f.value ?? '', step: f.step, min: f.min, placeholder: f.ph || '' });
  if (f.req) input.required = true;
  let dl = null;
  if (f.list && input.tagName === 'INPUT') { const id = 'dl-' + f.k + '-' + Math.random().toString(36).slice(2, 7); input.setAttribute('list', id); dl = h('datalist', { id }, f.list.map((x) => h('option', { value: x }))); }
  return h('label', { class: 'f' + (f.full ? ' full' : '') }, f.t, input, dl);
}
export function form(fields) { return h('form', { class: 'form', onsubmit: (e) => e.preventDefault() }, fields.map(field)); }
export function formData(formEl) {
  const o = {};
  for (const el of formEl.elements) {
    if (!el.name) continue;
    o[el.name] = el.type === 'checkbox' ? el.checked : el.value.trim();
  }
  return o;
}
/* quick form modal: returns promise resolved with data after onSave succeeds */
export function formModal(title, fields, onSave, saveText = 'حفظ') {
  const f = form(fields);
  modal(title, f, [{ t: saveText, cls: 'primary', fn: async (close) => {
    if (!f.reportValidity()) return;
    // close first, then run onSave's follow-up UI: a modal opened inside onSave must survive
    try { const data = formData(f); const after = await onSave(data); close(); if (typeof after === 'function') after(); } catch (e) { toast(errText(e), true); }
  } }]);
}
export function confirmReason(title, onOk, label = 'السبب') {
  formModal(title, [{ k: 'reason', t: label, type: 'textarea', req: true, full: true }], (v) => onOk(v.reason), 'تأكيد');
}

/* ---------- lookups (cached per clinic) ---------- */
const cache = {};
export async function members(force = false) {
  const key = 'm' + state.clinic.clinic_id;
  if (!cache[key] || force) cache[key] = await rpc('clinicos_member_directory', { p_clinic: state.clinic.clinic_id }).catch(() => []);
  return cache[key];
}
export async function doctors() {
  return rpc('clinicos_list_appointment_doctors', { p_clinic: state.clinic.clinic_id, p_branch: state.branch.id }).catch(() => []);
}
export async function services() {
  const rows = await q(sb.from('clinicos_services').select('id,name,price,duration_minutes,active').eq('clinic_id', state.clinic.clinic_id).order('name'));
  const prices = await q(sb.from('clinicos_branch_service_prices').select('service_id,price').eq('branch_id', state.branch.id)).catch(() => []);
  const pm = Object.fromEntries(prices.map((p) => [p.service_id, p.price]));
  return rows.map((s) => ({ ...s, branch_price: pm[s.id] }));
}
export function clearCache() { for (const k in cache) delete cache[k]; }

export const ROLE_AR = {
  owner: 'المالك', deputy_owner: 'نائب المالك', medical_manager: 'المدير الطبي', branch_manager: 'مدير الفرع', manager: 'مدير',
  doctor: 'طبيب', receptionist: 'استقبال', staff: 'موظف', accountant: 'محاسب', lab_technician: 'فني معمل', warehouse_manager: 'أمين مخزن',
};
export const STATUS_AR = {
  scheduled: 'محجوز', confirmed: 'مؤكد', checked_in: 'وصل', in_progress: 'جاري الكشف', completed: 'تم', cancelled: 'ملغي', canceled: 'ملغي', no_show: 'لم يحضر', rescheduled: 'مؤجل',
  draft: 'مسودة', issued: 'صادرة', part_paid: 'مدفوعة جزئيًا', paid: 'مدفوعة', void: 'ملغاة',
  proposed: 'معروضة', accepted: 'مقبولة', planned: 'مخطط', done: 'تم',
  submitted: 'مقدمة', approved: 'معتمدة', partially_approved: 'معتمدة جزئيًا', rejected: 'مرفوضة',
  ordered: 'تم الطلب', partially_received: 'استلام جزئي', received: 'تم الاستلام',
  present: 'حاضر', late: 'متأخر', absent: 'غائب', leave: 'إجازة', holiday: 'عطلة', half_day: 'نصف يوم', pending: 'قيد المراجعة',
  queued: 'في الانتظار', sending: 'جاري الإرسال', sent: 'تم الإرسال', failed: 'فشل', recorded: 'مسجل',
  active: 'نشط', suspended: 'موقوف', ended: 'منتهي', trial: 'تجريبي',
};
export const st = (s) => STATUS_AR[s] || s;
export function statusBadge(s) {
  const kind = ['completed', 'paid', 'done', 'approved', 'received', 'present', 'sent', 'active', 'accepted', 'confirmed'].includes(s) ? 'ok'
    : ['cancelled', 'canceled', 'void', 'rejected', 'failed', 'absent', 'no_show'].includes(s) ? 'bad'
    : ['part_paid', 'partially_received', 'partially_approved', 'late', 'pending', 'checked_in', 'in_progress', 'submitted'].includes(s) ? 'warn' : 'info';
  return badge(st(s), kind);
}

export function changePasswordModal() {
  formModal('تغيير كلمة المرور', [{ k: 'p1', t: 'كلمة المرور الجديدة (8 أحرف على الأقل)', type: 'password', req: true, full: true }, { k: 'p2', t: 'تأكيد كلمة المرور', type: 'password', req: true, full: true }], async (v) => {
    if (v.p1.length < 8) throw new Error('كلمة المرور قصيرة');
    if (v.p1 !== v.p2) throw new Error('كلمتا المرور غير متطابقتين');
    const { error } = await sb.auth.updateUser({ password: v.p1 }); if (error) throw error;
    toast('تم تغيير كلمة المرور');
  });
}

/* ---------- Excel export (CSV with BOM so Excel shows Arabic correctly) ---------- */
export function exportCSV(filename, cols, rows) {
  const cell = (v) => { const s = v == null ? '' : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const csv = [cols.map((c) => cell(c.t)).join(','), ...rows.map((r) => cols.map((c) => cell(c.f ? c.f(r) : r[c.k])).join(','))].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
  a.download = filename.replace(/[^\w؀-ۿ-]+/g, '_') + '_' + today() + '.csv';
  document.body.append(a); a.click(); a.remove();
}
/* ---------- one Excel file with a sheet per table (Excel 2003 XML, opens in Excel/LibreOffice/Google Sheets) ---------- */
export function exportWorkbook(filename, sheets) {
  const x = (v) => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  const cell = (v) => {
    if (v != null && typeof v === 'object') v = JSON.stringify(v);
    return typeof v === 'number' && isFinite(v) ? `<Cell><Data ss:Type="Number">${v}</Data></Cell>` : `<Cell><Data ss:Type="String">${x(v)}</Data></Cell>`;
  };
  const used = new Set();
  const ws = sheets.map((s) => {
    let name = String(s.name).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31); while (used.has(name)) name = name.slice(0, 28) + '_' + used.size; used.add(name);
    const cols = s.cols || [...new Set(s.rows.flatMap((r) => Object.keys(r)))];
    return `<Worksheet ss:Name="${x(name)}"><Table><Row>${cols.map((c) => cell(c)).join('')}</Row>${s.rows.map((r) => `<Row>${cols.map((c) => cell(r[c])).join('')}</Row>`).join('')}</Table><WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><DisplayRightToLeft/></WorksheetOptions></Worksheet>`;
  }).join('');
  const xml = `<?xml version="1.0" encoding="UTF-8"?><?mso-application progid="Excel.Sheet"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">${ws}</Workbook>`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([xml], { type: 'application/vnd.ms-excel' }));
  a.download = filename.replace(/[^\w؀-ۿ-]+/g, '_') + '_' + today() + '.xls';
  document.body.append(a); a.click(); a.remove();
}
export function exportBtn(label, fn) { return h('button', { class: 'btn', onclick: () => run(fn, 'تم التصدير — افتح الملف بـ Excel') }, '⬇️ ' + (label || 'تصدير Excel')); }

/* ---------- printable documents with the clinic letterhead (logo, name, phone, address) ---------- */
export async function printDoc(title, bodyHtml) {
  // open the window synchronously (inside the tap) — iPhone Safari blocks windows opened after an await
  const w = window.open('', '_blank');
  if (!w) { toast('المتصفح منع فتح نافذة الطباعة — اسمح بالنوافذ المنبثقة لهذا الموقع ثم أعد المحاولة', true); return; }
  w.document.write(`<html dir="${lang() === 'en' ? 'ltr' : 'rtl'}"><body style="font-family:Tahoma,sans-serif;padding:40px;color:#555">${tr('جارِ تجهيز الطباعة…')}</body></html>`);
  const s = (await q(sb.from('clinicos_clinic_settings').select('display_name,phone,address,logo_data').eq('clinic_id', state.clinic.clinic_id)).catch(() => []))[0] || {};
  w.document.open();
  bodyHtml = trHTML(bodyHtml); title = tr(title);
  w.document.write(`<html dir="${lang() === 'en' ? 'ltr' : 'rtl'}"><head><meta charset="utf-8"><title>${esc(title)}</title><style>
  body{font-family:Cairo,Arial,sans-serif;padding:28px;color:#1f2933}header{display:flex;align-items:center;gap:16px;border-bottom:3px solid #0f766e;padding-bottom:12px;margin-bottom:18px}
  header img{max-height:80px;max-width:160px}header h1{margin:0;color:#0f766e;font-size:24px}header p{margin:2px 0;color:#555;font-size:13px}
  table{width:100%;border-collapse:collapse;margin:10px 0}td,th{border:1px solid #ccc;padding:6px 8px;text-align:start}th{background:#f3f6f8}
  footer{margin-top:40px;font-size:12px;color:#888;border-top:1px solid #ddd;padding-top:8px}pre{font-family:inherit;font-size:17px;white-space:pre-wrap}</style></head><body>
  <header>${s.logo_data ? `<img src="${esc(s.logo_data)}">` : ''}<div><h1>${esc(s.display_name || state.clinic.clinic_name)}</h1>${s.phone ? `<p>☎ ${esc(s.phone)}</p>` : ''}${s.address ? `<p>${esc(s.address)}</p>` : ''}</div></header>
  ${bodyHtml}<footer>${esc(state.branch?.name || '')} — ${tr('طُبع في')} ${new Date().toLocaleString('ar-EG')}</footer></body></html>`);
  w.document.close(); setTimeout(() => w.print(), 400);
}

/* ---------- legal acceptance gate ---------- */
/** Resolves once the signed-in user has accepted the current terms + privacy policy. */
export async function ensureLegal(app) {
  if (state.legalOk) return;
  let accepted;
  const okKey = 'legal_ok:' + (state.user?.id || '');
  try { accepted = await rpc('clinicos_has_accepted_legal'); if (accepted) localStorage.setItem(okKey, '1'); }
  catch (e) {
    // no internet: someone who already accepted on this device keeps working from the saved data
    if (localStorage.getItem(okKey) && (!navigator.onLine || e instanceof TypeError || /fetch|network/i.test(String(e?.message)))) { state.legalOk = true; state.offline = true; return; }
    app.replaceChildren(h('div', { class: 'auth' }, h('div', { class: 'box' }, h('h1', {}, '⚠️ تعذر الاتصال'), h('p', {}, 'مش قادرين نوصل للسيرفر دلوقتي. اتأكد من الإنترنت وجرّب تاني.'),
      h('button', { class: 'btn primary', style: 'width:100%;justify-content:center', onclick: () => location.reload() }, 'إعادة المحاولة'))));
    throw e;
  }
  if (accepted) { state.legalOk = true; return; }
  if (localStorage.getItem('legal_agreed') === LEGAL_VERSION) {
    await rpc('clinicos_accept_legal', { p_user_agent: navigator.userAgent }); localStorage.removeItem('legal_agreed'); state.legalOk = true; return;
  }
  await new Promise((resolve) => {
    const chk = h('input', { type: 'checkbox', style: 'width:auto;margin-top:5px' });
    const btn = h('button', { class: 'btn primary', style: 'width:100%;justify-content:center;margin-top:16px', disabled: true, onclick: async () => {
      btn.disabled = true;
      try { await rpc('clinicos_accept_legal', { p_user_agent: navigator.userAgent }); state.legalOk = true; resolve(); }
      catch (e) { toast(errText(e), true); btn.disabled = false; }
    } }, 'موافقة ومتابعة');
    chk.addEventListener('change', () => { btn.disabled = !chk.checked; });
    app.replaceChildren(h('div', { class: 'auth' }, h('div', { class: 'box' },
      h('h1', {}, '📜 شروط الاستخدام والخصوصية'),
      h('p', {}, 'قبل المتابعة، يرجى مراجعة الشروط وسياسة الخصوصية. ClinicOS يحفظ بيانات صحية حساسة، لذلك نحتاج موافقتك الصريحة على كيفية التعامل معها.'),
      h('ul', {}, h('li', {}, h('a', { href: 'terms.html', target: '_blank' }, 'شروط الاستخدام واتفاقية معالجة البيانات')), h('li', {}, h('a', { href: 'privacy.html', target: '_blank' }, 'سياسة الخصوصية'))),
      h('label', { class: 'row', style: 'gap:8px;align-items:flex-start' }, chk, h('span', {}, 'قرأت وأوافق على شروط الاستخدام وسياسة الخصوصية (إصدار ' + LEGAL_VERSION + ')')),
      btn,
      h('button', { class: 'btn', style: 'width:100%;justify-content:center;margin-top:8px', onclick: async () => { if (!(await import('./offline.js?v=bee14b3-2612302009')).clearDeviceData()) return; await sb.auth.signOut(); location.reload(); } }, 'تسجيل الخروج'))));
  });
}

/* ---------- send an invitation by WhatsApp or e-mail (opens the user's own app; nothing is sent by us) ---------- */
/** phone → international digits for wa.me, using the clinic's country code (Egypt 20, Saudi 966, UAE 971 …) */
export const waNumber = (p) => {
  let d = String(p || '').replace(/[^0-9]/g, ''); const cc = countryCode();
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith(cc) && d.length > 10) return d;
  if (d.startsWith('0')) return cc + d.slice(1);
  return d.length && d.length <= 10 ? cc + d : d;
};
export const waLink = (p, text) => 'https://wa.me/' + waNumber(p) + (text ? '?text=' + encodeURIComponent(text) : '');
export function sendInviteModal({ title = 'إرسال دعوة', subject, message, email = '', phone = '' }) {
  const f = form([
    { k: 'phone', t: 'رقم واتساب (اختياري)', type: 'tel', value: phone, ph: '01xxxxxxxxx' },
    { k: 'email', t: 'البريد الإلكتروني (اختياري)', type: 'email', value: email },
    { k: 'message', t: 'نص الرسالة', type: 'textarea', full: true, value: message },
  ]);
  const v = () => formData(f);
  modal(title, f, [
    { t: '💬 واتساب', cls: 'primary', fn: () => { const x = v(); const n = waNumber(x.phone);
      window.open('https://wa.me/' + (n.length >= 10 ? n : '') + '?text=' + encodeURIComponent(x.message)); } },
    { t: '📧 إيميل', fn: () => { const x = v(); if (!x.email) return toast('اكتب البريد الإلكتروني أولًا', true);
      location.href = 'mailto:' + encodeURIComponent(x.email) + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(x.message); } },
    { t: '📋 نسخ النص', fn: () => navigator.clipboard.writeText(v().message).then(() => toast('تم نسخ الرسالة')) },
  ]);
}

/* medical alerts (allergy, bleeding, pregnancy, chronic, meds) for a list of patients → Map(patient_id → text) */
export async function medAlerts(ids) {
  const list = [...new Set((ids || []).filter((x) => x && !String(x).startsWith('q:')))];
  if (!list.length) return new Map();
  try { const r = await rpc('clinicos_patient_alerts', { p_patients: list }); return new Map((r || []).map((x) => [x.patient_id, x.detail])); } catch { return new Map(); }
}
export const alertLine = (txt) => txt ? h('div', { class: 'med-alert', role: 'alert', 'data-notr': '', style: 'background:#fef2f2;color:#b42318;border:1px solid #fecaca;border-radius:8px;padding:4px 8px;font-size:12px;font-weight:700;margin:4px 0' }, txt) : null;

/* build version, rewritten by tools/stamp.py on every release */
export const APP_VERSION = 'bee14b3-2612302009';

/* date with the weekday, for date-only values like work_date: «الخميس ٢٤/١٢/٢٠٢٦» */
export const WEEKDAYS_AR = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];
export function dw(v) {
  if (!v) return '—';
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? new Date(v + 'T00:00:00Z').getUTCDay() : new Date(v).getDay();
  return WEEKDAYS_AR[day] + ' ' + d(v);
}
