import { state, h, rpc, run, toast, table, formModal, money, d, statusBadge, errText } from '../core.js?v=e4d018a-2612240121';

export async function subscriptionPage({ refresh }) {
  const c = state.clinic.clinic_id;
  const s = await rpc('clinicos_my_subscription', { p_clinic: c });
  const e = s?.entitlement || {};
  const days = e.expires_at ? Math.ceil((new Date(e.expires_at) - Date.now()) / 86400000) : null;
  return h('div', {},
    h('div', { class: 'grid g3' },
      h('div', { class: 'card stat' }, h('div', { class: 'v' }, statusBadge(e.status || '—')), h('div', { class: 'l' }, 'حالة الاشتراك')),
      h('div', { class: 'card stat' }, h('div', { class: 'v' }, d(e.expires_at)), h('div', { class: 'l' }, days != null ? (days > 0 ? `متبقي ${days} يوم` : 'منتهي') : '')),
      h('div', { class: 'card stat' }, h('div', { class: 'v' }, e.included_branches ?? 1), h('div', { class: 'l' }, 'عدد الفروع المشمولة'))),
    h('div', { class: 'card' }, h('h2', {}, 'الباقات المتاحة'),
      table([{ t: 'الباقة', k: 'name' }, { t: 'السعر', f: (r) => r.price ? money(r.price) : 'مجانًا' }, { t: 'المدة', f: (r) => r.days + ' يوم' }], s?.plans || []),
      h('p', { class: 'muted' }, 'بعد الدفع ترسل الإدارة لك كود تفعيل، أو تفعّل الاشتراك مباشرة.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', disabled: s?.pending_license, onclick: () => run(async () => { await rpc('clinicos_request_license', { p_clinic_id: c }); refresh(); }, 'تم إرسال طلب التجديد للإدارة') },
          s?.pending_license ? '⏳ طلب التجديد قيد المراجعة' : 'طلب تجديد / اشتراك'),
        state.clinic.role === 'owner' ? h('button', { class: 'btn', onclick: () => formModal('تفعيل بكود', [{ k: 'code', t: 'كود التفعيل', req: true, full: true }], async (v) => {
          const r = await rpc('clinicos_redeem_activation', { p_clinic: c, p_code: v.code, p_branch: null });
          if (!r?.ok) throw new Error({ invalid_activation: 'الكود غير صحيح أو منتهي', temporarily_locked: 'محاولات كثيرة — حاول بعد 15 دقيقة', superseded_activation: 'اشتراكك الحالي أطول من مدة هذا الكود' }[r?.error] || r?.error);
          toast('تم تفعيل الاشتراك حتى ' + d(r.expires_at)); setTimeout(() => location.reload(), 1200);
        }) }, '🔑 لديّ كود تفعيل') : null)),
    h('div', { class: 'card' }, h('h2', {}, 'طلبات الفروع'), table([{ t: 'الفرع', k: 'name' }, { t: 'الحالة', f: (r) => statusBadge(r.status) }, { t: 'التاريخ', f: (r) => d(r.created_at) }], s?.branch_requests || [], 'لا توجد طلبات')));
}
