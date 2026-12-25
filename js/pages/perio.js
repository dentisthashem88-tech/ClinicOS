// Periodontal chart: per tooth 6 probing depths (PD), 6 recessions (REC), bleeding / plaque per site,
// mobility, furcation and missing teeth. One exam per visit, compared with the previous exam.
// Sites are stored per tooth as [DB, B, MB, DL, L, ML] whatever the side of the mouth.
import { sb, can, h, q, rpc, run, toast, d, esc, printDoc, members } from '../core.js?v=9219907-2612252111';

const ADULT_UP = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28];
const ADULT_LO = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];
const CHILD_UP = [55, 54, 53, 52, 51, 61, 62, 63, 64, 65];
const CHILD_LO = [85, 84, 83, 82, 81, 71, 72, 73, 74, 75];
const FURC = (n) => { const u = n % 10; return n < 50 ? (u >= 6 || (u === 4 && Math.floor(n / 10) <= 2)) : u >= 4; };
// display order (left → right on screen) of the 3 sites of one face; patient's right side is shown on the left
const ORDER = (n, face) => { const qd = Math.floor(n / 10) % 4; const right = qd === 1 || qd === 0; // quadrants 1,4,5,8
  const idx = face === 'b' ? [0, 1, 2] : [3, 4, 5]; return right ? idx : idx.slice().reverse(); };
const SITE_NAMES = ['وحشي خدي', 'خدي', 'إنسي خدي', 'وحشي لساني', 'لساني', 'إنسي لساني'];
const pdClass = (v) => (v == null || v === '' ? '' : v >= 6 ? 'pd-bad' : v >= 4 ? 'pd-mid' : 'pd-ok');

const blankTooth = () => ({ pd: [null, null, null, null, null, null], rec: [null, null, null, null, null, null], bop: [false, false, false, false, false, false], plq: [false, false, false, false, false, false], mob: 0, fur: 0 });
const norm = (t) => (t?.missing ? { missing: true } : { ...blankTooth(), ...(t || {}) });

export function perioStats(data, teeth) {
  let sites = 0, sum = 0, bop = 0, plq = 0, s4 = 0, s6 = 0, present = 0, cal = 0, calN = 0;
  for (const n of teeth) {
    const t = data[n]; if (!t || t.missing) continue;
    const measured = (t.pd || []).some((v) => v != null);
    if (!measured) continue; present++;
    for (let i = 0; i < 6; i++) {
      const v = t.pd?.[i]; if (v == null) continue;
      sites++; sum += v; if (v >= 4) s4++; if (v >= 6) s6++;
      if (t.bop?.[i]) bop++; if (t.plq?.[i]) plq++;
      const r = t.rec?.[i]; cal += v + (r || 0); calN++;
    }
  }
  return { teeth: present, sites, meanPd: sites ? sum / sites : 0, bop: sites ? (bop / sites) * 100 : 0, plq: sites ? (plq / sites) * 100 : 0, s4, s6, meanCal: calN ? cal / calN : 0 };
}

export async function perioTab(p) {
  const writable = can('dental_chart.write');
  const wrap = h('div', { class: 'perio' });
  let exams = await q(sb.from('clinicos_perio_exams').select('*').eq('patient_id', p.id).order('exam_date', { ascending: false }).order('created_at', { ascending: false }));
  const staff = await members().catch(() => []);
  const nameOf = (id) => staff.find((m) => m.user_id === id)?.full_name || '';
  let curId = exams[0]?.id || null, data = {}, notes = '', dirty = false, compare = true;
  let child = p.date_of_birth ? (Date.now() - new Date(p.date_of_birth)) / 31557600000 < 6 : false;
  const load = () => { const e = exams.find((x) => x.id === curId); data = JSON.parse(JSON.stringify(e?.data || {})); notes = e?.notes || ''; dirty = false; };
  load();
  const prevOf = () => { const i = exams.findIndex((x) => x.id === curId); return i >= 0 ? exams[i + 1] : exams[0]; };
  const up = () => (child ? CHILD_UP : ADULT_UP), lo = () => (child ? CHILD_LO : ADULT_LO);
  const T = (n) => (data[n] = norm(data[n]));
  const mark = () => { dirty = true; saveBtn.disabled = false; saveBtn.textContent = '💾 حفظ الفحص *'; drawStats(); };

  const head = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px;margin-bottom:8px' });
  const statsBox = h('div', { class: 'perio-stats' });
  const grid = h('div', { class: 'perio-grid' });
  const notesBox = h('textarea', { rows: 2, placeholder: 'ملاحظات / التشخيص (مثال: Stage III Grade B)', style: 'width:100%', disabled: !writable, oninput: (e) => { notes = e.target.value; mark(); } });
  const saveBtn = h('button', { class: 'btn primary', disabled: true, onclick: () => run(async () => {
    const id = await rpc('clinicos_save_perio_exam', { p_patient: p.id, p_exam: curId, p_data: clean(), p_notes: notes || null, p_date: null });
    exams = await q(sb.from('clinicos_perio_exams').select('*').eq('patient_id', p.id).order('exam_date', { ascending: false }).order('created_at', { ascending: false }));
    curId = id; load(); drawAll();
  }, 'تم حفظ فحص اللثة') }, '💾 حفظ الفحص');

  const clean = () => { const o = {}; for (const [k, t] of Object.entries(data)) {
    if (t.missing) { o[k] = { missing: true }; continue; }
    const used = t.pd.some((v) => v != null) || t.rec.some((v) => v != null) || t.bop.some(Boolean) || t.plq.some(Boolean) || t.mob || t.fur;
    if (used) o[k] = { pd: t.pd, rec: t.rec, bop: t.bop, plq: t.plq, mob: t.mob || 0, fur: t.fur || 0 };
  } return o; };

  const numInput = (n, i, kind) => {
    const t = T(n); const v = t[kind][i];
    const prev = compare && prevOf() && prevOf().id !== curId ? prevOf().data?.[n] : null;
    const pv = prev && !prev.missing ? prev[kind]?.[i] : null;
    let cls = kind === 'pd' ? pdClass(v) : '';
    if (kind === 'pd' && v != null && pv != null) cls += v - pv >= 2 ? ' worse' : pv - v >= 2 ? ' better' : '';
    const inp = h('input', { class: 'pin ' + cls, inputmode: kind === 'rec' ? 'text' : 'numeric', maxlength: kind === 'rec' ? 3 : 2, value: v ?? '', disabled: !writable,
      title: SITE_NAMES[i] + (pv != null ? ' — قبل كده: ' + pv : ''), 'data-k': kind,
      oninput: (e) => {
        const raw = e.target.value.trim();
        const num = raw === '' || raw === '-' ? null : Number(raw);
        if (raw !== '' && raw !== '-' && (!Number.isFinite(num) || (kind === 'pd' ? num < 0 || num > 20 : num < -10 || num > 20))) { e.target.value = v ?? ''; return; }
        T(n)[kind][i] = num; mark();
        if (kind === 'pd') { e.target.className = 'pin ' + pdClass(num); }
        // auto-advance: one digit is enough for most readings (type 1 then 0-2 quickly for 10-12)
        if (raw.length === 1 && raw !== '1' && raw !== '-') focusNext(e.target);
        else if (raw.length >= 2) focusNext(e.target);
      } });
    return inp;
  };
  const focusNext = (el) => { const all = [...grid.querySelectorAll('input.pin[data-k="' + el.dataset.k + '"]')]; const i = all.indexOf(el); if (all[i + 1]) { all[i + 1].focus(); all[i + 1].select(); } };

  const dot = (n, i) => {
    const t = T(n); const paint = (b) => { b.className = 'pdot' + (t.bop[i] ? ' bop' : '') + (t.plq[i] ? ' plq' : ''); };
    const b = h('button', { type: 'button', title: SITE_NAMES[i] + ' — اضغط: نزيف ← بلاك ← الاتنين ← لا شيء', disabled: !writable,
      onclick: () => { const s = (t.bop[i] ? 1 : 0) + (t.plq[i] ? 2 : 0); const nx = (s + 1) % 4; t.bop[i] = !!(nx & 1); t.plq[i] = !!(nx & 2); paint(b); mark(); } });
    paint(b); return b;
  };

  const toothHead = (n) => {
    const t = data[n];
    const gone = t?.missing;
    const numBtn = h('button', { type: 'button', class: 'tnum' + (gone ? ' gone' : ''), disabled: !writable, title: gone ? 'مفقود — اضغط لإرجاعه' : 'اضغط لو السنة مفقودة',
      onclick: () => { data[n] = gone ? blankTooth() : { missing: true }; mark(); drawGrid(); } }, String(n));
    if (gone) return h('div', { class: 'thead' }, numBtn, h('div', { class: 'muted', style: 'font-size:11px' }, 'مفقود'));
    const tt = T(n);
    const sel = (k, max, label) => h('select', { class: 'psel', disabled: !writable, title: label, onchange: (e) => { T(n)[k] = +e.target.value; mark(); } },
      [...Array(max + 1).keys()].map((x) => h('option', { value: x, selected: (tt[k] || 0) === x }, (k === 'mob' ? 'M' : 'F') + x)));
    return h('div', { class: 'thead' }, numBtn, sel('mob', 3, 'الحركة (Miller)'), FURC(n) ? sel('fur', 3, 'الفيركيشن (Glickman)') : null);
  };

  const archTable = (teeth, upper) => {
    const row = (label, cellFn, cls = '') => h('tr', { class: cls }, h('th', {}, label), teeth.map((n) => h('td', { class: data[n]?.missing ? 'gone' : '' }, data[n]?.missing ? '' : cellFn(n))));
    const face = (f) => [
      row(f === 'b' ? 'جيب خدي' : (upper ? 'جيب حنكي' : 'جيب لساني'), (n) => h('div', { class: 'tri' }, ORDER(n, f).map((i) => numInput(n, i, 'pd')))),
      row('انحسار', (n) => h('div', { class: 'tri' }, ORDER(n, f).map((i) => numInput(n, i, 'rec'))), 'rec'),
      row('نزيف/بلاك', (n) => h('div', { class: 'tri' }, ORDER(n, f).map((i) => dot(n, i)))),
    ];
    const heads = h('tr', { class: 'heads' }, h('th', {}, upper ? 'فوق' : 'تحت'), teeth.map((n) => h('td', { class: data[n]?.missing ? 'gone' : '' }, toothHead(n))));
    return h('table', { class: 'ptable' }, h('tbody', {}, upper ? [...face('b'), heads, ...face('l')] : [...face('l'), heads, ...face('b')]));
  };

  const drawStats = () => {
    const cur = perioStats(data, [...up(), ...lo()]);
    const pe = prevOf(); const prev = cur.sites && pe && pe.id !== curId ? perioStats(pe.data || {}, [...up(), ...lo()]) : null;
    const delta = (a, b, lowerIsBetter = true, dec = 1, unit = '') => {
      if (b == null) return '';
      const dv = a - b; if (Math.abs(dv) < 0.05) return h('span', { class: 'muted' }, ' (=)');
      const good = lowerIsBetter ? dv < 0 : dv > 0;
      return h('span', { style: 'color:' + (good ? '#15803d' : '#b91c1c') }, ' (' + (dv > 0 ? '+' : '') + dv.toFixed(dec) + unit + ')');
    };
    const box = (t, v, extra) => h('div', { class: 'pstat' }, h('div', { class: 'muted' }, t), h('b', {}, v), extra || '');
    statsBox.replaceChildren(
      box('متوسط عمق الجيب', cur.meanPd.toFixed(1) + ' مم', delta(cur.meanPd, prev?.meanPd)),
      box('متوسط فقد الارتباط CAL', cur.meanCal.toFixed(1) + ' مم', delta(cur.meanCal, prev?.meanCal)),
      box('نزيف BOP', cur.bop.toFixed(0) + '%', delta(cur.bop, prev?.bop, true, 0, '%')),
      box('بلاك', cur.plq.toFixed(0) + '%', delta(cur.plq, prev?.plq, true, 0, '%')),
      box('جيوب ≥ 4 مم', String(cur.s4), delta(cur.s4, prev?.s4, true, 0)),
      box('جيوب ≥ 6 مم', String(cur.s6), delta(cur.s6, prev?.s6, true, 0)),
      box('أسنان متقاسة', String(cur.teeth)),
      prev ? h('div', { class: 'muted', style: 'font-size:12px;align-self:center' }, 'المقارنة مع فحص ' + d(pe.exam_date)) : null);
  };
  const drawGrid = () => grid.replaceChildren(
    h('div', { class: 'ptable-wrap' }, archTable(up(), true)),
    h('div', { class: 'ptable-wrap', style: 'margin-top:10px' }, archTable(lo(), false)));

  const drawHead = () => {
    const sel = h('select', { onchange: (e) => { if (dirty && !confirm('فيه تعديلات ما اتحفظتش — تكمل من غير حفظ؟')) { e.target.value = curId || ''; return; } curId = e.target.value || null; load(); drawAll(); } },
      exams.length ? exams.map((x) => h('option', { value: x.id, selected: x.id === curId }, 'فحص ' + d(x.exam_date) + (nameOf(x.examined_by) ? ' — ' + nameOf(x.examined_by) : ''))) : h('option', { value: '' }, 'لا يوجد فحص سابق'),
      !curId && exams.length ? h('option', { value: '', selected: true }, 'فحص جديد (لم يُحفظ)') : null);
    head.replaceChildren(
      h('b', {}, '🩸 شارت اللثة'), sel,
      writable ? h('button', { class: 'btn', onclick: () => { if (dirty && !confirm('فيه تعديلات ما اتحفظتش — تبدأ فحص جديد؟')) return; curId = null; data = {}; notes = ''; dirty = false; drawAll(); } }, '＋ فحص جديد') : null,
      writable && !curId && exams[0] ? h('button', { class: 'btn', title: 'ينقل الأسنان المفقودة والحركة والفيركيشن من آخر فحص', onclick: () => {
        const last = exams[0].data || {}; for (const [k, t] of Object.entries(last)) data[k] = t.missing ? { missing: true } : { ...blankTooth(), mob: t.mob || 0, fur: t.fur || 0 }; mark(); drawGrid(); } }, '📋 انقل المفقود من آخر فحص') : null,
      h('label', { class: 'row', style: 'gap:4px' }, h('input', { type: 'checkbox', checked: child, style: 'width:auto', onchange: (e) => { child = e.target.checked; drawGrid(); drawStats(); } }), 'أسنان لبنية'),
      h('label', { class: 'row', style: 'gap:4px' }, h('input', { type: 'checkbox', checked: compare, style: 'width:auto', onchange: (e) => { compare = e.target.checked; drawGrid(); } }), 'لوّن التغيير عن الفحص السابق'),
      h('span', { class: 'spacer' }),
      curId ? h('button', { class: 'btn', onclick: () => printPerio(p, exams.find((x) => x.id === curId), up(), lo()) }, '🖨️ طباعة') : null,
      writable ? saveBtn : null);
  };
  const drawAll = () => { notesBox.value = notes; saveBtn.disabled = !dirty; saveBtn.textContent = '💾 حفظ الفحص' + (dirty ? ' *' : ''); drawHead(); drawStats(); drawGrid(); };
  drawAll();
  wrap.append(h('div', { class: 'card' }, head,
    h('p', { class: 'muted', style: 'margin:0 0 8px;font-size:12px' }, 'اكتب عمق الجيب بالمليمتر وهينقلك للمكان اللي بعده لوحده. الانحسار بالسالب لو اللثة فوق حد المينا. اضغط الدائرة تحت كل مكان: أحمر = نزيف، أزرق = بلاك. اضغط رقم السنة لو مفقودة. M = الحركة، F = الفيركيشن. الألوان: أخضر ≤3، برتقالي 4–5، أحمر ≥6.'),
    statsBox, grid, h('div', { style: 'margin-top:10px' }, notesBox)));
  return wrap;
}

function printPerio(p, e, up, lo) {
  if (!e) return;
  const data = e.data || {};
  const cell = (n, idx) => { const t = data[n]; if (!t) return '<td></td>'; if (t.missing) return '<td style="background:#eee">✕</td>';
    return '<td>' + idx.map((i) => { const v = t.pd?.[i]; const c = v >= 6 ? '#b91c1c' : v >= 4 ? '#c2410c' : '#111'; return `<span style="color:${c};${t.bop?.[i] ? 'text-decoration:underline;text-decoration-color:red;font-weight:700' : ''}">${v ?? '·'}</span>`; }).join(' ') + '</td>'; };
  const arch = (teeth, upper) => `<table style="border-collapse:collapse;width:100%;font-size:12px;text-align:center" border="1">
    <tr><th>${upper ? 'خدي' : 'لساني'}</th>${teeth.map((n) => cell(n, ORDER(n, upper ? 'b' : 'l'))).join('')}</tr>
    <tr><th>السنة</th>${teeth.map((n) => `<th>${n}${data[n] && !data[n].missing && (data[n].mob || data[n].fur) ? `<br><small>${data[n].mob ? 'M' + data[n].mob : ''} ${data[n].fur ? 'F' + data[n].fur : ''}</small>` : ''}</th>`).join('')}</tr>
    <tr><th>${upper ? 'حنكي' : 'خدي'}</th>${teeth.map((n) => cell(n, ORDER(n, upper ? 'l' : 'b'))).join('')}</tr></table>`;
  const s = perioStats(data, [...up, ...lo]);
  printDoc('شارت اللثة ' + p.full_name, `<p>المريض: <b>${esc(p.full_name)}</b> — ملف ${p.file_number} — تاريخ الفحص: ${d(e.exam_date)}</p>
    <p>متوسط عمق الجيب: <b>${s.meanPd.toFixed(1)} مم</b> · متوسط CAL: <b>${s.meanCal.toFixed(1)} مم</b> · نزيف: <b>${s.bop.toFixed(0)}%</b> · بلاك: <b>${s.plq.toFixed(0)}%</b> · جيوب ≥4: <b>${s.s4}</b> · جيوب ≥6: <b>${s.s6}</b></p>
    ${arch(up, true)}<br>${arch(lo, false)}
    <p style="font-size:11px">الأرقام بالمليمتر — تحتها خط أحمر = نزيف عند الفحص. M = الحركة، F = الفيركيشن.</p>
    ${e.notes ? `<p><b>ملاحظات:</b> ${esc(e.notes)}</p>` : ''}<p style="margin-top:40px;text-align:left">توقيع الطبيب ____________</p>`);
}
