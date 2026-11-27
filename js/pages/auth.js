import { sb, h, rpc, toast, errText, form, formData } from '../core.js';

export function loginPage() {
  let mode = 'login';
  const box = h('div', { class: 'box' });
  const draw = () => {
    const f = form([
      { k: 'email', t: 'البريد الإلكتروني', type: 'email', req: true, full: true },
      ...(mode !== 'reset' ? [{ k: 'password', t: 'كلمة المرور', type: 'password', req: true, full: true }] : []),
    ]);
    const submit = h('button', { class: 'btn primary', style: 'width:100%;justify-content:center;margin-top:14px', onclick: async () => {
      if (!f.reportValidity()) return;
      const v = formData(f); submit.disabled = true;
      try {
        if (mode === 'login') { const { error } = await sb.auth.signInWithPassword(v); if (error) throw error; }
        else if (mode === 'signup') {
          const { error } = await sb.auth.signUp({ ...v, options: { emailRedirectTo: location.origin + location.pathname } });
          if (error) throw error; toast('تم إنشاء الحساب — راجع بريدك لتأكيده ثم سجّل الدخول');
        } else {
          const { error } = await sb.auth.resetPasswordForEmail(v.email, { redirectTo: location.origin + location.pathname });
          if (error) throw error; toast('تم إرسال رابط استعادة كلمة المرور إلى بريدك');
        }
      } catch (e) { toast(errText(e), true); } finally { submit.disabled = false; }
    } }, mode === 'login' ? 'دخول' : mode === 'signup' ? 'إنشاء حساب' : 'إرسال رابط الاستعادة');
    const link = (t, m) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); mode = m; draw(); } }, t);
    box.replaceChildren(h('h1', {}, 'ClinicOS'), h('p', { class: 'muted' }, 'نظام إدارة العيادات'), f, submit,
      h('div', { class: 'row', style: 'justify-content:space-between;margin-top:14px;font-size:14px' },
        mode === 'login' ? link('إنشاء حساب جديد', 'signup') : link('لديّ حساب — دخول', 'login'),
        mode !== 'reset' ? link('نسيت كلمة المرور؟', 'reset') : null));
  };
  draw();
  return h('div', { class: 'auth' }, box);
}

// shown when the signed-in user has no clinic yet
export function onboardingPage(loadContext, render) {
  const nameF = form([{ k: 'name', t: 'اسم العيادة', req: true, full: true }]);
  const inviteF = form([{ k: 'token', t: 'كود الدعوة المرسل لك', req: true, full: true }]);
  return h('div', { class: 'auth' }, h('div', { class: 'box' },
    h('h1', {}, 'مرحبًا بك'), h('p', { class: 'muted' }, 'حسابك غير مرتبط بأي عيادة بعد.'),
    h('h3', {}, 'إنشاء عيادة جديدة (للمالك)'), nameF,
    h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: async () => {
      if (!nameF.reportValidity()) return;
      try { await rpc('clinicos_create_clinic', { p_name: formData(nameF).name }); await loadContext(); render(); toast('تم إنشاء العيادة'); }
      catch (e) { toast(errText(e), true); }
    } }, 'إنشاء العيادة'),
    h('hr', { style: 'margin:20px 0;border:0;border-top:1px solid #e3e8ee' }),
    h('h3', {}, 'الانضمام لعيادة بدعوة'), inviteF,
    h('button', { class: 'btn', style: 'margin-top:10px', onclick: async () => {
      if (!inviteF.reportValidity()) return;
      await acceptInvitationFromUrl(formData(inviteF).token);
    } }, 'قبول الدعوة'),
    h('p', {}, h('a', { href: '#', onclick: async (e) => { e.preventDefault(); await sb.auth.signOut(); location.reload(); } }, 'تسجيل الخروج'))));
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
