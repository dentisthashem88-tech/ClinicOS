import { TIMEZONES, deviceTz } from '../core.js?v=47df7cb-2612241044';
import { etaCard } from './etasettings.js?v=47df7cb-2612241044';
import { updateAppIcon } from '../appicon.js?v=47df7cb-2612241044';
import { sb, state, h, q, rpc, run, toast, table, form, formData, formModal, money, statusBadge, badge, fetchAll, exportWorkbook } from '../core.js?v=47df7cb-2612241044';
import { branchCheckinCard, hrPolicyCard } from './attendance.js?v=47df7cb-2612241044';
import { onlineSlotsCard, copyLink } from './onlineslots.js?v=47df7cb-2612241044';

export async function settingsPage() {
  const c = state.clinic.clinic_id;
  const wrap = h('div', {});
  const draw = async () => {
    const [s, svc, prices, spec, sub] = await Promise.all([q(sb.from('clinicos_clinic_settings').select('*').eq('clinic_id', c)).then((r) => r[0] || {}),
      q(sb.from('clinicos_services').select('*').eq('clinic_id', c).order('name')), q(sb.from('clinicos_branch_service_prices').select('*').eq('clinic_id', c)),
      q(sb.from('clinicos_specialties').select('*').order('name')), Promise.resolve(state.clinic.subscription)]);
    const waSt = await rpc('clinicos_whatsapp_status', { p_clinic: c }).catch(() => null);
    const f = form([{ k: 'display_name', t: 'اسم العيادة الظاهر في الرسائل والفواتير', value: s.display_name || state.clinic.clinic_name },
      { k: 'phone', t: 'تليفون العيادة', value: s.phone }, { k: 'address', t: 'العنوان', full: true, value: s.address },
      { k: 'currency', t: 'العملة', type: 'select', value: s.currency || 'EGP', options: [['EGP', 'جنيه مصري (ج.م)'], ['SAR', 'ريال سعودي (ر.س)'], ['AED', 'درهم إماراتي (د.إ)'], ['KWD', 'دينار كويتي (د.ك)'], ['QAR', 'ريال قطري (ر.ق)'], ['OMR', 'ريال عماني (ر.ع)'], ['BHD', 'دينار بحريني (د.ب)'], ['JOD', 'دينار أردني (د.أ)'], ['USD', 'دولار أمريكي ($)'], ['EUR', 'يورو (€)'], ['GBP', 'جنيه إسترليني (£)']] },
      { k: 'timezone', t: 'توقيت العيادة', type: 'select', value: s.timezone || 'Africa/Cairo', options: [...TIMEZONES, ...(deviceTz() && !TIMEZONES.some((x) => x[0] === deviceTz()) ? [[deviceTz(), deviceTz() + ' (توقيت جهازك)']] : []), ...(s.timezone && !TIMEZONES.some((x) => x[0] === s.timezone) && s.timezone !== deviceTz() ? [[s.timezone, s.timezone]] : [])] },
      { k: 'phone_country_code', t: 'كود الدولة لأرقام المرضى (واتساب)', type: 'select', value: s.phone_country_code || '20', options: [['20', 'مصر +20'], ['966', 'السعودية +966'], ['971', 'الإمارات +971'], ['965', 'الكويت +965'], ['974', 'قطر +974'], ['968', 'عُمان +968'], ['973', 'البحرين +973'], ['962', 'الأردن +962'], ['964', 'العراق +964'], ['961', 'لبنان +961'], ['963', 'سوريا +963'], ['970', 'فلسطين +970'], ['218', 'ليبيا +218'], ['216', 'تونس +216'], ['213', 'الجزائر +213'], ['212', 'المغرب +212'], ['249', 'السودان +249'], ['967', 'اليمن +967'], ['90', 'تركيا +90'], ['44', 'بريطانيا +44'], ['49', 'ألمانيا +49'], ['33', 'فرنسا +33'], ['1', 'أمريكا / كندا +1'], ['61', 'أستراليا +61']] },
      { k: 'default_appointment_minutes', t: 'مدة الموعد الافتراضية (دقيقة)', type: 'number', value: s.default_appointment_minutes },
      { k: 'reminders_enabled', t: 'تفعيل تذكير المواعيد', type: 'checkbox', value: s.reminders_enabled },
      { k: 'reminder_hours', t: 'التذكير قبل الموعد بـ (ساعات، افصل بفاصلة)', value: (s.reminder_hours || []).join(',') }]);
    const wa = form([{ k: 'whatsapp_phone_number_id', t: 'Phone Number ID (من Meta)', value: s.whatsapp_phone_number_id },
      { k: 'whatsapp_template_name', t: 'اسم قالب التذكير المعتمد (مثال: clinic_reminder)', value: s.whatsapp_template_name },
      { k: 'whatsapp_template_lang', t: 'لغة القالب', type: 'select', value: s.whatsapp_template_lang || 'ar', options: [['ar', 'العربية (ar)'], ['en_US', 'English (en_US)']] },
      { k: 'token', t: waSt?.token ? 'Access Token — محفوظ ✅ (اكتب توكن جديد فقط لو عايز تغيّره)' : 'Access Token (يُحفظ مشفرًا ولا يظهر مرة أخرى)', type: 'password', full: true }]);
    const priceOf = (sid, bid) => prices.find((p) => p.service_id === sid && p.branch_id === bid);
    const bookUrl = location.origin + location.pathname.replace(/index\.html$/, '') + 'book.html?c=' + (s.booking_slug || '');
    const DAYS = [[6, 'السبت'], [0, 'الأحد'], [1, 'الإثنين'], [2, 'الثلاثاء'], [3, 'الأربعاء'], [4, 'الخميس'], [5, 'الجمعة']];
    const bf = form([{ k: 'online_booking_enabled', t: 'تفعيل الحجز الأونلاين للمرضى', type: 'checkbox', value: s.online_booking_enabled },
      { k: 'booking_slug', t: 'اسم رابط الحجز (إنجليزي صغير وأرقام وشرطة)', value: s.booking_slug, ph: 'dr-ahmed-dental' },
      { k: 'work_start', t: 'بداية مواعيد العمل', type: 'time', value: (s.work_start || '10:00').slice(0, 5) }, { k: 'work_end', t: 'نهاية مواعيد العمل', type: 'time', value: (s.work_end || '22:00').slice(0, 5) },
      { k: 'booking_note', t: 'ملاحظة تظهر للمريض في صفحة الحجز', full: true, value: s.booking_note }]);
    const daysBox = h('div', { class: 'row full' }, 'أيام العمل:', DAYS.map(([v, l]) => h('label', { class: 'row', style: 'gap:4px' }, h('input', { type: 'checkbox', value: v, checked: (s.work_days || []).includes(v), style: 'width:auto' }), l)));
    bf.append(daysBox);
    const logoInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', style: 'display:none', onchange: (e) => {
      const f = e.target.files[0]; if (!f) return;
      const img = new Image(); img.onload = () => {
        const scale = Math.min(1, 320 / Math.max(img.width, img.height)); const cv = document.createElement('canvas');
        cv.width = Math.round(img.width * scale); cv.height = Math.round(img.height * scale); cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        const data = cv.toDataURL('image/png');
        run(async () => { await rpc('clinicos_save_booking_settings', { p_clinic: c, p_data: { logo_data: data } }); updateAppIcon(state.clinic, data, s.display_name); draw(); }, 'تم حفظ الشعار — هيبقى أيقونة البرنامج للي هينزّله من دلوقتي');
      }; img.src = URL.createObjectURL(f);
    } });
    wrap.replaceChildren(
      h('div', { class: 'card' }, h('h2', {}, '🖼️ شعار العيادة'), h('p', { class: 'muted', style: 'margin-top:0' }, 'الشعار بيظهر على الروشتة والفواتير، وبيبقى أيقونة البرنامج على الموبايل لأي حد هينزّله بعد ما ترفعه. اللي منزّل البرنامج قبل كده يمسحه من الشاشة وينزّله تاني عشان الأيقونة تتغير. ولو مفيش شعار، بتظهر أيقونة التخصص.'), h('div', { class: 'row' },
        s.logo_data ? h('img', { src: s.logo_data, style: 'max-height:80px;max-width:180px;border:1px solid #e3e8ee;border-radius:8px;padding:4px' }) : h('span', { class: 'muted' }, 'لا يوجد شعار'),
        logoInput, h('button', { class: 'btn', onclick: () => logoInput.click() }, s.logo_data ? 'تغيير الشعار' : 'رفع الشعار'),
        s.logo_data ? h('button', { class: 'btn danger', onclick: () => run(async () => { await rpc('clinicos_save_booking_settings', { p_clinic: c, p_data: { logo_data: '' } }); updateAppIcon(state.clinic, null, s.display_name); draw(); }, 'تم الحذف — رجعت أيقونة التخصص') }, 'حذف') : null),
        h('p', { class: 'muted' }, 'يظهر على الفواتير والروشتات وصفحة الحجز الأونلاين.')),
      h('div', { class: 'card' }, h('h2', {}, '🌐 الحجز الأونلاين للمرضى'),
        h('p', { class: 'muted' }, 'صفحة عامة يحجز منها المريض موعدًا بنفسه من الموبايل. الطلب يصلك في صفحة المواعيد لتؤكده، وبعد التأكيد يُضاف المريض والموعد ويصله تذكير.'),
        bf, h('div', { class: 'row', style: 'margin-top:10px' },
          h('button', { class: 'btn primary', onclick: () => run(async () => {
            const v = formData(bf); v.work_days = [...daysBox.querySelectorAll('input:checked')].map((i) => +i.value);
            // booking link: English small letters, numbers and dashes only (spaces become dashes)
            const typed = String(v.booking_slug || '').trim();
            const slug = typed.toLowerCase().replace(/[\s_]+/g, '-').replace(/[^a-z0-9-]/g, '').replace(/-+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
            if (typed && slug.length < 3) throw new Error('اسم رابط الحجز لازم يكون بالإنجليزي (حروف صغيرة وأرقام وشرطة)، 3 حروف على الأقل — مثال: dr-ahmed-dental');
            if (v.online_booking_enabled && !slug && !s.booking_slug) throw new Error('اكتب اسم لرابط الحجز الأول (بالإنجليزي، مثال: dr-ahmed-dental) عشان تفعّل الحجز الأونلاين');
            v.booking_slug = slug;
            await rpc('clinicos_save_booking_settings', { p_clinic: c, p_data: v });
            if (slug && slug !== typed) toast('اسم الرابط اتظبط لـ: ' + slug);
            draw();
          }, 'تم الحفظ') }, 'حفظ'),
          s.online_booking_enabled && s.booking_slug ? h('button', { class: 'btn primary', onclick: () => copyLink(bookUrl) }, '📋 نسخ الرابط') : null,
          s.online_booking_enabled && s.booking_slug ? h('input', { readonly: true, value: bookUrl, style: 'direction:ltr;max-width:420px', onclick: (e) => { e.target.select(); copyLink(bookUrl); } }) : null,
          s.online_booking_enabled && s.booking_slug ? h('a', { class: 'btn', href: bookUrl, target: '_blank' }, 'فتح الصفحة') : null,
          s.online_booking_enabled && s.booking_slug ? h('a', { class: 'btn', target: '_blank', href: 'https://wa.me/?text=' + encodeURIComponent('احجز موعدك في ' + (s.display_name || state.clinic.clinic_name) + ' أونلاين: ' + bookUrl) }, '💬 مشاركة') : null),
        h('p', { class: 'muted' }, 'ضع الرابط في صفحة فيسبوك وانستجرام وبروفايل واتساب للعيادة.')),
      await onlineSlotsCard(draw),
      h('div', { class: 'card' }, h('h2', {}, 'بيانات العيادة'), h('p', {}, 'كود العيادة: ', badge(state.clinic.clinic_code || '—', 'info'), ' · الاشتراك: ', statusBadge(sub?.status || '—'), ' حتى ', sub?.expires_at ? new Date(sub.expires_at).toLocaleDateString('ar-EG') : '—'),
        f, h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: () => run(async () => {
          const v = formData(f);
          await rpc('clinicos_save_clinic_settings', { p_clinic: c, p_data: { ...v, reminder_hours: v.reminder_hours.split(',').map((x) => +x.trim()).filter(Boolean) } });
          Object.assign(state.settings, { currency: v.currency, timezone: v.timezone, phone_country_code: v.phone_country_code });
        }, 'تم الحفظ') }, 'حفظ')),
      ['owner', 'deputy_owner'].includes(state.clinic.role) ? backupCard() : null,
      (state.clinic.modules || []).includes('insurance') ? await etaCard() : null,
      ['owner', 'deputy_owner'].includes(state.clinic.role) ? h('div', { class: 'card' }, h('h2', {}, '👨‍⚕️ دورك في العيادة'),
        h('label', { class: 'row', style: 'gap:8px' }, h('input', { type: 'checkbox', checked: !!state.clinic.practices, style: 'width:auto',
          onchange: (e) => run(async () => { await rpc('clinicos_set_practices', { p_clinic: c, p_on: e.target.checked }); state.clinic.practices = e.target.checked; location.reload(); },
            e.target.checked ? 'بقيت تظهر كطبيب في المواعيد والعمولات' : 'مش هتظهر كطبيب') }),
          'أنا كمان بشتغل طبيب في العيادة (بكشف وبعالج مرضى)'),
        h('p', { class: 'muted' }, 'لو مفعّلة: اسمك بيظهر في قائمة الأطباء عند حجز المواعيد، وتقدر تحدد لنفسك نسبة وتشوف صفحة «💰 حساباتي». لو مقفولة: إنت مالك وإداري بس.')) : null,
      state.clinic.role === 'owner' ? h('div', { class: 'card' }, h('h2', {}, '🔒 خصوصية المرضى بين الأطباء'),
        h('label', { class: 'row', style: 'gap:8px' }, h('input', { type: 'checkbox', checked: s.doctors_own_patients_only !== false, style: 'width:auto',
          onchange: (e) => run(async () => { await rpc('clinicos_set_doctor_scope', { p_clinic: c, p_on: e.target.checked }); }, e.target.checked ? 'كل طبيب هيشوف مرضاه ومواعيده بس' : 'الأطباء هيشوفوا كل مرضى العيادة') }),
          'كل طبيب يشوف مرضاه ومواعيده بس'),
        h('p', { class: 'muted' }, 'مرضى الطبيب = اللي ليهم موعد معاه، أو خطة علاج أو كشف كتبه، أو اللي سجّلهم بنفسه. الاستقبال والمدير والمالك بيشوفوا الكل. عشان الطبيب يشوف مريض جديد، احجزله موعد مع الطبيب ده.')) : null,
      state.clinic.role === 'owner' ? h('div', { class: 'card' }, h('h2', {}, '🏷️ أقصى خصم مسموح'),
        h('div', { class: 'row' }, (() => { const inp = h('input', { type: 'number', min: 0, max: 100, step: 'any', value: s.max_discount_percent ?? 20, style: 'max-width:110px' });
          return [inp, '%', h('button', { class: 'btn primary', onclick: () => run(async () => { await rpc('clinicos_set_max_discount', { p_clinic: c, p_percent: +inp.value }); draw(); }, 'تم الحفظ') }, 'حفظ')]; })()),
        h('p', { class: 'muted' }, 'أي حد غيرك (استقبال، طبيب، مدير) مش هيقدر يدي خصم على بند في الفاتورة أكبر من النسبة دي. إنت تقدر دايمًا، ونائب المالك كمان. وعشان تسمح لموظف معين يدي خصم أكبر، فعّل له صلاحية «خصم أكبر من الحد المسموح» من صفحة الموظفين.')) : null,
      waCard(c, s, waSt, wa, draw),
      ...((state.clinic.modules || []).includes('hr') ? [await branchCheckinCard(), hrPolicyCard(s)] : []),
      h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', {}, 'الخدمات وأسعار الفروع'), h('span', { class: 'spacer' }),
        h('button', { class: 'btn primary', onclick: () => formModal('خدمة جديدة', [{ k: 'name', t: 'اسم الخدمة', req: true, full: true }, { k: 'spec', t: 'التخصص', type: 'select', options: [['', '—'], ...spec.map((x) => [x.id, x.name])] },
          { k: 'dur', t: 'المدة (دقيقة)', type: 'number', value: 30 }, { k: 'price', t: 'السعر الأساسي', type: 'number', req: true, step: 'any' }],
          async (v) => {
            const row = (await q(sb.from('clinicos_services').insert({ clinic_id: c, name: v.name, specialty_id: v.spec || null, duration_minutes: +v.dur || 30, price: +v.price, active: true }).select()))[0];
            for (const b of state.clinic.branches) await rpc('clinicos_apply_service_price', { p_branch: b.id, p_service: row.id, p_price: +v.price }).catch(() => {});
            toast('تمت إضافة الخدمة وتسعيرها في كل الفروع'); draw();
          }) }, '＋ خدمة')),
        table([{ t: 'الخدمة', k: 'name' }, { t: 'المدة', f: (r) => (r.duration_minutes || 30) + ' د' }, { t: 'السعر الأساسي', f: (r) => money(r.price) },
          ...state.clinic.branches.map((b) => ({ t: b.name, f: (r) => money(priceOf(r.id, b.id)?.price) })),
          { t: 'الحالة', f: (r) => statusBadge(r.active ? 'active' : 'suspended') },
          { t: '', f: (r) => h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => formModal('تعديل ' + r.name, [{ k: 'name', t: 'الاسم', req: true, value: r.name }, { k: 'dur', t: 'المدة', type: 'number', value: r.duration_minutes },
            ...state.clinic.branches.map((b) => ({ k: 'b_' + b.id, t: 'سعر ' + b.name, type: 'number', step: 'any', value: priceOf(r.id, b.id)?.price ?? '' })), { k: 'active', t: 'مفعلة', type: 'checkbox', value: r.active }],
            async (v) => {
              await q(sb.from('clinicos_services').update({ name: v.name, duration_minutes: +v.dur || 30, active: v.active }).eq('id', r.id));
              for (const b of state.clinic.branches) if (v['b_' + b.id] !== '' && +v['b_' + b.id] !== +priceOf(r.id, b.id)?.price) await rpc('clinicos_apply_service_price', { p_branch: b.id, p_service: r.id, p_price: +v['b_' + b.id] });
              toast('تم الحفظ'); draw();
            }) }, 'تعديل')) }], svc, 'لا توجد خدمات')),
      h('div', { class: 'card' }, h('h2', {}, 'الفروع'), table([{ t: 'الفرع', k: 'name' }, { t: 'الحالة', f: (r) => statusBadge(r.status) }, { t: '', f: (r) => r.is_primary ? badge('رئيسي', 'info') : '' }], state.clinic.branches),
        state.clinic.role === 'owner' ? h('button', { class: 'btn', style: 'margin-top:10px', onclick: () => formModal('طلب فرع جديد', [{ k: 'n', t: 'اسم الفرع', req: true, full: true }],
          async (v) => { await rpc('clinicos_request_branch', { p_clinic_id: c, p_name: v.n }); toast('تم إرسال الطلب — سيتم تفعيل الفرع بعد الموافقة'); }) }, '＋ طلب فرع جديد') : null));
  };
  await draw();
  return wrap;
}


/* ---------- WhatsApp Business connection (each clinic connects its own number) ---------- */
const TEMPLATE_BODY = 'مرحبًا {{1}}، نذكّرك بموعدك في {{2}} يوم {{3}} الساعة {{4}} مع {{5}}. للتعديل أو الإلغاء يرجى الرد على هذه الرسالة.';
function waCard(c, s, st, wa, draw) {
  const ok = st?.connected;
  const status = h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-bottom:10px' },
    ok ? badge('✅ متصل', 'ok') : badge('⚠️ غير متصل', 'warn'),
    badge(st?.phone_number_id ? 'Phone Number ID ✓' : 'Phone Number ID ✗', st?.phone_number_id ? 'ok' : ''),
    badge(st?.token ? 'Token ✓' : 'Token ✗', st?.token ? 'ok' : ''),
    badge(st?.template ? 'قالب التذكير: ' + st.template : 'بدون قالب تذكير', st?.template ? 'ok' : ''),
    st?.last_sent ? badge('آخر رسالة اتبعتت: ' + new Date(st.last_sent).toLocaleString('ar-EG'), 'info') : null,
    st?.queued ? badge('في الانتظار: ' + st.queued, '') : null);
  const err = st?.last_error ? h('div', { class: 'alert', style: 'font-size:13px;direction:ltr;text-align:left;white-space:pre-wrap' },
    'آخر خطأ من واتساب (' + new Date(st.last_error_at).toLocaleString('ar-EG') + '):\n' + st.last_error) : null;
  const guide = h('details', { style: 'margin:10px 0' }, h('summary', { style: 'cursor:pointer;font-weight:700' }, '📘 خطوات الربط (مرة واحدة لكل عيادة)'),
    h('ol', { style: 'line-height:2' },
      h('li', {}, 'من ', h('a', { href: 'https://business.facebook.com', target: '_blank' }, 'business.facebook.com'), ' اعمل حساب أعمال (Meta Business) باسم العيادة.'),
      h('li', {}, 'من ', h('a', { href: 'https://developers.facebook.com/apps', target: '_blank' }, 'developers.facebook.com/apps'), ' ← Create App ← نوع Business ← أضف منتج WhatsApp.'),
      h('li', {}, 'WhatsApp ← API Setup ← أضف رقم العيادة وأكده بكود SMS. انسخ ', h('b', {}, 'Phone Number ID'), '. ملاحظة: الرقم ده هيتربط بالـ API؛ لو عايز تفضل تستخدم الرقم في تطبيق واتساب بيزنس استخدم رقم تاني مخصص للتذكيرات.'),
      h('li', {}, 'إعدادات الأعمال ← Users ← System users ← أضف مستخدم Admin ← Generate token بصلاحيتي whatsapp_business_messaging و whatsapp_business_management ومدة "Never". انسخ ', h('b', {}, 'Token'), '.'),
      h('li', {}, 'WhatsApp Manager ← Message templates ← Create: الفئة ', h('b', {}, 'Utility'), '، الاسم ', h('code', {}, 'clinic_reminder'), '، اللغة العربية، والنص:',
        h('div', { style: 'background:#f3f6f8;border-radius:8px;padding:8px;margin:6px 0' }, TEMPLATE_BODY),
        h('button', { class: 'btn sm', onclick: () => navigator.clipboard.writeText(TEMPLATE_BODY).then(() => toast('تم نسخ نص القالب')) }, '📋 نسخ نص القالب'),
        ' واستنى موافقة Meta (عادة دقائق لساعات).'),
      h('li', {}, 'أضف وسيلة دفع في WhatsApp Manager (Meta بتحاسب على كل رسالة بتتبعت).'),
      h('li', {}, 'ارجع هنا: الصق Phone Number ID والـ Token واسم القالب واحفظ، وبعدين جرّب "رسالة اختبار".')));
  const testPhone = h('input', { type: 'tel', placeholder: 'رقم واتساب للاختبار 01xxxxxxxxx', style: 'max-width:260px' });
  const test = h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;margin-top:12px' }, testPhone,
    h('button', { class: 'btn', onclick: () => run(async () => {
      await rpc('clinicos_whatsapp_test', { p_clinic: c, p_phone: testPhone.value });
      toast('تم إرسال طلب الاختبار — ستصلك رسالة "Hello World" خلال دقيقة');
      setTimeout(draw, 75000);
    }) }, '🧪 إرسال رسالة اختبار'),
    h('button', { class: 'btn', onclick: draw }, '🔄 تحديث الحالة'));
  return h('div', { class: 'card' }, h('h2', {}, '💬 ربط واتساب العيادة (تذكيرات تلقائية)'),
    h('p', { class: 'muted' }, 'كل عيادة تربط رقم واتساب بتاعها. بعد الربط، تذكيرات المواعيد ورسائل الإلغاء بتتبعت تلقائيًا من رقم العيادة. الرسائل اليدوية (تعليمات، روشتة) بتفضل تتبعت من واتساب الموبايل.'),
    status, err, guide, wa,
    h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: () => run(async () => {
      const v = formData(wa);
      await rpc('clinicos_save_clinic_settings', { p_clinic: c, p_data: { whatsapp_phone_number_id: v.whatsapp_phone_number_id || null, whatsapp_template_name: v.whatsapp_template_name || null, whatsapp_template_lang: v.whatsapp_template_lang || 'ar' } });
      if (v.token) await rpc('clinicos_set_whatsapp_token', { p_clinic: c, p_token: v.token });
      draw();
    }, 'تم حفظ إعدادات واتساب') }, 'حفظ'), test);
}

/* owner's own copy of all clinic data: one Excel file, a sheet per table */
const BACKUP = [['المرضى', 'patients'], ['المواعيد', 'clinicos_appointments'], ['الفواتير', 'clinicos_invoices'], ['بنود الفواتير', 'clinicos_invoice_items'],
  ['المدفوعات', 'clinicos_invoice_payments'], ['خطط العلاج', 'clinicos_treatment_plans'], ['بنود خطط العلاج', 'clinicos_treatment_plan_items'], ['الكشوفات', 'clinicos_clinical_notes'],
  ['التاريخ المرضي', 'clinicos_patient_medical_profiles'], ['رسم الأسنان', 'clinicos_dental_chart_entries'], ['المعمل والأشعة', 'clinicos_lab_orders'], ['المصروفات', 'clinicos_expenses'],
  ['الخدمات', 'clinicos_services'], ['أصناف المخزن', 'clinicos_inventory_items'], ['الموردين', 'clinicos_suppliers'], ['أوامر الشراء', 'clinicos_purchase_orders'],
  ['جهات التعاقد', 'clinicos_payers'], ['التعاقدات', 'clinicos_payer_contracts'], ['تغطيات المرضى', 'clinicos_patient_coverages'], ['المطالبات', 'clinicos_claims'],
  ['الموظفين', 'clinicos_employees'], ['عمولات الأطباء', 'clinicos_doctor_earnings'], ['كشوف المرتبات', 'clinicos_payslips'], ['الحضور', 'clinicos_attendance'], ['الباكدجات', 'clinicos_patient_packages']];
function backupCard() {
  const status = h('span', { class: 'muted' });
  const btn = h('button', { class: 'btn primary', onclick: () => run(async () => {
    btn.disabled = true; const sheets = [], skipped = [];
    try {
      for (const [name, table] of BACKUP) {
        status.textContent = 'جارِ تجهيز: ' + name + '…';
        try { sheets.push({ name, rows: await fetchAll(() => sb.from(table).select('*').eq('clinic_id', state.clinic.clinic_id)) }); }
        catch { skipped.push(name); }
      }
      sheets.unshift({ name: 'عن الملف', cols: ['البيان', 'القيمة'], rows: [{ البيان: 'العيادة', القيمة: state.clinic.clinic_name }, { البيان: 'تاريخ النسخة', القيمة: new Date().toLocaleString('ar-EG') },
        ...sheets.map((s) => ({ البيان: s.name, القيمة: s.rows.length + ' سجل' })), ...skipped.map((n) => ({ البيان: n, القيمة: 'مش متاح لحسابك' }))] });
      exportWorkbook('نسخة_بيانات_' + state.clinic.clinic_name, sheets);
      status.textContent = 'تم تنزيل الملف ✅';
    } finally { btn.disabled = false; }
  }) }, '⬇️ تنزيل نسخة من كل بيانات العيادة');
  return h('div', { class: 'card' }, h('h2', {}, '🗄️ نسخة من بياناتك'),
    h('p', {}, 'ملف Excel واحد فيه كل بيانات العيادة (المرضى، المواعيد، الفواتير، المدفوعات، المصروفات، المخزن، الموظفين…)، كل جدول في صفحة. احتفظ بيه عندك كنسخة احتياطية.'),
    h('div', { class: 'row' }, btn, status));
}
