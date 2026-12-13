/* Cost library taken from the clinic's "Fixed and Variable Cost for Dental Clinic" sheet.
   Each material: pack price ÷ number of patients/uses per pack = cost per use.
   Each template: materials × uses + waste + chair time (× fixed cost per hour) + lab. */

// [key, name, category, pack price, uses per pack, unit]
export const MATERIALS = [
  ['dgl', 'قفازات كشف', 'مستلزمات كل زيارة', 5, 20, 'علبة'],
  ['lgl', 'قفازات لاتكس', 'مستلزمات كل زيارة', 110, 25, 'علبة'],
  ['nap', 'فوط المريض', 'مستلزمات كل زيارة', 35, 100, 'عبوة'],
  ['wrp', 'أكياس تغليف التعقيم', 'مستلزمات كل زيارة', 130, 100, 'عبوة'],
  ['sst', 'سن سرنجة الهواء والماء', 'مستلزمات كل زيارة', 150, 180, 'عبوة'],
  ['suc', 'شفاط اللعاب', 'مستلزمات كل زيارة', 40, 90, 'عبوة'],
  ['dis', 'مطهر الأسطح', 'مستلزمات كل زيارة', 700, 400, 'جركن'],
  ['fsh', 'واقي الوجه', 'مستلزمات كل زيارة', 125, 100, 'عبوة'],
  ['srl', 'رول التعقيم', 'مستلزمات كل زيارة', 150, 60, 'رول'],
  ['msk', 'ماسك الوجه', 'مستلزمات كل زيارة', 150, 30, 'علبة'],
  ['sbx', 'صندوق أمان الإبر', 'مستلزمات كل زيارة', 25, 100, 'صندوق'],
  ['ohs', 'غطاء الرأس والحذاء', 'مستلزمات كل زيارة', 35, 35, 'عبوة'],
  ['cup', 'أكواب المريض', 'مستلزمات كل زيارة', 10, 50, 'عبوة'],
  ['la', 'كارتريدج بنج', 'تخدير', 310, 50, 'علبة'],
  ['ndl', 'إبر بنج', 'تخدير', 75, 100, 'علبة'],
  ['top', 'بنج موضعي (جل)', 'تخدير', 70, 70, 'عبوة'],
  ['etch', 'أسيد إتش', 'حشو', 70, 20, 'سرنجة'],
  ['cot', 'قطن', 'عام', 60, 100, 'باكو ½ كيلو'],
  ['chx', 'كلورهيكسيدين', 'عام', 25, 80, 'زجاجة'],
  ['mb', 'ماتريكس باند', 'حشو', 6, 20, 'عبوة'],
  ['tvm', 'ماتريكس توفلماير', 'حشو', 5, 1, 'قطعة'],
  ['bond', 'بوند يونيفرسال', 'حشو', 1150, 150, 'زجاجة 5 مل'],
  ['wdg', 'وتدات (Wedges)', 'حشو', 150, 100, 'عبوة'],
  ['bfl', 'بلك فيل فلو', 'حشو', 250, 12, 'سرنجة'],
  ['ffe', 'كومبوزيت فلو للعصب', 'حشو', 120, 10, 'سرنجة'],
  ['ring', 'رينج سكشنال', 'حشو', 1600, 1000, 'طقم'],
  ['cmp', 'كومبوزيت', 'حشو', 400, 16, 'سرنجة'],
  ['cbu', 'كومبوزيت بناء (Build-up)', 'حشو', 160, 12, 'سرنجة'],
  ['mtp', 'MTA للبتر', 'عصب', 100, 3, 'عبوة'],
  ['rcp', 'رابر كب', 'تلميع', 50, 10, 'عبوة'],
  ['pbr', 'فرش تلميع', 'تلميع', 250, 100, 'عبوة'],
  ['art', 'ورق عض (Articulating)', 'عام', 10, 15, 'عبوة'],
  ['rd', 'رابر دام', 'عام', 10, 1, 'شيت'],
  ['fst', 'شرائط تشطيب', 'تلميع', 80, 100, 'عبوة'],
  ['ppst', 'معجون تلميع', 'تلميع', 70, 50, 'عبوة'],
  ['tmp', 'حشو مؤقت', 'حشو', 75, 60, 'عبوة'],
  ['bur', 'سنون (Burs)', 'أدوات', 25, 5, 'سنة'],
  ['ez', 'سنة Endo Z', 'عصب', 40, 20, 'سنة'],
  ['amg', 'كبسولات أملجم', 'حشو', 1000, 50, 'علبة'],
  ['gic', 'جلاس أيونومر', 'حشو', 450, 50, 'عبوة'],
  ['iono', 'أيونوسيل', 'حشو', 650, 50, 'عبوة'],
  ['irr', 'هيبوكلوريت للغسيل', 'عصب', 10, 20, 'زجاجة'],
  ['rc', 'خيط إبعاد اللثة', 'تركيبات', 200, 20, 'بكرة'],
  ['obg', 'سن مسدس الحشو الحراري', 'عصب', 300, 30, 'عبوة'],
  ['obp', 'سن قلم الحشو الحراري', 'عصب', 375, 100, 'عبوة'],
  ['man', 'فايلات يدوي', 'عصب', 90, 5, 'علبة'],
  ['sea', 'سيلر', 'عصب', 300, 50, 'سرنجة'],
  ['edtg', 'EDTA جل', 'عصب', 80, 300, 'سرنجة'],
  ['gp4', 'جوتا بركا تيبر 4', 'عصب', 70, 15, 'علبة'],
  ['gp2', 'جوتا بركا تيبر 2', 'عصب', 40, 10, 'علبة'],
  ['icm', 'حشو دوائي داخل القناة', 'عصب', 190, 25, 'سرنجة'],
  ['edts', 'EDTA سائل', 'عصب', 70, 100, 'زجاجة'],
  ['rmgi', 'كبسولة RMGI', 'حشو', 55, 1, 'كبسولة'],
  ['cind', 'كاشف التسوس', 'حشو', 80, 100, 'سرنجة'],
  ['mta', 'MTA', 'عصب', 250, 5, 'كبسولة'],
  ['fdk', 'أقراص تشطيب', 'تلميع', 180, 20, 'طقم'],
  ['act', 'سن تنشيط الغسيل', 'عصب', 150, 25, 'عبوة'],
  ['pp', 'أقماع ورقية (Paper points)', 'عصب', 40, 10, 'علبة'],
  ['tcr', 'خامة طربوش مؤقت', 'تركيبات', 650, 50, 'كارتريدج'],
  ['tray', 'طبعة (Tray)', 'تركيبات', 5, 1, 'قطعة'],
  ['wax', 'شمع', 'تركيبات', 50, 100, 'عبوة'],
  ['imp', 'خامة طبعة', 'تركيبات', 650, 15, 'عبوة'],
  ['mix', 'سنون خلط', 'تركيبات', 120, 90, 'عبوة'],
  ['stn', 'جبس صلب', 'تركيبات', 75, 20, 'عبوة'],
  ['rcem', 'كبسولة سمنت رزن', 'تركيبات', 50, 1, 'كبسولة'],
  ['fpost', 'فايبر بوست', 'تركيبات', 125, 8, 'علبة'],
  ['bbr', 'فرش بوند', 'حشو', 25, 50, 'عبوة'],
  ['gbr', 'فرشة ذهبية للتلميع', 'تلميع', 100, 50, 'عبوة'],
  ['ust', 'سن الألتراسونيك', 'تنظيف', 150, 100, 'قطعة'],
  ['pjp', 'بودرة بروفي جت', 'تنظيف', 100, 10, 'زجاجة'],
  ['rot', 'فايلات روتاري', 'عصب', 225, 4, 'طقم'],
  ['xr', 'أفلام أشعة + أحماض', 'أشعة', 400, 85, 'علبة 100'],
];

const DISP = ['dgl', 'lgl', 'nap', 'wrp', 'sst', 'suc', 'dis', 'fsh', 'srl', 'msk', 'sbx', 'ohs', 'cup'];
const LA = ['la', 'ndl', 'top'];
const COTTON = [['cot', 1], ['srl', 1 / 3]]; // cotton packet for one patient (sheet: cotton + ⅓ sterilization roll)
const FINAL = [['etch', 1], ['chx', 1], ['mb', 0.5], ['tvm', 0.5], ['bbr', 1], ['bond', 1], ['ffe', 1], ['cbu', 1], ['rcp', 1], ['art', 1], ...COTTON];
const disp = (n) => DISP.map((k) => [k, n]);
const la = (n) => LA.map((k) => [k, n]);

// minutes = chair time used for the fixed-cost share; lab = lab cost per case
export const TEMPLATES = [
  { key: 'zr', name: 'طربوش زركون', kw: ['زركون', 'زيركون', 'zircon', 'zr'], minutes: 120, waste: 15, lab: 600,
    lines: [...disp(3), ...la(2), ['bur', 1], ['rc', 1], ['imp', 1], ['mix', 1], ['tcr', 1], ['art', 1], ['gic', 1]] },
  { key: 'emax', name: 'طربوش إيماكس', kw: ['ايماكس', 'إيماكس', 'emax', 'e-max', 'e.max'], minutes: 120, waste: 15, lab: 1200,
    lines: [...disp(3), ...la(2), ['bur', 1], ['rc', 1], ['imp', 1], ['mix', 1], ['tcr', 1], ['art', 1], ['gic', 1]] },
  { key: 'pfm', name: 'طربوش PFM (معدن وبورسلين)', kw: ['pfm', 'بورسلين', 'معدن', 'طربوش', 'تاج', 'كراون', 'crown', 'كوبري', 'bridge'], minutes: 120, waste: 15, lab: 150,
    lines: [...disp(3), ...la(2), ['bur', 1], ['rc', 1], ['imp', 1], ['mix', 1], ['tcr', 1], ['art', 1], ['gic', 1]] },
  { key: 'post', name: 'وتد وقلب (فايبر بوست)', kw: ['وتد', 'بوست', 'post', 'core'], minutes: 30, waste: 5, lab: 0,
    lines: [['fpost', 1], ['rcem', 1]] },
  { key: 'pulpec', name: 'استئصال عصب لبني (Pulpectomy)', kw: ['استئصال', 'pulpectomy'], minutes: 60, waste: 5, lab: 0,
    lines: [...disp(1), ...la(1), ['bur', 1], ...COTTON, ['irr', 1], ['icm', 2], ['rd', 1], ['iono', 1], ...FINAL] },
  { key: 'pulpot', name: 'بتر عصب لبني (Pulpotomy)', kw: ['بتر', 'pulpotomy', 'لبني'], minutes: 60, waste: 5, lab: 0,
    lines: [...disp(1), ...la(1), ['bur', 1], ...COTTON, ['irr', 1], ['mtp', 1], ['rd', 1], ['iono', 1], ...FINAL] },
  { key: 'endo', name: 'حشو عصب (شامل الترميم النهائي)', kw: ['عصب', 'endo', 'root', 'rct', 'قناة'], minutes: 180, waste: 5, lab: 0,
    lines: [...disp(3), ...la(3), ['bur', 3], ['ez', 1], ['irr', 1], ['edts', 1], ['edtg', 1], ['chx', 1], ...COTTON, ['tmp', 2], ['act', 1], ['rot', 1], ['man', 1],
      ['xr', 3], ['sea', 1], ['pp', 1], ['ust', 1], ['icm', 1], ['obg', 1], ['obp', 1], ['gp4', 1], ['gp2', 1], ...FINAL] },
  { key: 'final', name: 'ترميم نهائي بعد العصب', kw: ['ترميم', 'restoration'], minutes: 30, waste: 0, lab: 0, lines: FINAL },
  { key: 'amal', name: 'حشو أملجم', kw: ['أملجم', 'املجم', 'amalgam', 'فضة'], minutes: 60, waste: 10, lab: 0,
    lines: [...disp(2), ...la(1), ['rd', 1], ['bur', 1], ['mb', 1], ['tvm', 1], ['art', 1], ['amg', 1.5], ['gic', 1], ['wdg', 1], ...COTTON, ['tmp', 1], ['xr', 1]] },
  { key: 'comp', name: 'حشو كومبوزيت (تجميلي)', kw: ['كومبوزيت', 'composite', 'تجميلي', 'ضوئي', 'حشو'], minutes: 75, waste: 10, lab: 0,
    lines: [...disp(1.25), ...la(1.25), ['bur', 1], ['etch', 1], ['chx', 1], ['mb', 1], ['wdg', 1], ['tvm', 1], ['bbr', 1], ['bond', 1], ['bfl', 1], ['cmp', 1],
      ['rcp', 1], ['gbr', 1], ['pbr', 1], ['art', 1], ...COTTON, ['rd', 1], ['fdk', 1], ['ppst', 1], ['tmp', 1], ['xr', 1], ['ring', 1]] },
  { key: 'ext', name: 'خلع', kw: ['خلع', 'extraction'], minutes: 30, waste: 5, lab: 0, lines: [...disp(1), ['xr', 1], ...la(1), ...COTTON] },
  { key: 'scal', name: 'تنظيف جير وتلميع', kw: ['جير', 'تنظيف', 'scaling', 'تلميع', 'polish'], minutes: 60, waste: 5, lab: 0,
    lines: [...disp(1), ['pbr', 1], ['ppst', 1], ...COTTON, ['ust', 1], ['pjp', 1]] },
  { key: 'diag', name: 'كشف / استشارة', kw: ['كشف', 'استشارة', 'فحص', 'consult', 'exam'], minutes: 30, waste: 5, lab: 0, lines: disp(1) },
];

const norm = (s) => String(s || '').toLowerCase().replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي');
/** the closest sheet template for a service name (or null) */
export function suggestTemplate(serviceName) {
  const n = norm(serviceName);
  return TEMPLATES.find((t) => t.kw.some((k) => n.includes(norm(k)))) || null;
}
export const templateByKey = (k) => TEMPLATES.find((t) => t.key === k);
/** cost of one template with the sheet prices (materials only, before waste/lab/time) */
export function sheetMaterialCost(t) {
  const m = Object.fromEntries(MATERIALS.map((x) => [x[0], x[3] / x[4]]));
  return t.lines.reduce((s, [k, q]) => s + (m[k] || 0) * q, 0);
}
export const libraryPayload = () => MATERIALS.map(([key, name, category, price, uses, unit]) => ({ key, name, category, price: String(price), uses: String(uses), unit }));
