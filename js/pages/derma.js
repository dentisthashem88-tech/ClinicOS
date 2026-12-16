/* Dermatology & aesthetics: session packages, laser/injection session records with a face/body map, before/after photos. */
import { sb, state, can, h, q, rpc, run, toast, table, formModal, modal, form, formData, money, d, dt, badge, doctors, errText, confirmReason } from '../core.js';

const KIND = { laser: 'ليزر', injection: 'حقن (بوتكس/فيلر)', peel: 'تقشير', skin: 'جلسة بشرة', hair: 'شعر/بلازما', other: 'أخرى' };
const STAGE = { before: 'قبل', after: 'بعد', progress: 'أثناء العلاج' };
const AREAS = ['الوش كامل', 'الجبهة', 'حوالين العين', 'الخدود', 'الشفايف', 'الذقن', 'الرقبة', 'الإبط', 'الدراع', 'الرجل', 'البطن', 'الضهر', 'البكيني', 'فروة الراس', 'منطقة أخرى'];
const VIEW = { face: 'الوش', front: 'الجسم من قدام', back: 'الجسم من ورا' };
const today = () => new Date().toISOString().slice(0, 10);

/* ---------- packages ---------- */
const PST = { active: ['شغال', 'ok'], completed: ['خلص', 'info'], cancelled: ['ملغي', 'danger'] };
const pkgStatus = (r) => {
  const expired = r.status === 'active' && r.expires_on && r.expires_on < today();
  const [t, c] = expired ? ['منتهي الصلاحية', 'warn'] : PST[r.status] || [r.status, ''];
  return badge(t, c);
};

export async function packagesTab(p, redraw) {
  const [rows, catalog, uses] = await Promise.all([
    q(sb.from('clinicos_patient_packages').select('*').eq('patient_id', p.id).order('sold_at', { ascending: false })),
    q(sb.from('clinicos_packages').select('*').eq('clinic_id', p.clinic_id).eq('active', true).order('name')),
    q(sb.from('clinicos_package_usages').select('*').order('used_at', { ascending: false }))]);
  const sell = async () => {
    if (!catalog.length) return toast('مفيش باكدجات متعرّفة — ضيفها من «🎟️ الباكدجات» في القائمة', true);
    const docs = await doctors();
    formModal('🎟️ بيع باكدج للمريض', [
      { k: 'pk', t: 'الباكدج', type: 'select', req: true, full: true, options: catalog.map((k) => [k.id, `${k.name} — ${k.sessions} جلسات — ${money(k.price)}`]) },
      { k: 'disc', t: 'خصم (جنيه)', type: 'number', step: 'any', min: 0, value: 0 },
      { k: 'doc', t: 'الطبيب المسؤول (اختياري)', type: 'select', options: [['', '—'], ...docs.map((x) => [x.doctor_id, x.label])] },
      { full: true, node: h('p', { class: 'muted', style: 'margin:0' }, 'سعر الباكدج بيتضاف على حساب المريض في «💵 الخدمات والحساب» ويتحصّل من الفاتورة عادي.') }],
    async (v) => { await rpc('clinicos_sell_package', { p_patient: p.id, p_package: v.pk, p_discount: +v.disc || 0, p_doctor: v.doc || null }); toast('اتباع الباكدج واتضاف على حساب المريض'); redraw(); }, 'بيع');
  };
  const use = (r) => formModal('✔ خصم جلسة — ' + r.name, [{ k: 'n', t: 'ملاحظة (اختياري)', full: true }],
    async (v) => { const left = await rpc('clinicos_use_package_session', { p_pp: r.id, p_session: null, p_note: v.n || null }); toast(left ? `اتخصمت — فاضل ${left} جلسة` : 'اتخصمت آخر جلسة — الباكدج خلص'); redraw(); }, 'خصم جلسة');
  const cancel = (r) => confirmReason('إلغاء باكدج ' + r.name, async (reason) => {
    const rem = await rpc('clinicos_cancel_patient_package', { p_pp: r.id, p_reason: reason });
    toast('اتلغى الباكدج — قيمة الجلسات الباقية ' + money(rem) + ' (اعمل المرتجع من الفاتورة لو هترجع فلوس)'); redraw();
  });
  const history = (r) => {
    const mine = uses.filter((u) => u.patient_package_id === r.id);
    modal('سجل جلسات ' + r.name, table([{ t: 'التاريخ', f: (u) => dt(u.used_at) }, { t: 'ملاحظة', f: (u) => u.note || (u.aesthetic_session_id ? 'من سجل الجلسة' : '—') },
      { t: '', f: (u) => u.reversed_at ? h('span', { class: 'muted' }, 'اترجعت: ' + (u.reverse_reason || '')) : can('packages.sell') && r.status !== 'cancelled'
        ? h('button', { class: 'btn sm', onclick: () => confirmReason('رجّع الجلسة دي للباكدج', async (rs) => { await rpc('clinicos_reverse_package_usage', { p_usage: u.id, p_reason: rs }); toast('الجلسة رجعت للباكدج'); document.getElementById('modal-root').innerHTML = ''; redraw(); }) }, '↩️ رجّعها') : '' }],
      mine, 'لسه مفيش جلسات اتخصمت'));
  };
  const active = rows.filter((r) => r.status === 'active');
  return h('div', {},
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px;margin-bottom:10px' },
      h('b', {}, active.length ? `${active.length} باكدج شغال — فاضل ${active.reduce((s, r) => s + r.sessions_total - r.sessions_used, 0)} جلسة` : 'مفيش باكدج شغال'),
      h('span', { class: 'spacer' }), can('packages.sell') ? h('button', { class: 'btn primary', onclick: sell }, '🎟️ بيع باكدج') : null),
    table([{ t: 'الباكدج', f: (r) => h('div', {}, h('b', {}, r.name), h('div', { class: 'muted', style: 'font-size:12px' }, 'اتباع ' + d(r.sold_at) + (r.expires_on ? ' — صالح لحد ' + d(r.expires_on) : ''))) },
      { t: 'الجلسات', f: (r) => h('div', {}, h('b', {}, `${r.sessions_used} / ${r.sessions_total}`), h('div', { style: 'height:6px;background:#eef1f4;border-radius:4px;margin-top:4px;min-width:70px' },
        h('div', { style: `height:6px;border-radius:4px;background:#0f766e;width:${Math.round(100 * r.sessions_used / r.sessions_total)}%` }))) },
      { t: 'المدفوع', f: (r) => money(r.price - r.discount) }, { t: 'الحالة', f: pkgStatus },
      { t: '', f: (r) => h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' },
        r.status === 'active' && can('packages.use') ? h('button', { class: 'btn sm primary', onclick: () => use(r) }, '✔ خصم جلسة') : null,
        h('button', { class: 'btn sm', onclick: () => history(r) }, '📋 السجل'),
        r.status !== 'cancelled' && can('packages.sell') ? h('button', { class: 'btn sm danger', onclick: () => cancel(r) }, 'إلغاء') : null) }],
      rows, 'المريض مالوش باكدجات — اضغط «🎟️ بيع باكدج»'));
}

/* ---------- face / body map ---------- */
function mapSvg(view) {
  const s = 'fill:none;stroke:#94a3b8;stroke-width:1.2';
  if (view === 'face') return `<ellipse cx="50" cy="52" rx="30" ry="40" style="${s}"/><path d="M28 42 q8-5 16 0 M56 42 q8-5 16 0" style="${s}"/>
    <ellipse cx="36" cy="47" rx="6" ry="3" style="${s}"/><ellipse cx="64" cy="47" rx="6" ry="3" style="${s}"/><path d="M50 50 v14 q-5 3 0 4 q5-1 0-4" style="${s}"/>
    <path d="M40 76 q10 6 20 0 q-10 -4 -20 0" style="${s}"/><path d="M20 52 q-5 2 0 12 M80 52 q5 2 0 12" style="${s}"/>`;
  return `<circle cx="50" cy="9" r="7" style="${s}"/><path d="M45 16 v4 h-13 q-5 1 -6 7 l-6 30 M55 16 v4 h13 q5 1 6 7 l6 30" style="${s}"/>
    <path d="M32 27 v30 l2 12 v28 M68 27 v30 l-2 12 v28 M34 69 h32 M50 69 v28" style="${s}"/>
    ${view === 'back' ? `<path d="M40 30 q10 6 20 0 M42 62 q8 4 16 0" style="${s}"/>` : `<path d="M40 34 q5 4 8 0 M52 34 q5 4 8 0" style="${s}"/><circle cx="50" cy="52" r="1" style="${s}"/>`}`;
}
function mapEditor(points, view, onChange) {
  const box = h('div', {});
  const draw = () => {
    const pts = points.filter((x) => (x.view || 'face') === view);
    const svg = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 ${view === 'face' ? 100 : 100}" style="width:100%;max-width:280px;background:#fbfcfd;border:1px solid #e2e8f0;border-radius:12px;touch-action:manipulation;cursor:crosshair">${mapSvg(view)}
      ${pts.map((x, i) => `<g><circle cx="${x.x}" cy="${x.y}" r="3.2" fill="#be185d" opacity=".85"/><text x="${x.x}" y="${+x.y + 1.3}" font-size="3.6" text-anchor="middle" fill="#fff">${points.indexOf(x) + 1}</text></g>`).join('')}</svg>`, 'image/svg+xml').documentElement;
    svg.addEventListener('click', (e) => {
      const r = svg.getBoundingClientRect();
      const x = Math.round(((e.clientX - r.left) / r.width) * 1000) / 10, y = Math.round(((e.clientY - r.top) / r.height) * 1000) / 10;
      formModalInline('نقطة جديدة', [{ k: 'product', t: 'المادة (بوتكس/فيلر/…)' }, { k: 'units', t: 'الوحدات / ml', type: 'number', step: 'any' }, { k: 'note', t: 'ملاحظة' }], (v) => {
        points.push({ x, y, view, product: v.product || '', units: v.units === '' ? null : +v.units, note: v.note || '' }); onChange(); draw();
      });
    });
    box.replaceChildren(svg, pointsList());
  };
  const pointsList = () => points.length ? h('div', { style: 'font-size:13px;margin-top:6px' }, ...points.map((x, i) => h('div', { class: 'row', style: 'gap:6px' },
    h('b', { style: 'color:#be185d' }, i + 1 + '.'), h('span', {}, `${VIEW[x.view || 'face']}: ${x.product || '—'}${x.units != null ? ' — ' + x.units : ''}${x.note ? ' — ' + x.note : ''}`),
    h('button', { class: 'btn sm', type: 'button', onclick: () => { points.splice(i, 1); onChange(); draw(); } }, '✕')))) : h('div', { class: 'muted', style: 'font-size:12px' }, 'اضغط على الرسمة لتحديد مكان الحقن/العلاج');
  draw();
  return box;
}
// small nested prompt that does not close the session form underneath
function formModalInline(title, fields, onOk) {
  const f = form(fields);
  const layer = h('div', { class: 'modal-bg', style: 'z-index:60' }, h('div', { class: 'modal' }, h('h3', {}, title), f,
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { onOk(formData(f)); layer.remove(); } }, 'إضافة'),
      h('button', { class: 'btn', type: 'button', onclick: () => layer.remove() }, 'إلغاء'))));
  document.body.append(layer);
}

/* ---------- aesthetic sessions ---------- */
export async function aestheticTab(p, redraw) {
  const [rows, pkgs] = await Promise.all([
    q(sb.from('clinicos_aesthetic_sessions').select('*').eq('patient_id', p.id).is('voided_at', null).order('performed_at', { ascending: false })),
    can('packages.use') ? q(sb.from('clinicos_patient_packages').select('id,name,sessions_total,sessions_used,expires_on').eq('patient_id', p.id).eq('status', 'active')).catch(() => []) : []]);
  const canW = can('aesthetic.write');
  const open = async (r) => {
    const docs = await doctors();
    const last = rows.find((x) => x.kind === (r?.kind || 'laser')) || rows[0] || {};
    const src = r || { kind: last.kind || 'laser', area: last.area, device: last.device, fluence: last.fluence, spot_size: last.spot_size, pulse: last.pulse, skin_type: last.skin_type };
    const points = JSON.parse(JSON.stringify(r?.map_points || []));
    let view = points[0]?.view || (src.kind === 'injection' ? 'face' : 'front');
    const mapBox = h('div', {});
    const viewBar = h('div', { class: 'tabs', style: 'margin:0 0 6px' });
    const drawMap = () => {
      viewBar.replaceChildren(...Object.entries(VIEW).map(([k, t]) => h('button', { type: 'button', class: k === view ? 'active' : '', onclick: () => { view = k; drawMap(); } }, t)));
      mapBox.replaceChildren(mapEditor(points, view, () => {}));
    };
    drawMap();
    const usable = pkgs.filter((k) => k.sessions_used < k.sessions_total && (!k.expires_on || k.expires_on >= today()));
    const fields = [
      { k: 'kind', t: 'نوع الجلسة', type: 'select', value: src.kind, options: Object.entries(KIND) },
      { k: 'area', t: 'المنطقة', value: src.area || '', list: AREAS },
      { k: 'device', t: 'الجهاز', value: src.device || '', ph: 'مثال: Candela GentleMax' },
      { k: 'shots', t: 'عدد الضربات', type: 'number', value: r?.shots ?? '' },
      { k: 'fluence', t: 'الطاقة (Fluence)', value: src.fluence || '', ph: 'مثال: 18 J/cm²' },
      { k: 'spot_size', t: 'حجم البقعة (Spot)', value: src.spot_size || '', ph: 'مثال: 15mm' },
      { k: 'pulse', t: 'مدة النبضة (Pulse)', value: src.pulse || '', ph: 'مثال: 3ms' },
      { k: 'skin_type', t: 'نوع البشرة (Fitzpatrick)', type: 'select', value: src.skin_type || '', options: [['', '—'], ...['I', 'II', 'III', 'IV', 'V', 'VI'].map((x) => [x, x])] },
      { k: 'product', t: 'المادة / المنتج', value: r?.product || '', ph: 'بوتكس، فيلر، مادة التقشير…' },
      { k: 'lot_number', t: 'رقم التشغيلة (Lot)', value: r?.lot_number || '' },
      { k: 'units', t: 'الكمية (وحدات / ml)', type: 'number', step: 'any', value: r?.units ?? '' },
      { k: 'doctor_id', t: 'الطبيب', type: 'select', value: r?.doctor_id || '', options: [['', 'أنا / —'], ...docs.map((x) => [x.doctor_id, x.label])] },
      { k: 'reaction', t: 'رد فعل البشرة', value: r?.reaction || '', full: true, ph: 'احمرار بسيط، لا يوجد…' },
      { k: 'notes', t: 'ملاحظات', type: 'textarea', value: r?.notes || '', full: true },
      ...(!r && usable.length ? [{ k: 'pkg', t: 'اخصمها من باكدج', type: 'select', full: true, value: usable[0].id, options: [['', 'لا — جلسة منفصلة'], ...usable.map((k) => [k.id, `${k.name} (فاضل ${k.sessions_total - k.sessions_used})`])] }] : []),
      { full: true, node: h('div', {}, h('b', {}, '📍 خريطة المكان'), viewBar, mapBox) }];
    formModal(r ? 'تعديل جلسة ' + d(r.performed_at) : '✨ جلسة جديدة — ' + p.full_name, fields, async (v) => {
      const data = { ...v, map_points: points }; delete data.pkg;
      await rpc('clinicos_save_aesthetic_session', { p_patient: p.id, p_data: data, p_session: r?.id || null, p_use_package: v.pkg || null });
      toast(v.pkg ? 'اتسجلت الجلسة واتخصمت من الباكدج' : 'اتسجلت الجلسة'); redraw();
    }, 'حفظ');
  };
  const view = (r) => modal(`${KIND[r.kind]} — ${dt(r.performed_at)}`, h('div', {},
    h('div', { class: 'grid g2', style: 'font-size:14px' }, ...[['المنطقة', r.area], ['الجهاز', r.device], ['الضربات', r.shots], ['الطاقة', r.fluence], ['Spot', r.spot_size], ['Pulse', r.pulse],
      ['نوع البشرة', r.skin_type], ['المادة', r.product], ['Lot', r.lot_number], ['الكمية', r.units], ['رد الفعل', r.reaction], ['ملاحظات', r.notes]]
      .filter(([, x]) => x != null && x !== '').map(([l, x]) => h('div', {}, h('span', { class: 'muted' }, l + ': '), h('b', {}, String(x))))),
    r.map_points?.length ? h('div', { style: 'margin-top:8px' }, ...[...new Set(r.map_points.map((x) => x.view || 'face'))].map((vw) => h('div', {}, h('div', { class: 'muted' }, VIEW[vw]), mapEditor(r.map_points, vw, () => {})))) : null),
    canW ? [{ t: '✏️ تعديل', fn: (close) => { close(); open(r); } }, { t: '🗑️ إلغاء الجلسة', cls: 'danger', fn: (close) => { close(); confirmReason('إلغاء الجلسة', async (rs) => { await rpc('clinicos_void_aesthetic_session', { p_session: r.id, p_reason: rs }); toast('اتلغت'); redraw(); }); } }] : []);
  return h('div', {},
    h('div', { class: 'row', style: 'margin-bottom:10px' }, h('span', { class: 'muted' }, 'كل جلسة بتتسجل بالجهاز والإعدادات، وأي جلسة جديدة بتاخد إعدادات آخر جلسة تلقائي'),
      h('span', { class: 'spacer' }), canW ? h('button', { class: 'btn primary', onclick: () => open(null) }, '✨ جلسة جديدة') : null),
    table([{ t: 'التاريخ', f: (r) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); view(r); } }, dt(r.performed_at)) },
      { t: 'النوع', f: (r) => KIND[r.kind] }, { t: 'المنطقة', f: (r) => r.area || '—' },
      { t: 'الإعدادات', f: (r) => [r.device, r.shots != null ? r.shots + ' ضربة' : null, r.fluence, r.product, r.units != null ? r.units + ' وحدة' : null].filter(Boolean).join(' · ') || '—' },
      { t: 'الباكدج', f: (r) => r.patient_package_id ? badge('🎟️ من باكدج', 'info') : '—' },
      { t: '', f: (r) => h('button', { class: 'btn sm', onclick: () => view(r) }, 'عرض') }],
      rows, 'لسه مفيش جلسات — اضغط «✨ جلسة جديدة»'));
}

/* ---------- before / after photos ---------- */
export async function photosTab(p, redraw) {
  const [rows, sessions] = await Promise.all([
    q(sb.from('clinicos_patient_files').select('*').eq('patient_id', p.id).eq('state', 'ready').like('mime_type', 'image/%').order('created_at', { ascending: false })),
    can('clinical.read') || can('aesthetic.write') ? q(sb.from('clinicos_aesthetic_sessions').select('id,performed_at,area,kind').eq('patient_id', p.id).is('voided_at', null).order('performed_at', { ascending: false })).catch(() => []) : []]);
  const url = {}; const sign = async (r) => url[r.id] ||= (await sb.storage.from('clinicos-patient-files').createSignedUrl(r.object_path, 600)).data?.signedUrl;
  const upload = () => {
    const input = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', multiple: true, capture: 'environment' });
    formModal('📸 رفع صور', [
      { k: 'stage', t: 'الصورة دي', type: 'select', value: 'before', options: Object.entries(STAGE) },
      { k: 'area', t: 'المنطقة', req: true, list: AREAS, value: sessions[0]?.area || '' },
      { k: 'taken', t: 'تاريخ التصوير', type: 'date', value: today() },
      ...(sessions.length ? [{ k: 'sess', t: 'مرتبطة بجلسة (اختياري)', type: 'select', full: true, options: [['', '—'], ...sessions.map((s) => [s.id, dt(s.performed_at) + ' — ' + (s.area || KIND[s.kind])])] }] : []),
      { full: true, node: h('div', {}, h('b', {}, 'الصور'), input) }],
    async (v) => {
      const files = [...input.files]; if (!files.length) throw new Error('اختار صورة واحدة على الأقل');
      for (const f of files) {
        if (f.size > 50 * 1024 * 1024) { toast('الصورة أكبر من 50 ميجا: ' + f.name, true); continue; }
        const row = await rpc('clinicos_begin_patient_file', { p_clinic: p.clinic_id, p_branch: p.branch_id, p_patient: p.id, p_category: 'patient', p_name: f.name.slice(0, 180), p_mime: f.type || 'image/jpeg', p_size: f.size, p_order: null });
        const { error } = await sb.storage.from('clinicos-patient-files').upload(row.object_path, f, { contentType: f.type || 'image/jpeg', upsert: false });
        if (error) throw error;
        await rpc('clinicos_finalize_patient_file', { p_file: row.id });
        await rpc('clinicos_tag_patient_photo', { p_file: row.id, p_stage: v.stage, p_area: v.area, p_session: v.sess || null, p_taken: v.taken || null });
      }
      toast('اترفعت الصور'); redraw();
    }, 'رفع');
  };
  const tag = (r) => formModal('تصنيف الصورة', [
    { k: 'stage', t: 'الصورة دي', type: 'select', value: r.photo_stage || 'before', options: Object.entries(STAGE) },
    { k: 'area', t: 'المنطقة', req: true, list: AREAS, value: r.body_area || '' },
    { k: 'taken', t: 'تاريخ التصوير', type: 'date', value: r.taken_on || r.created_at.slice(0, 10) }],
    async (v) => { await rpc('clinicos_tag_patient_photo', { p_file: r.id, p_stage: v.stage, p_area: v.area, p_session: r.aesthetic_session_id || null, p_taken: v.taken || null }); toast('اتحفظ'); redraw(); });
  const thumb = (r, big) => {
    const box = h('div', { style: `height:${big ? 220 : 110}px;background:#eef1f4;border-radius:8px;display:grid;place-items:center;overflow:hidden;cursor:pointer` }, '📷');
    const big2 = (u) => modal(r.file_name, h('img', { src: u, style: 'max-width:100%;border-radius:8px' }), can('patients.write') ? [{ t: '🏷️ تصنيف', fn: (c) => { c(); tag(r); } }] : []);
    sign(r).then((u) => { if (u) box.replaceChildren(h('img', { src: u, style: 'width:100%;height:100%;object-fit:cover', onclick: () => big2(u) })); });
    return box;
  };
  const compare = (area) => {
    const list = rows.filter((r) => (r.body_area || 'بدون منطقة') === area).sort((a, b) => (a.taken_on || a.created_at).localeCompare(b.taken_on || b.created_at));
    const first = list.find((r) => r.photo_stage === 'before') || list[0], lastAfter = [...list].reverse().find((r) => r.photo_stage !== 'before') || list[list.length - 1];
    modal('مقارنة: ' + area, h('div', { class: 'grid g2' },
      h('div', {}, h('b', {}, 'قبل — ' + d(first.taken_on || first.created_at)), thumb(first, true)),
      h('div', {}, h('b', {}, (STAGE[lastAfter.photo_stage] || 'آخر صورة') + ' — ' + d(lastAfter.taken_on || lastAfter.created_at)), thumb(lastAfter, true))));
  };
  const groups = {};
  rows.forEach((r) => (groups[r.body_area || 'بدون منطقة'] ||= []).push(r));
  return h('div', {},
    h('div', { class: 'row', style: 'margin-bottom:10px' }, h('span', { class: 'muted' }, 'الصور خاصة ومش بتفتح إلا لمن له صلاحية'), h('span', { class: 'spacer' }),
      can('patients.write') ? h('button', { class: 'btn primary', onclick: upload }, '📸 رفع صور قبل / بعد') : null),
    rows.length ? null : h('div', { class: 'card empty' }, 'لسه مفيش صور — اضغط «📸 رفع صور قبل / بعد»'),
    ...Object.entries(groups).map(([area, list]) => h('div', { class: 'card' },
      h('div', { class: 'row' }, h('h3', { style: 'margin:0' }, area), h('span', { class: 'muted' }, list.length + ' صورة'), h('span', { class: 'spacer' }),
        list.length > 1 ? h('button', { class: 'btn sm', onclick: () => compare(area) }, '↔️ قارن قبل وبعد') : null),
      h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:8px;margin-top:8px' },
        ...list.map((r) => h('div', {}, thumb(r), h('div', { style: 'font-size:12px;margin-top:3px' }, r.photo_stage ? badge(STAGE[r.photo_stage], r.photo_stage === 'before' ? '' : 'ok') : h('a', { href: '#', onclick: (e) => { e.preventDefault(); tag(r); } }, '🏷️ صنّفها')),
          h('div', { class: 'muted', style: 'font-size:11px' }, d(r.taken_on || r.created_at))))))));
}

/* ---------- packages catalog page ---------- */
export async function packagesPage() {
  const c = state.clinic.clinic_id;
  const wrap = h('div', {});
  const draw = async () => {
    const [rows, sold, svc] = await Promise.all([
      q(sb.from('clinicos_packages').select('*').eq('clinic_id', c).order('active', { ascending: false }).order('name')),
      q(sb.from('clinicos_patient_packages').select('id,name,status,sessions_total,sessions_used,price,discount,expires_on,patient_id,patients(full_name)').eq('branch_id', state.branch.id).order('sold_at', { ascending: false }).limit(300)).catch(() => []),
      q(sb.from('clinicos_services').select('id,name').eq('clinic_id', c).eq('active', true).order('name'))]);
    const fields = (k = {}) => [
      { k: 'name', t: 'اسم الباكدج', req: true, full: true, value: k.name, ph: 'مثال: ليزر إبط 6 جلسات' },
      { k: 'sessions', t: 'عدد الجلسات', type: 'number', req: true, min: 1, value: k.sessions ?? 6 },
      { k: 'price', t: 'سعر الباكدج كله', type: 'number', req: true, step: 'any', min: 0, value: k.price ?? '' },
      { k: 'valid', t: 'صالح لمدة (يوم) — اختياري', type: 'number', min: 1, value: k.valid_days ?? '' },
      { k: 'interval', t: 'المدة بين الجلسات (يوم) — اختياري', type: 'number', min: 1, value: k.interval_days ?? '' },
      { k: 'svc', t: 'الخدمة المرتبطة (اختياري)', type: 'select', full: true, value: k.service_id || '', options: [['', '—'], ...svc.map((s) => [s.id, s.name])] }];
    const vals = (v) => ({ name: v.name, sessions: +v.sessions, price: +v.price, valid_days: v.valid === '' ? null : +v.valid, interval_days: v.interval === '' ? null : +v.interval, service_id: v.svc || null });
    const w = can('packages.manage');
    const act = sold.filter((s) => s.status === 'active');
    wrap.replaceChildren(
      h('div', { class: 'grid g4' }, ...[['باكدجات شغالة', act.length], ['جلسات فاضلة على المرضى', act.reduce((s, r) => s + r.sessions_total - r.sessions_used, 0)],
        ['قيمة الجلسات الفاضلة', money(act.reduce((s, r) => s + (r.price - r.discount) * (r.sessions_total - r.sessions_used) / r.sessions_total, 0))],
        ['تنتهي خلال 30 يوم', act.filter((r) => r.expires_on && r.expires_on <= new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10)).length]]
        .map(([l, v]) => h('div', { class: 'card stat' }, h('div', { class: 'v' }, v), h('div', { class: 'l' }, l)))),
      h('div', { class: 'card' }, h('div', { class: 'row' }, h('h2', { style: 'margin:0' }, '🎟️ الباكدجات'), h('span', { class: 'spacer' }),
        w ? h('button', { class: 'btn primary', onclick: () => formModal('＋ باكدج جديد', fields(), async (v) => { await q(sb.from('clinicos_packages').insert({ clinic_id: c, ...vals(v) })); toast('اتضاف الباكدج'); draw(); }) }, '＋ باكدج جديد') : null),
        h('p', { class: 'muted' }, 'الباكدج بيتباع من ملف المريض ← «🎟️ الباكدجات»، وسعره بيتضاف على حساب المريض، وكل جلسة بتتخصم لوحدها.'),
        table([{ t: 'الباكدج', f: (k) => h('b', { style: k.active ? '' : 'text-decoration:line-through;opacity:.6' }, k.name) }, { t: 'الجلسات', k: 'sessions' },
          { t: 'السعر', f: (k) => money(k.price) }, { t: 'سعر الجلسة', f: (k) => money(k.price / k.sessions) },
          { t: 'الصلاحية', f: (k) => k.valid_days ? k.valid_days + ' يوم' : 'مفتوح' },
          { t: '', f: (k) => w ? h('div', { class: 'row', style: 'gap:4px' },
            h('button', { class: 'btn sm', onclick: () => formModal('تعديل ' + k.name, fields(k), async (v) => { await q(sb.from('clinicos_packages').update(vals(v)).eq('id', k.id)); toast('تم الحفظ'); draw(); }) }, 'تعديل'),
            h('button', { class: 'btn sm', onclick: () => run(async () => { await q(sb.from('clinicos_packages').update({ active: !k.active }).eq('id', k.id)); draw(); }, k.active ? 'اتوقف' : 'رجع') }, k.active ? 'إيقاف' : 'تشغيل')) : '' }],
          rows, 'لسه مفيش باكدجات — اضغط «＋ باكدج جديد»')),
      h('div', { class: 'card' }, h('h3', { style: 'margin-top:0' }, 'الباكدجات المبيوعة (الفرع ده)'),
        table([{ t: 'المريض', f: (r) => h('a', { href: '#/patient/' + r.patient_id + '?tab=pkgs' }, r.patients?.full_name || '—') }, { t: 'الباكدج', k: 'name' },
          { t: 'الجلسات', f: (r) => `${r.sessions_used} / ${r.sessions_total}` }, { t: 'الحالة', f: pkgStatus }, { t: 'الصلاحية', f: (r) => r.expires_on ? d(r.expires_on) : '—' }],
          sold, 'لسه مفيش باكدجات اتباعت')));
  };
  await draw();
  return wrap;
}
