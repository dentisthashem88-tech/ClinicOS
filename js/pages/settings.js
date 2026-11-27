import { sb, state, h, q, rpc, run, toast, table, form, formData, formModal, money, statusBadge, badge } from '../core.js';

export async function settingsPage() {
  const c = state.clinic.clinic_id;
  const wrap = h('div', {});
  const draw = async () => {
    const [s, svc, prices, spec, sub] = await Promise.all([q(sb.from('clinicos_clinic_settings').select('*').eq('clinic_id', c)).then((r) => r[0] || {}),
      q(sb.from('clinicos_services').select('*').eq('clinic_id', c).order('name')), q(sb.from('clinicos_branch_service_prices').select('*').eq('clinic_id', c)),
      q(sb.from('clinicos_specialties').select('*').order('name')), Promise.resolve(state.clinic.subscription)]);
    const f = form([{ k: 'display_name', t: 'اسم العيادة الظاهر في الرسائل والفواتير', value: s.display_name || state.clinic.clinic_name },
      { k: 'phone', t: 'تليفون العيادة', value: s.phone }, { k: 'address', t: 'العنوان', full: true, value: s.address },
      { k: 'default_appointment_minutes', t: 'مدة الموعد الافتراضية (دقيقة)', type: 'number', value: s.default_appointment_minutes },
      { k: 'reminders_enabled', t: 'تفعيل تذكير المواعيد', type: 'checkbox', value: s.reminders_enabled },
      { k: 'reminder_hours', t: 'التذكير قبل الموعد بـ (ساعات، افصل بفاصلة)', value: (s.reminder_hours || []).join(',') }]);
    const wa = form([{ k: 'whatsapp_phone_number_id', t: 'Phone Number ID (من Meta)', value: s.whatsapp_phone_number_id },
      { k: 'whatsapp_template_name', t: 'اسم قالب التذكير المعتمد من Meta', value: s.whatsapp_template_name },
      { k: 'token', t: 'Access Token (يُحفظ مشفرًا ولا يظهر مرة أخرى)', type: 'password', full: true }]);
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
        run(async () => { await rpc('clinicos_save_booking_settings', { p_clinic: c, p_data: { logo_data: data } }); draw(); }, 'تم حفظ الشعار');
      }; img.src = URL.createObjectURL(f);
    } });
    wrap.replaceChildren(
      h('div', { class: 'card' }, h('h2', {}, '🖼️ شعار العيادة'), h('div', { class: 'row' },
        s.logo_data ? h('img', { src: s.logo_data, style: 'max-height:80px;max-width:180px;border:1px solid #e3e8ee;border-radius:8px;padding:4px' }) : h('span', { class: 'muted' }, 'لا يوجد شعار'),
        logoInput, h('button', { class: 'btn', onclick: () => logoInput.click() }, s.logo_data ? 'تغيير الشعار' : 'رفع الشعار'),
        s.logo_data ? h('button', { class: 'btn danger', onclick: () => run(async () => { await rpc('clinicos_save_booking_settings', { p_clinic: c, p_data: { logo_data: '' } }); draw(); }, 'تم الحذف') }, 'حذف') : null),
        h('p', { class: 'muted' }, 'يظهر على الفواتير والروشتات وصفحة الحجز الأونلاين.')),
      h('div', { class: 'card' }, h('h2', {}, '🌐 الحجز الأونلاين للمرضى'),
        h('p', { class: 'muted' }, 'صفحة عامة يحجز منها المريض موعدًا بنفسه من الموبايل. الطلب يصلك في صفحة المواعيد لتؤكده، وبعد التأكيد يُضاف المريض والموعد ويصله تذكير.'),
        bf, h('div', { class: 'row', style: 'margin-top:10px' },
          h('button', { class: 'btn primary', onclick: () => run(async () => {
            const v = formData(bf); v.work_days = [...daysBox.querySelectorAll('input:checked')].map((i) => +i.value);
            await rpc('clinicos_save_booking_settings', { p_clinic: c, p_data: v }); draw();
          }, 'تم الحفظ') }, 'حفظ'),
          s.online_booking_enabled && s.booking_slug ? h('input', { readonly: true, value: bookUrl, style: 'direction:ltr;max-width:420px', onclick: (e) => { e.target.select(); navigator.clipboard?.writeText(bookUrl); toast('تم نسخ رابط الحجز'); } }) : null,
          s.online_booking_enabled && s.booking_slug ? h('a', { class: 'btn', href: bookUrl, target: '_blank' }, 'فتح الصفحة') : null,
          s.online_booking_enabled && s.booking_slug ? h('a', { class: 'btn', target: '_blank', href: 'https://wa.me/?text=' + encodeURIComponent('احجز موعدك في ' + (s.display_name || state.clinic.clinic_name) + ' أونلاين: ' + bookUrl) }, '💬 مشاركة') : null),
        h('p', { class: 'muted' }, 'ضع الرابط في صفحة فيسبوك وانستجرام وبروفايل واتساب للعيادة.')),
      h('div', { class: 'card' }, h('h2', {}, 'بيانات العيادة'), h('p', {}, 'كود العيادة: ', badge(state.clinic.clinic_code || '—', 'info'), ' · الاشتراك: ', statusBadge(sub?.status || '—'), ' حتى ', sub?.expires_at ? new Date(sub.expires_at).toLocaleDateString('ar-EG') : '—'),
        f, h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: () => run(async () => {
          const v = formData(f);
          await rpc('clinicos_save_clinic_settings', { p_clinic: c, p_data: { ...v, reminder_hours: v.reminder_hours.split(',').map((x) => +x.trim()).filter(Boolean) } });
        }, 'تم الحفظ') }, 'حفظ')),
      h('div', { class: 'card' }, h('h2', {}, 'ربط واتساب (WhatsApp Business Cloud API)'),
        h('p', { class: 'muted' }, 'بعد الربط تُرسل التذكيرات تلقائيًا كل دقيقة. رسائل التذكير تحتاج قالبًا معتمدًا من Meta بخمسة متغيرات بالترتيب: اسم المريض، اسم العيادة، التاريخ، الوقت، اسم الطبيب.'),
        wa, h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: () => run(async () => {
          const v = formData(wa);
          await rpc('clinicos_save_clinic_settings', { p_clinic: c, p_data: { whatsapp_phone_number_id: v.whatsapp_phone_number_id || null, whatsapp_template_name: v.whatsapp_template_name || null } });
          if (v.token) await rpc('clinicos_set_whatsapp_token', { p_clinic: c, p_token: v.token });
          draw();
        }, 'تم حفظ إعدادات واتساب') }, 'حفظ')),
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
