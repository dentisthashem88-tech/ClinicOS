import { installmentsTab } from './installments.js?v=8defb3c-2612240121';
import { packagesTab, aestheticTab, photosTab } from './derma.js?v=8defb3c-2612240121';
import { sb, state, can, h, q, rpc, run, toast, errText, table, formModal, confirmReason, modal, form, formData, money, d, dt, statusBadge, services, doctors, badge, st, exportCSV, exportBtn, printDoc, esc, members, waLink, today, fetchAll, medAlerts, alertLine } from '../core.js?v=8defb3c-2612240121';
import { setTitle, go } from '../app.js?v=8defb3c-2612240121';
import { consentFormHtml } from '../legal.js?v=8defb3c-2612240121';
import { clinicInfo, waComposer, rxText, sendAfterCare } from '../whatsapp.js?v=8defb3c-2612240121';
import { bookAppointment } from './appointments.js?v=8defb3c-2612240121';
import { chargesTab, payerBadge, payerOf, changePayer, addServiceModal } from './charges.js?v=8defb3c-2612240121';
import { transferTab } from './transfer.js?v=8defb3c-2612240121';

export const PATIENT_FIELDS = (p = {}) => [
  { k: 'full_name', t: 'الاسم بالكامل', req: true, value: p.full_name },
  { k: 'phone', t: 'رقم الموبايل', type: 'tel', value: p.phone, ph: '01xxxxxxxxx' },
  { k: 'phone_alt', t: 'رقم آخر', type: 'tel', value: p.phone_alt },
  { k: 'referral_source', t: 'عرفنا عن طريق', type: 'select', options: ['', 'صديق / قريب', 'مريض سابق', 'فيسبوك', 'انستجرام', 'تيك توك', 'جوجل / خرائط جوجل', 'إعلان ممول', 'ترشيح طبيب', 'يافطة العيادة', 'تعاقد / نقابة', 'أخرى', ...(p.referral_source && !['صديق / قريب', 'مريض سابق', 'فيسبوك', 'انستجرام', 'تيك توك', 'جوجل / خرائط جوجل', 'إعلان ممول', 'ترشيح طبيب', 'يافطة العيادة', 'تعاقد / نقابة', 'أخرى'].includes(p.referral_source) ? [p.referral_source] : [])], value: p.referral_source },
  { k: 'gender', t: 'النوع', type: 'select', options: [['', '—'], ['male', 'ذكر'], ['female', 'أنثى']], value: p.gender },
  { k: 'date_of_birth', t: 'تاريخ الميلاد', type: 'date', value: p.date_of_birth },
  { k: 'national_id', t: 'الرقم القومي', value: p.national_id },
  { k: 'occupation', t: 'الوظيفة', value: p.occupation },
  { k: 'emergency_contact_name', t: 'اسم قريب للطوارئ', value: p.emergency_contact_name },
  { k: 'emergency_contact_phone', t: 'رقم الطوارئ', type: 'tel', value: p.emergency_contact_phone },
  { k: 'address', t: 'العنوان', full: true, value: p.address },
  { k: 'notes', t: 'ملاحظات', type: 'textarea', full: true, value: p.notes },
  { k: 'whatsapp_opt_in', t: 'يوافق على رسائل تذكير المواعيد (واتساب/SMS)', type: 'checkbox', value: p.whatsapp_opt_in ?? false },
];
const age = (dob) => dob ? Math.floor((Date.now() - new Date(dob)) / 31557600000) : null;

export async function patientsPage() {
  const wrap = h('div', {});
  const list = h('div', {});
  const search = h('input', { placeholder: 'ابحث بالاسم أو الموبايل أو رقم الملف أو الرقم القومي…', style: 'max-width:420px' });
  const load = async () => {
    const rows = await rpc('clinicos_search_patients', { p_clinic: state.clinic.clinic_id, p_query: search.value.trim(), p_limit: 100 });
    list.replaceChildren(table([
      { t: 'رقم الملف', k: 'file_number' },
      { t: 'الاسم', f: (r) => h('a', { href: '#/patient/' + r.id }, r.full_name) },
      { t: 'الموبايل', f: (r) => r.phone || '—' },
      { t: 'السن', f: (r) => age(r.date_of_birth) ?? '—' },
      { t: 'تاريخ التسجيل', f: (r) => d(r.created_at) },
    ], rows, 'لا يوجد مرضى'));
  };
  let tmr; search.addEventListener('input', () => { clearTimeout(tmr); tmr = setTimeout(load, 300); });
  wrap.append(h('div', { class: 'card' }, h('div', { class: 'row' }, search, h('span', { class: 'spacer' }),
    exportBtn('تصدير المرضى', async () => {
      const rows = await fetchAll(() => sb.from('patients').select('file_number,full_name,phone,phone_alt,gender,date_of_birth,national_id,address,occupation,referral_source,created_at').eq('clinic_id', state.clinic.clinic_id).order('file_number'));
      exportCSV('المرضى', [{ t: 'رقم الملف', k: 'file_number' }, { t: 'الاسم', k: 'full_name' }, { t: 'الموبايل', k: 'phone' }, { t: 'رقم آخر', k: 'phone_alt' }, { t: 'النوع', f: (r) => r.gender === 'male' ? 'ذكر' : r.gender === 'female' ? 'أنثى' : '' },
        { t: 'تاريخ الميلاد', k: 'date_of_birth' }, { t: 'الرقم القومي', k: 'national_id' }, { t: 'العنوان', k: 'address' }, { t: 'الوظيفة', k: 'occupation' }, { t: 'عرفنا عن طريق', k: 'referral_source' }, { t: 'تاريخ التسجيل', f: (r) => r.created_at.slice(0, 10) }], rows);
    }),
    can('patients.write') ? h('button', { class: 'btn primary', onclick: () => newPatient() }, '＋ مريض جديد') : null),
    state.clinic.role === 'doctor' ? h('p', { class: 'muted', style: 'margin:8px 0 0' }, '🔒 بتظهر لك المرضى بتوعك بس (اللي ليهم مواعيد أو خطة علاج أو كشف معاك، أو سجلتهم بنفسك).') : null,
    h('div', { style: 'margin-top:12px' }, list)));
  await load();
  return wrap;
}

const CONSENT_AR = { paper: 'إقرار ورقي موقّع', verbal: 'موافقة شفهية موثقة', online: 'موافقة إلكترونية (حجز أونلاين)' };
const CONSENT_FIELD = { k: 'consent_method', t: '✅ موافقة المريض على حفظ بياناته الطبية', type: 'select', req: true, full: true,
  options: [['', '— اختر —'], ['paper', CONSENT_AR.paper], ['verbal', CONSENT_AR.verbal]] };
export const printConsent = (p = {}) => printDoc('إقرار موافقة ' + (p.full_name || ''), consentFormHtml(p));

export async function newPatient(after) {
  const ch = await rpc('clinicos_contract_choices', { p_clinic: state.clinic.clinic_id }).catch(() => []);
  const canNew = can('insurance.manage');
  const withPayer = (state.clinic.modules || []).includes('insurance');
  const payerFields = withPayer ? [
    { k: '_payer', t: 'نوع المريض', type: 'select', full: true, options: [['', '🏥 مريض عيادة (بيدفع بنفسه)'],
      ...ch.map((c) => [c.contract_id, '🤝 تعاقد: ' + c.label + ' — تغطية ' + c.coverage_percent + '%']),
      ...(canNew ? [['__new', '➕ مريض تعاقد — جهة جديدة (نقابة / شركة / تأمين)']] : [])] },
    { k: '_newname', t: 'اسم الجهة', ph: 'مثال: نقابة المهندسين' },
    { k: '_newkind', t: 'نوعها', type: 'select', options: [['syndicate', 'نقابة'], ['company', 'شركة'], ['insurance', 'شركة تأمين'], ['government', 'جهة حكومية']] },
    { k: '_newcov', t: 'نسبة التغطية %', type: 'number', min: 0, max: 100, value: 100 },
    { k: '_member', t: 'رقم العضوية / الكارنيه' },
    { full: true, node: (() => {
      const note = h('div', { class: 'muted', style: 'font-size:12px;margin-top:-4px' },
        ch.length || canNew ? '' : 'مفيش تعاقدات مسجلة — صاحب العيادة يضيفها من «التعاقدات والمطالبات»، وبعدها تقدر تختار «مريض تعاقد».');
      setTimeout(() => {
        const f = note.closest('form'); if (!f) return;
        const sel = f.querySelector('[name=_payer]');
        const wrapOf = (k) => f.querySelector(`[name=${k}]`)?.closest('label');
        const sync = () => {
          const v = sel.value;
          ['_newname', '_newkind', '_newcov'].forEach((k) => { const w = wrapOf(k); if (w) w.style.display = v === '__new' ? '' : 'none'; });
          const m = wrapOf('_member'); if (m) m.style.display = v ? '' : 'none';
          const nm = f.querySelector('[name=_newname]'); if (nm) nm.required = v === '__new';
        };
        sel.addEventListener('change', sync); sync();
      }, 0);
      return note;
    })() }] : [];
  const base = PATIENT_FIELDS();
  const fields = [...base.slice(0, 2), ...payerFields, ...base.slice(2), CONSENT_FIELD,
    { full: true, node: h('div', { class: 'muted', style: 'font-size:13px' }, 'وفقًا لقانون حماية البيانات، لا يُفتح ملف المريض إلا بعد موافقته. ',
      h('a', { href: '#', onclick: (e) => { e.preventDefault(); printConsent(); } }, '🖨️ اطبع نموذج الإقرار'), ' ليوقّعه المريض، أو اختر «موافقة شفهية» إذا وافق شفهيًا أمامك.') }];
  formModal('مريض جديد', fields, async (v) => {
    const { _payer, _member, _newname, _newkind, _newcov, ...data } = v;
    let contract = _payer;
    if (_payer === '__new') {
      if (!_newname) throw new Error('اكتب اسم جهة التعاقد');
      const c = state.clinic.clinic_id;
      const py = (await q(sb.from('clinicos_payers').insert({ clinic_id: c, name: _newname, kind: _newkind || 'syndicate', payment_terms_days: 30 }).select('id')))[0];
      const ct = (await q(sb.from('clinicos_payer_contracts').insert({ clinic_id: c, payer_id: py.id, default_coverage_percent: _newcov === '' ? 100 : +_newcov, discount_percent: 0,
        starts_on: today() }).select('id')))[0];
      contract = ct.id;
    }
    const id = await rpc('clinicos_save_patient', { p_patient: null, p_clinic: state.clinic.clinic_id, p_branch: state.branch.id, p_data: data });
    if (contract) await rpc('clinicos_link_patient_contract', { p_patient: id, p_contract: contract, p_member: _member || null, p_relation: 'self', p_valid_to: null })
      .catch((e) => toast('اتسجل المريض، بس الربط بالتعاقد ما تمش: ' + errText(e), true));
    toast(contract ? 'تم تسجيل المريض كمريض تعاقد' + (_payer === '__new' ? ' — وجهة «' + _newname + '» اتضافت في «التعاقدات والمطالبات»' : '') : 'تم تسجيل المريض كمريض عيادة');
    if (after) after(id); else go('patient/' + id);
  });
}

const mod = (m) => (state.clinic.modules || []).includes(m);
export async function patientPage({ id, params }) {
  const p = (await q(sb.from('patients').select('*').eq('id', id)))[0];
  if (!p) return h('div', { class: 'card empty' }, 'المريض غير موجود');
  setTitle(p.full_name);
  const tabs = [
    ['info', 'البيانات', true, infoTab],
    ['medical', 'التاريخ المرضي', can('patients.medical_history'), medicalTab],
    ['pkgs', '🎟️ الباكدجات', mod('packages') && (can('packages.use') || can('packages.sell') || can('billing.read')), packagesTab],
    ['aes', '✨ جلسات التجميل', mod('aesthetic') && (can('clinical.read') || can('aesthetic.write')), aestheticTab],
    ['photos', '📸 قبل وبعد', mod('photos') && can('patients.read'), photosTab],
    ['chart', 'رسم الأسنان', mod('dental_chart') && can('clinical.read'), chartTab],
    ['plans', 'خطط العلاج', mod('treatment_plans') && (can('clinical.read') || can('billing.read')), plansTab],
    ['visits', 'الزيارات والكشف', mod('clinical_notes') && (can('clinical.read') || can('clinical.write')), visitsTab],
    ['charges', '💵 الخدمات والحساب', mod('billing') && (can('clinical.write') || can('billing.read')), chargesTab],
    ['appts', 'المواعيد', mod('appointments') && can('appointments.read'), apptsTab],
    ['bills', 'الفواتير', mod('billing') && can('billing.read'), billsTab],
    ['inst', '💳 الأقساط', mod('billing') && can('billing.read'), installmentsTab],
    ['files', mod('dental_chart') ? 'الأشعة والملفات' : '📎 الملفات', mod('patients') && can('patients.read'), filesTab],
    ['coverage', 'التأمين والنقابة', mod('insurance') && (can('insurance.manage') || can('billing.read')), coverageTab],
    ['transfer', '🔁 تحويل لطبيب', mod('appointments') && (can('appointments.write') || can('clinical.write')), transferTab],
  ].filter((t) => t[2]);
  let cur = params.tab && tabs.find((t) => t[0] === params.tab) ? params.tab : 'info';
  const body = h('div', {});
  const bar = h('div', { class: 'tabs' });
  const draw = async () => {
    bar.replaceChildren(...tabs.map(([k, t]) => h('button', { class: k === cur ? 'active' : '', onclick: () => { cur = k; draw(); } }, t)));
    body.replaceChildren(h('div', { class: 'empty' }, 'جارِ التحميل…'));
    try { body.replaceChildren(await tabs.find((t) => t[0] === cur)[3](p, draw)); } catch (e) { body.replaceChildren(h('div', { class: 'empty' }, errText(e))); }
  };
  const alertSlot = h('div', {});
  medAlerts([p.id]).then((m) => alertSlot.replaceChildren(alertLine(m.get(p.id)) || '')).catch(() => {});
  const payerSlot = h('span', {});
  if (mod('billing') || mod('insurance')) payerOf(p).then((py) => payerSlot.replaceChildren(' ', payerBadge(py))).catch(() => {});
  const header = h('div', { class: 'card' }, h('div', { class: 'row' },
    h('div', {}, h('b', { style: 'font-size:18px' }, p.full_name), ' ', badge('ملف ' + p.file_number, 'info'), ' ',
      p.consent_withdrawn_at ? badge('⛔ سحب الموافقة', 'bad') : p.consent_at ? badge('✅ موافقة مسجلة', 'ok') : badge('⚠️ بدون موافقة مسجلة', 'warn'), payerSlot,
      h('div', { class: 'muted' }, [p.phone, p.gender === 'male' ? 'ذكر' : p.gender === 'female' ? 'أنثى' : null, age(p.date_of_birth) != null ? age(p.date_of_birth) + ' سنة' : null].filter(Boolean).join(' · '))),
    h('span', { class: 'spacer' }),
    can('appointments.write') ? h('button', { class: 'btn primary', onclick: () => bookAppointment(p, () => { cur = 'appts'; draw(); }) }, '📅 حجز موعد') : null,
    p.phone ? h('a', { class: 'btn', href: waLink(p.phone), target: '_blank' }, '💬 واتساب') : null,
    h('button', { class: 'btn', onclick: () => sendAfterCare(p) }, '📋 تعليمات بعد الإجراء')));
  await draw();
  header.append(alertSlot);
  return h('div', {}, header, h('div', { class: 'card' }, bar, body));
}

async function consentCard(p) {
  const log = await q(sb.from('clinicos_patient_consents').select('*').eq('patient_id', p.id).order('recorded_at', { ascending: false })).catch(() => []);
  const ppl = await members().catch(() => []);
  const who = (id) => { const m = ppl.find((x) => x.user_id === id); return m ? (m.full_name || m.email) : (id ? '—' : 'المريض (أونلاين)'); };
  const status = p.consent_withdrawn_at ? h('span', { style: 'color:#b42318' }, '⛔ سحب المريض موافقته بتاريخ ' + d(p.consent_withdrawn_at) + ' — لا ترسل له رسائل، واحتفظ بالسجل الطبي للمدة القانونية فقط.')
    : p.consent_at ? h('span', { style: 'color:#0f766e' }, '✅ موافقة مسجلة: ' + (CONSENT_AR[p.consent_method] || '') + ' — ' + d(p.consent_at))
    : h('span', { style: 'color:#b54708' }, '⚠️ لا توجد موافقة مسجلة لهذا المريض (ملف قديم). سجّل موافقته في أول زيارة.');
  const record = () => formModal('تسجيل موافقة المريض', [{ ...CONSENT_FIELD, options: [['', '— اختر —'], ['paper', CONSENT_AR.paper], ['verbal', CONSENT_AR.verbal]] },
    { k: 'note', t: 'ملاحظة (اختياري)', full: true }], async (v) => {
    await rpc('clinicos_patient_consent', { p_patient: p.id, p_action: 'given', p_method: v.consent_method, p_note: v.note || null }); toast('تم تسجيل الموافقة'); location.reload();
  }, 'تسجيل');
  const withdraw = () => confirmReason('سحب موافقة المريض', async (note) => {
    await rpc('clinicos_patient_consent', { p_patient: p.id, p_action: 'withdrawn', p_method: null, p_note: note }); toast('تم تسجيل سحب الموافقة'); location.reload();
  }, 'سبب / تفاصيل طلب المريض');
  return h('div', { class: 'card', style: 'margin-top:16px;background:#fafbfc' },
    h('div', { class: 'row' }, h('b', {}, '🔐 موافقة المريض على حفظ بياناته'), h('span', { class: 'spacer' }),
      h('button', { class: 'btn sm', onclick: () => printConsent(p) }, '🖨️ طباعة الإقرار'),
      can('patients.write') ? h('button', { class: 'btn sm primary', onclick: record }, p.consent_at && !p.consent_withdrawn_at ? 'تجديد الموافقة' : 'تسجيل موافقة') : null,
      can('patients.write') && p.consent_at && !p.consent_withdrawn_at ? h('button', { class: 'btn sm danger', onclick: withdraw }, 'سحب الموافقة') : null),
    h('p', {}, status),
    log.length ? table([
      { t: 'الإجراء', f: (r) => r.action === 'given' ? 'موافقة' : 'سحب' },
      { t: 'الطريقة', f: (r) => CONSENT_AR[r.method] || '—' },
      { t: 'بواسطة', f: (r) => who(r.recorded_by) },
      { t: 'التاريخ', f: (r) => dt(r.recorded_at) },
      { t: 'ملاحظة', f: (r) => r.note || '—' },
      { t: 'إصدار النص', k: 'version' },
    ], log) : null);
}

async function infoTab(p) {
  const rows = PATIENT_FIELDS(p).filter((f) => f.type !== 'checkbox').map((f) => {
    let v = p[f.k]; if (f.k === 'gender') v = v === 'male' ? 'ذكر' : v === 'female' ? 'أنثى' : null; if (f.k === 'date_of_birth' && v) v = d(v) + ` (${age(p.date_of_birth)} سنة)`;
    return h('div', {}, h('div', { class: 'muted', style: 'font-size:13px' }, f.t), h('div', {}, v || '—'));
  });
  return h('div', {}, h('div', { class: 'grid g3' }, rows), await consentCard(p),
    can('patients.write') ? h('button', { class: 'btn', style: 'margin-top:16px', onclick: () => formModal('تعديل بيانات المريض', PATIENT_FIELDS(p), async (v) => {
      await rpc('clinicos_save_patient', { p_patient: p.id, p_clinic: null, p_branch: null, p_data: v }); toast('تم الحفظ'); location.reload();
    }) }, '✏️ تعديل البيانات') : null);
}

const COMMON_CONDITIONS = ['سكر', 'ضغط', 'أمراض قلب', 'ربو', 'سيولة في الدم', 'أمراض كبد', 'أمراض كلى', 'غدة درقية', 'صرع', 'التهاب كبدي فيروسي'];
async function medicalTab(p, redraw) {
  const m = (await q(sb.from('clinicos_patient_medical_profiles').select('*').eq('patient_id', p.id)))[0] || {};
  const list = (a) => (a || []).join('، ');
  const f = form([
    { k: 'chronic_conditions', t: 'أمراض مزمنة (افصل بفاصلة) — مثال: ' + COMMON_CONDITIONS.slice(0, 4).join('، '), full: true, value: list(m.chronic_conditions) },
    { k: 'allergies', t: '⚠️ حساسية من أدوية أو مواد', full: true, value: list(m.allergies) },
    { k: 'current_medications', t: 'أدوية يتناولها حاليًا', full: true, value: list(m.current_medications) },
    { k: 'previous_surgeries', t: 'عمليات سابقة', type: 'textarea', full: true, value: m.previous_surgeries },
    { k: 'blood_type', t: 'فصيلة الدم', type: 'select', options: ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'], value: m.blood_type },
    { k: 'is_smoker', t: 'مدخن', type: 'checkbox', value: m.is_smoker },
    { k: 'bleeding_disorder', t: 'اضطراب في النزيف', type: 'checkbox', value: m.bleeding_disorder },
    { k: 'is_pregnant', t: 'حامل', type: 'checkbox', value: m.is_pregnant },
    { k: 'notes', t: 'ملاحظات طبية', type: 'textarea', full: true, value: m.notes },
  ]);
  const split = (s) => s ? s.split(/[،,]/).map((x) => x.trim()).filter(Boolean) : [];
  return h('div', {},
    (m.allergies?.length) ? h('div', { class: 'alert' }, '⚠️ حساسية: ' + list(m.allergies)) : null,
    f, m.updated_at ? h('p', { class: 'muted' }, 'آخر تحديث: ' + dt(m.updated_at)) : null,
    h('button', { class: 'btn primary', style: 'margin-top:12px', onclick: () => run(async () => {
      const v = formData(f);
      await rpc('clinicos_save_medical_profile', { p_patient: p.id, p_data: { ...v, chronic_conditions: split(v.chronic_conditions), allergies: split(v.allergies), current_medications: split(v.current_medications) } });
      redraw();
    }, 'تم حفظ التاريخ المرضي') }, 'حفظ'));
}

/* ---------- dental chart ---------- */
export const CONDITIONS = [['healthy', 'سليم'], ['caries', 'تسوس'], ['filled', 'حشو'], ['crown', 'تاج'], ['bridge_abutment', 'دعامة جسر'], ['bridge_pontic', 'جسم جسر'],
  ['missing', 'مفقود'], ['implant', 'زرعة'], ['root_canal', 'علاج عصب'], ['extraction_needed', 'يحتاج خلع'], ['extracted', 'تم خلعه'], ['veneer', 'فينير'],
  ['fractured', 'مكسور'], ['mobile', 'متحرك'], ['impacted', 'مطمور'], ['denture', 'طقم'], ['post_core', 'وتد'], ['other', 'أخرى']];
const COND = Object.fromEntries(CONDITIONS);
const SURF = [['M', 'وحشي M'], ['O', 'إطباقي O'], ['D', 'إنسي D'], ['B', 'خدي B'], ['L', 'لساني L'], ['I', 'قاطع I'], ['P', 'حنكي P']];
async function chartTab(p, redraw) {
  const cur = await q(sb.from('clinicos_dental_chart_current').select('*').eq('patient_id', p.id));
  const map = Object.fromEntries(cur.map((c) => [c.tooth, c]));
  let child = false;
  const wrap = h('div', {});
  const draw = () => {
    const rows = child ? [[55, 54, 53, 52, 51, '|', 61, 62, 63, 64, 65], [85, 84, 83, 82, 81, '|', 71, 72, 73, 74, 75]]
      : [[18, 17, 16, 15, 14, 13, 12, 11, '|', 21, 22, 23, 24, 25, 26, 27, 28], [48, 47, 46, 45, 44, 43, 42, 41, '|', 31, 32, 33, 34, 35, 36, 37, 38]];
    const tooth = (n) => {
      if (n === '|') return h('div', { class: 'mid' });
      const c = map[n];
      return h('div', { class: 'tooth ' + (c ? 't-' + c.condition : ''), title: c ? COND[c.condition] + (c.notes ? ' — ' + c.notes : '') : 'اضغط للتسجيل', onclick: () => editTooth(n) },
        h('div', { class: 'n' }, n), h('div', { class: 'c' }, c ? COND[c.condition] + (c.surfaces?.length ? ' ' + c.surfaces.join('') : '') : ''));
    };
    wrap.replaceChildren(
      h('div', { class: 'row', style: 'margin-bottom:10px' }, h('button', { class: 'btn sm', onclick: () => { child = !child; draw(); } }, child ? 'أسنان دائمة' : 'أسنان لبنية'),
        h('span', { class: 'muted' }, 'اضغط على أي سن لتسجيل حالته — كل تعديل يُحفظ في سجل السن')),
      h('div', { class: 'chart' }, h('div', { class: 'jaw' }, rows[0].map(tooth)), h('div', { class: 'jaw' }, rows[1].map(tooth))),
      h('div', { class: 'legend', style: 'margin-top:12px' }, CONDITIONS.slice(1, 12).map(([k, l]) => h('span', { class: 't-' + k }, l))),
      h('h3', {}, 'سجل التعديلات'), historyBox);
  };
  const historyBox = h('div', {});
  const loadHistory = async () => {
    const hist = await q(sb.from('clinicos_dental_chart_entries').select('*').eq('patient_id', p.id).order('recorded_at', { ascending: false }).limit(50));
    historyBox.replaceChildren(table([{ t: 'التاريخ', f: (r) => dt(r.recorded_at) }, { t: 'السن', k: 'tooth' }, { t: 'الحالة', f: (r) => COND[r.condition] },
      { t: 'الأسطح', f: (r) => r.surfaces?.join(' ') || '—' }, { t: 'ملاحظات', k: 'notes' }], hist, 'لا يوجد تسجيل بعد'));
  };
  const editTooth = (n) => {
    if (!can('dental_chart.write')) return toast('ليس لديك صلاحية تعديل رسم الأسنان', true);
    const c = map[n] || {};
    const surf = h('div', { class: 'row full' }, SURF.map(([k, l]) => h('label', { class: 'row', style: 'gap:4px' }, h('input', { type: 'checkbox', value: k, checked: c.surfaces?.includes(k), style: 'width:auto' }), l)));
    const f = form([{ k: 'condition', t: 'الحالة', type: 'select', options: CONDITIONS, value: c.condition || 'caries', full: true }, { k: 'notes', t: 'ملاحظات', type: 'textarea', full: true }]);
    f.append(h('div', { class: 'full muted' }, 'الأسطح:'), surf);
    modal('السن رقم ' + n, f, [{ t: 'حفظ', cls: 'primary', fn: async (close) => {
      const v = formData(f);
      const surfaces = [...surf.querySelectorAll('input:checked')].map((i) => i.value);
      try { await rpc('clinicos_record_tooth', { p_patient: p.id, p_tooth: n, p_condition: v.condition, p_surfaces: surfaces, p_notes: v.notes || null }); close(); toast('تم التسجيل'); redraw(); }
      catch (e) { toast(errText(e), true); }
    } }]);
  };
  draw(); await loadHistory();
  return wrap;
}

/* ---------- treatment plans ---------- */
async function plansTab(p, redraw) {
  const plans = await q(sb.from('clinicos_treatment_plans').select('*').eq('patient_id', p.id).order('created_at', { ascending: false }));
  const totals = await q(sb.from('clinicos_treatment_plan_totals').select('*').eq('patient_id', p.id));
  const items = plans.length ? await q(sb.from('clinicos_treatment_plan_items').select('*').in('plan_id', plans.map((x) => x.id)).order('phase').order('created_at')) : [];
  const svc = await services().catch(() => []);
  const wrap = h('div', {});
  if (can('treatment_plans.write')) wrap.append(h('button', { class: 'btn primary', onclick: async () => {
    const docs = await doctors();
    formModal('خطة علاج جديدة', [{ k: 'title', t: 'عنوان الخطة', req: true, full: true, ph: 'مثال: تأهيل كامل للفك العلوي' },
      { k: 'doctor', t: 'الطبيب المعالج', type: 'select', options: [['', 'أنا'], ...docs.map((x) => [x.doctor_id, x.label])] },
      { k: 'notes', t: 'ملاحظات', type: 'textarea', full: true }], async (v) => {
      await rpc('clinicos_create_treatment_plan', { p_patient: p.id, p_title: v.title, p_doctor: v.doctor || null, p_notes: v.notes || null }); toast('تم إنشاء الخطة'); redraw();
    });
  } }, '＋ خطة علاج جديدة'));
  if (!plans.length) wrap.append(h('div', { class: 'empty' }, 'لا توجد خطط علاج'));
  for (const pl of plans) {
    const t = totals.find((x) => x.plan_id === pl.id) || {};
    const its = items.filter((i) => i.plan_id === pl.id);
    const next = { draft: [['proposed', 'عرض على المريض']], proposed: [['accepted', '✔ موافقة المريض'], ['draft', 'رجوع لمسودة']], accepted: [], in_progress: [['completed', 'إنهاء الخطة']] }[pl.status] || [];
    const actions = can('treatment_plans.write') ? [
      ...(['draft', 'proposed', 'accepted', 'in_progress'].includes(pl.status) ? [h('button', { class: 'btn sm', onclick: () => addItem(pl) }, '＋ بند')] : []),
      ...next.map(([s, l]) => h('button', { class: 'btn sm', onclick: () => run(async () => { await rpc('clinicos_set_plan_status', { p_plan: pl.id, p_status: s, p_reason: null }); redraw(); }, 'تم التحديث') }, l)),
      ...(!['completed', 'cancelled'].includes(pl.status) ? [h('button', { class: 'btn sm danger', onclick: () => confirmReason('إلغاء الخطة', async (r) => { await rpc('clinicos_set_plan_status', { p_plan: pl.id, p_status: 'cancelled', p_reason: r }); redraw(); }) }, 'إلغاء')] : []),
    ] : [];
    wrap.append(h('div', { class: 'card', style: 'margin-top:12px' },
      h('div', { class: 'row' }, h('b', {}, pl.title), statusBadge(pl.status), h('span', { class: 'muted' }, d(pl.created_at)), h('span', { class: 'spacer' }),
        h('span', {}, 'الإجمالي: ', h('b', {}, money(t.total)), ' · المنفذ: ', money(t.completed_value))),
      pl.notes ? h('p', { class: 'muted' }, pl.notes) : null,
      table([{ t: 'المرحلة', k: 'phase' }, { t: 'السن', f: (r) => r.tooth ? r.tooth + (r.surfaces?.length ? ' (' + r.surfaces.join('') + ')' : '') : '—' },
        { t: 'الإجراء', k: 'description' }, { t: 'الكمية', k: 'quantity' }, { t: 'السعر', f: (r) => money(r.unit_price) }, { t: 'خصم', f: (r) => money(r.discount) },
        { t: 'الإجمالي', f: (r) => money(r.quantity * r.unit_price - r.discount) }, { t: 'الحالة', f: (r) => statusBadge(r.status) },
        { t: '', f: (r) => can('treatment_plans.write') && ['planned', 'scheduled'].includes(r.status) && ['accepted', 'in_progress'].includes(pl.status) ? h('div', { class: 'row' },
          h('button', { class: 'btn sm', onclick: () => completeItem(r) }, '✔ تم التنفيذ'),
          h('button', { class: 'btn sm danger', onclick: () => confirmReason('إلغاء البند', async (rs) => { await rpc('clinicos_cancel_plan_item', { p_item: r.id, p_reason: rs }); redraw(); }) }, '✕')) : '' }], its, 'لا توجد بنود'),
      h('div', { class: 'row', style: 'margin-top:8px' }, actions)));
  }
  function addItem(pl) {
    formModal('إضافة بند للخطة', [
      { k: 'service', t: 'الخدمة (السعر يُؤخذ من قائمة أسعار الفرع)', type: 'select', options: [['', '— إجراء حر —'], ...svc.filter((s) => s.active).map((s) => [s.id, s.name + (s.branch_price != null ? ' — ' + money(s.branch_price) : ' (غير مسعرة في الفرع)')])], full: true },
      { k: 'description', t: 'وصف الإجراء (اختياري لو اخترت خدمة)', full: true },
      { k: 'tooth', t: 'رقم السن (FDI)', type: 'number', min: 11 }, { k: 'surfaces', t: 'الأسطح (مثال MOD)' },
      { k: 'quantity', t: 'الكمية', type: 'number', value: 1, step: 'any' }, { k: 'unit_price', t: 'السعر (اتركه فارغًا لسعر الخدمة)', type: 'number', step: 'any' },
      { k: 'discount', t: 'خصم', type: 'number', value: 0, step: 'any' }, { k: 'phase', t: 'المرحلة', type: 'number', value: 1, min: 1 },
    ], async (v) => {
      if (!v.service && !v.description) throw new Error('اختر خدمة أو اكتب وصف الإجراء');
      if (!v.service && !v.unit_price) throw new Error('اكتب سعر الإجراء الحر');
      await rpc('clinicos_add_plan_item', { p_plan: pl.id, p_description: v.description || null, p_service: v.service || null, p_tooth: v.tooth ? +v.tooth : null,
        p_surfaces: (v.surfaces || '').toUpperCase().split('').filter((c) => 'MODBLIP'.includes(c)), p_quantity: +v.quantity || 1,
        p_unit_price: v.unit_price ? +v.unit_price : null, p_discount: +v.discount || 0, p_phase: +v.phase || 1 });
      toast('تمت الإضافة'); redraw();
    });
  }
  async function completeItem(it) {
    const invs = can('billing.write') ? await q(sb.from('clinicos_invoices').select('id,number').eq('patient_id', p.id).eq('status', 'draft')) : [];
    formModal('تسجيل تنفيذ: ' + it.description, [
      { k: 'invoice', t: 'إضافته لفاتورة', type: 'select', full: true, options: [['', 'بدون فاتورة الآن'], ...(can('billing.write') ? [['new', '＋ فاتورة جديدة']] : []), ...invs.map((i) => [i.id, 'فاتورة مسودة ' + i.number])] },
    ], async (v) => {
      let inv = v.invoice || null;
      if (inv === 'new') inv = await rpc('clinicos_create_invoice', { p_clinic: p.clinic_id, p_branch: state.branch.id, p_patient: p.id, p_number: null });
      await rpc('clinicos_complete_plan_item', { p_item: it.id, p_invoice: inv }); toast('تم التسجيل'); redraw();
    }, 'تأكيد التنفيذ');
  }
  return wrap;
}

/* ---------- visits / clinical notes ---------- */
async function visitsTab(p, redraw) {
  const notes = can('clinical.read') ? await q(sb.from('clinicos_clinical_notes').select('*').eq('patient_id', p.id).order('created_at', { ascending: false })).catch(() => []) : [];
  const spec = await q(sb.from('clinicos_specialties').select('id,name').order('name')).catch(() => []);
  const wrap = h('div', {});
  if (can('clinical.write')) wrap.append(h('button', { class: 'btn primary', onclick: () => formModal('كشف / زيارة جديدة', [
    { k: 'specialty', t: 'التخصص', type: 'select', options: [['', '—'], ...spec.map((s) => [s.id, s.name])] },
    { k: 'note', t: 'الشكوى والتشخيص', type: 'textarea', req: true, full: true },
    { k: 'examination', t: 'الفحص', type: 'textarea', full: true },
    { k: 'prescription', t: 'الروشتة', type: 'textarea', full: true },
    { k: 'follow_up', t: 'المتابعة', type: 'textarea', full: true },
  ], async (v) => {
    if ((v.prescription || v.follow_up) && !v.examination) throw new Error('اكتب الفحص أولاً');
    await q(sb.from('clinicos_clinical_notes').insert({ clinic_id: p.clinic_id, branch_id: state.branch.id, patient_id: p.id, author_id: (await sb.auth.getUser()).data.user.id,
      specialty_id: v.specialty || null, note: v.note, examination: v.examination || null, prescription: v.prescription || null, follow_up: v.follow_up || null }));
    toast('تم حفظ الزيارة'); redraw();
  }) }, '＋ زيارة جديدة'));
  if (mod('billing') && can('clinical.write')) wrap.append(' ', h('button', { class: 'btn', onclick: async () => addServiceModal(p, await payerOf(p), () => toast('تقدر تشوف كل الخدمات في تبويب «💵 الخدمات والحساب»')) }, '💵 خدمة اتعملت'));
  if (!notes.length) wrap.append(h('div', { class: 'empty' }, can('clinical.read') ? 'لا توجد زيارات مسجلة' : 'لا تملك صلاحية عرض الملاحظات الطبية'));
  for (const n of notes) wrap.append(h('div', { class: 'card', style: 'margin-top:10px' },
    h('div', { class: 'muted' }, dt(n.created_at)), h('p', {}, h('b', {}, 'التشخيص: '), n.note),
    n.examination ? h('p', {}, h('b', {}, 'الفحص: '), n.examination) : null,
    n.prescription ? h('p', {}, h('b', {}, 'الروشتة: '), n.prescription, ' ', h('button', { class: 'btn sm', onclick: () => printRx(p, n) }, '🖨️ طباعة'), ' ',
      h('button', { class: 'btn sm', onclick: async () => { const c = await clinicInfo(); waComposer({ title: 'إرسال الروشتة واتساب', phone: p.phone || '', text: rxText(c, p.full_name, n) }); } }, '💬 واتساب')) : null,
    n.follow_up ? h('p', {}, h('b', {}, 'المتابعة: '), n.follow_up) : null));
  return wrap;
}
function printRx(p, n) {
  printDoc('روشتة ' + p.full_name, `<p>المريض: <b>${esc(p.full_name)}</b> — ملف ${p.file_number}${p.date_of_birth ? ' — السن ' + age(p.date_of_birth) : ''}</p><p>التاريخ: ${d(n.created_at)}</p>
  ${n.note ? `<p><b>التشخيص:</b> ${esc(n.note)}</p>` : ''}<h2 style="font-size:34px;margin:10px 0">℞</h2><pre>${esc(n.prescription)}</pre>${n.follow_up ? `<p><b>المتابعة:</b> ${esc(n.follow_up)}</p>` : ''}<p style="margin-top:50px;text-align:left">توقيع الطبيب ____________</p>`);
}

async function apptsTab(p, redraw) {
  const rows = await q(sb.from('clinicos_appointments').select('*').eq('patient_id', p.id).order('starts_at', { ascending: false }));
  return table([{ t: 'الموعد', f: (r) => dt(r.starts_at) }, { t: 'السبب', k: 'reason' }, { t: 'الحالة', f: (r) => statusBadge(r.status) }, { t: 'سبب الإلغاء', k: 'cancel_reason' }], rows, 'لا توجد مواعيد');
}
async function billsTab(p) {
  const rows = await q(sb.from('clinicos_invoices').select('*').eq('patient_id', p.id).order('issued_at', { ascending: false, nullsFirst: true }));
  const wrap = h('div', {});
  if (can('billing.write')) wrap.append(h('button', { class: 'btn primary', style: 'margin-bottom:10px', onclick: () => run(async () => {
    const id = await rpc('clinicos_create_invoice', { p_clinic: p.clinic_id, p_branch: state.branch.id, p_patient: p.id, p_number: null }); go('invoice/' + id);
  }) }, '＋ فاتورة جديدة'));
  wrap.append(table([{ t: 'رقم', f: (r) => h('a', { href: '#/invoice/' + r.id }, r.number) }, { t: 'الحالة', f: (r) => statusBadge(r.status) }, { t: 'تاريخ الإصدار', f: (r) => d(r.issued_at) }], rows, 'لا توجد فواتير'));
  return wrap;
}
async function coverageTab(p, redraw) {
  const covs = await q(sb.from('clinicos_patient_coverages').select('*, clinicos_payer_contracts(reference, default_coverage_percent, clinicos_payers(name, kind))').eq('patient_id', p.id));
  const wrap = h('div', {});
  const payer = await payerOf(p);
  if (can('patients.write') || can('insurance.manage')) wrap.append(h('div', { class: 'row', style: 'gap:8px;margin-bottom:10px' }, payerBadge(payer),
    h('button', { class: 'btn ' + (payer ? '' : 'primary'), onclick: () => changePayer(p, payer, redraw) }, payer ? '↩️ تحويل لمريض عيادة' : '🤝 ربط بتعاقد')));
  wrap.append(table([{ t: 'الجهة', f: (r) => r.clinicos_payer_contracts?.clinicos_payers?.name }, { t: 'التغطية', f: (r) => r.clinicos_payer_contracts?.default_coverage_percent + '%' },
    { t: 'رقم العضوية', k: 'member_number' }, { t: 'ساري حتى', f: (r) => d(r.valid_to) }, { t: 'الحالة', f: (r) => badge(r.active ? 'نشط' : 'موقوف', r.active ? 'ok' : 'bad') }], covs, 'لا توجد تغطية تأمينية'));
  return wrap;
}

/* ---------- X-rays, photos and documents (private storage, signed links) ---------- */
const MIME = { 'application/pdf': 'PDF', 'image/jpeg': 'صورة', 'image/png': 'صورة', 'image/webp': 'صورة', 'application/dicom': 'DICOM' };
async function filesTab(p, redraw) {
  const rows = await q(sb.from('clinicos_patient_files').select('*').eq('patient_id', p.id).eq('state', 'ready').order('created_at', { ascending: false }));
  const wrap = h('div', {});
  const input = h('input', { type: 'file', multiple: true, accept: 'image/jpeg,image/png,image/webp,application/pdf,.dcm', style: 'display:none', onchange: async (e) => {
    const files = [...e.target.files]; if (!files.length) return;
    for (const f of files) {
      const mime = f.type || (f.name.toLowerCase().endsWith('.dcm') ? 'application/dicom' : '');
      if (!MIME[mime]) { toast('نوع غير مدعوم: ' + f.name, true); continue; }
      if (f.size > 50 * 1024 * 1024) { toast('الملف أكبر من 50 ميجا: ' + f.name, true); continue; }
      try {
        toast('جارِ رفع ' + f.name + '…');
        const row = await rpc('clinicos_begin_patient_file', { p_clinic: p.clinic_id, p_branch: state.branch.id, p_patient: p.id, p_category: 'patient', p_name: f.name.slice(0, 180), p_mime: mime, p_size: f.size, p_order: null });
        const { error } = await sb.storage.from('clinicos-patient-files').upload(row.object_path, f, { contentType: mime, upsert: false });
        if (error) throw error;
        await rpc('clinicos_finalize_patient_file', { p_file: row.id });
        toast('تم رفع ' + f.name);
      } catch (er) { toast(errText(er), true); }
    }
    redraw();
  } });
  const open = async (r) => {
    const { data, error } = await sb.storage.from('clinicos-patient-files').createSignedUrl(r.object_path, 300);
    if (error) return toast(errText(error), true);
    if (r.mime_type.startsWith('image/')) modal(r.file_name, h('img', { src: data.signedUrl, style: 'max-width:100%;border-radius:8px' }), [{ t: '⬇️ تنزيل', fn: () => window.open(data.signedUrl) }]);
    else window.open(data.signedUrl, '_blank');
  };
  const del = (r) => modal('حذف ملف المريض؟', h('p', {}, `هيتم حذف «${r.file_name}» نهائيًا ومش هيرجع تاني. متأكد؟`), [{ t: '🗑️ حذف نهائي', cls: 'danger', fn: (close) => { close(); delNow(r); } }]);
  const delNow = async (r) => {
    try {
      const { error } = await sb.storage.from('clinicos-patient-files').remove([r.object_path]); if (error) throw error;
      await rpc('clinicos_close_patient_file', { p_file: r.id }); toast('تم الحذف'); redraw();
    } catch (er) { toast(errText(er), true); }
  };
  if (can('patients.write')) wrap.append(input, h('button', { class: 'btn primary', onclick: () => input.click() }, '📤 رفع أشعة / صور / ملفات'),
    h('span', { class: 'muted', style: 'margin-inline-start:8px' }, 'صور JPG/PNG أو PDF أو DICOM حتى 50 ميجا — الملفات خاصة ولا تفتح إلا لمن له صلاحية'));
  const imgs = rows.filter((r) => r.mime_type.startsWith('image/'));
  const grid = h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;margin-top:12px' });
  wrap.append(grid);
  for (const r of imgs) {
    const card = h('div', { class: 'card', style: 'padding:6px;margin:0;cursor:pointer', onclick: () => open(r) }, h('div', { style: 'height:110px;background:#eef1f4;border-radius:8px;display:grid;place-items:center;overflow:hidden' }, '🦷'),
      h('div', { style: 'font-size:12px;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis' }, r.file_name), h('div', { class: 'muted', style: 'font-size:11px' }, d(r.created_at)));
    grid.append(card);
    sb.storage.from('clinicos-patient-files').createSignedUrl(r.object_path, 600).then(({ data }) => { if (data) card.firstChild.replaceChildren(h('img', { src: data.signedUrl, style: 'width:100%;height:100%;object-fit:cover' })); });
  }
  const others = rows.filter((r) => !r.mime_type.startsWith('image/'));
  wrap.append(h('div', { style: 'margin-top:12px' }, table([{ t: 'الملف', f: (r) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); open(r); } }, r.file_name) },
    { t: 'النوع', f: (r) => MIME[r.mime_type] || r.mime_type }, { t: 'الحجم', f: (r) => (r.size_bytes / 1048576).toFixed(1) + ' MB' }, { t: 'التاريخ', f: (r) => dt(r.created_at) },
    { t: '', f: (r) => can('patients.write') ? h('button', { class: 'btn sm danger', onclick: () => del(r) }, 'حذف') : '' }], rows, 'لا توجد ملفات — ارفع أول أشعة للمريض')));
  return wrap;
}
