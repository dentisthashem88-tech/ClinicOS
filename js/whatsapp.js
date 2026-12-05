// WhatsApp messages sent from the clinic's own WhatsApp (click-to-chat). Nothing is sent automatically:
// the composer opens WhatsApp with the text ready, and the user presses send.
import { sb, state, h, q, toast, modal, form, formData, waNumber } from './core.js';

let infoCache = null;
export async function clinicInfo() {
  if (infoCache && infoCache.id === state.clinic.clinic_id) return infoCache;
  const s = (await q(sb.from('clinicos_clinic_settings').select('display_name,phone,address').eq('clinic_id', state.clinic.clinic_id)).catch(() => []))[0] || {};
  infoCache = { id: state.clinic.clinic_id, name: s.display_name || state.clinic.clinic_name, phone: s.phone || '', address: s.address || '' };
  return infoCache;
}

const fmtDay = (d) => new Date(d).toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtTime = (d) => new Date(d).toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit' });
const sign = (c) => `\n\n${c.name}${c.phone ? '\n☎ ' + c.phone : ''}${c.address ? '\n📍 ' + c.address : ''}`;

export function reminderText(c, patientName, appt, doctorName) {
  return `مرحبًا ${patientName || ''} 👋\nنذكّرك بموعدك في ${c.name}:\n📅 ${fmtDay(appt.starts_at)}\n🕒 الساعة ${fmtTime(appt.starts_at)}`
    + (doctorName ? `\n👨‍⚕️ مع ${doctorName}` : '') + `\nيرجى الحضور قبل الموعد بـ 10 دقائق. للتأجيل أو الإلغاء برجاء الرد على هذه الرسالة.` + sign(c);
}
export function confirmText(c, patientName, appt, doctorName) {
  return `مرحبًا ${patientName || ''} 👋\nتم تأكيد موعدك في ${c.name}:\n📅 ${fmtDay(appt.starts_at)}\n🕒 الساعة ${fmtTime(appt.starts_at)}`
    + (doctorName ? `\n👨‍⚕️ مع ${doctorName}` : '') + sign(c);
}
export function rxText(c, patientName, note) {
  return `${c.name}\nروشتة: ${patientName || ''}\nالتاريخ: ${new Date(note.created_at).toLocaleDateString('ar-EG')}\n\n℞\n${note.prescription}`
    + (note.follow_up ? `\n\nالمتابعة: ${note.follow_up}` : '') + `\n\nلأي استفسار تواصل معنا.` + sign(c);
}

// Post-procedure instruction templates (editable before sending)
export const AFTER_CARE = {
  dental: [
    ['خلع سن', `تعليمات بعد خلع السن:\n• اضغط على الشاش 30–45 دقيقة ثم ارمه.\n• لا تمضمض ولا تبصق بقوة ولا تستخدم الشفاطة لمدة 24 ساعة.\n• ضع كمادات ثلج على الخد من الخارج 10 دقائق كل ساعة خلال اليوم الأول.\n• تجنب التدخين والأكل الساخن جدًا اليوم، والأكل اللين البارد مناسب.\n• من اليوم التالي: مضمضة بماء دافئ وملح بلطف بعد الأكل.\n• تناول الأدوية الموصوفة في مواعيدها.\n• لو استمر النزيف أو زاد التورم أو ارتفعت الحرارة تواصل معنا فورًا.`],
    ['حشو', `تعليمات بعد الحشو:\n• لا تأكل حتى يزول أثر البنج (حوالي ساعتين) حتى لا تعض الخد أو اللسان.\n• قد تشعر بحساسية بسيطة للبارد والساخن لأيام قليلة، وهذا طبيعي.\n• لو شعرت أن الحشو عالٍ عند العض تواصل معنا لضبطه.\n• حافظ على تنظيف الأسنان بالفرشاة والخيط يوميًا.`],
    ['علاج عصب', `تعليمات بعد جلسة علاج العصب:\n• تجنب المضغ على السن المعالج حتى انتهاء العلاج وتركيب الحشو/التاج النهائي.\n• ألم بسيط لعدة أيام أمر متوقع ويخف بالمسكن الموصوف.\n• لو تورم الوجه أو اشتد الألم تواصل معنا.\n• لا تتأخر في تركيب التاج إن كان مطلوبًا حتى لا يتعرض السن للكسر.`],
    ['تنظيف جير', `تعليمات بعد تنظيف الجير:\n• قد تلاحظ حساسية أو نزيف بسيط من اللثة ليوم أو يومين.\n• استخدم فرشاة ناعمة ومعجون للأسنان الحساسة إن لزم.\n• مضمضة بماء دافئ وملح مرتين يوميًا لمدة 3 أيام.\n• التنظيف كل 6 أشهر يحافظ على صحة اللثة.`],
    ['زراعة', `تعليمات بعد جراحة الزرع:\n• ضع كمادات ثلج على الخد 10 دقائق كل ساعة خلال اليوم الأول.\n• أكل لين وبارد لعدة أيام، وتجنب المضغ على مكان الزرعة.\n• لا تدخن نهائيًا خلال فترة الالتئام.\n• التزم بالمضاد الحيوي والمسكن والغسول كما هو موصوف.\n• موعد المتابعة وفك الغرز مهم جدًا.\n• تواصل معنا فورًا عند نزيف مستمر أو تورم متزايد أو حرارة.`],
    ['طقم جديد', `تعليمات الطقم الجديد:\n• الأيام الأولى قد تشعر بثقل أو زيادة في اللعاب وهذا طبيعي.\n• ابدأ بالأكل اللين المقطع قطعًا صغيرة وامضغ على الجانبين معًا.\n• اخلع الطقم ليلًا واتركه في كوب ماء، ونظفه بالفرشاة والصابون (ليس معجون الأسنان).\n• لو ظهر جرح أو ألم في مكان معين تواصل معنا للتعديل ولا تعدّله بنفسك.\n• التدرب على الكلام بالقراءة بصوت عالٍ يساعد على التعود سريعًا.`],
    ['تركيب طربوش/كوبري', `تعليمات بعد تركيب التاج أو الجسر:\n• تجنب الأكل اللزج والصلب جدًا (مثل الملبن والثلج) على التركيبة.\n• نظّف تحت الجسر بالخيط الخاص يوميًا.\n• لو شعرت أن العضة غير مريحة أو التركيبة تتحرك تواصل معنا.\n• المتابعة الدورية كل 6 أشهر.`],
    ['تبييض', `تعليمات بعد التبييض:\n• لمدة 48 ساعة تجنب الشاي والقهوة والمشروبات الغازية والأطعمة الملونة والتدخين.\n• قد تحدث حساسية مؤقتة ليوم أو يومين.\n• استخدم معجونًا للأسنان الحساسة إن لزم.`],
  ],
  general: [
    ['بعد الكشف', `تعليمات بعد الكشف:\n• التزم بالأدوية الموصوفة في مواعيدها.\n• اشرب كمية كافية من الماء واحصل على راحة كافية.\n• لو ظهرت أعراض جديدة أو ساءت الحالة تواصل معنا.\n• لا تنس موعد المتابعة.`],
  ],
  derma: [
    ['بعد جلسة', `تعليمات بعد الجلسة:\n• تجنب الشمس المباشرة واستخدم واقي شمس كل 3 ساعات.\n• لا تستخدم مقشرات أو منتجات قوية لمدة أسبوع.\n• ترطيب البشرة باستمرار.\n• لو ظهر احمرار شديد أو تورم تواصل معنا.`],
  ],
};

/**
 * Opens a composer: choose a template (optional), edit the text, then open WhatsApp to the patient's number.
 * Everything is synchronous after the modal is shown, so the WhatsApp window opens inside the user's tap (iPhone-safe).
 */
export function waComposer({ title = 'رسالة واتساب', phone = '', text = '', templates = null, onTemplate = null }) {
  const fields = [];
  if (templates?.length) fields.push({ k: 'tpl', t: 'اختر نوع التعليمات', type: 'select', full: true, options: [['', '— اختر —'], ...templates.map(([t], i) => [String(i), t])] });
  fields.push({ k: 'phone', t: 'رقم واتساب المريض', type: 'tel', value: phone, ph: '01xxxxxxxxx' });
  fields.push({ k: 'text', t: 'نص الرسالة (يمكنك التعديل)', type: 'textarea', full: true, value: text });
  const f = form(fields);
  const ta = f.elements.text; ta.rows = 10;
  if (templates?.length) f.elements.tpl.addEventListener('change', (e) => { const t = templates[+e.target.value]; if (t) ta.value = onTemplate ? onTemplate(t[1]) : t[1]; });
  modal(title, f, [
    { t: '💬 فتح واتساب', cls: 'primary', fn: () => { const v = formData(f); if (!v.text) return toast('اكتب نص الرسالة', true);
      const n = waNumber(v.phone); window.open('https://wa.me/' + (n.length >= 10 ? n : '') + '?text=' + encodeURIComponent(v.text)); } },
    { t: '📋 نسخ النص', fn: () => navigator.clipboard.writeText(formData(f).text).then(() => toast('تم النسخ')) },
  ]);
}

export function afterCareTemplates() {
  const code = state.clinic?.product?.code;
  return AFTER_CARE[code] || [...AFTER_CARE.dental, ...AFTER_CARE.general];
}
export async function sendAfterCare(patient) {
  const c = await clinicInfo();
  const greet = `مرحبًا ${patient.full_name || ''} 👋\n`;
  waComposer({ title: 'إرسال تعليمات بعد الإجراء', phone: patient.phone || '', templates: afterCareTemplates(), text: '',
    onTemplate: (body) => greet + body + sign(c) });
}
