/* Installment plans for a patient's balance. */
import { sb, state, can, h, q, rpc, run, toast, table, formModal, money, d, badge, confirmReason } from '../core.js?v=8defb3c-2612240121';

const METHOD = [['cash', 'كاش'], ['card', 'فيزا'], ['bank', 'تحويل بنكي'], ['wallet', 'محفظة']];
export const payInstallment = (x, after) => formModal(`💵 تحصيل ${x.seq === 0 ? 'المقدم' : 'القسط ' + x.seq} — ${money(x.amount)}`, [
  { k: 'm', t: 'طريقة الدفع', type: 'select', value: 'cash', options: METHOD }, { k: 'ref', t: 'مرجع (اختياري)' }],
async (v) => { await rpc('clinicos_pay_installment', { p_installment: x.id, p_method: v.m, p_reference: v.ref || null }); toast('اتسجل الدفع على فواتير المريض'); if (after) after(); }, 'تسجيل الدفع');

export async function installmentsTab(p, redraw) {
  const [plans, recv] = await Promise.all([
    q(sb.from('clinicos_installment_plans').select('*, clinicos_installments(*)').eq('patient_id', p.id).order('created_at', { ascending: false })),
    rpc('clinicos_receivables', { p_clinic: state.clinic.clinic_id, p_branch: p.branch_id }).catch(() => [])]);
  const balance = +(recv.find((r) => r.patient_id === p.id)?.balance || 0);
  const today = new Date().toLocaleDateString('en-CA');
  const create = () => formModal('💳 خطة تقسيط جديدة', [
    { k: 'title', t: 'اسم الخطة', req: true, full: true, value: 'تقسيط علاج' },
    { k: 'total', t: 'المبلغ الكلي', type: 'number', req: true, step: 'any', value: balance || '' },
    { k: 'down', t: 'المقدم (اختياري)', type: 'number', step: 'any', value: 0 },
    { k: 'count', t: 'عدد الأقساط', type: 'number', req: true, min: 1, max: 60, value: 4 },
    { k: 'every', t: 'كل كام شهر', type: 'number', req: true, min: 1, max: 12, value: 1 },
    { k: 'start', t: 'أول ميعاد', type: 'date', req: true, value: today },
    { k: 'note', t: 'ملاحظة', full: true },
    { full: true, node: h('p', { class: 'muted', style: 'margin:0;font-size:12px' }, balance ? `المتبقي على المريض دلوقتي ${money(balance)}. الأقساط بتتسجل كدفعات على فواتيره لما تدوس «تحصيل».` : 'المريض مالوش فواتير متبقية دلوقتي — لازم يكون فيه فاتورة صادرة عشان تقدر تحصّل الأقساط.') }],
  async (v) => { await rpc('clinicos_create_installment_plan', { p_patient: p.id, p_title: v.title, p_total: +v.total, p_down: +v.down || 0, p_count: +v.count, p_every_months: +v.every, p_start: v.start, p_note: v.note || null }); toast('اتعملت خطة التقسيط'); redraw(); }, 'إنشاء');
  const ST = { active: ['شغالة', 'ok'], completed: ['خلصت', 'info'], cancelled: ['ملغية', 'danger'] };
  return h('div', {},
    h('div', { class: 'row', style: 'margin-bottom:10px;gap:8px;flex-wrap:wrap' }, h('b', {}, 'المتبقي على المريض: ', h('span', { style: 'color:#c2410c' }, money(balance))), h('span', { class: 'spacer' }),
      can('billing.write') ? h('button', { class: 'btn primary', onclick: create }, '💳 خطة تقسيط') : null),
    plans.length ? null : h('div', { class: 'card empty' }, 'مفيش خطط تقسيط للمريض ده'),
    ...plans.map((pl) => {
      const list = (pl.clinicos_installments || []).sort((a, b) => a.seq - b.seq);
      const paid = list.filter((x) => x.paid_at).reduce((s, x) => s + +x.amount, 0);
      return h('div', { class: 'card' },
        h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, h('b', {}, pl.title), badge(...(ST[pl.status] || [pl.status, ''])), h('span', { class: 'spacer' }),
          h('span', { class: 'muted', style: 'font-size:13px' }, `اتدفع ${money(paid)} من ${money(pl.total)}`)),
        table([{ t: '', f: (x) => x.seq === 0 ? 'المقدم' : 'قسط ' + x.seq }, { t: 'الميعاد', f: (x) => d(x.due_on) }, { t: 'المبلغ', f: (x) => money(x.amount) },
          { t: '', f: (x) => x.paid_at ? badge('✓ اتدفع ' + d(x.paid_at), 'ok')
            : pl.status === 'active' && can('payments.record') ? h('button', { class: 'btn sm ' + (x.due_on <= today ? 'primary' : ''), onclick: () => payInstallment(x, redraw) }, x.due_on < today ? '⚠️ متأخر — تحصيل' : '💵 تحصيل')
            : badge(x.due_on < today ? 'متأخر' : 'لسه', x.due_on < today ? 'warn' : '') }], list),
        pl.status === 'active' && can('billing.write') ? h('button', { class: 'btn sm', style: 'margin-top:6px', onclick: () => confirmReason('إلغاء خطة التقسيط', async (r) => { await rpc('clinicos_cancel_installment_plan', { p_plan: pl.id, p_reason: r }); toast('اتلغت الخطة (المديونية زي ما هي)'); redraw(); }) }, 'إلغاء الخطة') : null);
    }));
}
