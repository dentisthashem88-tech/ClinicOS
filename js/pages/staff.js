import { sb, state, h, q, rpc, run, toast, table, formModal, modal, members, ROLE_AR, badge, statusBadge, d, errText , sendInviteModal } from '../core.js?v=9c68fee-2612241052';
import { sha256 } from './auth.js?v=9c68fee-2612241052';

const ASSIGNABLE = ['deputy_owner', 'medical_manager', 'branch_manager', 'doctor', 'receptionist', 'accountant', 'lab_technician', 'warehouse_manager', 'manager', 'staff'];

export async function staffPage() {
  const c = state.clinic.clinic_id;
  const wrap = h('div', {});
  const draw = async () => {
    const [mem, pending, invites, perms, matrix, overrides] = await Promise.all([members(true), rpc('clinicos_pending_staff', { p_clinic: c }).catch(() => []),
      q(sb.from('clinicos_invitations').select('*').eq('clinic_id', c).is('accepted_at', null).is('cancelled_at', null).order('created_at', { ascending: false })).catch(() => []),
      q(sb.from('clinicos_permissions').select('*').order('category')), q(sb.from('clinicos_role_permissions').select('*')),
      q(sb.from('clinicos_member_permissions').select('*').eq('clinic_id', c))]);
    const [joinCode, joinReqs] = await Promise.all([rpc('clinicos_get_join_code', { p_clinic: c }).catch(() => null),
      q(sb.from('clinicos_join_requests').select('*').eq('clinic_id', c).eq('status', 'pending').order('created_at')).catch(() => [])]);
    const joinLink = location.origin + location.pathname + '?join=' + encodeURIComponent(joinCode || '');
    const approveJoin = (r) => {
      const brBox = h('div', { class: 'full' }, h('div', { class: 'muted' }, 'الفروع المسموحة:'), branches.map((b, i) => h('label', { class: 'row', style: 'gap:6px;padding:3px 0' }, h('input', { type: 'checkbox', value: b.id, checked: i === 0, style: 'width:auto' }), b.name)));
      formModal('قبول ' + r.full_name, [{ k: 'role', t: 'الدور', type: 'select', options: ASSIGNABLE.map((x) => [x, ROLE_AR[x]]), value: /طبيب|دكتور|doctor/i.test(r.job_title || '') ? 'doctor' : 'receptionist' }], async (v) => {
        const br = [...brBox.querySelectorAll('input:checked')].map((i) => i.value);
        if (!br.length && !['deputy_owner'].includes(v.role)) throw new Error('اختر فرعًا واحدًا على الأقل');
        await rpc('clinicos_decide_join', { p_request: r.id, p_approve: true, p_role: v.role, p_branches: br, p_note: null }); toast('تمت إضافة ' + r.full_name); draw();
      }, 'قبول');
      document.querySelector('.modal form').append(brBox);
    };
    const joinCard = h('div', { class: 'card' }, h('h2', {}, '👥 كود الانضمام لعيادتك'),
      h('p', { class: 'muted' }, 'أرسل الكود أو الرابط لأي طبيب أو موظف عندك. يعمل حسابًا ويكتب الكود، فيصلك طلبه هنا لتوافق وتحدد دوره وفروعه. لا أحد يدخل عيادتك بدون موافقتك.'),
      h('div', { class: 'row' }, h('span', { style: 'font-size:26px;font-weight:700;letter-spacing:3px;direction:ltr;background:#e6f6f4;padding:4px 16px;border-radius:10px' }, joinCode || '—'),
        h('button', { class: 'btn', onclick: () => navigator.clipboard.writeText(joinLink).then(() => toast('تم نسخ رابط الانضمام')) }, '📋 نسخ الرابط'),
        h('button', { class: 'btn primary', onclick: () => sendInviteModal({ title: 'إرسال كود الانضمام لموظف', subject: 'دعوة للانضمام إلى ' + state.clinic.clinic_name + ' على ClinicOS',
          message: 'مرحبًا 👋\nأدعوك للانضمام إلى ' + state.clinic.clinic_name + ' على برنامج ClinicOS.\n1) افتح الرابط واعمل حسابك: ' + joinLink + '\n2) كود العيادة: ' + joinCode + '\nبعد التسجيل سأوافق على طلبك وأحدد صلاحياتك.' }) }, '📨 إرسال دعوة (واتساب / إيميل)'),
        h('button', { class: 'btn danger', onclick: () => run(async () => { await rpc('clinicos_rotate_join_code', { p_clinic: c }); draw(); }, 'تم تغيير الكود — الكود القديم لم يعد يعمل') }, '🔄 تغيير الكود')),
      joinReqs.length ? h('div', { style: 'margin-top:14px' }, h('h3', {}, '⏳ طلبات انضمام جديدة (' + joinReqs.length + ')'),
        table([{ t: 'الاسم', k: 'full_name' }, { t: 'الوظيفة', f: (r) => r.job_title || '—' }, { t: 'الموبايل', f: (r) => r.phone || '—' }, { t: 'التاريخ', f: (r) => d(r.created_at) },
          { t: '', f: (r) => h('div', { class: 'row' }, h('button', { class: 'btn sm primary', onclick: () => approveJoin(r) }, 'قبول'),
            h('button', { class: 'btn sm danger', onclick: () => formModal('رفض الطلب', [{ k: 'n', t: 'السبب (اختياري)', full: true }], async (v) => { await rpc('clinicos_decide_join', { p_request: r.id, p_approve: false, p_role: null, p_branches: null, p_note: v.n || null }); draw(); }, 'رفض') }, 'رفض')) }], joinReqs)) : null);
    const branches = state.clinic.branches;
    const roleHas = (role, p) => role === 'owner' || matrix.some((m) => m.role === role && m.permission === p);

    const permEditor = (m) => {
      const body = h('div', {});
      const byCat = {};
      perms.forEach((p) => (byCat[p.category] ||= []).push(p));
      for (const [cat, ps] of Object.entries(byCat)) {
        body.append(h('h4', { style: 'margin:12px 0 4px' }, { patients: 'المرضى', appointments: 'المواعيد', clinical: 'الطبي', lab: 'المعمل', finance: 'المالية', inventory: 'المخزن', hr: 'الموارد البشرية', admin: 'الإدارة' }[cat] || cat));
        for (const p of ps) {
          const ov = overrides.find((o) => o.user_id === m.user_id && o.permission === p.code);
          const def = roleHas(m.role, p.code);
          const sel = h('select', { style: 'width:auto', onchange: (e) => run(async () => {
            const v = e.target.value; await rpc('clinicos_set_member_permission', { p_clinic: c, p_user: m.user_id, p_perm: p.code, p_granted: v === '' ? null : v === '1' });
          }, 'تم الحفظ') }, h('option', { value: '', selected: !ov }, 'افتراضي الدور (' + (def ? 'مسموح' : 'ممنوع') + ')'), h('option', { value: '1', selected: ov?.granted === true }, '✔ مسموح'), h('option', { value: '0', selected: ov?.granted === false }, '✕ ممنوع'));
          body.append(h('div', { class: 'row', style: 'justify-content:space-between;border-bottom:1px solid #eee;padding:4px 0' }, h('span', {}, p.label_ar), sel));
        }
      }
      modal('صلاحيات ' + m.email + ' (' + ROLE_AR[m.role] + ')', body, []);
    };
    const branchEditor = (m) => {
      const body = h('div', {}, branches.map((b) => h('label', { class: 'row', style: 'padding:6px 0' },
        h('input', { type: 'checkbox', style: 'width:auto', checked: m.branches?.includes(b.id), onchange: (e) => run(() => rpc('clinicos_set_branch_access', { p_clinic: c, p_branch: b.id, p_user: m.user_id, p_allow: e.target.checked }), 'تم الحفظ') }), b.name)));
      modal('الفروع المسموحة لـ ' + m.email, body, []);
    };

    const conflicts = state.clinic.role === 'owner' ? await rpc('clinicos_permission_conflicts', { p_clinic: c }).catch(() => []) : [];
    const PERM_AR = { 'expenses.write': 'تسجيل المصروفات', 'inventory.write': 'إدخال المخزن والمشتريات', 'purchasing.manage': 'أوامر الشراء', 'pricing.manage': 'تغيير الأسعار' };
    const conflictCard = conflicts.length ? h('div', { class: 'card', style: 'border:2px solid #f59e0b' },
      h('h2', { style: 'margin-top:0' }, '⚠️ فصل المهام المالية'),
      h('p', { class: 'muted', style: 'font-size:13px' }, 'الموظف اللي بيستلم فلوس المرضى مينفعش يكون هو نفسه اللي بيصرف منها أو بيسجّل مشتريات أو بيغيّر الأسعار — ده أكتر باب للغلط والتلاعب. شيل الصلاحية التانية، أو خليها لحد غيره.'),
      table([{ t: 'الموظف', f: (x) => h('b', {}, x.name || '—') }, { t: 'الدور', f: (x) => ROLE_AR[x.role] || x.role }, { t: 'المشكلة', k: 'label' },
        { t: '', f: (x) => h('button', { class: 'btn sm danger', onclick: () => run(async () => { await rpc('clinicos_set_member_permission', { p_clinic: c, p_user: x.user_id, p_perm: x.remove_perm, p_granted: false }); draw(); }, 'اتشالت الصلاحية') }, 'شيل «' + (PERM_AR[x.remove_perm] || x.remove_perm) + '»') }], conflicts)) : null;
    wrap.replaceChildren(conflictCard,
      joinCard,
      pending.length ? h('div', { class: 'card' }, h('h2', {}, '⏳ في انتظار الاعتماد'), table([{ t: 'البريد', k: 'email' }, { t: 'الدور', f: (r) => ROLE_AR[r.role] },
        { t: '', f: (r) => h('button', { class: 'btn sm primary', onclick: () => run(async () => { await rpc('clinicos_approve_staff', { p_clinic: c, p_user: r.user_id }); draw(); }, 'تم الاعتماد — حدد الفروع المسموحة له') }, 'اعتماد') }], pending)) : null,
      h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', {}, 'المستخدمين'), h('span', { class: 'spacer' }),
        h('button', { class: 'btn primary', onclick: () => formModal('دعوة مستخدم جديد', [{ k: 'email', t: 'البريد الإلكتروني', type: 'email', req: true, full: true },
          { k: 'role', t: 'الدور', type: 'select', options: ASSIGNABLE.map((r) => [r, ROLE_AR[r]]) }], async (v) => {
          const token = crypto.randomUUID().replace(/-/g, '');
          await rpc('clinicos_create_invitation', { p_clinic: c, p_email: v.email, p_role: v.role, p_token_hash: await sha256(token) });
          const link = location.origin + location.pathname + '#/invite?token=' + token;
          draw();
          return () => sendInviteModal({ title: 'تم إنشاء الدعوة — أرسلها الآن (تظهر مرة واحدة فقط)', email: v.email,
            subject: 'دعوة للانضمام إلى ' + state.clinic.clinic_name + ' على ClinicOS',
            message: 'مرحبًا 👋\nتمت دعوتك للانضمام إلى ' + state.clinic.clinic_name + ' على برنامج ClinicOS بدور: ' + (ROLE_AR[v.role] || v.role) + '.\n1) اعمل حسابًا بهذا البريد: ' + v.email + '\n2) ثم افتح رابط الدعوة: ' + link });
        }) }, '＋ دعوة مستخدم')),
        table([{ t: 'البريد', k: 'email' }, { t: 'الاسم', f: (r) => r.full_name || '—' }, { t: 'الدور', f: (r) => badge(ROLE_AR[r.role] || r.role, r.role === 'owner' ? 'info' : '') },
          { t: 'الفروع', f: (r) => r.role === 'owner' || r.role === 'deputy_owner' ? 'الكل' : branches.filter((b) => r.branches?.includes(b.id)).map((b) => b.name).join('، ') || '—' },
          { t: 'الحالة', f: (r) => statusBadge(r.active ? 'active' : 'suspended') },
          { t: '', f: (r) => r.role === 'owner' || r.user_id === state.user.id ? '' : h('div', { class: 'row' },
            h('select', { style: 'width:auto', onchange: (e) => run(async () => { await rpc('clinicos_set_member_role', { p_clinic: c, p_user: r.user_id, p_role: e.target.value }); draw(); }, 'تم تغيير الدور') },
              ASSIGNABLE.map((x) => h('option', { value: x, selected: x === r.role }, ROLE_AR[x]))),
            h('button', { class: 'btn sm', onclick: () => permEditor(r) }, 'الصلاحيات'), h('button', { class: 'btn sm', onclick: () => branchEditor(r) }, 'الفروع'),
            r.active ? h('button', { class: 'btn sm danger', onclick: () => formModal('إيقاف ' + r.email + '؟', [{ k: 'ok', t: 'أؤكد إيقاف هذا المستخدم وسحب وصوله لكل الفروع', type: 'checkbox', req: true }],
              async () => { await rpc('clinicos_deactivate_staff', { p_clinic: c, p_user: r.user_id }); draw(); }, 'إيقاف') }, 'إيقاف') : null) }], mem)),
      invites.length ? h('div', { class: 'card' }, h('h2', {}, 'دعوات لم تُقبل بعد'), table([{ t: 'البريد', k: 'invited_email' }, { t: 'الدور', f: (r) => ROLE_AR[r.role] }, { t: 'تنتهي', f: (r) => d(r.expires_at) },
        { t: '', f: (r) => h('button', { class: 'btn sm danger', onclick: () => run(async () => { await rpc('clinicos_cancel_invitation', { p_invitation: r.id }); draw(); }, 'تم الإلغاء') }, 'إلغاء') }], invites)) : null);
  };
  await draw();
  return wrap;
}
