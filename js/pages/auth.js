import { sb, h, rpc, toast, errText, form, formData, d, lang, setLang } from '../core.js?v=8defb3c-2612240121';
import { LEGAL_VERSION } from '../legal.js?v=8defb3c-2612240121';

// Links carry the code: ?code=XXXX-XXXX-XXXX (registration from the platform) or ?join=XXXX-XXXX (clinic join code).
// They are remembered across sign-up / email confirmation.
const qs = new URLSearchParams(location.search);
for (const k of ['code', 'join', 'program']) if (qs.get(k)) localStorage.setItem('pending_' + k, qs.get(k));
const pending = (k) => localStorage.getItem('pending_' + k) || '';
const clearPending = () => ['code', 'join', 'program'].forEach((k) => localStorage.removeItem('pending_' + k));

export function loginPage() {
  let mode = pending('code') || pending('join') ? 'signup' : 'login';
  const box = h('div', { class: 'box' });
  const draw = () => {
    const f = form([
      { k: 'email', t: 'البريد الإلكتروني', type: 'email', req: true, full: true },
      ...(mode !== 'reset' ? [{ k: 'password', t: 'كلمة المرور' + (mode === 'signup' ? ' (8 أحرف على الأقل)' : ''), type: 'password', req: true, full: true }] : []),
    ]);
    const agree = mode === 'signup' ? h('label', { class: 'row', style: 'gap:8px;margin-top:10px;font-size:14px;align-items:flex-start' },
      h('input', { type: 'checkbox', required: true, style: 'width:auto;margin-top:5px' }),
      h('span', {}, 'قرأت وأوافق على ', h('a', { href: 'terms.html', target: '_blank' }, 'شروط الاستخدام'), ' و', h('a', { href: 'privacy.html', target: '_blank' }, 'سياسة الخصوصية'))) : null;
    if (agree) f.append(agree);
    const submit = h('button', { class: 'btn primary', style: 'width:100%;justify-content:center;margin-top:14px', onclick: async () => {
      if (!f.reportValidity()) return;
      const v = formData(f); submit.disabled = true;
      try {
        if (mode === 'login') { const { error } = await sb.auth.signInWithPassword(v); if (error) throw error; }
        else if (mode === 'signup') {
          if (v.password.length < 8) throw new Error('كلمة المرور يجب أن تكون 8 أحرف على الأقل');
          localStorage.setItem('legal_agreed', LEGAL_VERSION);
          const back = location.origin + location.pathname + (pending('code') ? '?code=' + pending('code') : pending('join') ? '?join=' + pending('join') : '');
          const { data, error } = await sb.auth.signUp({ ...v, options: { emailRedirectTo: back } });
          if (error) throw error;
          if (!data.session) box.replaceChildren(h('h2', {}, '📧 راجع بريدك'), h('p', {}, 'أرسلنا رابط تأكيد إلى ' + v.email + '. اضغط عليه ثم سجّل الدخول لإكمال التسجيل.'),
            h('button', { class: 'btn', onclick: () => { mode = 'login'; draw(); } }, 'رجوع لتسجيل الدخول'));
        } else {
          const { error } = await sb.auth.resetPasswordForEmail(v.email, { redirectTo: location.origin + location.pathname });
          if (error) throw error; toast('تم إرسال رابط استعادة كلمة المرور إلى بريدك');
        }
      } catch (e) { toast(errText(e), true); } finally { submit.disabled = false; }
    } }, mode === 'login' ? 'دخول' : mode === 'signup' ? 'إنشاء حساب' : 'إرسال رابط الاستعادة');
    const link = (t, m) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); mode = m; draw(); } }, t);
    const hint = pending('code') ? h('div', { class: 'alert', style: 'background:#e6f6f4;color:#0f766e' }, '🎟️ معك كود تسجيل عيادة جديدة: ', h('b', { style: 'direction:ltr;display:inline-block' }, pending('code')), ' — أنشئ حسابك أولًا (أو سجّل الدخول إن كان لديك حساب).')
      : pending('join') ? h('div', { class: 'alert', style: 'background:#e6f6f4;color:#0f766e' }, '👥 معك كود انضمام لعيادة: ', h('b', { style: 'direction:ltr;display:inline-block' }, pending('join')), ' — أنشئ حسابك أولًا.') : null;
    box.replaceChildren(h('h1', {}, 'ClinicOS'), h('p', { class: 'muted' }, 'منصة إدارة العيادات والمراكز الطبية'), hint, f, submit,
      h('div', { class: 'row', style: 'justify-content:space-between;margin-top:14px;font-size:14px' },
        mode === 'login' ? link('إنشاء حساب جديد', 'signup') : link('لديّ حساب — دخول', 'login'),
        mode !== 'reset' ? link('نسيت كلمة المرور؟', 'reset') : null),
      h('div', { class: 'muted', style: 'text-align:center;margin-top:16px;font-size:13px' }, h('a', { href: 'terms.html', target: '_blank' }, 'شروط الاستخدام'), ' · ', h('a', { href: 'privacy.html', target: '_blank' }, 'سياسة الخصوصية')));
  };
  draw();
  return h('div', { class: 'auth' }, box, langSwitch());
}

const REASON = { invalid: 'الكود غير صحيح', used: 'هذا الكود استُخدم من قبل', revoked: 'هذا الكود ملغي', expired: 'انتهت صلاحية هذا الكود', wrong_email: 'هذا الكود مخصص لبريد إلكتروني آخر' };
const ST = { pending: '⏳ في انتظار موافقة العيادة', approved: '✅ تمت الموافقة', rejected: '❌ مرفوض', cancelled: 'ملغي' };

// shown when the signed-in user has no clinic yet
export function onboardingPage(loadContext, render) {
  const box = h('div', { class: 'box', style: 'max-width:460px' });
  const signOut = h('p', { style: 'margin-top:16px' }, h('a', { href: '#', onclick: async (e) => { e.preventDefault(); if (!(await import('../offline.js?v=8defb3c-2612240121')).clearDeviceData()) return; await sb.auth.signOut(); location.reload(); } }, 'تسجيل الخروج'));
  let tab = pending('join') ? 'join' : 'owner';

  const ownerPane = () => {
    const f = form([{ k: 'code', t: 'كود التسجيل المرسل لك من إدارة المنصة', req: true, full: true, value: pending('code'), ph: 'XXXX-XXXX-XXXX' }]);
    const preview = h('div', {});
    const nameF = form([{ k: 'name', t: 'اسم العيادة / المركز', req: true, full: true }]);
    const step2 = h('div', { style: 'display:none' }, preview, nameF, h('button', { class: 'btn primary', style: 'margin-top:10px;width:100%;justify-content:center', onclick: async () => {
      if (!nameF.reportValidity()) return;
      try { await rpc('clinicos_create_clinic', { p_name: formData(nameF).name, p_code: formData(f).code }); clearPending(); await loadContext(); render(); toast('تم إنشاء العيادة بنجاح'); }
      catch (e) { toast(errText(e).includes('invalid registration code') ? 'الكود غير صالح' : errText(e), true); }
    } }, 'إنشاء العيادة'));
    const check = async () => {
      if (!f.reportValidity()) return;
      try {
        const r = await rpc('clinicos_check_registration_code', { p_code: formData(f).code });
        if (!r.ok) { step2.style.display = 'none'; return toast(REASON[r.reason] || 'الكود غير صالح', true); }
        preview.replaceChildren(h('div', { class: 'alert', style: 'background:#e5f5ea;color:#15803d' }, '✔ كود صالح: ', h('b', {}, r.product), ` — ${r.status === 'trial' ? 'فترة تجريبية' : 'اشتراك'} ${r.days} يوم — ${r.branches} فرع`));
        step2.style.display = '';
      } catch (e) { toast(errText(e), true); }
    };
    const pane = h('div', {}, h('p', { class: 'muted' }, 'لفتح عيادة جديدة تحتاج كود تسجيل من إدارة المنصة. الكود يحدد نوع البرنامج ومدة الاشتراك.'), f,
      h('button', { class: 'btn', style: 'margin-top:10px', onclick: check }, 'تحقق من الكود'), step2);
    if (pending('code')) setTimeout(check, 50);
    return pane;
  };

  const joinPane = () => {
    const f = form([{ k: 'code', t: 'كود العيادة (من صاحب العيادة)', req: true, full: true, value: pending('join'), ph: 'XXXX-XXXX' },
      { k: 'name', t: 'اسمك بالكامل', req: true, full: true }, { k: 'job', t: 'وظيفتك', ph: 'طبيب / استقبال / محاسب…' }, { k: 'phone', t: 'رقم الموبايل', type: 'tel' }]);
    const list = h('div', {});
    const loadMine = async () => {
      const rows = await rpc('clinicos_my_join_requests').catch(() => []);
      list.replaceChildren(...rows.map((r) => h('div', { class: 'alert', style: r.status === 'rejected' ? '' : 'background:#e6f6f4;color:#0f766e' },
        h('b', {}, r.clinic_name), ' — ', ST[r.status] || r.status, ' — ', d(r.created_at), r.decision_note ? ' — ' + r.decision_note : '',
        r.status === 'approved' ? h('button', { class: 'btn sm', style: 'margin-inline-start:8px', onclick: async () => { await loadContext(); render(); } }, 'دخول العيادة') : null)));
    };
    loadMine();
    return h('div', {}, h('p', { class: 'muted' }, 'للأطباء والموظفين: اكتب كود العيادة اللي أعطاه لك صاحبها. بعد موافقته ستدخل على بيانات عيادتك فقط.'), list, f,
      h('button', { class: 'btn primary', style: 'margin-top:10px;width:100%;justify-content:center', onclick: async () => {
        if (!f.reportValidity()) return; const v = formData(f);
        try { const r = await rpc('clinicos_request_join', { p_code: v.code, p_full_name: v.name, p_phone: v.phone || null, p_job_title: v.job || null }); clearPending(); toast('تم إرسال طلبك إلى ' + r.clinic_name); loadMine(); }
        catch (e) { toast(errText(e).includes('invalid clinic code') ? 'كود العيادة غير صحيح' : errText(e).includes('already a member') ? 'أنت عضو بالفعل في هذه العيادة' : errText(e), true); }
      } }, 'إرسال طلب الانضمام'),
      h('button', { class: 'btn sm', style: 'margin-top:8px', onclick: async () => { await loadContext(); render(); } }, '🔄 تحديث — هل تمت الموافقة؟'));
  };

  const draw = () => {
    box.replaceChildren(h('h1', {}, 'مرحبًا بك'), h('p', { class: 'muted' }, 'حسابك غير مرتبط بأي عيادة بعد.'),
      h('div', { class: 'tabs' }, h('button', { class: tab === 'owner' ? 'active' : '', onclick: () => { tab = 'owner'; draw(); } }, '🏥 صاحب عيادة جديدة'),
        h('button', { class: tab === 'join' ? 'active' : '', onclick: () => { tab = 'join'; draw(); } }, '👥 الانضمام لعيادة')),
      tab === 'owner' ? ownerPane() : joinPane(), signOut);
  };
  draw();
  return h('div', { class: 'auth' }, box);
}

export async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
export async function acceptInvitationFromUrl(token) {
  if (!token) { location.hash = '#/dashboard'; return; }
  try {
    await rpc('clinicos_accept_invitation', { p_token_hash: await sha256(token.trim()) });
    toast('تم قبول الدعوة — في انتظار اعتماد المالك لحسابك');
  } catch (e) { toast(errText(e), true); }
  location.hash = '#/dashboard';
}

const langSwitch = () => h('div', { style: 'text-align:center;margin-top:12px' }, h('a', { href: '#', 'data-notr': '', style: 'color:#0f766e;font-weight:600',
  onclick: (e) => { e.preventDefault(); setLang(lang() === 'en' ? 'ar' : 'en'); } }, lang() === 'en' ? '🌐 العربية' : '🌐 English'));
