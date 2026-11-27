import { sb, state, h, q, rpc, run, toast, table, formModal, modal, members, ROLE_AR, badge, statusBadge, d, errText } from '../core.js';
import { sha256 } from './auth.js';

const ASSIGNABLE = ['deputy_owner', 'medical_manager', 'branch_manager', 'doctor', 'receptionist', 'accountant', 'lab_technician', 'warehouse_manager', 'manager', 'staff'];

export async function staffPage() {
  const c = state.clinic.clinic_id;
  const wrap = h('div', {});
  const draw = async () => {
    const [mem, pending, invites, perms, matrix, overrides] = await Promise.all([members(true), rpc('clinicos_pending_staff', { p_clinic: c }).catch(() => []),
      q(sb.from('clinicos_invitations').select('*').eq('clinic_id', c).is('accepted_at', null).is('cancelled_at', null).order('created_at', { ascending: false })).catch(() => []),
      q(sb.from('clinicos_permissions').select('*').order('category')), q(sb.from('clinicos_role_permissions').select('*')),
      q(sb.from('clinicos_member_permissions').select('*').eq('clinic_id', c))]);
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

    wrap.replaceChildren(
      pending.length ? h('div', { class: 'card' }, h('h2', {}, '⏳ في انتظار الاعتماد'), table([{ t: 'البريد', k: 'email' }, { t: 'الدور', f: (r) => ROLE_AR[r.role] },
        { t: '', f: (r) => h('button', { class: 'btn sm primary', onclick: () => run(async () => { await rpc('clinicos_approve_staff', { p_clinic: c, p_user: r.user_id }); draw(); }, 'تم الاعتماد — حدد الفروع المسموحة له') }, 'اعتماد') }], pending)) : null,
      h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', {}, 'المستخدمين'), h('span', { class: 'spacer' }),
        h('button', { class: 'btn primary', onclick: () => formModal('دعوة مستخدم جديد', [{ k: 'email', t: 'البريد الإلكتروني', type: 'email', req: true, full: true },
          { k: 'role', t: 'الدور', type: 'select', options: ASSIGNABLE.map((r) => [r, ROLE_AR[r]]) }], async (v) => {
          const token = crypto.randomUUID().replace(/-/g, '');
          await rpc('clinicos_create_invitation', { p_clinic: c, p_email: v.email, p_role: v.role, p_token_hash: await sha256(token) });
          const link = location.origin + location.pathname + '#/invite?token=' + token;
          modal('تم إنشاء الدعوة', h('div', {}, h('p', {}, 'أرسل هذا الرابط للمستخدم (يظهر مرة واحدة فقط). يسجل حسابًا بنفس البريد ثم يفتح الرابط:'),
            h('input', { value: link, onclick: (e) => e.target.select() }), h('p', { class: 'muted' }, 'أو يكتب الكود: ' + token)),
            [{ t: '📋 نسخ', fn: () => navigator.clipboard.writeText(link).then(() => toast('تم النسخ')) },
             { t: '💬 إرسال واتساب', fn: () => window.open('https://wa.me/?text=' + encodeURIComponent('دعوة للانضمام لنظام ' + state.clinic.clinic_name + ': ' + link)) }]);
          draw();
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
