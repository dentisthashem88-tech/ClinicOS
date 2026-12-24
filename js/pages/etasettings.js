/* Settings ← e-invoice (ETA): taxpayer data, API credentials (stored in Vault), signer, service codes. */
import { sb, state, h, q, rpc, run, toast, formModal, table, badge, errText } from '../core.js?v=c24f2c2-2612240952';
import { signerPing } from '../eta.js?v=c24f2c2-2612240952';

const RAW = 'https://raw.githubusercontent.com/dentisthashem88-tech/clinicos/main/tools/eta-signer/';
const TAX = [['V003', 'معفاة (خدمات طبية) — 0%'], ['V009', 'خاضعة — 14%'], ['V004', 'غير خاضعة — 0%']];

export async function etaCard() {
  const c = state.clinic.clinic_id;
  const wrap = h('div', { class: 'card' });
  const draw = async () => {
    const [s0, svc] = await Promise.all([
      q(sb.from('clinicos_eta_settings').select('*').eq('clinic_id', c)).then((r) => r[0] || null),
      q(sb.from('clinicos_services').select('id,name,active,eta_item_type,eta_item_code,eta_unit,eta_tax_subtype,eta_tax_rate').eq('clinic_id', c).eq('active', true).order('name'))]);
    const s = s0 || { enabled: false, env: 'preprod', branch_code: '0', country: 'EG', signer_url: 'http://localhost:7789' };
    const ready = s.enabled && s.taxpayer_rin && s.activity_code && s.has_credentials;
    const missing = svc.filter((x) => !x.eta_item_code).length;
    const editData = () => formModal('🧾 بيانات الفاتورة الإلكترونية', [
      { k: 'enabled', t: 'تفعيل الفاتورة الإلكترونية للتعاقدات', type: 'select', value: s.enabled ? '1' : '', options: [['', 'مقفولة'], ['1', 'مفعّلة']] },
      { k: 'env', t: 'البيئة', type: 'select', value: s.env, options: [['preprod', 'تجريبية (Preprod) — للتجربة الأول'], ['prod', 'الحقيقية (Production)']] },
      { k: 'rin', t: 'رقم التسجيل الضريبي (9 أرقام)', value: s.taxpayer_rin || '', req: true },
      { k: 'name', t: 'الاسم المسجل في الضرائب', value: s.taxpayer_name || state.clinic.clinic_name, req: true, full: true },
      { k: 'act', t: 'كود النشاط (4 أرقام — من البطاقة الضريبية)', value: s.activity_code || '', req: true },
      { k: 'branch', t: 'كود الفرع في البوابة', value: s.branch_code || '0' },
      { k: 'gov', t: 'المحافظة', value: s.governate || '', req: true }, { k: 'city', t: 'المدينة / الحي', value: s.region_city || '', req: true },
      { k: 'street', t: 'الشارع', value: s.street || '', req: true }, { k: 'bld', t: 'رقم العقار', value: s.building_number || '', req: true },
      { k: 'signer', t: 'عنوان برنامج التوقيع', value: s.signer_url || 'http://localhost:7789', full: true }],
    async (v) => {
      if (!/^\d{9}$/.test(v.rin.trim())) throw new Error('رقم التسجيل الضريبي لازم يكون 9 أرقام');
      if (!/^\d{4}$/.test(v.act.trim())) throw new Error('كود النشاط لازم يكون 4 أرقام');
      const row = { enabled: !!v.enabled, env: v.env, taxpayer_rin: v.rin.trim(), taxpayer_name: v.name.trim(), activity_code: v.act.trim(), branch_code: v.branch.trim() || '0',
        governate: v.gov.trim(), region_city: v.city.trim(), street: v.street.trim(), building_number: v.bld.trim(), signer_url: v.signer.trim() || 'http://localhost:7789', updated_by: state.user.id, updated_at: new Date().toISOString() };
      if (s0) await q(sb.from('clinicos_eta_settings').update(row).eq('clinic_id', c));
      else await q(sb.from('clinicos_eta_settings').insert({ clinic_id: c, ...row }));
      toast('اتحفظ'); draw();
    });
    const creds = () => formModal('🔑 بيانات الربط مع بوابة الضرائب', [
      { full: true, node: h('p', { class: 'muted', style: 'margin:0;font-size:13px' }, 'من بوابة الفاتورة الإلكترونية: «النظام» ← «تسجيل نظام ERP» — هتاخد Client ID و Client Secret. اكتبهم بنفسك هنا: بيتحفظوا مشفرين ومحدش يقدر يشوفهم تاني (ولا حتى من البرنامج).') },
      { k: 'id', t: 'Client ID', req: true, full: true }, { k: 'sec', t: 'Client Secret', type: 'password', req: true, full: true }],
    async (v) => { await rpc('clinicos_eta_set_credentials', { p_clinic: c, p_client_id: v.id, p_client_secret: v.sec }); toast('اتحفظت بيانات الربط'); draw(); }, 'حفظ');
    const ping = () => run(async () => {
      try { const r = await signerPing(s.signer_url || 'http://localhost:7789'); toast('✅ برنامج التوقيع شغال — الشهادة: ' + r.certificate + ' (لحد ' + r.until + ')'); }
      catch (e) { throw new Error('برنامج التوقيع مش شغال على الكمبيوتر ده — نزّله وشغّل start-signer والتوكن متركّب'); }
    }).catch(() => {});
    const editSvc = (x) => formModal('🧾 ' + x.name, [
      { k: 'type', t: 'نوع الكود', type: 'select', value: x.eta_item_type || 'EGS', options: [['EGS', 'EGS (كود داخلي متسجل في البوابة)'], ['GS1', 'GS1']] },
      { k: 'code', t: 'كود الصنف في البوابة', value: x.eta_item_code || '', ph: 'EG-' + (s.taxpayer_rin || '123456789') + '-1001', full: true },
      { k: 'unit', t: 'وحدة القياس', value: x.eta_unit || 'EA' },
      { k: 'tax', t: 'الضريبة', type: 'select', value: x.eta_tax_subtype || 'V003', options: TAX }],
    async (v) => {
      await q(sb.from('clinicos_services').update({ eta_item_type: v.type, eta_item_code: v.code.trim() || null, eta_unit: v.unit.trim() || 'EA', eta_tax_subtype: v.tax, eta_tax_rate: v.tax === 'V009' ? 14 : 0 }).eq('id', x.id));
      toast('اتحفظ'); draw();
    });
    wrap.replaceChildren(
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, h('h2', { style: 'margin:0' }, '🧾 الفاتورة الإلكترونية (مصلحة الضرائب)'), h('span', { class: 'spacer' }),
        ready ? badge(s.env === 'prod' ? '✅ مفعّلة — الحقيقية' : '🧪 مفعّلة — تجريبية', s.env === 'prod' ? 'ok' : 'warn') : badge('مش مفعّلة', '')),
      h('p', { class: 'muted', style: 'font-size:13px' }, 'لمطالبات التعاقدات (النقابات والشركات): كل مطالبة بتتبعت فاتورة إلكترونية باسم جهة التعاقد. التوقيع بيتم بالتوكن على كمبيوتر العيادة.'),
      h('div', { style: 'font-size:14px;line-height:2' },
        h('div', {}, s.taxpayer_rin ? '✅' : '⬜', ' بيانات الممول: ', s.taxpayer_rin ? `${s.taxpayer_name} — ${s.taxpayer_rin} — نشاط ${s.activity_code}` : 'لسه'),
        h('div', {}, s.has_credentials ? '✅' : '⬜', ' بيانات الربط (Client ID / Secret): ', s.has_credentials ? 'محفوظة' : 'لسه'),
        h('div', {}, missing ? '⬜' : '✅', ` أكواد الخدمات: ${svc.length - missing} من ${svc.length} ليها كود`),
        h('div', {}, '⬜ جهات التعاقد: لازم رقمها الضريبي وعنوانها — من «التعاقدات والمطالبات» ← «🧾 بيانات الضرائب»')),
      h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;margin:8px 0' },
        h('button', { class: 'btn primary', onclick: editData }, '✏️ بيانات الممول'),
        h('button', { class: 'btn', onclick: creds }, s.has_credentials ? '🔑 تغيير بيانات الربط' : '🔑 بيانات الربط'),
        h('button', { class: 'btn', onclick: ping }, '🔌 اختبار برنامج التوقيع')),
      h('details', {}, h('summary', { style: 'cursor:pointer;font-weight:600' }, '💻 برنامج التوقيع بالتوكن (على كمبيوتر العيادة — ويندوز)'),
        h('ol', { style: 'font-size:13px;line-height:1.9' },
          h('li', {}, 'ركّب التوكن (USB) وبرنامجه على الكمبيوتر.'),
          h('li', {}, 'نزّل الملفين في فولدر واحد: ', h('a', { href: RAW + 'ClinicOS-ETA-Signer.ps1', download: '' }, 'ClinicOS-ETA-Signer.ps1'), ' و ', h('a', { href: RAW + 'start-signer.cmd', download: '' }, 'start-signer.cmd')),
          h('li', {}, 'شغّل start-signer.cmd وسيب الشباك مفتوح وانت بتبعت الفواتير.'),
          h('li', {}, 'افتح البرنامج على نفس الكمبيوتر ← «التعاقدات والمطالبات» ← «🧾 إرسال إلكتروني» قدام المطالبة. الـ PIN بيطلبه برنامج التوكن نفسه.'))),
      h('details', { open: missing > 0 && svc.length <= 30 }, h('summary', { style: 'cursor:pointer;font-weight:600' }, `🏷️ أكواد الخدمات في البوابة (${svc.length - missing}/${svc.length})`),
        h('p', { class: 'muted', style: 'font-size:12px' }, 'كل خدمة لازم يكون ليها كود متسجل في بوابة الفاتورة الإلكترونية (EGS). الخدمات الطبية غالبًا معفاة — راجع نوع الضريبة مع المحاسب.'),
        table([{ t: 'الخدمة', k: 'name' }, { t: 'الكود', f: (x) => x.eta_item_code || badge('لسه', 'warn') }, { t: 'الضريبة', f: (x) => (TAX.find((t) => t[0] === x.eta_tax_subtype) || [0, x.eta_tax_subtype])[1] },
          { t: '', f: (x) => h('button', { class: 'btn sm', onclick: () => editSvc(x) }, 'تعديل') }], svc, 'لا توجد خدمات')));
  };
  await draw().catch((e) => wrap.replaceChildren(h('div', { class: 'muted' }, errText(e))));
  return wrap;
}
