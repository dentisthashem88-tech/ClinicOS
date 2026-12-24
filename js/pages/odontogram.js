// Anatomical dental chart (odontogram): two arches seen from above, each tooth drawn with its own shape,
// coloured by its condition. Pick a condition from the toolbar and tap teeth to mark several at once,
// or tap one tooth to see its details and history.
import { sb, can, h, q, rpc, toast, errText, dt, modal, form, formData } from '../core.js?v=6071c3a-2612240956';

export const CONDITIONS = [['healthy', 'سليم'], ['caries', 'تسوس'], ['filled', 'حشو'], ['root_canal', 'علاج عصب'], ['crown', 'تاج'], ['bridge_abutment', 'دعامة جسر'],
  ['bridge_pontic', 'جسم جسر'], ['implant', 'زرعة'], ['post_core', 'وتد'], ['veneer', 'فينير'], ['extraction_needed', 'يحتاج خلع'], ['extracted', 'تم خلعه'],
  ['missing', 'مفقود'], ['fractured', 'مكسور'], ['mobile', 'متحرك'], ['impacted', 'مطمور'], ['denture', 'طقم'], ['other', 'أخرى']];
export const COND = Object.fromEntries(CONDITIONS);
export const COLORS = { healthy: '#ffffff', caries: '#ef4444', filled: '#3b82f6', root_canal: '#a855f7', crown: '#f59e0b', bridge_abutment: '#f97316',
  bridge_pontic: '#fdba74', implant: '#64748b', post_core: '#7c3aed', veneer: '#06b6d4', extraction_needed: '#991b1b', extracted: '#e5e7eb', missing: '#f1f5f9',
  fractured: '#e11d48', mobile: '#eab308', impacted: '#78716c', denture: '#ec4899', other: '#14b8a6' };
const SURF = [['M', 'وحشي M'], ['O', 'إطباقي O'], ['D', 'إنسي D'], ['B', 'خدي B'], ['L', 'لساني L'], ['I', 'قاطع I'], ['P', 'حنكي P']];
const GONE = new Set(['missing', 'extracted']);
const SURFACE_ONLY = new Set(['caries', 'filled']);

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v); kids.flat().forEach((k) => k && e.append(k)); return e; };

const TYPE = (n) => { const u = n % 10; if (n > 50) return u <= 2 ? 'incisor' : u === 3 ? 'canine' : 'molar'; return u <= 2 ? 'incisor' : u === 3 ? 'canine' : u <= 5 ? 'premolar' : 'molar'; };
const SIZE = { molar: [56, 52], premolar: [40, 42], canine: [35, 38], incisor: [35, 25] };
const NAME_POS = (n) => {
  const q = Math.floor(n / 10), u = n % 10, prim = q > 4;
  const jaw = [1, 2, 5, 6].includes(q) ? 'العلوي' : 'السفلي', side = [1, 4, 5, 8].includes(q) ? 'الأيمن' : 'الأيسر';
  const nm = prim ? ['', 'القاطع الأمامي اللبني', 'القاطع الجانبي اللبني', 'الناب اللبني', 'الضرس اللبني الأول', 'الضرس اللبني التاني'][u]
    : ['', 'القاطع الأمامي', 'القاطع الجانبي', 'الناب', 'الضاحك الأول', 'الضاحك التاني', 'الضرس الأول', 'الضرس التاني', 'ضرس العقل'][u];
  return `${nm} ${jaw} ${side}`;
};

// shape of each tooth from above, centred on 0,0, "up" = facing the cheek/lip
function toothShape(type, W, H) {
  const w = W / 2, hh = H / 2;
  if (type === 'molar') return `M ${-w + 6} ${-hh} Q 0 ${-hh - 5} ${w - 6} ${-hh} Q ${w + 3} ${-hh + 2} ${w} ${-hh + 9} L ${w} ${hh - 9} Q ${w + 3} ${hh - 2} ${w - 6} ${hh} Q 0 ${hh + 4} ${-w + 6} ${hh} Q ${-w - 3} ${hh - 2} ${-w} ${hh - 9} L ${-w} ${-hh + 9} Q ${-w - 3} ${-hh + 2} ${-w + 6} ${-hh} Z`;
  if (type === 'premolar') return `M 0 ${-hh} C ${w + 2} ${-hh} ${w + 2} ${hh} 0 ${hh} C ${-w - 2} ${hh} ${-w - 2} ${-hh} 0 ${-hh} Z`;
  if (type === 'canine') return `M 0 ${-hh - 3} C ${w} ${-hh + 4} ${w + 1} ${hh - 2} 0 ${hh} C ${-w - 1} ${hh - 2} ${-w} ${-hh + 4} 0 ${-hh - 3} Z`;
  return `M ${-w + 4} ${-hh} Q 0 ${-hh - 6} ${w - 4} ${-hh} Q ${w + 1} ${-hh + 2} ${w} ${0} Q ${w - 2} ${hh} 0 ${hh} Q ${-w + 2} ${hh} ${-w} 0 Q ${-w - 1} ${-hh + 2} ${-w + 4} ${-hh} Z`;
}
function grooves(type, W, H) {
  const w = W / 2, hh = H / 2;
  if (type === 'molar') return `M ${-w * 0.55} ${-hh * 0.15} Q 0 ${hh * 0.12} ${w * 0.55} ${-hh * 0.15} M ${-w * 0.1} ${-hh * 0.6} L ${-w * 0.05} ${hh * 0.55} M ${w * 0.25} ${-hh * 0.55} L ${w * 0.2} ${-hh * 0.05}`;
  if (type === 'premolar') return `M ${-w * 0.5} 0 Q 0 ${hh * 0.25} ${w * 0.5} 0`;
  if (type === 'canine') return `M 0 ${-hh * 0.45} L 0 ${hh * 0.35}`;
  return `M ${-w * 0.6} ${-hh * 0.35} Q 0 ${-hh * 0.55} ${w * 0.6} ${-hh * 0.35}`;
}

// places teeth along two horseshoe arches; widths decide spacing
function layout(child) {
  const Q = child ? { 1: [55, 54, 53, 52, 51], 2: [61, 62, 63, 64, 65], 3: [71, 72, 73, 74, 75], 4: [85, 84, 83, 82, 81] }
    : { 1: [18, 17, 16, 15, 14, 13, 12, 11], 2: [21, 22, 23, 24, 25, 26, 27, 28], 3: [31, 32, 33, 34, 35, 36, 37, 38], 4: [48, 47, 46, 45, 44, 43, 42, 41] };
  const out = [];
  const cx = 300, a = child ? 180 : 228, b = child ? 280 : 362, upY = child ? 338 : 404, loY = child ? 430 : 520;
  const place = (teeth, upper, leftSide) => {
    // left side lists back→front (18…11), right side front→back (21…28)
    const seq = teeth;
    const widths = seq.map((n) => SIZE[TYPE(n)][0] + 5);
    const total = widths.reduce((x, y) => x + y, 0);
    const span = child ? 92 : 96; // degrees from the midline to the back tooth (a little past horizontal)
    let acc = 0;
    seq.forEach((n, i) => {
      const mid = acc + widths[i] / 2; acc += widths[i];
      const frac = mid / total;
      const deg = leftSide ? 90 + span - frac * span : 90 - frac * span; // left: ~186→90, right: 90→~-6
      const t = deg * Math.PI / 180;
      const x = cx + a * Math.cos(t);
      const y = upper ? upY - b * Math.sin(t) : loY + b * Math.sin(t);
      const nx = Math.cos(t) / a, ny = (upper ? -1 : 1) * Math.sin(t) / b, L = Math.hypot(nx, ny);
      const ux = nx / L, uy = ny / L; // outward normal (cheek/lip side)
      const rot = Math.atan2(ux, -uy) * 180 / Math.PI;
      out.push({ n, x, y, ux, uy, rot, type: TYPE(n), upper, leftSide });
    });
  };
  place(Q[1], true, true); place(Q[2], true, false); place(Q[4], false, true); place(Q[3], false, false);
  return { teeth: out, h: child ? 740 : 930 };
}

// surface zones in the tooth's own coordinates; mesial side is the side facing the midline
function surfaceZones(t, W, H, surfaces, color) {
  const w = W / 2, hh = H / 2, g = s('g', {});
  const midDir = t.leftSide ? 1 : -1; // in local x: +x ≈ toward the midline for teeth on the left half
  const zone = (k) => {
    const o = { O: [-w * 0.35, -hh * 0.3, w * 0.7, hh * 0.6], I: [-w * 0.55, -hh * 0.2, w * 1.1, hh * 0.4],
      B: [-w * 0.6, -hh * 0.95, w * 1.2, hh * 0.4], L: [-w * 0.6, hh * 0.55, w * 1.2, hh * 0.4], P: [-w * 0.6, hh * 0.55, w * 1.2, hh * 0.4],
      M: midDir > 0 ? [w * 0.5, -hh * 0.6, w * 0.45, hh * 1.2] : [-w * 0.95, -hh * 0.6, w * 0.45, hh * 1.2],
      D: midDir > 0 ? [-w * 0.95, -hh * 0.6, w * 0.45, hh * 1.2] : [w * 0.5, -hh * 0.6, w * 0.45, hh * 1.2] }[k];
    return o ? s('rect', { x: o[0], y: o[1], width: o[2], height: o[3], rx: 4, fill: color, opacity: 0.9 }) : null;
  };
  (surfaces || []).forEach((k) => { const z = zone(k); if (z) g.append(z); });
  return g;
}

export async function chartTab(p, redraw) {
  let cur = await q(sb.from('clinicos_dental_chart_current').select('*').eq('patient_id', p.id));
  let map = Object.fromEntries(cur.map((c) => [c.tooth, c]));
  let child = false, brush = null, picked = new Set(), focus = null;
  const writable = can('dental_chart.write');
  const wrap = h('div', { class: 'odo' });
  const panel = h('div', { class: 'odo-panel card' });
  const svgBox = h('div', { class: 'odo-svg' });
  const bar = h('div', { class: 'odo-bar' });
  const saveBar = h('div', {});

  const reload = async () => { cur = await q(sb.from('clinicos_dental_chart_current').select('*').eq('patient_id', p.id)); map = Object.fromEntries(cur.map((c) => [c.tooth, c])); };

  const drawBar = () => {
    bar.replaceChildren(
      h('button', { class: 'btn sm' + (brush === null ? ' primary' : ''), title: 'اضغط على سن عشان تشوف تفاصيله', onclick: () => { brush = null; picked.clear(); drawAll(); } }, '👆 عرض'),
      ...(writable ? CONDITIONS.map(([k, l]) => h('button', { class: 'odo-chip' + (brush === k ? ' on' : ''), style: `--c:${COLORS[k]}`, onclick: () => { brush = brush === k ? null : k; picked.clear(); drawAll(); } },
        h('i', {}), l)) : []),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn sm', onclick: () => { child = !child; picked.clear(); focus = null; drawAll(); } }, child ? '🦷 أسنان دائمة' : '🧒 أسنان لبنية'));
  };

  const drawSvg = () => {
    const L = layout(child);
    const svg = s('svg', { viewBox: `0 0 600 ${L.h}`, class: 'odo-chart', role: 'img', 'aria-label': 'رسم الأسنان' });
    svg.append(s('text', { x: 300, y: 16, 'text-anchor': 'middle', class: 'odo-jaw' }, 'الفك العلوي'), s('text', { x: 300, y: L.h - 6, 'text-anchor': 'middle', class: 'odo-jaw' }, 'الفك السفلي'),
      s('text', { x: 24, y: L.h / 2 + 4, class: 'odo-side' }, 'يمين المريض'), s('text', { x: 576, y: L.h / 2 + 4, 'text-anchor': 'end', class: 'odo-side' }, 'شمال المريض'),
      s('line', { x1: 300, y1: 30, x2: 300, y2: L.h - 24, class: 'odo-mid' }));
    for (const t of L.teeth) {
      const c = map[t.n], cond = c?.condition, [W, H] = SIZE[t.type];
      const gone = GONE.has(cond), surfOnly = SURFACE_ONLY.has(cond) && c?.surfaces?.length;
      const fill = !cond || surfOnly ? '#ffffff' : COLORS[cond];
      const g = s('g', { class: 'odo-tooth' + (picked.has(t.n) ? ' picked' : '') + (focus === t.n ? ' focus' : ''), transform: `translate(${t.x.toFixed(1)} ${t.y.toFixed(1)})`, tabindex: 0, role: 'button',
        'aria-label': `سن ${t.n}: ${cond ? COND[cond] : 'مفيش تسجيل'}` });
      const body = s('g', { transform: `rotate(${t.rot.toFixed(1)})` },
        s('path', { d: toothShape(t.type, W, H), fill, class: 'odo-crown' + (gone ? ' gone' : '') }),
        surfOnly ? surfaceZones(t, W, H, c.surfaces, COLORS[cond]) : null,
        !gone ? s('path', { d: grooves(t.type, W, H), class: 'odo-groove' }) : null,
        cond === 'root_canal' ? s('circle', { r: 4, fill: '#fff', stroke: '#6b21a8', 'stroke-width': 2 }) : null,
        cond === 'implant' ? s('path', { d: `M -8 -6 L 8 -6 M -8 0 L 8 0 M -8 6 L 8 6`, stroke: '#fff', 'stroke-width': 2.2 }) : null,
        ['extraction_needed', 'extracted'].includes(cond) ? s('path', { d: `M ${-W / 3} ${-H / 3} L ${W / 3} ${H / 3} M ${W / 3} ${-H / 3} L ${-W / 3} ${H / 3}`, stroke: cond === 'extracted' ? '#94a3b8' : '#fff', 'stroke-width': 3, 'stroke-linecap': 'round' }) : null,
        cond === 'fractured' ? s('path', { d: `M ${-W / 3} ${-H / 2.5} L ${-2} ${-2} L ${4} ${3} L ${W / 4} ${H / 2.5}`, stroke: '#fff', 'stroke-width': 2.5, fill: 'none' }) : null,
        cond === 'mobile' ? s('path', { d: `M ${-W / 2 - 6} -5 l -4 5 l 4 5 M ${W / 2 + 6} -5 l 4 5 l -4 5`, stroke: '#a16207', 'stroke-width': 2, fill: 'none' }) : null);
      // number on the inner side of the arch
      const lx = -t.ux * (Math.max(W, H) / 2 + 13), ly = -t.uy * (Math.max(W, H) / 2 + 13);
      g.append(body, s('text', { x: lx.toFixed(1), y: (ly + 5).toFixed(1), 'text-anchor': 'middle', class: 'odo-num' }, String(t.n)));
      const pick = () => {
        if (brush) { picked.has(t.n) ? picked.delete(t.n) : picked.add(t.n); drawAll(); }
        else { focus = t.n; drawAll(); if (window.innerWidth < 900) panel.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
      };
      g.addEventListener('click', pick);
      g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
      svg.append(g);
    }
    svgBox.replaceChildren(svg);
  };

  const drawSave = () => {
    if (!brush) { saveBar.replaceChildren(); return; }
    const surf = h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' }, SURF.map(([k, l]) => h('label', { class: 'row', style: 'gap:3px;font-size:12px' }, h('input', { type: 'checkbox', value: k, style: 'width:auto' }), l)));
    const note = h('input', { placeholder: 'ملاحظة (اختياري)' });
    saveBar.replaceChildren(h('div', { class: 'alert', style: 'display:grid;gap:8px;margin:8px 0' },
      h('div', {}, h('b', {}, `🖌️ ${COND[brush]}: `), picked.size ? `${picked.size} سن متحدد (${[...picked].sort((x, y) => x - y).join('، ')})` : 'اضغط على الأسنان اللي عايز تسجّل عليها الحالة دي'),
      SURFACE_ONLY.has(brush) ? h('div', {}, h('div', { class: 'muted', style: 'font-size:12px' }, 'الأسطح (اختياري):'), surf) : null, note,
      h('div', { class: 'row', style: 'gap:6px' },
        h('button', { class: 'btn primary', disabled: !picked.size || null, onclick: async (e) => {
          e.target.disabled = true;
          const surfaces = [...surf.querySelectorAll('input:checked')].map((i) => i.value);
          try {
            for (const n of picked) await rpc('clinicos_record_tooth', { p_patient: p.id, p_tooth: n, p_condition: brush, p_surfaces: SURFACE_ONLY.has(brush) ? surfaces : [], p_notes: note.value.trim() || null });
            toast(`اتسجل «${COND[brush]}» على ${picked.size} سن`); picked.clear(); await reload(); await loadHistory(); drawAll();
          } catch (er) { toast(errText(er), true); e.target.disabled = false; }
        } }, '💾 حفظ'),
        h('button', { class: 'btn', onclick: () => { picked.clear(); drawAll(); } }, 'مسح الاختيار'))));
  };

  let hist = [];
  const loadHistory = async () => { hist = await q(sb.from('clinicos_dental_chart_entries').select('*').eq('patient_id', p.id).order('recorded_at', { ascending: false }).limit(300)); };

  const editTooth = (n) => {
    const c = map[n] || {};
    const surf = h('div', { class: 'row full', style: 'flex-wrap:wrap;gap:6px' }, SURF.map(([k, l]) => h('label', { class: 'row', style: 'gap:4px' }, h('input', { type: 'checkbox', value: k, checked: c.surfaces?.includes(k), style: 'width:auto' }), l)));
    const f = form([{ k: 'condition', t: 'الحالة', type: 'select', options: CONDITIONS, value: c.condition || 'caries', full: true }, { k: 'notes', t: 'ملاحظات', type: 'textarea', full: true }]);
    f.append(h('div', { class: 'full muted' }, 'الأسطح:'), surf);
    modal(`السن ${n} — ${NAME_POS(n)}`, f, [{ t: 'حفظ', cls: 'primary', fn: async (close) => {
      const v = formData(f);
      const surfaces = [...surf.querySelectorAll('input:checked')].map((i) => i.value);
      try { await rpc('clinicos_record_tooth', { p_patient: p.id, p_tooth: n, p_condition: v.condition, p_surfaces: surfaces, p_notes: v.notes || null }); close(); toast('تم التسجيل'); await reload(); await loadHistory(); drawAll(); }
      catch (e) { toast(errText(e), true); }
    } }]);
  };

  const drawPanel = () => {
    const counts = {};
    cur.forEach((c) => { counts[c.condition] = (counts[c.condition] || 0) + 1; });
    const summary = h('div', { class: 'odo-sum' }, Object.keys(counts).length
      ? Object.entries(counts).sort((x, y) => y[1] - x[1]).map(([k, v]) => h('span', { class: 'odo-chip static', style: `--c:${COLORS[k]}` }, h('i', {}), `${COND[k]} ${v}`))
      : h('span', { class: 'muted' }, 'لسه مفيش تسجيل على أي سن'));
    if (!focus) {
      panel.replaceChildren(h('h3', { style: 'margin-top:0' }, '🦷 ملخص الأسنان'), summary,
        h('p', { class: 'muted', style: 'font-size:13px' }, writable ? 'اضغط على أي سن عشان تشوف تفاصيله وسجله، أو اختار حالة من فوق وعلّم على أكتر من سن مرة واحدة.' : 'اضغط على أي سن عشان تشوف تفاصيله وسجله.'),
        h('h3', {}, 'آخر التعديلات'), histList(hist.slice(0, 8), true));
      return;
    }
    const c = map[focus];
    panel.replaceChildren(
      h('div', { class: 'row' }, h('h3', { style: 'margin:0' }, `السن ${focus}`), h('span', { class: 'spacer' }), h('button', { class: 'btn sm', onclick: () => { focus = null; drawAll(); } }, '✕')),
      h('div', { class: 'muted', style: 'margin:2px 0 10px' }, NAME_POS(focus)),
      c ? h('div', { class: 'odo-state', style: `--c:${COLORS[c.condition]}` }, h('b', {}, COND[c.condition]),
        c.surfaces?.length ? h('div', {}, 'الأسطح: ' + c.surfaces.join(' ')) : null, c.notes ? h('div', {}, c.notes) : null,
        h('div', { class: 'muted', style: 'font-size:12px' }, 'آخر تسجيل: ' + dt(c.recorded_at))) : h('div', { class: 'muted' }, 'مفيش تسجيل على السن ده لسه'),
      writable ? h('button', { class: 'btn primary', style: 'margin-top:10px', onclick: () => editTooth(focus) }, '✏️ سجّل حالة') : null,
      h('h3', {}, 'سجل السن'), histList(hist.filter((x) => x.tooth === focus), false));
  };
  const histList = (rows, withTooth) => rows.length ? h('div', { class: 'odo-hist' }, rows.map((r) => h('div', {},
    h('span', { class: 'odo-dot', style: `background:${COLORS[r.condition]}` }), withTooth ? h('b', {}, r.tooth + ' ') : null, COND[r.condition] || r.condition,
    r.surfaces?.length ? ' (' + r.surfaces.join('') + ')' : '', r.notes ? ' — ' + r.notes : '', h('div', { class: 'muted', style: 'font-size:11px' }, dt(r.recorded_at)))))
    : h('div', { class: 'muted' }, 'مفيش');

  const drawAll = () => { drawBar(); drawSvg(); drawSave(); drawPanel(); };
  await loadHistory();
  drawAll();
  wrap.append(bar, saveBar, h('div', { class: 'odo-grid' }, svgBox, panel));
  return wrap;
}
