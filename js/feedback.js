/* Floating «ملاحظاتك» button: any user sends an idea, a problem or a question straight to the platform team. */
import { state, h, rpc, toast, formModal } from './core.js?v=2c07e41-2612241155';

export function feedbackButton() {
  return h('button', { class: 'feedback-fab', title: 'ابعت ملاحظة أو مشكلة', 'aria-label': 'ملاحظاتك',
    style: 'position:fixed;bottom:14px;left:14px;z-index:40;border:0;border-radius:50%;width:44px;height:44px;font-size:20px;background:#0f766e;color:#fff;box-shadow:0 2px 8px rgba(0,0,0,.25);cursor:pointer;opacity:.9',
    onclick: () => formModal('💬 ملاحظاتك', [
      { k: 'kind', t: 'نوعها', type: 'select', value: 'idea', options: [['idea', '💡 فكرة أو اقتراح'], ['bug', '🐞 حاجة مش شغالة'], ['question', '❓ سؤال']] },
      { k: 'msg', t: 'اكتب ملاحظتك', type: 'textarea', req: true, full: true, ph: 'مثال: زرار الطباعة في الفاتورة مش بيطلع حاجة على الموبايل' },
      { full: true, node: h('p', { class: 'muted', style: 'margin:0;font-size:12px' }, 'هتوصل لفريق البرنامج مع اسم الصفحة اللي انت فيها، عشان نعرف المشكلة فين بالظبط.') }],
    async (v) => {
      await rpc('clinicos_send_feedback', { p_clinic: state.clinic?.clinic_id || null, p_kind: v.kind, p_message: v.msg, p_route: location.hash || '#/',
        p_device: `${navigator.userAgent.match(/iPhone|iPad|Android|Windows|Mac/)?.[0] || 'جهاز'} ${innerWidth}x${innerHeight}` });
      toast('وصلت ملاحظتك — شكرًا 🙏');
    }, 'إرسال') }, '💬');
}
