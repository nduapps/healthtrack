/* =========================================================
   Health Track — Phase 1
   By Ndu Apps. All data is stored only on this device (IndexedDB).
   SI units throughout. British English.
   ========================================================= */
'use strict';

const APP_VERSION = '3.0.0';
const DISCLAIMER = 'Health Track helps you record and follow your results. It does not diagnose. Discuss your results with a doctor.';

/* ---------------------------------------------------------
   1. Storage (IndexedDB, with in-memory fallback)
   --------------------------------------------------------- */
const DB_NAME = 'healthtrack';
const DB_VER = 1;
let db = null;
const memStore = { meta: {}, visits: {} }; // used only if IndexedDB is unavailable

function openDB() {
  return new Promise((resolve) => {
    if (!('indexedDB' in window)) { resolve(null); return; }
    let req;
    try { req = indexedDB.open(DB_NAME, DB_VER); } catch (e) { resolve(null); return; }
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'k' });
      if (!d.objectStoreNames.contains('visits')) d.createObjectStore('visits', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}
function tx(store, mode, fn) {
  return new Promise((resolve, reject) => {
    if (!db) { resolve(fn(null)); return; }
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    const r = fn(s);
    if (r && 'onsuccess' in r) r.onsuccess = () => { result = r.result; };
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
const store = {
  get: (st, key) => db ? tx(st, 'readonly', s => s.get(key)) : Promise.resolve(memStore[st][key]),
  put: (st, obj) => db ? tx(st, 'readwrite', s => s.put(obj)) : Promise.resolve(memStore[st][obj.k || obj.id] = obj),
  all: (st) => db ? tx(st, 'readonly', s => s.getAll()) : Promise.resolve(Object.values(memStore[st])),
  del: (st, key) => db ? tx(st, 'readwrite', s => s.delete(key)) : Promise.resolve(delete memStore[st][key]),
  clear: (st) => db ? tx(st, 'readwrite', s => s.clear()) : Promise.resolve(memStore[st] = {})
};

/* ---------------------------------------------------------
   2. State and small helpers
   --------------------------------------------------------- */
const state = { profile: null, visits: [] };
const EPS = 1e-9;

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function todayISO() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function fmtDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}
function fmtDateLong(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d} ${months[m - 1]} ${y}`;
}
function ageAt(dob, onDate) {
  if (!dob) return null;
  const [by, bm, bd] = dob.split('-').map(Number);
  const [y, m, d] = (onDate || todayISO()).split('-').map(Number);
  let a = y - by;
  if (m < bm || (m === bm && d < bd)) a--;
  return a >= 0 && a < 130 ? a : null;
}
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function num(v) {
  if (v === '' || v == null) return null;
  const n = parseFloat(String(v).replace(',', '.'));
  return isFinite(n) ? n : null;
}
function round(x, dp) { const f = Math.pow(10, dp); return Math.round(x * f) / f; }
function isBlank(v) { return v == null || v === '' || (Array.isArray(v) && v.length === 0); }

/* ---------------------------------------------------------
   3. Status words and chips (colour + word, never colour alone)
   --------------------------------------------------------- */
const STATUS_WORD = { g: 'Normal', a: 'Borderline', r: 'Abnormal', n: 'No result', i: 'Recorded' };
const STATUS_RANK = { r: 3, a: 2, g: 1, i: 0, n: 0 };
function chip(s, word) { return `<span class="chip ${s || 'n'}">${esc(word || STATUS_WORD[s || 'n'])}</span>`; }
function worst(list) {
  let w = null;
  list.forEach(s => { if (s && s !== 'i' && s !== 'n' && (!w || STATUS_RANK[s] > STATUS_RANK[w])) w = s; });
  return w;
}

/* ---------------------------------------------------------
   4. Colour bands (lower limit included, upper limit excluded)
   --------------------------------------------------------- */
function cuts(list) { return list.map(([lo, hi, s]) => ({ lo, hi, s })); }
function statusFromBands(v, bands) {
  if (v == null) return null;
  for (const b of bands) {
    if ((b.lo == null || v >= b.lo) && (b.hi == null || v < b.hi)) return b.s;
  }
  return null;
}
// Bands built from a laboratory reference range
function rangeBands(lo, hi, mode, margin) {
  const m = margin || 0.1;
  const out = [];
  if (mode === 'liver') { // enzymes and bilirubin: amber up to 2 x upper limit, red above
    if (lo > 0) out.push({ lo: null, hi: lo, s: 'a' });
    out.push({ lo: lo > 0 ? lo : null, hi: hi + EPS, s: 'g' });
    out.push({ lo: hi + EPS, hi: 2 * hi + EPS, s: 'a' });
    out.push({ lo: 2 * hi + EPS, hi: null, s: 'r' });
    return out;
  }
  if (mode === 'protein') { // albumin, total protein: low is the concern
    out.push({ lo: null, hi: lo * 0.9, s: 'r' });
    out.push({ lo: lo * 0.9, hi: lo, s: 'a' });
    out.push({ lo: lo, hi: hi + EPS, s: 'g' });
    out.push({ lo: hi + EPS, hi: null, s: 'a' });
    return out;
  }
  // generic: small step outside the range = amber, beyond the margin = red
  out.push({ lo: null, hi: lo * (1 - m), s: 'r' });
  out.push({ lo: lo * (1 - m), hi: lo, s: 'a' });
  out.push({ lo: lo, hi: hi + EPS, s: 'g' });
  out.push({ lo: hi + EPS, hi: hi * (1 + m) + EPS, s: 'a' });
  out.push({ lo: hi * (1 + m) + EPS, hi: null, s: 'r' });
  return out;
}
function highRisk(ctx) { return !!(ctx.cond && (ctx.cond.diabetes || ctx.cond.heart)); }
function psaLimit(age) {
  if (age == null) return 4.0;
  if (age < 50) return lim('psa', 'u50');
  if (age < 60) return lim('psa', 'u60');
  if (age < 70) return lim('psa', 'u70');
  return lim('psa', 'o70');
}

/* ---------------------------------------------------------
   5. Option lists
   --------------------------------------------------------- */
const URINE_OPTS = ['Negative', 'Trace', '1+', '2+', '3+'];
const NIT_OPTS = ['Negative', 'Positive'];
const SG_OPTS = ['1.000', '1.005', '1.010', '1.015', '1.020', '1.025', '1.030'];
const PH_OPTS = ['5.0', '5.5', '6.0', '6.5', '7.0', '7.5', '8.0', '8.5', '9.0'];
const VA_OPTS = ['6/5', '6/6', '6/9', '6/12', '6/18', '6/24', '6/36', '6/60', 'Worse than 6/60'];
const RESULT_OPTS = ['Normal', 'Abnormal'];
const SCREEN_RES = ['Normal', 'Abnormal', 'Awaiting result'];
const CERV_TYPES = ['Pap smear', 'HPV test', 'VIA (visual inspection with acetic acid)'];
const MAMMO_TYPES = ['Mammogram', 'Breast ultrasound'];
const BOWEL_TYPES = ['Faecal occult blood test', 'Faecal immunochemical test (FIT)', 'Colonoscopy'];
const DEN_FIND = ['Caries (tooth decay)', 'Gum disease', 'Missing teeth', 'Other'];

const urineStatus = v => v === 'Negative' ? 'g' : 'a';
const resultStatus = v => v === 'Normal' ? 'g' : v === 'Abnormal' ? 'r' : v === 'Awaiting result' ? 'a' : null;
const vaStatus = v => { const i = VA_OPTS.indexOf(v); if (i < 0) return null; return i <= 1 ? 'g' : i <= 3 ? 'a' : 'r'; };

/* ---------------------------------------------------------
   6. Limits (defaults; editable in Settings > Limits)
   type up: green below a, amber a to r, red from r
   type down: green from a, amber r to a, red below r
   --------------------------------------------------------- */
const LIMIT_DEFS = [
  { key: 'bp_sys', label: 'Systolic BP', unit: 'mmHg', type: 'up', fields: [['a', 'Borderline from', 130], ['r', 'Abnormal from', 140]] },
  { key: 'bp_dia', label: 'Diastolic BP', unit: 'mmHg', type: 'up', fields: [['a', 'Borderline from', 85], ['r', 'Abnormal from', 90]] },
  { key: 'fpg', label: 'Fasting plasma glucose', unit: 'mmol/L', type: 'up', fields: [['a', 'Borderline from', 5.6], ['r', 'Abnormal from', 7.0]] },
  { key: 'rpg', label: 'Random plasma glucose', unit: 'mmol/L', type: 'up', fields: [['a', 'Borderline from', 7.8], ['r', 'Abnormal from', 11.1]] },
  { key: 'hba1c', label: 'HbA1c', unit: 'mmol/mol', type: 'up', fields: [['a', 'Borderline from', 39], ['r', 'Abnormal from', 48]] },
  { key: 'tc', label: 'Total cholesterol', unit: 'mmol/L', type: 'up', fields: [['a', 'Borderline from', 5.2], ['r', 'Abnormal from', 6.2]] },
  { key: 'ldl', label: 'LDL cholesterol (usual target)', unit: 'mmol/L', type: 'up', fields: [['a', 'Borderline from', 3.0], ['r', 'Abnormal above', 4.0]] },
  { key: 'ldl_hr', label: 'LDL cholesterol (diabetes or heart disease)', unit: 'mmol/L', type: 'up', fields: [['a', 'Borderline from', 1.8], ['r', 'Abnormal above', 2.5]] },
  { key: 'hdl', label: 'HDL cholesterol, lower limit', unit: 'mmol/L', type: 'hdl', fields: [['m', 'Men', 1.0], ['f', 'Women', 1.2]] },
  { key: 'tg', label: 'Triglycerides', unit: 'mmol/L', type: 'up', fields: [['a', 'Borderline from', 1.7], ['r', 'Abnormal from', 2.3]] },
  { key: 'nonhdl', label: 'Non-HDL cholesterol (usual target)', unit: 'mmol/L', type: 'up', fields: [['a', 'Borderline from', 4.0], ['r', 'Abnormal from', 5.0]] },
  { key: 'nonhdl_hr', label: 'Non-HDL cholesterol (diabetes or heart disease)', unit: 'mmol/L', type: 'up', fields: [['a', 'Borderline from', 2.6], ['r', 'Abnormal from', 3.4]] },
  { key: 'egfr', label: 'eGFR', unit: 'mL/min/1.73m²', type: 'down', fields: [['a', 'Borderline below', 60], ['r', 'Abnormal below', 45]] },
  { key: 'acr', label: 'Urine ACR', unit: 'mg/mmol', type: 'up', fields: [['a', 'Borderline from', 3], ['r', 'Abnormal above', 30]] },
  { key: 'bmi', label: 'BMI', unit: 'kg/m²', type: 'bmi', fields: [['lo', 'Underweight below', 18.5], ['a', 'Overweight from', 25], ['r', 'Obesity from', 30]] },
  { key: 'whtr', label: 'Waist-to-height ratio', unit: '', type: 'up', fields: [['a', 'Borderline from', 0.5], ['r', 'Abnormal from', 0.6]] },
  { key: 'iop', label: 'Eye pressure', unit: 'mmHg', type: 'range', fields: [['lo', 'Low below', 10], ['hi', 'Abnormal above', 21]] },
  { key: 'psa', label: 'PSA upper limit by age', unit: 'µg/L', type: 'psa', fields: [['u50', 'Under 50', 2.5], ['u60', '50 to 59', 3.5], ['u70', '60 to 69', 4.5], ['o70', '70 and over', 6.5]] },
  { key: 'creat_m', label: 'Creatinine, men (default range)', unit: 'µmol/L', type: 'range', fields: [['lo', 'Lower', 62], ['hi', 'Upper', 106]] },
  { key: 'creat_f', label: 'Creatinine, women (default range)', unit: 'µmol/L', type: 'range', fields: [['lo', 'Lower', 44], ['hi', 'Upper', 80]] },
  { key: 'urea', label: 'Urea (default range)', unit: 'mmol/L', type: 'range', fields: [['lo', 'Lower', 2.5], ['hi', 'Upper', 7.8]] },
  { key: 'na', label: 'Sodium (default range)', unit: 'mmol/L', type: 'range', fields: [['lo', 'Lower', 135], ['hi', 'Upper', 145]] },
  { key: 'k', label: 'Potassium (default range)', unit: 'mmol/L', type: 'range', fields: [['lo', 'Lower', 3.5], ['hi', 'Upper', 5.1]] },
  { key: 'cl', label: 'Chloride (default range)', unit: 'mmol/L', type: 'range', fields: [['lo', 'Lower', 98], ['hi', 'Upper', 107]] },
  { key: 'alt', label: 'ALT (default range)', unit: 'U/L', type: 'range', fields: [['lo', 'Lower', 0], ['hi', 'Upper', 40]] },
  { key: 'ast', label: 'AST (default range)', unit: 'U/L', type: 'range', fields: [['lo', 'Lower', 0], ['hi', 'Upper', 40]] },
  { key: 'alp', label: 'ALP (default range)', unit: 'U/L', type: 'range', fields: [['lo', 'Lower', 30], ['hi', 'Upper', 130]] },
  { key: 'ggt', label: 'GGT (default range)', unit: 'U/L', type: 'range', fields: [['lo', 'Lower', 0], ['hi', 'Upper', 60]] },
  { key: 'tbil', label: 'Total bilirubin (default range)', unit: 'µmol/L', type: 'range', fields: [['lo', 'Lower', 3], ['hi', 'Upper', 21]] },
  { key: 'alb', label: 'Albumin (default range)', unit: 'g/L', type: 'range', fields: [['lo', 'Lower', 35], ['hi', 'Upper', 50]] },
  { key: 'tp', label: 'Total protein (default range)', unit: 'g/L', type: 'range', fields: [['lo', 'Lower', 60], ['hi', 'Upper', 80]] }
];
const DEFAULT_LIMITS = {};
LIMIT_DEFS.forEach(d => { DEFAULT_LIMITS[d.key] = {}; d.fields.forEach(([f, , v]) => { DEFAULT_LIMITS[d.key][f] = v; }); });
let limitOverrides = {}; // { key: { field: value } } saved in meta 'limits'
function lim(key, f) {
  const o = limitOverrides[key];
  if (o && o[f] != null && isFinite(o[f])) return o[f];
  return DEFAULT_LIMITS[key][f];
}
function rng(key) { return [lim(key, 'lo'), lim(key, 'hi')]; }
function upBands(key, incl) {
  const a = lim(key, 'a'), r = lim(key, 'r'), e = incl ? EPS : 0;
  return cuts([[null, a, 'g'], [a, r + e, 'a'], [r + e, null, 'r']]);
}
// Check that a set of limits makes sense; returns an error message or ''
function checkLimit(def, vals) {
  for (const [f, label] of def.fields) { if (vals[f] == null || !isFinite(vals[f])) return `${def.label}: enter a number for "${label}".`; }
  if (def.type === 'up' && !(vals.a < vals.r)) return `${def.label}: the borderline limit must be lower than the abnormal limit.`;
  if (def.type === 'down' && !(vals.a > vals.r)) return `${def.label}: "Borderline below" must be higher than "Abnormal below".`;
  if (def.type === 'bmi' && !(vals.lo < vals.a && vals.a < vals.r)) return 'BMI: limits must go up in order (underweight, overweight, obesity).';
  if (def.type === 'range' && !(vals.lo < vals.hi)) return `${def.label}: the lower limit must be below the upper limit.`;
  return '';
}

/* ---------------------------------------------------------
   7. Parameter definitions
   kind: num | sel | multi | text | derived | bp
   --------------------------------------------------------- */
const P = {};
function def(key, o) { P[key] = Object.assign({ key, dp: 1, kind: 'num' }, o); }

// 1. Blood pressure (stored as the average of the readings)
def('bp_sys', { label: 'Systolic BP', unit: 'mmHg', dp: 0, min: 60, max: 260, kind: 'bp', bands: () => upBands('bp_sys') });
def('bp_dia', { label: 'Diastolic BP', unit: 'mmHg', dp: 0, min: 30, max: 160, kind: 'bp', bands: () => upBands('bp_dia') });

// 2. Glucose
def('fpg', { label: 'Fasting plasma glucose', unit: 'mmol/L', min: 1, max: 40, bands: () => upBands('fpg') });
def('rpg', { label: 'Random plasma glucose', unit: 'mmol/L', min: 1, max: 50, bands: () => upBands('rpg') });
def('hba1c', { label: 'HbA1c', unit: 'mmol/mol', dp: 0, min: 15, max: 200,
  hint: 'If your report gives %, the app shows both. Enter the mmol/mol value.',
  bands: () => upBands('hba1c'), extra: v => `${round(v / 10.929 + 2.15, 1)}%` });

// 3. Lipids
def('tc', { label: 'Total cholesterol', unit: 'mmol/L', dp: 2, min: 1, max: 20, bands: () => upBands('tc') });
def('ldl', { label: 'LDL cholesterol', unit: 'mmol/L', dp: 2, min: 0.1, max: 15,
  bands: ctx => highRisk(ctx) ? upBands('ldl_hr', true) : upBands('ldl', true),
  note: ctx => highRisk(ctx) ? 'Tighter target used because diabetes or heart disease is ticked in your profile.' : '' });
def('hdl', { label: 'HDL cholesterol', unit: 'mmol/L', dp: 2, min: 0.1, max: 5,
  bands: ctx => { const c = ctx.sex === 'F' ? lim('hdl', 'f') : lim('hdl', 'm'); return cuts([[null, c, 'r'], [c, null, 'g']]); } });
def('tg', { label: 'Triglycerides', unit: 'mmol/L', dp: 2, min: 0.1, max: 50, bands: () => upBands('tg') });
def('nonhdl', { label: 'Non-HDL cholesterol', unit: 'mmol/L', dp: 2, kind: 'derived', calcNote: 'Worked out: total cholesterol minus HDL',
  bands: ctx => highRisk(ctx) ? upBands('nonhdl_hr') : upBands('nonhdl') });

// 4. Kidney
def('creat', { label: 'Creatinine', unit: 'µmol/L', dp: 0, min: 20, max: 2000, lab: true,
  defRange: ctx => ctx.sex === 'F' ? rng('creat_f') : rng('creat_m'),
  bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'generic', 0.1) });
def('egfr', { label: 'eGFR', unit: 'mL/min/1.73m²', dp: 0, kind: 'derived', calcNote: 'Worked out from creatinine, age and sex (CKD-EPI 2021)',
  bands: () => { const a = lim('egfr', 'a'), r = lim('egfr', 'r'); return cuts([[null, r, 'r'], [r, a, 'a'], [a, null, 'g']]); },
  extra: v => egfrStage(v) });
def('urea', { label: 'Urea', unit: 'mmol/L', min: 0.5, max: 80, lab: true, defRange: () => rng('urea'), bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'generic', 0.25) });
def('na', { label: 'Sodium', unit: 'mmol/L', dp: 0, min: 100, max: 180, lab: true, defRange: () => rng('na'), bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'generic', 0.05) });
def('k', { label: 'Potassium', unit: 'mmol/L', min: 1.5, max: 9, lab: true, defRange: () => rng('k'), bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'generic', 0.1) });
def('cl', { label: 'Chloride', unit: 'mmol/L', dp: 0, min: 70, max: 140, lab: true, defRange: () => rng('cl'), bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'generic', 0.05) });
def('acr', { label: 'Urine ACR', unit: 'mg/mmol', min: 0, max: 500, hint: 'Albumin-to-creatinine ratio',
  bands: () => upBands('acr', true), extra: v => v < 3 ? 'A1' : v <= 30 ? 'A2' : 'A3' });
def('kdigo', { label: 'KDIGO kidney risk', kind: 'derived', calcNote: 'From eGFR and urine ACR' });
def('u_pro', { label: 'Urine protein', kind: 'sel', options: URINE_OPTS, status: urineStatus });
def('u_glu', { label: 'Urine glucose', kind: 'sel', options: URINE_OPTS, status: urineStatus });
def('u_bld', { label: 'Urine blood', kind: 'sel', options: URINE_OPTS, status: urineStatus });
def('u_leu', { label: 'Urine leucocytes', kind: 'sel', options: URINE_OPTS, status: urineStatus });
def('u_nit', { label: 'Urine nitrites', kind: 'sel', options: NIT_OPTS, status: urineStatus });
def('u_ket', { label: 'Urine ketones', kind: 'sel', options: URINE_OPTS, status: urineStatus });
def('u_sg', { label: 'Specific gravity', kind: 'sel', options: SG_OPTS, status: () => 'i' });
def('u_ph', { label: 'Urine pH', kind: 'sel', options: PH_OPTS, status: () => 'i' });

// 5. Body measurements
def('weight', { label: 'Weight', unit: 'kg', min: 2, max: 300, status: () => 'i' });
def('height', { label: 'Height', unit: 'cm', dp: 0, min: 50, max: 250, status: () => 'i', hint: 'Filled in from your profile. Change it if needed.' });
def('waist', { label: 'Waist circumference', unit: 'cm', dp: 0, min: 30, max: 250, status: () => 'i', hint: 'Measured midway between the lowest rib and the top of the hip bone' });
def('bmi', { label: 'BMI', unit: 'kg/m²', kind: 'derived', calcNote: 'Worked out from weight and height',
  bands: () => { const lo = lim('bmi', 'lo'), a = lim('bmi', 'a'), r = lim('bmi', 'r'); return cuts([[null, lo, 'a'], [lo, a, 'g'], [a, r, 'a'], [r, null, 'r']]); },
  extra: v => v < lim('bmi', 'lo') ? 'Underweight' : v < lim('bmi', 'a') ? 'Healthy weight' : v < lim('bmi', 'r') ? 'Overweight' : 'Obesity' });
def('whtr', { label: 'Waist-to-height ratio', unit: '', dp: 2, kind: 'derived', calcNote: 'Worked out from waist and height', bands: () => upBands('whtr') });

// 6. Liver
['alt', 'ast', 'alp', 'ggt'].forEach(k => def(k, { label: k.toUpperCase(), unit: 'U/L', dp: 0, min: 0, max: 5000, lab: true, defRange: () => rng(k), bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'liver') }));
def('tbil', { label: 'Total bilirubin', unit: 'µmol/L', dp: 0, min: 0, max: 800, lab: true, defRange: () => rng('tbil'), bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'liver') });
def('alb', { label: 'Albumin', unit: 'g/L', dp: 0, min: 5, max: 70, lab: true, defRange: () => rng('alb'), bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'protein') });
def('tp', { label: 'Total protein', unit: 'g/L', dp: 0, min: 20, max: 120, lab: true, defRange: () => rng('tp'), bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'protein') });

// 7. Eye
const iopBands = () => { const lo = lim('iop', 'lo'), hi = lim('iop', 'hi'); return cuts([[null, lo, 'a'], [lo, hi + EPS, 'g'], [hi + EPS, null, 'r']]); };
def('va_r', { label: 'Visual acuity, right eye', kind: 'sel', options: VA_OPTS, status: vaStatus });
def('va_l', { label: 'Visual acuity, left eye', kind: 'sel', options: VA_OPTS, status: vaStatus });
def('iop_r', { label: 'Eye pressure, right', unit: 'mmHg', dp: 0, min: 2, max: 70, bands: iopBands });
def('iop_l', { label: 'Eye pressure, left', unit: 'mmHg', dp: 0, min: 2, max: 70, bands: iopBands });
def('eye_res', { label: 'Overall eye result', kind: 'sel', options: RESULT_OPTS, status: resultStatus });
def('eye_find', { label: 'Eye findings (fundus, other)', kind: 'text' });

// 8. Cancer screening
def('cerv', { label: 'Cervical screening', kind: 'sel', options: SCREEN_RES, status: resultStatus,
  typeKey: 'cerv_type', types: CERV_TYPES, applies: ctx => ctx.sex !== 'M' && (ctx.age == null || (ctx.age >= 25 && ctx.age <= 65)),
  hint: 'Women 25 to 65. Usually every 3 years after a normal Pap smear or VIA, or every 5 years after a negative HPV test.' });
def('cbe', { label: 'Clinical breast examination', kind: 'sel', options: SCREEN_RES, status: resultStatus,
  applies: ctx => ctx.sex !== 'M' && (ctx.age == null || ctx.age >= 25), hint: 'Women, yearly from 25.' });
def('mammo', { label: 'Breast imaging', kind: 'sel', options: SCREEN_RES, status: resultStatus,
  typeKey: 'mammo_type', types: MAMMO_TYPES, applies: ctx => ctx.sex !== 'M', hint: 'Mammogram every 2 years from 40.' });
def('psa', { label: 'PSA', unit: 'µg/L', dp: 2, min: 0, max: 1000,
  applies: ctx => ctx.sex !== 'F', hint: 'Men, yearly from 45. The limit used depends on age.',
  bands: ctx => { const L = psaLimit(ctx.age); return cuts([[null, L + EPS, 'g'], [L + EPS, null, 'r']]); },
  note: ctx => `Upper limit for age ${ctx.age == null ? '(age not set)' : ctx.age}: ${psaLimit(ctx.age)} µg/L` });
def('bowel', { label: 'Bowel cancer screening', kind: 'sel', options: SCREEN_RES, status: resultStatus,
  typeKey: 'bowel_type', types: BOWEL_TYPES, applies: () => true, hint: 'Optional. Everyone from 45. Stool test yearly, or colonoscopy every 10 years.' });

// 9. Dental
def('den_res', { label: 'Overall dental result', kind: 'sel', options: RESULT_OPTS, status: resultStatus });
def('den_find', { label: 'Dental findings', kind: 'multi', options: DEN_FIND, status: () => 'i' });
def('den_note', { label: 'Dental notes', kind: 'text' });

/* Custom tests ("My tests"), saved in meta 'custom' */
let customTests = []; // [{id, label, unit, lo, hi, margin, dp}]
function customBands(t) {
  const m = (t.margin == null ? 10 : t.margin) / 100;
  const lo = t.lo, hi = t.hi;
  if (lo == null && hi == null) return null;
  const out = [];
  if (lo != null) {
    if (m > 0) { out.push({ lo: null, hi: lo * (1 - m), s: 'r' }); out.push({ lo: lo * (1 - m), hi: lo, s: 'a' }); }
    else out.push({ lo: null, hi: lo, s: 'r' });
  }
  out.push({ lo: lo != null ? lo : null, hi: hi != null ? hi + EPS : null, s: 'g' });
  if (hi != null) {
    if (m > 0) { out.push({ lo: hi + EPS, hi: hi * (1 + m) + EPS, s: 'a' }); out.push({ lo: hi * (1 + m) + EPS, hi: null, s: 'r' }); }
    else out.push({ lo: hi + EPS, hi: null, s: 'r' });
  }
  return out;
}
function registerCustom() {
  Object.keys(P).forEach(k => { if (P[k].custom) delete P[k]; });
  const gi = GROUPS.findIndex(g => g.id === 'my');
  if (gi >= 0) GROUPS.splice(gi, 1);
  customTests.forEach(t => {
    const b = customBands(t);
    const o = { label: t.label, unit: t.unit || '', dp: t.dp == null ? 1 : t.dp, min: -1e9, max: 1e9, custom: true };
    if (b) o.bands = () => customBands(t); else o.status = () => 'i';
    def(t.id, o);
  });
  if (customTests.length) GROUPS.push({ id: 'my', n: 10, title: 'My tests', params: customTests.map(t => t.id) });
}
const GROUPS = [
  { id: 'bp', n: 1, title: 'Blood pressure', params: ['bp_sys', 'bp_dia'] },
  { id: 'glu', n: 2, title: 'Blood glucose', params: ['fpg', 'rpg', 'hba1c'] },
  { id: 'lip', n: 3, title: 'Lipid profile', params: ['tc', 'ldl', 'hdl', 'tg', 'nonhdl'] },
  { id: 'kid', n: 4, title: 'Kidney function and urine', params: ['creat', 'egfr', 'urea', 'na', 'k', 'cl', 'acr', 'kdigo', 'u_pro', 'u_glu', 'u_bld', 'u_leu', 'u_nit', 'u_ket', 'u_sg', 'u_ph'] },
  { id: 'body', n: 5, title: 'Body measurements', params: ['weight', 'height', 'waist', 'bmi', 'whtr'] },
  { id: 'liv', n: 6, title: 'Liver function tests', params: ['alt', 'ast', 'alp', 'ggt', 'tbil', 'alb', 'tp'] },
  { id: 'eye', n: 7, title: 'Eye examination', params: ['va_r', 'va_l', 'iop_r', 'iop_l', 'eye_res', 'eye_find'] },
  { id: 'scr', n: 8, title: 'Cancer screening', params: ['cerv', 'cbe', 'mammo', 'psa', 'bowel'] },
  { id: 'den', n: 9, title: 'Dental examination', params: ['den_res', 'den_find', 'den_note'] }
];

/* ---------------------------------------------------------
   7. Calculations
   --------------------------------------------------------- */
// CKD-EPI 2021 creatinine equation (no race coefficient). Creatinine in µmol/L.
function calcEGFR(creatUmol, age, sex) {
  if (creatUmol == null || age == null || (sex !== 'M' && sex !== 'F')) return null;
  const scr = creatUmol / 88.4; // to mg/dL
  const female = sex === 'F';
  const kappa = female ? 0.7 : 0.9;
  const alpha = female ? -0.241 : -0.302;
  const r = scr / kappa;
  let e = 142 * Math.pow(Math.min(r, 1), alpha) * Math.pow(Math.max(r, 1), -1.2) * Math.pow(0.9938, age);
  if (female) e *= 1.012;
  return e;
}
function egfrStage(v) {
  if (v == null) return '';
  if (v >= 90) return 'G1';
  if (v >= 60) return 'G2';
  if (v >= 45) return 'G3a';
  if (v >= 30) return 'G3b';
  if (v >= 15) return 'G4';
  return 'G5';
}
const KDIGO_ROWS = ['G1', 'G2', 'G3a', 'G3b', 'G4', 'G5'];
const KDIGO_MAP = {
  G1: ['l', 'm', 'h'], G2: ['l', 'm', 'h'], G3a: ['m', 'h', 'vh'],
  G3b: ['h', 'vh', 'vh'], G4: ['vh', 'vh', 'vh'], G5: ['vh', 'vh', 'vh']
};
const KDIGO_WORD = { l: 'Low risk', m: 'Moderately increased risk', h: 'High risk', vh: 'Very high risk' };
const KDIGO_STATUS = { l: 'g', m: 'a', h: 'r', vh: 'r' };
function kdigoCell(egfr, acr) {
  if (egfr == null || acr == null) return null;
  const g = egfrStage(egfr);
  const ai = acr < 3 ? 0 : acr <= 30 ? 1 : 2;
  return { g, ai, risk: KDIGO_MAP[g][ai] };
}

function ctxFor(visit, key) {
  const pr = state.profile || {};
  const c = { sex: pr.sex || null, age: ageAt(pr.dob, visit ? visit.date : todayISO()), cond: pr.cond || {}, range: null };
  const p = P[key];
  if (p && p.lab) {
    const r = visit && visit.ranges && visit.ranges[key];
    c.range = (r && r[0] != null && r[1] != null) ? r : p.defRange(c);
    c.customRange = !!(r && r[0] != null && r[1] != null);
  }
  return c;
}

// All values of one visit, including worked-out ones
function visitValues(visit) {
  const v = Object.assign({}, visit.v || {});
  const pr = state.profile || {};
  const age = ageAt(pr.dob, visit.date);
  if (v.tc != null && v.hdl != null) v.nonhdl = round(v.tc - v.hdl, 2);
  if (v.creat != null) { const e = calcEGFR(v.creat, age, pr.sex); if (e != null) v.egfr = Math.round(e); }
  const h = v.height != null ? v.height : (pr.height || null);
  if (v.weight != null && h) v.bmi = round(v.weight / Math.pow(h / 100, 2), 1);
  if (v.waist != null && h) v.whtr = round(v.waist / h, 2);
  if (v.egfr != null && v.acr != null) v.kdigo = kdigoCell(v.egfr, v.acr);
  return v;
}

function statusOf(key, value, visit) {
  const p = P[key];
  if (!p || isBlank(value)) return null;
  if (key === 'kdigo') return KDIGO_STATUS[value.risk];
  if (p.status) return p.status(value);
  if (p.bands) return statusFromBands(value, p.bands(ctxFor(visit, key)));
  if (p.kind === 'text') return 'i';
  return null;
}

function fmtVal(key, value) {
  const p = P[key];
  if (isBlank(value)) return '';
  if (key === 'kdigo') return `${value.g}, ${['A1', 'A2', 'A3'][value.ai]}`;
  if (p.kind === 'multi') return value.join(', ');
  if (p.kind === 'sel' || p.kind === 'text') return String(value);
  const n = typeof value === 'number' ? value : num(value);
  return n == null ? '' : n.toFixed(p.dp);
}
function statusWord(key, value, s) {
  if (key === 'kdigo' && value) return KDIGO_WORD[value.risk];
  return STATUS_WORD[s];
}

function sortedVisits() { return state.visits.slice().sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : (a.created || 0) - (b.created || 0)); }

// Latest value of each parameter across all visits
function latestOf(key) {
  const vs = sortedVisits();
  for (let i = vs.length - 1; i >= 0; i--) {
    const vals = visitValues(vs[i]);
    if (!isBlank(vals[key])) return { value: vals[key], visit: vs[i], type: vs[i].v[P[key].typeKey] };
  }
  return null;
}
function historyOf(key) {
  return sortedVisits().map(visit => ({ visit, value: visitValues(visit)[key] })).filter(x => !isBlank(x.value));
}
function profileCtx() {
  const pr = state.profile || {};
  return { sex: pr.sex || null, age: ageAt(pr.dob), cond: pr.cond || {} };
}
function applies(key) { const p = P[key]; return !p.applies || p.applies(profileCtx()); }

/* ---------------------------------------------------------
   8. UI helpers: modal, toast, router
   --------------------------------------------------------- */
const $ = sel => document.querySelector(sel);
const view = () => $('#view');
let charts = [];
function destroyCharts() { charts.forEach(c => { try { c.destroy(); } catch (e) {} }); charts = []; }

function toast(msg, ms) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.hidden = true; }, ms || 2600);
}
function modal(html, buttons) {
  return new Promise(resolve => {
    $('#modalBody').innerHTML = html;
    const act = $('#modalActions');
    act.innerHTML = '';
    (buttons || [{ label: 'OK', value: true }]).forEach(b => {
      const el = document.createElement('button');
      el.className = 'btn small ' + (b.cls || '');
      el.textContent = b.label;
      el.onclick = () => { $('#modal').hidden = true; resolve(b.value); };
      act.appendChild(el);
    });
    $('#modal').hidden = false;
  });
}
function confirmBox(title, text, okLabel, danger) {
  return modal(`<h3>${esc(title)}</h3><p>${esc(text)}</p>`, [
    { label: 'Cancel', value: false, cls: 'light' },
    { label: okLabel || 'OK', value: true, cls: danger ? 'danger' : '' }
  ]);
}

function go(hash) { if (location.hash === '#' + hash) route(); else location.hash = hash; }

const TOP = ['home', 'add', 'reminders', 'history', 'settings'];
function route() {
  destroyCharts();
  window.scrollTo(0, 0);
  const h = (location.hash || '#home').slice(1);
  const [page, arg] = h.split('/');
  const isTop = TOP.includes(page) && !arg;
  $('#backBtn').hidden = isTop;
  document.querySelectorAll('.bottomnav button').forEach(b => b.classList.toggle('active', b.dataset.go === page));
  switch (page) {
    case 'add': renderForm(arg ? state.visits.find(v => v.id === arg) : null); break;
    case 'history': renderHistory(); break;
    case 'visit': renderVisit(arg); break;
    case 'param': renderParam(arg); break;
    case 'settings': renderSettings(); break;
    case 'about': renderAbout(); break;
    case 'reminders': renderReminders(); break;
    case 'report': renderReport(); break;
    case 'mytest': renderMyTest(arg || 'new'); break;
    case 'limits': renderLimits(); break;
    case 'pin': renderPin(arg); break;
    case 'cloud': renderCloud(); break;
    case 'welcome': renderWelcome(); break;
    default: renderHome();
  }
  updateBadge();
}
function setTitle(t) { $('#pageTitle').textContent = t; }
const disclaimerHTML = () => `<div class="disclaimer">&#9432; ${esc(DISCLAIMER)}</div>`;

/* ---------------------------------------------------------
   9. Home (dashboard)
   --------------------------------------------------------- */
function renderHome() {
  setTitle('Health Track');
  const pr = state.profile;
  const vs = sortedVisits();
  let counts = { g: 0, a: 0, r: 0 };
  const cards = [];
  const due = vs.length ? dueList() : [];
  const dueLine = gid => {
    if (!vs.length) return '';
    if (gid === 'scr') {
      const it = due.filter(d => d.group === 'scr' && d.s !== 'n');
      if (!it.length) return '';
      const o = it.filter(d => d.s === 'r').length, a = it.filter(d => d.s === 'a').length;
      return `<div class="due">${o || a ? `${o ? chip('r', o + ' need attention') : ''} ${a ? chip('a', a + ' due or not done') : ''}` : chip('g', 'Screening up to date')} <a href="#reminders">Details</a></div>`;
    }
    const d = due.find(x => x.id === 'g_' + gid);
    if (!d || !d.last) return '';
    return `<div class="due">Next due ${fmtDate(d.next)} ${d.s !== 'g' ? chip(d.s, d.word) : ''}</div>`;
  };

  GROUPS.forEach(g => {
    const rows = [];
    const sts = [];
    g.params.forEach(key => {
      if (!applies(key)) return;
      const L = latestOf(key);
      if (!L) return;
      const p = P[key];
      const s = statusOf(key, L.value, L.visit);
      if (s && counts[s] != null) counts[s]++;
      sts.push(s);
      const extra = p.extra && typeof L.value === 'number' ? p.extra(L.value) : '';
      const sub = [L.type, fmtDate(L.visit.date)].filter(Boolean).join(' · ');
      rows.push(`<div class="row" data-param="${key}">
        <div class="lbl">${esc(p.label)}<small>${esc(sub)}</small></div>
        <div class="val${typeof L.value === 'number' ? '' : ' txt'}">${esc(fmtVal(key, L.value))} ${p.unit ? `<small>${esc(p.unit)}${extra ? ' · ' + esc(extra) : ''}</small>` : (extra ? `<small>${esc(extra)}</small>` : '')}</div>
        ${s ? chip(s, statusWord(key, L.value, s)) : ''}
        <span class="chev">&#8250;</span>
      </div>`);
    });
    const w = worst(sts);
    cards.push(`<section class="card">
      <h2><span class="grow">${g.n}. ${esc(g.title)}</span>${rows.length ? chip(w || 'i', w ? STATUS_WORD[w] : 'Recorded') : chip('n', 'No result yet')}</h2>
      ${dueLine(g.id)}
      ${rows.length ? rows.join('') : `<p class="muted small" style="margin:0">No results entered yet. <a href="#add">Add results</a></p>`}
    </section>`);
  });

  const age = pr ? ageAt(pr.dob) : null;
  const hello = pr && pr.name
    ? `<div class="hello"><b>Hello, ${esc(pr.name.split(' ')[0])}</b><div class="muted">${[age != null ? age + ' years' : '', pr.sex === 'M' ? 'Male' : pr.sex === 'F' ? 'Female' : ''].filter(Boolean).join(' · ')}${vs.length ? ' · Last check ' + fmtDate(vs[vs.length - 1].date) : ''}</div></div>`
    : `<div class="hello"><b>Welcome to Health Track</b><div class="muted"><a href="#settings">Set up your profile</a> so the app can use the right limits for your age and sex.</div></div>`;

  const empty = !vs.length ? `<div class="card empty"><div class="big">&#129658;</div><h2 style="justify-content:center">No results yet</h2>
     <p class="muted">Enter the results from your last health check to see your colour codes and graphs.</p>
     <button class="btn" onclick="go('add')">&#10133; Add your first results</button></div>` : '';

  view().innerHTML = `${hello}
    ${vs.length ? `<div class="summary">
      <div class="sg"><b>${counts.g}</b><span>Normal</span></div>
      <div class="sa"><b>${counts.a}</b><span>Borderline</span></div>
      <div class="sr"><b>${counts.r}</b><span>Abnormal</span></div>
      <div class="sn"><b>${vs.length}</b><span>Check dates</span></div>
    </div>` : ''}
    ${vs.length ? (() => {
      const o = due.filter(d => d.s === 'r').length, a = due.filter(d => d.s === 'a').length;
      return `<div class="card remind" onclick="go('reminders')">
        <span class="ri">&#9200;</span><div class="grow"><b>${o || a ? [o ? o + ' overdue or need follow-up' : '', a ? a + ' due soon or not done' : ''].filter(Boolean).join(' · ') : 'All checks up to date'}</b>
        <div class="muted small">See when each check and screening test is next due</div></div><span class="chev">&#8250;</span></div>
        <button class="btn ghost block" style="margin-bottom:12px" onclick="go('report')">&#128196; Report for doctor (PDF)</button>`;
    })() : ''}
    ${empty}
    ${cards.join('')}
    ${disclaimerHTML()}`;
  view().querySelectorAll('.row[data-param]').forEach(r => r.onclick = () => go('param/' + r.dataset.param));
}

/* ---------------------------------------------------------
   10. Add / edit results form
   --------------------------------------------------------- */
function inputField(key, value, visit) {
  const p = P[key];
  const id = 'f_' + key;
  const unit = p.unit ? ` <span class="unit">(${esc(p.unit)})</span>` : '';
  const hint = p.hint ? `<div class="hint">${esc(p.hint)}</div>` : '';
  let html = '';
  if (p.kind === 'num' || p.kind === 'bp') {
    html = `<div class="field" data-key="${key}"><label for="${id}">${esc(p.label)}${unit}</label>
      <input type="number" inputmode="decimal" step="any" id="${id}" name="${key}" value="${value != null ? esc(value) : ''}" placeholder="—">
      ${hint}<div class="err" hidden></div></div>`;
    if (p.lab) {
      const r = (visit && visit.ranges && visit.ranges[key]) || [];
      const d = p.defRange(ctxFor(null, key));
      const open = r[0] != null || r[1] != null;
      html += `<div class="labrange" data-key="${key}">
        <button type="button" class="range-toggle">${open ? 'Hide' : 'Enter'} lab's reference range</button>
        <div class="range-box" ${open ? '' : 'hidden'}>
          <div class="grid2">
            <div class="field"><label>Lower limit</label><input type="number" inputmode="decimal" step="any" name="${key}__lo" value="${r[0] != null ? esc(r[0]) : ''}" placeholder="${d[0]}"></div>
            <div class="field"><label>Upper limit</label><input type="number" inputmode="decimal" step="any" name="${key}__hi" value="${r[1] != null ? esc(r[1]) : ''}" placeholder="${d[1]}"></div>
          </div>
          <div class="hint">Leave blank to use the default ${d[0]}–${d[1]} ${esc(p.unit)}.</div>
        </div></div>`;
    }
  } else if (p.kind === 'sel') {
    let typeSel = '';
    if (p.typeKey) {
      const tv = visit && visit.v ? visit.v[p.typeKey] : '';
      typeSel = `<div class="field"><label for="f_${p.typeKey}">Test used</label><select id="f_${p.typeKey}" name="${p.typeKey}">
        <option value="">— Choose —</option>${p.types.map(o => `<option ${o === tv ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></div>`;
    }
    html = `${p.typeKey ? `<h3>${esc(p.label)}</h3>${hint}` : ''}${typeSel}<div class="field" data-key="${key}"><label for="${id}">${p.typeKey ? 'Result' : esc(p.label)}</label>
      <select id="${id}" name="${key}"><option value="">— Not done —</option>
      ${p.options.map(o => `<option ${o === value ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>${p.typeKey ? '' : hint}</div>`;
  } else if (p.kind === 'multi') {
    const vals = value || [];
    html = `<div class="field checks" data-key="${key}"><label>${esc(p.label)}</label>
      ${p.options.map(o => `<label><input type="checkbox" name="${key}" value="${esc(o)}" ${vals.includes(o) ? 'checked' : ''}> ${esc(o)}</label>`).join('')}</div>`;
  } else if (p.kind === 'text') {
    html = `<div class="field" data-key="${key}"><label for="${id}">${esc(p.label)}</label>
      <textarea id="${id}" name="${key}" placeholder="Optional">${esc(value || '')}</textarea></div>`;
  }
  return html;
}

function bpReadingHTML(i, s, d) {
  return `<div class="bp-reading" data-i="${i}">
    <div class="field"><label>Systolic <span class="unit">(mmHg)</span></label><input type="number" inputmode="numeric" step="any" class="bp-s" value="${s != null ? s : ''}" placeholder="e.g. 120"></div>
    <div class="field"><label>Diastolic <span class="unit">(mmHg)</span></label><input type="number" inputmode="numeric" step="any" class="bp-d" value="${d != null ? d : ''}" placeholder="e.g. 80"></div>
    <button type="button" class="rm-btn" title="Remove reading" aria-label="Remove reading">&#10005;</button>
  </div>`;
}

let formPhoto = null; // data URL of the attached lab report photo

function renderForm(visit) {
  setTitle(visit ? 'Edit results' : 'Add results');
  const v = (visit && visit.v) || {};
  const pr = state.profile || {};
  formPhoto = visit ? (visit.photo || null) : null;
  if (!visit && pr.height && v.height == null) v.height = pr.height;

  const sections = GROUPS.map(g => {
    let body = '';
    if (g.id === 'bp') {
      const readings = (visit && visit.bp && visit.bp.length) ? visit.bp : [[null, null]];
      body = `<p class="muted small">Enter up to 3 readings. The app saves the average.</p>
        <div id="bpList">${readings.map((r, i) => bpReadingHTML(i, r[0], r[1])).join('')}</div>
        <button type="button" class="btn small light" id="addBp">+ Add another reading</button>
        <div class="calc" id="calc_bp"></div>`;
    } else if (g.id === 'kid') {
      body = ['creat', 'urea', 'na', 'k', 'cl', 'acr'].map(k => inputField(k, v[k], visit)).join('') +
        `<div class="calc" id="calc_kid"></div><h3>Urinalysis (dipstick)</h3>` +
        `<div class="grid2">${['u_pro', 'u_glu', 'u_bld', 'u_leu', 'u_nit', 'u_ket', 'u_sg', 'u_ph'].map(k => inputField(k, v[k], visit)).join('')}</div>`;
    } else if (g.id === 'scr') {
      const keys = g.params.filter(k => applies(k) || !isBlank(v[k]));
      body = keys.length ? keys.map(k => inputField(k, v[k], visit)).join('') : '<p class="muted">No screening items for your age and sex.</p>';
      if (!pr.sex) body = `<p class="muted small">Set your sex and date of birth in Settings to show only the screening that applies to you.</p>` + body;
    } else {
      body = g.params.filter(k => P[k].kind !== 'derived').map(k => inputField(k, v[k], visit)).join('');
      if (g.id === 'lip' || g.id === 'body') body += `<div class="calc" id="calc_${g.id}"></div>`;
      if (g.id === 'glu') body += `<div class="calc" id="calc_glu"></div>`;
    }
    const filled = g.params.some(k => !isBlank(v[k])) || (g.id === 'bp' && visit && visit.bp && visit.bp.length);
    return `<details class="sect" data-g="${g.id}" ${filled ? 'open' : ''}>
      <summary><span class="num">${g.n}</span><span class="grow">${esc(g.title)}</span><span class="filled" ${filled ? '' : 'hidden'}>&#10003; Entered</span></summary>
      <div class="sect-body">${body}</div></details>`;
  }).join('');

  view().innerHTML = `<form id="resForm" novalidate>
    <div class="card">
      <div class="field"><label for="f_date">Date of check</label>
        <input type="date" id="f_date" name="date" value="${visit ? visit.date : todayISO()}" max="${todayISO()}" required></div>
      <p class="muted small" style="margin:4px 0 0">Open a section and fill in only the tests you did. Blank tests are skipped.</p>
    </div>
    ${sections}
    <details class="sect" ${formPhoto || (visit && visit.note) ? 'open' : ''}>
      <summary><span class="num">&#128247;</span><span class="grow">Lab report photo and notes</span></summary>
      <div class="sect-body">
        <div class="field"><label>Photo of the lab report <span class="unit">(optional)</span></label>
          <input type="file" id="f_photo" accept="image/*">
          <div id="photoBox"></div></div>
        <div class="field"><label for="f_note">Notes</label><textarea id="f_note" name="note" placeholder="e.g. Lab name, doctor's advice">${esc((visit && visit.note) || '')}</textarea></div>
      </div>
    </details>
    ${disclaimerHTML()}
    <div class="sticky-save btn-row">
      ${visit ? '<button type="button" class="btn danger" id="delVisit" style="flex:0 0 auto">Delete</button>' : ''}
      <button type="submit" class="btn">&#10003; Save results</button>
    </div>
  </form>`;

  showPhoto();
  const form = $('#resForm');

  // BP readings
  const bpList = $('#bpList');
  $('#addBp').onclick = () => {
    const n = bpList.querySelectorAll('.bp-reading').length;
    if (n >= 3) { toast('Up to 3 readings'); return; }
    bpList.insertAdjacentHTML('beforeend', bpReadingHTML(n, null, null));
    liveCalc();
  };
  bpList.addEventListener('click', e => {
    if (e.target.classList.contains('rm-btn')) {
      const rows = bpList.querySelectorAll('.bp-reading');
      if (rows.length > 1) e.target.closest('.bp-reading').remove();
      else rows[0].querySelectorAll('input').forEach(i => i.value = '');
      liveCalc();
    }
  });

  // Lab range toggles
  form.querySelectorAll('.range-toggle').forEach(b => b.onclick = () => {
    const box = b.nextElementSibling;
    box.hidden = !box.hidden;
    b.textContent = (box.hidden ? 'Enter' : 'Hide') + " lab's reference range";
  });

  // Photo
  $('#f_photo').onchange = async e => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try { formPhoto = await compressImage(f, 1400, 0.72); showPhoto(); }
    catch (err) { toast('Could not read that picture'); }
  };

  form.addEventListener('input', liveCalc);
  form.addEventListener('change', liveCalc);
  form.onsubmit = e => { e.preventDefault(); saveForm(visit); };
  if (visit) $('#delVisit').onclick = () => deleteVisit(visit.id);
  liveCalc();
}

function showPhoto() {
  const box = $('#photoBox');
  if (!box) return;
  box.innerHTML = formPhoto ? `<img src="${formPhoto}" class="photo-preview" alt="Lab report photo"><br><button type="button" class="btn small light" id="rmPhoto">Remove photo</button>` : '';
  if (formPhoto) $('#rmPhoto').onclick = () => { formPhoto = null; $('#f_photo').value = ''; showPhoto(); };
}

function compressImage(file, maxSide, quality) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      let { width: w, height: h } = img;
      const s = Math.min(1, maxSide / Math.max(w, h));
      w = Math.round(w * s); h = Math.round(h * s);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image')); };
    img.src = url;
  });
}

// Read the form into a visit object (without saving)
function readForm(existing) {
  const form = $('#resForm');
  const visit = {
    id: existing ? existing.id : uid(),
    created: existing ? existing.created : Date.now(),
    updated: existing ? Math.max(Date.now(), (existing.updated || 0) + 1) : Date.now(), // an edit is always newer than what it replaced
    date: form.date.value || todayISO(),
    v: {}, ranges: {}, bp: [], photo: formPhoto || null,
    photoAt: formPhoto ? ((existing && existing.photo === formPhoto) ? (existing.photoAt || 1) : Date.now()) : null,
    note: ($('#f_note').value || '').trim()
  };
  const errors = [];
  // BP readings
  const ss = [], dd = [];
  form.querySelectorAll('.bp-reading').forEach(r => {
    const s = num(r.querySelector('.bp-s').value), d = num(r.querySelector('.bp-d').value);
    if (s == null && d == null) return;
    if (s == null || d == null) { errors.push({ el: r, msg: 'Enter both systolic and diastolic for each reading.' }); return; }
    if (s < P.bp_sys.min || s > P.bp_sys.max || d < P.bp_dia.min || d > P.bp_dia.max) { errors.push({ el: r, msg: 'That blood pressure looks wrong. Please check it.' }); return; }
    if (d >= s) { errors.push({ el: r, msg: 'Diastolic should be lower than systolic.' }); return; }
    visit.bp.push([s, d]); ss.push(s); dd.push(d);
  });
  if (ss.length) {
    visit.v.bp_sys = Math.round(ss.reduce((a, b) => a + b, 0) / ss.length);
    visit.v.bp_dia = Math.round(dd.reduce((a, b) => a + b, 0) / dd.length);
  }
  // Other fields
  Object.values(P).forEach(p => {
    if (p.kind === 'bp' || p.kind === 'derived') return;
    if (p.kind === 'multi') {
      const vals = [...form.querySelectorAll(`input[name="${p.key}"]:checked`)].map(i => i.value);
      if (vals.length) visit.v[p.key] = vals;
      return;
    }
    const el = form.elements[p.key];
    if (!el) return;
    if (p.kind === 'num') {
      if (el.value === '') return;
      const n = num(el.value);
      if (n == null || n < p.min || n > p.max) {
        errors.push({ el: el.closest('.field'), msg: `This looks out of range (${p.min}–${p.max} ${p.unit}). Please check the number and unit.` });
        return;
      }
      visit.v[p.key] = n;
      if (p.lab) {
        const lo = num(form.elements[p.key + '__lo'].value), hi = num(form.elements[p.key + '__hi'].value);
        if (lo != null || hi != null) {
          if (lo == null || hi == null || lo >= hi) errors.push({ el: el.closest('.field'), msg: 'Enter both lower and upper limits of the lab range (lower first).' });
          else visit.ranges[p.key] = [lo, hi];
        }
      }
    } else {
      const val = (el.value || '').trim();
      if (val) visit.v[p.key] = val;
    }
    if (p.typeKey && form.elements[p.typeKey] && form.elements[p.typeKey].value && visit.v[p.key]) visit.v[p.typeKey] = form.elements[p.typeKey].value;
  });
  return { visit, errors };
}

// Live preview of worked-out values
function liveCalc() {
  if (!$('#resForm')) return;
  const { visit } = readForm(null);
  const vals = visitValues(visit);
  const line = (key) => {
    if (isBlank(vals[key])) return '';
    const s = statusOf(key, vals[key], visit);
    const p = P[key];
    const extra = p.extra && typeof vals[key] === 'number' ? ' · ' + p.extra(vals[key]) : '';
    return `<div class="row static"><div class="lbl">${esc(p.label)}<small>${esc(p.calcNote || 'Average of readings')}</small></div>
      <div class="val">${esc(fmtVal(key, vals[key]))} <small>${esc(p.unit || '')}${esc(extra)}</small></div>${s ? chip(s, statusWord(key, vals[key], s)) : ''}</div>`;
  };
  const set = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };
  set('calc_bp', (visit.bp.length > 1 ? line('bp_sys') + line('bp_dia') : (visit.bp.length ? line('bp_sys').replace('Average of readings', 'Reading') + line('bp_dia').replace('Average of readings', 'Reading') : '')));
  set('calc_lip', line('nonhdl'));
  set('calc_body', line('bmi') + line('whtr'));
  set('calc_glu', vals.hba1c != null ? `<p class="muted small">HbA1c ${vals.hba1c} mmol/mol = ${round(vals.hba1c / 10.929 + 2.15, 1)}%</p>` : '');
  let kid = line('egfr') + line('kdigo');
  const pr = state.profile || {};
  if (vals.creat != null && vals.egfr == null) kid += `<p class="muted small">Add your date of birth and sex in Settings to work out eGFR.</p>`;
  set('calc_kid', kid);
  // mark sections that have data
  document.querySelectorAll('details.sect[data-g]').forEach(d => {
    const g = GROUPS.find(x => x.id === d.dataset.g);
    const has = g.params.some(k => !isBlank(visit.v[k]));
    const f = d.querySelector('.filled');
    if (f) f.hidden = !has;
  });
}

async function saveForm(existing) {
  document.querySelectorAll('.field.bad').forEach(f => f.classList.remove('bad'));
  document.querySelectorAll('.err').forEach(e => { e.hidden = true; e.textContent = ''; });
  const { visit, errors } = readForm(existing);
  if (errors.length) {
    errors.forEach(er => {
      if (!er.el) return;
      er.el.classList.add('bad');
      let e = er.el.querySelector('.err');
      if (!e) { e = document.createElement('div'); e.className = 'err'; er.el.appendChild(e); }
      e.textContent = er.msg; e.hidden = false;
      const det = er.el.closest('details'); if (det) det.open = true;
    });
    errors[0].el && errors[0].el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    toast('Please check the highlighted entries');
    return;
  }
  if (!Object.keys(visit.v).length) { toast('Enter at least one result before saving'); return; }
  if (visit.date > todayISO()) { toast('The date cannot be in the future'); return; }
  try {
    await store.put('visits', visit);
    markDirty('v', visit.id);
    const i = state.visits.findIndex(x => x.id === visit.id);
    if (i >= 0) state.visits[i] = visit; else state.visits.push(visit);
    toast('Results saved');
    go('home');
  } catch (e) {
    toast('Could not save. Your phone may be low on storage.', 4000);
  }
}

async function deleteVisit(id) {
  const v = state.visits.find(x => x.id === id);
  if (!v) return;
  const ok = await confirmBox('Delete these results?', `All results for ${fmtDateLong(v.date)} will be deleted. This cannot be undone.`, 'Delete', true);
  if (!ok) return;
  await store.del('visits', id);
  state.visits = state.visits.filter(x => x.id !== id);
  sync.tomb[id] = Math.max(Date.now(), (v.updated || 0) + 1); delete sync.dirty.v[id]; markDirty('t', id);
  toast('Results deleted');
  go('history');
}

/* ---------------------------------------------------------
   11. Parameter detail (graph + history)
   --------------------------------------------------------- */
const BAND_FILL = { g: 'rgba(22,163,74,0.16)', a: 'rgba(217,119,6,0.17)', r: 'rgba(220,38,38,0.14)' };
const POINT_COL = { g: '#16a34a', a: '#d97706', r: '#dc2626', i: '#0f766e' };

const bandPlugin = {
  id: 'bands',
  beforeDatasetsDraw(chart, args, opts) {
    const bands = opts && opts.list;
    if (!bands || !bands.length) return;
    const { ctx, chartArea: a, scales: { y } } = chart;
    ctx.save();
    bands.forEach(b => {
      const top = b.hi == null ? a.top : Math.max(a.top, y.getPixelForValue(b.hi));
      const bot = b.lo == null ? a.bottom : Math.min(a.bottom, y.getPixelForValue(b.lo));
      if (bot <= top) return;
      ctx.fillStyle = BAND_FILL[b.s] || 'transparent';
      ctx.fillRect(a.left, top, a.right - a.left, bot - top);
    });
    ctx.restore();
  }
};

function renderParam(key) {
  const p = P[key];
  if (!p) { go('home'); return; }
  setTitle(p.label);
  const hist = historyOf(key);
  const L = hist[hist.length - 1];
  const isNum = p.kind === 'num' || p.kind === 'bp' || (p.kind === 'derived' && key !== 'kdigo');
  let html = '';

  if (L) {
    const s = statusOf(key, L.value, L.visit);
    const extra = p.extra && typeof L.value === 'number' ? p.extra(L.value) : '';
    const ctx = ctxFor(L.visit, key);
    const note = p.note ? p.note(ctx) : '';
    html += `<div class="card">
      <div class="muted small">Latest · ${fmtDateLong(L.visit.date)}</div>
      <div style="display:flex;align-items:center;gap:10px;margin-top:4px">
        <div style="font-size:30px;font-weight:700">${esc(fmtVal(key, L.value))}</div>
        <div class="muted">${esc(p.unit || '')}${extra ? '<br>' + esc(extra) : ''}</div>
        <div style="flex:1;text-align:right">${s ? chip(s, statusWord(key, L.value, s)) : ''}</div>
      </div>
      ${p.calcNote ? `<div class="muted small" style="margin-top:6px">${esc(p.calcNote)}</div>` : ''}
      ${note ? `<div class="muted small" style="margin-top:6px">${esc(note)}</div>` : ''}
      ${p.lab ? `<div class="muted small" style="margin-top:6px">Reference range used: ${ctx.range[0]}–${ctx.range[1]} ${esc(p.unit)} ${ctx.customRange ? '(from your lab report)' : '(app default)'}</div>` : ''}
    </div>`;
  }

  if (isNum && hist.length) {
    html += `<div class="card"><h2>Trend</h2><div class="chart-wrap"><canvas id="chart"></canvas></div>
      ${p.bands ? `<div class="legend"><span class="lg">Normal</span><span class="la">Borderline</span><span class="lr">Abnormal</span></div>` : ''}
      ${hist.length === 1 ? '<p class="muted small">Add results from more check dates to see a trend line.</p>' : ''}</div>`;
  }

  if (['egfr', 'acr', 'kdigo', 'creat'].includes(key)) html += kdigoCard();

  if (key === 'bp_sys' || key === 'bp_dia') {
    const other = key === 'bp_sys' ? 'bp_dia' : 'bp_sys';
    html += `<button class="btn ghost block" style="margin-bottom:12px" onclick="go('param/${other}')">See ${esc(P[other].label)}</button>`;
  }

  if (hist.length) {
    const rows = hist.slice().reverse().map(h => {
      const s = statusOf(key, h.value, h.visit);
      const t = p.typeKey ? h.visit.v[p.typeKey] : '';
      return `<tr><td>${fmtDate(h.visit.date)}${t ? `<br><span class="muted small">${esc(t)}</span>` : ''}</td><td class="num">${esc(fmtVal(key, h.value))}</td>
        <td>${s ? chip(s, statusWord(key, h.value, s)) : ''}</td>
        <td style="text-align:right"><button class="btn small light" onclick="go('add/${h.visit.id}')">Edit</button></td></tr>`;
    }).join('');
    html += `<div class="card"><h2>All results</h2><table class="hist"><thead><tr><th>Date</th><th>Value</th><th>Status</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`;
  } else {
    html += `<div class="card empty"><p class="muted">No results for ${esc(p.label)} yet.</p><button class="btn" onclick="go('add')">Add results</button></div>`;
  }

  view().innerHTML = html + disclaimerHTML();
  if (isNum && hist.length) drawChart(key, hist);
}

function drawChart(key, hist) {
  const p = P[key];
  const canvas = document.getElementById('chart');
  if (!canvas || typeof Chart === 'undefined') return;
  const values = hist.map(h => h.value);
  const statuses = hist.map(h => statusOf(key, h.value, h.visit) || 'i');
  const latest = hist[hist.length - 1];
  const bands = p.bands ? p.bands(ctxFor(latest.visit, key)) : [];
  // y-axis limits: include data and the band edges near it
  const edges = [];
  bands.forEach(b => { if (b.lo != null) edges.push(b.lo); if (b.hi != null) edges.push(b.hi); });
  let lo = Math.min(...values), hi = Math.max(...values);
  const spanData = Math.max(hi - lo, Math.abs(hi) * 0.15, 0.5);
  const near = edges.filter(e => e >= lo - spanData * 1.5 && e <= hi + spanData * 1.5);
  lo = Math.min(lo, ...near); hi = Math.max(hi, ...near);
  const pad = (hi - lo) * 0.15 || 1;
  let yMin = lo - pad, yMax = hi + pad;
  if (Math.min(...values) >= 0 && yMin < 0) yMin = 0;

  const c = new Chart(canvas, {
    type: 'line',
    data: {
      labels: hist.map(h => fmtDate(h.visit.date)),
      datasets: [{
        label: p.label, data: values, borderColor: '#0f766e', borderWidth: 2.5, tension: 0.25,
        pointRadius: 6, pointHoverRadius: 8, pointBackgroundColor: statuses.map(s => POINT_COL[s] || '#0f766e'),
        pointBorderColor: '#fff', pointBorderWidth: 2, fill: false
      }]
    },
    options: {
      responsive: true, maintainAspectRatio: false, animation: false,
      scales: {
        y: { suggestedMin: yMin, suggestedMax: yMax, beginAtZero: false, title: { display: !!p.unit, text: p.unit }, ticks: { maxTicksLimit: 7 }, grid: { color: 'rgba(0,0,0,0.05)' } },
        x: { grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 5 } }
      },
      plugins: {
        legend: { display: false },
        bands: { list: bands },
        tooltip: { callbacks: { label: ctx => `${fmtVal(key, ctx.parsed.y)} ${p.unit || ''} · ${STATUS_WORD[statuses[ctx.dataIndex]]}` } }
      }
    },
    plugins: [bandPlugin]
  });
  charts.push(c);
}

function kdigoCard() {
  const e = latestOf('egfr'), a = latestOf('acr');
  const cell = e && a ? kdigoCell(e.value, a.value) : null;
  let grid = `<div></div><div class="hd">A1<br>&lt;3</div><div class="hd">A2<br>3–30</div><div class="hd">A3<br>&gt;30</div>`;
  const glabel = { G1: '≥90', G2: '60–89', G3a: '45–59', G3b: '30–44', G4: '15–29', G5: '&lt;15' };
  KDIGO_ROWS.forEach(g => {
    grid += `<div class="hd">${g}<br>${glabel[g]}</div>`;
    KDIGO_MAP[g].forEach((r, i) => {
      const me = cell && cell.g === g && cell.ai === i;
      grid += `<div class="k-${r} ${me ? 'me' : ''}">${me ? 'YOU' : ''}</div>`;
    });
  });
  return `<div class="card"><h2>KDIGO kidney risk map</h2>
    <p class="muted small" style="margin:0">Rows: eGFR (mL/min/1.73m²). Columns: urine ACR (mg/mmol).</p>
    <div class="kdigo">${grid}</div>
    <p class="small" style="margin-bottom:0">${cell
      ? `${chip(KDIGO_STATUS[cell.risk], KDIGO_WORD[cell.risk])} <span class="muted">eGFR ${e.value} (${fmtDate(e.visit.date)}), ACR ${a.value} (${fmtDate(a.visit.date)})</span>`
      : '<span class="muted">Enter creatinine and urine ACR (with your date of birth and sex in Settings) to place yourself on the map.</span>'}</p>
    <div class="legend" style="margin-top:8px"><span class="lk-l">Low</span><span class="lk-m">Moderate</span><span class="lk-h">High</span><span class="lk-vh">Very high</span></div>
  </div>`;
}

/* ---------------------------------------------------------
   12. History (list of check dates) and single visit view
   --------------------------------------------------------- */
function renderHistory() {
  setTitle('History');
  const vs = sortedVisits().reverse();
  if (!vs.length) {
    view().innerHTML = `<div class="card empty"><div class="big">&#128197;</div><p class="muted">No check dates saved yet.</p><button class="btn" onclick="go('add')">Add results</button></div>`;
    return;
  }
  view().innerHTML = vs.map(v => {
    const vals = visitValues(v);
    const keys = Object.keys(vals).filter(k => P[k] && !isBlank(vals[k]));
    const sts = keys.map(k => statusOf(k, vals[k], v));
    const c = { g: 0, a: 0, r: 0 };
    sts.forEach(s => { if (c[s] != null) c[s]++; });
    const groups = GROUPS.filter(g => g.params.some(k => !isBlank(vals[k]))).map(g => g.title);
    return `<div class="card visit" data-id="${v.id}" style="cursor:pointer">
      ${v.photo ? `<img src="${v.photo}" class="thumb" alt="">` : ''}
      <div class="grow"><div class="date">${fmtDateLong(v.date)}</div>
        <div class="muted small">${esc(groups.join(', '))}</div>
        <div style="margin-top:6px;display:flex;gap:6px;flex-wrap:wrap">
          ${c.g ? chip('g', c.g + ' normal') : ''}${c.a ? chip('a', c.a + ' borderline') : ''}${c.r ? chip('r', c.r + ' abnormal') : ''}
        </div></div><span class="chev">&#8250;</span></div>`;
  }).join('');
  view().querySelectorAll('.visit').forEach(el => el.onclick = () => go('visit/' + el.dataset.id));
}

function renderVisit(id) {
  const v = state.visits.find(x => x.id === id);
  if (!v) { go('history'); return; }
  setTitle(fmtDateLong(v.date));
  const vals = visitValues(v);
  const cards = GROUPS.map(g => {
    const rows = g.params.filter(k => !isBlank(vals[k])).map(k => {
      const p = P[k];
      const s = statusOf(k, vals[k], v);
      const extra = p.extra && typeof vals[k] === 'number' ? p.extra(vals[k]) : '';
      const t = p.typeKey ? v.v[p.typeKey] : '';
      return `<div class="row" data-param="${k}"><div class="lbl">${esc(p.label)}${t ? `<small>${esc(t)}</small>` : ''}</div>
        <div class="val${typeof vals[k] === 'number' ? '' : ' txt'}">${esc(fmtVal(k, vals[k]))} <small>${esc(p.unit || '')}${extra ? ' · ' + esc(extra) : ''}</small></div>
        ${s ? chip(s, statusWord(k, vals[k], s)) : ''}</div>`;
    });
    if (g.id === 'bp' && v.bp && v.bp.length > 1) rows.push(`<p class="muted small">Average of ${v.bp.length} readings: ${v.bp.map(r => r[0] + '/' + r[1]).join(', ')}</p>`);
    return rows.length ? `<section class="card"><h2>${g.n}. ${esc(g.title)}</h2>${rows.join('')}</section>` : '';
  }).join('');
  view().innerHTML = `${cards}
    ${v.note ? `<div class="card"><h2>Notes</h2><p style="margin:0;white-space:pre-wrap">${esc(v.note)}</p></div>` : ''}
    ${v.photo ? `<div class="card"><h2>Lab report photo</h2><img src="${v.photo}" class="photo-preview" id="bigPhoto" alt="Lab report photo"></div>` : ''}
    <div class="btn-row"><button class="btn danger" id="dv">Delete</button><button class="btn" onclick="go('add/${v.id}')">Edit results</button></div>
    ${disclaimerHTML()}`;
  view().querySelectorAll('.row[data-param]').forEach(r => r.onclick = () => go('param/' + r.dataset.param));
  $('#dv').onclick = () => deleteVisit(v.id);
  const bp = $('#bigPhoto');
  if (bp) bp.onclick = () => modal(`<img src="${v.photo}" alt="Lab report photo">`, [{ label: 'Close', value: true }]);
}

/* ---------------------------------------------------------
   13. Due dates and reminders
   --------------------------------------------------------- */
const ANNUAL_GROUPS = ['bp', 'glu', 'lip', 'kid', 'body', 'liv', 'eye'];
let settings = { k: 'settings', dentalMonths: 12 };
const SCREEN_RULES = [
  { key: 'cerv', label: 'Cervical screening', sex: 'F', from: 25, to: 65, months: v => v.cerv_type === 'HPV test' ? 60 : 36, rule: 'Women 25 to 65: every 3 years (Pap smear or VIA), every 5 years (HPV test)' },
  { key: 'cbe', label: 'Clinical breast examination', sex: 'F', from: 25, months: () => 12, rule: 'Women from 25: yearly' },
  { key: 'mammo', label: 'Breast imaging (mammogram)', sex: 'F', from: 40, months: () => 24, rule: 'Women from 40: every 2 years' },
  { key: 'psa', label: 'PSA (prostate)', sex: 'M', from: 45, months: () => 12, rule: 'Men from 45: yearly' },
  { key: 'bowel', label: 'Bowel cancer screening', from: 45, months: v => v.bowel_type === 'Colonoscopy' ? 120 : 12, optional: true, rule: 'Everyone from 45 (optional): stool test yearly, colonoscopy every 10 years' }
];

function addMonths(iso, m) {
  const [y, mo, d] = iso.split('-').map(Number);
  const t = new Date(y, mo - 1 + m, 1);
  const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
  t.setDate(Math.min(d, last));
  const p = n => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
}
function daysBetween(a, b) { return Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 86400000); }
function relDays(iso) {
  const d = daysBetween(todayISO(), iso);
  const a = Math.abs(d);
  const txt = a === 0 ? 'today' : a < 14 ? `${a} day${a === 1 ? '' : 's'}` : a < 60 ? `${Math.round(a / 7)} weeks` : a < 730 ? `${Math.round(a / 30.4)} months` : `${round(a / 365.25, 1)} years`;
  if (a === 0) return 'today';
  return d > 0 ? `in ${txt}` : `${txt} ago`;
}
function lastWith(test) {
  const vs = sortedVisits();
  for (let i = vs.length - 1; i >= 0; i--) if (test(vs[i])) return vs[i];
  return null;
}
function dueFromLast(lastDate, months) {
  const next = addMonths(lastDate, months);
  const d = daysBetween(todayISO(), next);
  if (d < 0) return { next, s: 'r', word: 'Overdue' };
  if (d <= 61) return { next, s: 'a', word: 'Due soon' };
  return { next, s: 'g', word: 'Up to date' };
}
function dueList() {
  const out = [];
  const pc = profileCtx();
  const make = (o, last, months) => {
    if (!last) return Object.assign(o, { last: null, next: null, s: 'a', word: o.optional ? 'Not yet done (optional)' : 'Not yet done' });
    const r = dueFromLast(last.date, months);
    return Object.assign(o, { last: last.date, next: r.next, s: r.s, word: r.word });
  };
  ANNUAL_GROUPS.forEach(gid => {
    const g = GROUPS.find(x => x.id === gid);
    const last = lastWith(x => g.params.some(k => !isBlank(x.v[k])));
    out.push(make({ id: 'g_' + gid, label: g.title, group: gid, rule: 'Yearly' }, last, 12));
  });
  const dm = settings.dentalMonths || 12;
  out.push(make({ id: 'g_den', label: 'Dental examination', group: 'den', rule: `Every ${dm} months` },
    lastWith(x => ['den_res', 'den_find', 'den_note'].some(k => !isBlank(x.v[k]))), dm));

  SCREEN_RULES.forEach(r => {
    if (r.sex && pc.sex && pc.sex !== r.sex) return; // not for this sex
    const o = { id: 's_' + r.key, label: r.label, group: 'scr', rule: r.rule, optional: r.optional };
    const last = lastWith(x => !isBlank(x.v[r.key]));
    if ((r.sex && !pc.sex) || pc.age == null) {
      out.push(Object.assign(o, { last: last ? last.date : null, next: null, s: 'n', word: 'Set sex and date of birth' })); return;
    }
    if (pc.age < r.from) { out.push(Object.assign(o, { last: last ? last.date : null, next: null, s: 'n', word: `From age ${r.from}` })); return; }
    if (r.to && pc.age > r.to) { out.push(Object.assign(o, { last: last ? last.date : null, next: null, s: 'n', word: `Usually stops at ${r.to}` })); return; }
    if (last) {
      const val = last.v[r.key];
      const st = statusOf(r.key, val, last);
      if (val === 'Awaiting result') { out.push(Object.assign(o, { last: last.date, next: null, s: 'a', word: 'Awaiting result' })); return; }
      if (st === 'r') { out.push(Object.assign(o, { last: last.date, next: null, s: 'r', word: 'Abnormal: see doctor' })); return; }
      out.push(make(o, last, r.months(last.v)));
    } else out.push(make(o, null, 0));
  });
  return out;
}
function updateBadge() {
  const b = document.getElementById('remBadge');
  if (!b) return;
  const n = state.visits.length || state.profile ? dueList().filter(d => d.s === 'r').length : 0;
  b.textContent = n; b.hidden = !n;
}

function renderReminders() {
  setTitle('Reminders');
  const order = { r: 0, a: 1, g: 2, n: 3 };
  const list = dueList().sort((x, y) => order[x.s] - order[y.s] || String(x.next || '0').localeCompare(String(y.next || '0')));
  const c = { r: 0, a: 0, g: 0 };
  list.forEach(d => { if (c[d.s] != null) c[d.s]++; });
  const row = d => `<div class="row static">
      <div class="lbl">${esc(d.label)}<small>${d.last ? 'Last done ' + fmtDate(d.last) : 'No record yet'}${d.next ? ' · Next due ' + fmtDate(d.next) + ' (' + relDays(d.next) + ')' : ''}</small><small>${esc(d.rule)}</small></div>
      ${chip(d.s, d.word)}</div>`;
  const sect = (title, items) => items.length ? `<section class="card"><h2>${title}</h2>${items.map(row).join('')}</section>` : '';
  view().innerHTML = `<div class="summary s3">
      <div class="sr"><b>${c.r}</b><span>Overdue or follow-up</span></div>
      <div class="sa"><b>${c.a}</b><span>Due soon or not done</span></div>
      <div class="sg"><b>${c.g}</b><span>Up to date</span></div></div>
    ${!state.profile || !state.profile.sex || !state.profile.dob ? `<div class="card"><p class="muted small" style="margin:0"><a href="#settings">Add your sex and date of birth</a> so the app shows the screening that applies to you.</p></div>` : ''}
    ${sect('Health checks', list.filter(d => d.group !== 'scr'))}
    ${sect('Cancer screening', list.filter(d => d.group === 'scr'))}
    <p class="muted small">Reminders show here and on the Home screen whenever you open the app. A red number on the Reminders button means something is overdue. You can change the dental check interval in Settings.</p>
    ${disclaimerHTML()}`;
}

/* ---------------------------------------------------------
   14. Report for the doctor (print or save as PDF)
   --------------------------------------------------------- */
function renderReport() {
  setTitle('Report for doctor');
  const pr = state.profile || {};
  const vs = sortedVisits();
  if (!vs.length) {
    view().innerHTML = `<div class="card empty"><p class="muted">Add some results first. The report summarises your latest results and trends.</p><button class="btn" onclick="go('add')">Add results</button></div>`;
    return;
  }
  const age = ageAt(pr.dob);
  const conds = Object.entries(pr.cond || {}).filter(([, v]) => v).map(([k]) => ({ diabetes: 'Diabetes', hypertension: 'Hypertension', heart: 'Heart disease', kidney: 'Kidney disease' }[k]));
  const groups = GROUPS.map(g => {
    const rows = g.params.map(k => {
      const h = historyOf(k);
      if (!h.length) return '';
      const p = P[k];
      const L = h[h.length - 1], prev = h.length > 1 ? h[h.length - 2] : null;
      const s = statusOf(k, L.value, L.visit);
      const extra = p.extra && typeof L.value === 'number' ? ' · ' + p.extra(L.value) : '';
      const t = p.typeKey && L.visit.v[p.typeKey] ? ` (${L.visit.v[p.typeKey]})` : '';
      let change = '';
      if (prev && typeof L.value === 'number' && typeof prev.value === 'number') {
        const d = L.value - prev.value;
        change = Math.abs(d) < 1e-9 ? '→ same' : (d > 0 ? '↑ ' : '↓ ') + Math.abs(d).toFixed(p.dp);
      }
      return `<tr><td>${esc(p.label)}${esc(t)}</td>
        <td><b>${esc(fmtVal(k, L.value))}</b> ${esc(p.unit || '')}${esc(extra)}</td>
        <td>${s ? chip(s, statusWord(k, L.value, s)) : ''}</td>
        <td>${fmtDate(L.visit.date)}</td>
        <td>${prev ? esc(fmtVal(k, prev.value)) + '<br><span class="muted">' + fmtDate(prev.visit.date) + '</span>' : '—'}</td>
        <td>${change}</td></tr>`;
    }).join('');
    return rows ? `<h3>${g.n}. ${esc(g.title)}</h3><table class="rep"><thead><tr><th>Test</th><th>Latest</th><th>Status</th><th>Date</th><th>Previous</th><th>Change</th></tr></thead><tbody>${rows}</tbody></table>` : '';
  }).join('');
  const due = dueList().filter(d => d.s !== 'n');
  view().innerHTML = `<div class="no-print card">
      <p style="margin-top:0">This report lists your latest results, the previous value and the change, plus your screening dates.</p>
      <button class="btn block" id="printBtn">&#128196; Save as PDF or print</button>
      <p class="muted small" style="margin-bottom:0">On the print screen, choose <b>Save as PDF</b> as the printer, then share the file with your doctor.</p>
    </div>
    <div class="report">
      <div class="rep-head"><div><h2>Health check summary</h2><div class="muted">Health Track · generated ${fmtDateLong(todayISO())}</div></div></div>
      <table class="rep meta"><tbody>
        <tr><td>Name</td><td>${esc(pr.name || '—')}</td><td>Age / sex</td><td>${age != null ? age + ' years' : '—'} / ${pr.sex === 'M' ? 'Male' : pr.sex === 'F' ? 'Female' : '—'}</td></tr>
        <tr><td>Known conditions</td><td>${esc(conds.join(', ') || 'None recorded')}</td><td>Check dates</td><td>${vs.length} (${fmtDate(vs[0].date)} to ${fmtDate(vs[vs.length - 1].date)})</td></tr>
      </tbody></table>
      ${groups}
      <h3>Screening and next checks</h3>
      <table class="rep"><thead><tr><th>Check</th><th>Last done</th><th>Next due</th><th>Status</th></tr></thead><tbody>
        ${due.map(d => `<tr><td>${esc(d.label)}</td><td>${d.last ? fmtDate(d.last) : '—'}</td><td>${d.next ? fmtDate(d.next) : '—'}</td><td>${chip(d.s, d.word)}</td></tr>`).join('')}
      </tbody></table>
      <p class="small muted">All values in SI units. Status uses the app's default limits${Object.keys(limitOverrides).length ? ', some of which were changed by the user' : ''}, or the laboratory's reference range where it was entered. eGFR by CKD-EPI 2021.</p>
      ${disclaimerHTML()}
      <p class="small muted">Generated by Health Track v${APP_VERSION} (Ndu Apps).</p>
    </div>`;
  $('#printBtn').onclick = () => { try { window.print(); } catch (e) { toast('Printing is not available here'); } };
}

/* ---------------------------------------------------------
   15. PIN lock (a privacy screen; data itself is not encrypted)
   --------------------------------------------------------- */
let pinRec = null; // { k:'pin', salt, hash }
async function hashPin(pin, salt) {
  const data = new TextEncoder().encode(salt + ':' + pin);
  if (window.crypto && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', data);
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 2166136261;
  for (const b of data) { h ^= b; h = Math.imul(h, 16777619) >>> 0; }
  return 'f' + h.toString(16);
}
function keypadHTML(title, sub) {
  return `<div class="pinpad">
    <img src="icons/icon-192.png" alt="" class="pin-logo">
    <h2 class="pin-title">${esc(title)}</h2><p class="pin-sub">${esc(sub || '')}</p>
    <div class="pin-dots"><span></span><span></span><span></span><span></span></div>
    <div class="pin-msg" role="alert"></div>
    <div class="keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button type="button" data-k="${n}">${n}</button>`).join('')}
      <button type="button" data-k="left" class="kx"></button><button type="button" data-k="0">0</button><button type="button" data-k="del" class="kx" aria-label="Delete">&#9003;</button></div>
  </div>`;
}
function attachKeypad(root, onComplete, left) {
  let entered = '', locked = false;
  const dots = root.querySelectorAll('.pin-dots span');
  const msg = root.querySelector('.pin-msg');
  const leftBtn = root.querySelector('[data-k="left"]');
  if (left) leftBtn.textContent = left.label; else leftBtn.style.visibility = 'hidden';
  const paint = () => dots.forEach((d, i) => d.classList.toggle('on', i < entered.length));
  const ctl = {
    reset() { entered = ''; paint(); },
    error(t) { entered = ''; paint(); msg.textContent = t; const pd = root.querySelector('.pin-dots'); pd.classList.remove('shake'); void pd.offsetWidth; pd.classList.add('shake'); },
    title(t, s) { root.querySelector('.pin-title').textContent = t; root.querySelector('.pin-sub').textContent = s || ''; },
    clearMsg() { msg.textContent = ''; },
    disable(ms) { locked = true; setTimeout(() => { locked = false; msg.textContent = ''; }, ms); }
  };
  root.querySelector('.keys').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const k = b.dataset.k;
    if (k === 'left') { left && left.onClick(); return; }
    if (locked) return;
    if (k === 'del') { entered = entered.slice(0, -1); paint(); return; }
    if (entered.length >= 4) return;
    entered += k; paint();
    if (entered.length === 4) { const pin = entered; setTimeout(() => onComplete(pin, ctl), 120); }
  });
  return ctl;
}
async function showLock() {
  if (!pinRec || document.getElementById('lock')) return;
  const el = document.createElement('div');
  el.id = 'lock'; el.className = 'lock';
  el.innerHTML = keypadHTML('Enter your PIN', 'Health Track is locked');
  document.body.appendChild(el);
  let tries = 0;
  attachKeypad(el, async (pin, ctl) => {
    if (await hashPin(pin, pinRec.salt) === pinRec.hash) { el.remove(); return; }
    tries++;
    if (tries >= 5) { tries = 0; ctl.error('Too many tries. Please wait 30 seconds.'); ctl.disable(30000); }
    else ctl.error(`Wrong PIN. ${5 - tries} ${5 - tries === 1 ? 'try' : 'tries'} left before a short wait.`);
  }, { label: 'Forgot?', onClick: forgotPin });
}
async function forgotPin() {
  const ok = await confirmBox('Forgot your PIN?', 'A PIN cannot be recovered. You can delete all data on this phone and start again, then use Restore backup if you saved a backup file.', 'Delete all data', true);
  if (!ok) return;
  await store.clear('visits'); await store.clear('meta');
  location.hash = ''; location.reload();
}
function renderPin(mode) {
  const steps = { set: ['new', 'confirm'], change: ['current', 'new', 'confirm'], remove: ['current'] }[mode];
  if (!steps || (mode !== 'set' && !pinRec)) { go('settings'); return; }
  setTitle(mode === 'set' ? 'Set a PIN' : mode === 'change' ? 'Change PIN' : 'Remove PIN');
  const T = {
    current: ['Enter your current PIN', ''],
    new: ['Choose a 4-digit PIN', 'Avoid easy ones like 1234 or 0000'],
    confirm: ['Enter the new PIN again', 'To make sure it is right']
  };
  view().innerHTML = `<div class="card">${keypadHTML(...T[steps[0]])}</div>
    <p class="muted small">The PIN hides your results from anyone who picks up your phone. If you forget it, the only way back in is to delete the app's data, so keep a backup file.</p>`;
  const root = view().querySelector('.pinpad');
  let step = 0, first = '';
  const setStep = c => c.title(...T[steps[step]]);
  attachKeypad(root, async (pin, ctl) => {
    const st = steps[step];
    if (st === 'current') {
      if (await hashPin(pin, pinRec.salt) !== pinRec.hash) { ctl.error('Wrong PIN. Try again.'); return; }
      if (mode === 'remove') { await store.del('meta', 'pin'); pinRec = null; toast('PIN removed'); go('settings'); return; }
    }
    if (st === 'new') {
      if (/^(\d)\1{3}$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) { ctl.error('That PIN is too easy to guess. Choose another.'); return; }
      first = pin;
    }
    if (st === 'confirm') {
      if (pin !== first) { step = steps.indexOf('new'); setStep(ctl); ctl.error('The PINs did not match. Choose your PIN again.'); return; }
      const salt = uid();
      pinRec = { k: 'pin', salt, hash: await hashPin(pin, salt) };
      await store.put('meta', pinRec);
      toast('PIN set. Health Track will ask for it when opened.', 3500);
      go('settings'); return;
    }
    step++; setStep(ctl); ctl.reset(); ctl.clearMsg();
  }, { label: 'Cancel', onClick: () => go('settings') });
}

/* ---------------------------------------------------------
   16. My tests (custom tests) and editable limits
   --------------------------------------------------------- */
async function saveCustom() {
  metaStamp.custom = Math.max(Date.now(), (metaStamp.custom || 0) + 1);
  await store.put('meta', { k: 'custom', list: customTests, updated: metaStamp.custom });
  registerCustom(); markDirty('m', 'custom');
}
function renderMyTest(id) {
  const t = id && id !== 'new' ? customTests.find(x => x.id === id) : null;
  if (id !== 'new' && !t) { go('settings'); return; }
  setTitle(t ? 'Edit test' : 'Add a test');
  const v = (x) => x == null ? '' : esc(x);
  view().innerHTML = `<form class="card" id="mtForm" novalidate>
      <div class="field"><label for="mt_label">Test name</label><input type="text" id="mt_label" value="${v(t && t.label)}" placeholder="e.g. TSH, Vitamin D, Uric acid" maxlength="40"></div>
      <div class="field"><label for="mt_unit">Unit</label><input type="text" id="mt_unit" value="${v(t && t.unit)}" placeholder="e.g. mIU/L, nmol/L, µmol/L" maxlength="20"></div>
      <div class="grid2">
        <div class="field"><label for="mt_lo">Lower limit</label><input type="number" inputmode="decimal" step="any" id="mt_lo" value="${v(t && t.lo)}" placeholder="optional"></div>
        <div class="field"><label for="mt_hi">Upper limit</label><input type="number" inputmode="decimal" step="any" id="mt_hi" value="${v(t && t.hi)}" placeholder="optional"></div>
      </div>
      <div class="hint">Within the limits shows green. Leave both blank to just record and graph the value.</div>
      <div class="grid2">
        <div class="field"><label for="mt_margin">Borderline margin <span class="unit">(%)</span></label><input type="number" inputmode="decimal" step="any" id="mt_margin" value="${t ? v(t.margin) : 10}"></div>
        <div class="field"><label for="mt_dp">Decimal places</label><select id="mt_dp">${[0, 1, 2, 3].map(n => `<option ${((t ? t.dp : 1) === n) ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      </div>
      <div class="hint">Values just outside a limit (within this %) show amber; beyond it, red. Use 0 for no amber.</div>
      <div class="btn-row">${t ? '<button type="button" class="btn danger" id="mtDel" style="flex:0 0 auto">Delete</button>' : ''}<button type="submit" class="btn">Save test</button></div>
    </form>${disclaimerHTML()}`;
  $('#mtForm').onsubmit = async e => {
    e.preventDefault();
    const label = $('#mt_label').value.trim();
    const lo = num($('#mt_lo').value), hi = num($('#mt_hi').value);
    let margin = num($('#mt_margin').value); if (margin == null) margin = 0;
    if (!label) { toast('Enter a test name'); return; }
    if (Object.values(P).some(p => !p.custom && p.label.toLowerCase() === label.toLowerCase()) || customTests.some(x => x.label.toLowerCase() === label.toLowerCase() && (!t || x.id !== t.id))) { toast('A test with that name already exists'); return; }
    if (lo != null && hi != null && lo >= hi) { toast('The lower limit must be below the upper limit'); return; }
    if (margin < 0 || margin > 50) { toast('Borderline margin should be between 0 and 50%'); return; }
    const rec = { id: t ? t.id : 'c_' + uid(), label, unit: $('#mt_unit').value.trim(), lo, hi, margin, dp: Number($('#mt_dp').value) };
    if (t) customTests[customTests.indexOf(t)] = rec; else customTests.push(rec);
    await saveCustom();
    toast(t ? 'Test updated' : 'Test added. It now appears under "My tests" when you add results.', 3500);
    go('settings');
  };
  if (t) $('#mtDel').onclick = async () => {
    const ok = await confirmBox('Delete this test?', `"${t.label}" will be removed from the app. Results already entered for it will be hidden.`, 'Delete', true);
    if (!ok) return;
    customTests = customTests.filter(x => x.id !== t.id);
    await saveCustom(); toast('Test deleted'); go('settings');
  };
}

function renderLimits() {
  setTitle('Limits');
  view().innerHTML = `<div class="card"><p class="muted small" style="margin:0">These limits decide the colours for all past and new results. When you enter your lab's own reference range with a result, that range is used instead of the default range here. Changes apply on this phone only.</p></div>
    <form id="limForm" novalidate>
    ${LIMIT_DEFS.map(d => {
      const changed = d.fields.some(([f]) => lim(d.key, f) !== DEFAULT_LIMITS[d.key][f]);
      return `<details class="sect" data-key="${d.key}"><summary><span class="grow">${esc(d.label)}${d.unit ? ` <span class="muted small">(${esc(d.unit)})</span>` : ''}</span>${changed ? '<span class="filled" style="color:var(--a)">Changed</span>' : ''}</summary>
        <div class="sect-body"><div class="grid2">${d.fields.map(([f, label, dv]) => `<div class="field"><label for="L_${d.key}_${f}">${esc(label)}</label>
          <input type="number" inputmode="decimal" step="any" id="L_${d.key}_${f}" value="${lim(d.key, f)}"><div class="hint">Default ${dv}</div></div>`).join('')}</div></div></details>`;
    }).join('')}
    <div class="sticky-save btn-row"><button type="button" class="btn light" id="limReset">Restore defaults</button><button type="submit" class="btn">Save limits</button></div>
    </form>${disclaimerHTML()}`;
  $('#limForm').onsubmit = async e => {
    e.preventDefault();
    const o = {};
    for (const d of LIMIT_DEFS) {
      const vals = {};
      d.fields.forEach(([f]) => { vals[f] = num($(`#L_${d.key}_${f}`).value); });
      const err = checkLimit(d, vals);
      if (err) { const det = document.querySelector(`details[data-key="${d.key}"]`); det.open = true; det.scrollIntoView({ block: 'center' }); toast(err, 4000); return; }
      d.fields.forEach(([f]) => { if (vals[f] !== DEFAULT_LIMITS[d.key][f]) { o[d.key] = o[d.key] || {}; o[d.key][f] = vals[f]; } });
    }
    limitOverrides = o;
    metaStamp.limits = Math.max(Date.now(), (metaStamp.limits || 0) + 1);
    await store.put('meta', { k: 'limits', o, updated: metaStamp.limits });
    markDirty('m', 'limits');
    toast('Limits saved'); go('settings');
  };
  $('#limReset').onclick = async () => {
    const ok = await confirmBox('Restore default limits?', 'All limits go back to the app defaults.', 'Restore');
    if (!ok) return;
    limitOverrides = {};
    metaStamp.limits = Math.max(Date.now(), (metaStamp.limits || 0) + 1);
    await store.put('meta', { k: 'limits', o: {}, updated: metaStamp.limits });
    markDirty('m', 'limits');
    toast('Default limits restored'); renderLimits();
  };
}

/* ---------------------------------------------------------
   17. Settings, profile, backup
   --------------------------------------------------------- */
function profileFormHTML(pr) {
  pr = pr || {};
  const c = pr.cond || {};
  return `<div class="field"><label for="p_name">Name</label><input type="text" id="p_name" value="${esc(pr.name || '')}" placeholder="Your name" autocomplete="name"></div>
    <div class="grid2">
      <div class="field"><label for="p_dob">Date of birth</label><input type="date" id="p_dob" value="${esc(pr.dob || '')}" max="${todayISO()}"></div>
      <div class="field"><label for="p_sex">Sex</label><select id="p_sex"><option value="">— Choose —</option>
        <option value="F" ${pr.sex === 'F' ? 'selected' : ''}>Female</option><option value="M" ${pr.sex === 'M' ? 'selected' : ''}>Male</option></select></div>
    </div>
    <div class="field"><label for="p_height">Height <span class="unit">(cm)</span></label><input type="number" inputmode="decimal" step="any" id="p_height" value="${pr.height || ''}" placeholder="e.g. 170"></div>
    <div class="field checks"><label>Known conditions <span class="unit">(adjust some targets)</span></label>
      <label><input type="checkbox" id="c_diabetes" ${c.diabetes ? 'checked' : ''}> Diabetes</label>
      <label><input type="checkbox" id="c_hypertension" ${c.hypertension ? 'checked' : ''}> Hypertension</label>
      <label><input type="checkbox" id="c_heart" ${c.heart ? 'checked' : ''}> Heart disease</label>
      <label><input type="checkbox" id="c_kidney" ${c.kidney ? 'checked' : ''}> Kidney disease</label>
    </div>`;
}
function readProfileForm() {
  const h = num($('#p_height').value);
  return {
    k: 'profile',
    name: $('#p_name').value.trim(),
    dob: $('#p_dob').value || '',
    sex: $('#p_sex').value || '',
    height: h && h >= 50 && h <= 250 ? h : null,
    cond: { diabetes: $('#c_diabetes').checked, hypertension: $('#c_hypertension').checked, heart: $('#c_heart').checked, kidney: $('#c_kidney').checked }
  };
}
async function saveProfile() {
  const pr = readProfileForm();
  if (pr.dob && ageAt(pr.dob) == null) { toast('Please check the date of birth'); return false; }
  pr.updated = Math.max(Date.now(), ((state.profile && state.profile.updated) || 0) + 1);
  await store.put('meta', pr);
  state.profile = pr;
  markDirty('m', 'profile');
  updateBadge();
  toast('Profile saved');
  return true;
}

function renderWelcome() {
  setTitle('Health Track');
  $('#backBtn').hidden = true;
  view().innerHTML = `<div class="card welcome">
      <img src="icons/icon-192.png" alt="">
      <h2>Welcome to Health Track</h2>
      <p class="muted">Record your annual health check results and follow them over the years with colour codes and graphs. Your data stays on this phone and the app works without internet.</p>
    </div>
    <div class="card"><h2>Your profile</h2>
      <p class="muted small" style="margin-top:0">Age and sex set the right limits (for example HDL, eGFR, PSA and screening).</p>
      ${profileFormHTML(state.profile)}
      <div class="btn-row"><button class="btn light" id="skipP">Skip for now</button><button class="btn" id="saveP">Save and continue</button></div>
    </div>${disclaimerHTML()}`;
  $('#saveP').onclick = async () => { if (await saveProfile()) go('home'); };
  $('#skipP').onclick = async () => { await store.put('meta', { k: 'welcomed', v: true }); go('home'); };
}

function renderSettings() {
  setTitle('Settings');
  const nLim = Object.keys(limitOverrides).length;
  view().innerHTML = `<div class="card"><h2>Profile</h2>${profileFormHTML(state.profile)}
      <button class="btn block" id="saveP">Save profile</button></div>

    <div class="card"><h2><span class="grow">My tests</span></h2>
      <p class="muted small" style="margin-top:0">Add any other test you track (for example TSH, vitamin D, uric acid, haemoglobin). Each gets colours and a graph.</p>
      ${customTests.map(t => `<div class="row" onclick="go('mytest/${t.id}')"><div class="lbl">${esc(t.label)}<small>${esc(t.unit || 'no unit')} · ${t.lo != null || t.hi != null ? `limits ${t.lo != null ? t.lo : '—'} to ${t.hi != null ? t.hi : '—'}` : 'no limits'}</small></div><span class="chev">&#8250;</span></div>`).join('')}
      <button class="btn ghost block" style="margin-top:8px" onclick="go('mytest/new')">+ Add a test</button></div>

    <div class="card">
      <div class="row" onclick="go('limits')"><div class="lbl">Limits for colour codes<small>${nLim ? nLim + ' changed from the defaults' : 'Using the app defaults'}</small></div><span class="chev">&#8250;</span></div>
      <div class="row" onclick="go('cloud')"><div class="lbl">Cloud backup and sync<small>${esc(syncSummary())}</small></div><span class="chev">&#8250;</span></div>
      <div class="row" onclick="go('report')"><div class="lbl">Report for doctor<small>Save your results as a PDF or print them</small></div><span class="chev">&#8250;</span></div>
    </div>

    <div class="card"><h2>Reminders</h2>
      <div class="field"><label for="s_dental">Dental check every</label>
        <select id="s_dental"><option value="12" ${settings.dentalMonths !== 6 ? 'selected' : ''}>12 months</option><option value="6" ${settings.dentalMonths === 6 ? 'selected' : ''}>6 months</option></select></div>
    </div>

    <div class="card"><h2>PIN lock</h2>
      <p class="muted small" style="margin-top:0">${pinRec ? 'A PIN is set. Health Track asks for it when you open the app or return after a minute away.' : 'Ask for a 4-digit PIN when the app opens, so others cannot see your results.'}</p>
      ${pinRec ? `<div class="btn-row"><button class="btn ghost" onclick="go('pin/change')">Change PIN</button><button class="btn light" onclick="go('pin/remove')">Remove PIN</button></div>`
        : `<button class="btn ghost block" onclick="go('pin/set')">Set a PIN</button>`}
    </div>

    <div class="card"><h2>Backup</h2>
      <p class="muted small" style="margin-top:0">${sync.enabled ? 'Cloud backup is on, but a backup file is still a good extra copy.' : 'Your results are stored only on this phone unless you turn on cloud backup.'} Save a backup file regularly and keep it somewhere safe (for example Google Drive or email it to yourself). The backup includes your tests, limits and settings, but not your PIN.</p>
      <div class="btn-row"><button class="btn ghost" id="exp">&#8681; Save backup</button><button class="btn ghost" id="imp">&#8679; Restore backup</button></div>
      <input type="file" id="impFile" accept=".json,application/json" hidden>
    </div>
    <div class="card"><h2>Danger zone</h2>
      <button class="btn danger block" id="wipe">Delete all data</button></div>
    <div class="card"><div class="row" onclick="go('about')"><div class="lbl">About Health Track<small>Version ${APP_VERSION} · sources of the limits</small></div><span class="chev">&#8250;</span></div></div>
    ${disclaimerHTML()}`;
  $('#saveP').onclick = saveProfile;
  $('#s_dental').onchange = async e => { settings.dentalMonths = Number(e.target.value); settings.updated = Math.max(Date.now(), (settings.updated || 0) + 1); await store.put('meta', settings); markDirty('m', 'settings'); updateBadge(); toast('Dental reminder updated'); };
  $('#exp').onclick = exportData;
  $('#imp').onclick = () => $('#impFile').click();
  $('#impFile').onchange = importData;
  $('#wipe').onclick = wipeAll;
}

function exportData() {
  const data = { app: 'Health Track', format: 2, version: APP_VERSION, exported: new Date().toISOString(), profile: state.profile, visits: sortedVisits(), custom: customTests, limits: limitOverrides, settings };
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `HealthTrack-backup-${todayISO()}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('Backup file saved to your Downloads');
}
async function importData(e) {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!f) return;
  let data;
  try { data = JSON.parse(await f.text()); } catch (err) { toast('That file is not a Health Track backup'); return; }
  if (!data || data.app !== 'Health Track' || !Array.isArray(data.visits)) { toast('That file is not a Health Track backup'); return; }
  const ok = await confirmBox('Restore this backup?', `It has ${data.visits.length} check date(s)${data.exported ? ' saved on ' + fmtDate(data.exported.slice(0, 10)) : ''}. It will replace everything currently in the app (your PIN stays as it is).`, 'Restore');
  if (!ok) return;
  const keepSync = sync, oldIds = state.visits.map(v => v.id), now = Date.now();
  await store.clear('visits'); await store.clear('meta');
  if (pinRec) await store.put('meta', pinRec);
  const newIds = new Set();
  for (const v of data.visits) { if (v && v.id && v.date && v.v) { v.updated = Math.max(v.updated || 0, now); await store.put('visits', v); newIds.add(v.id); } }
  if (data.profile) await store.put('meta', Object.assign({}, data.profile, { k: 'profile', updated: now }));
  if (Array.isArray(data.custom)) await store.put('meta', { k: 'custom', list: data.custom.filter(t => t && t.id && t.label), updated: now });
  if (data.limits && typeof data.limits === 'object') await store.put('meta', { k: 'limits', o: data.limits, updated: now });
  if (data.settings) await store.put('meta', Object.assign({}, data.settings, { k: 'settings', updated: now }));
  await store.put('meta', { k: 'welcomed', v: true });
  oldIds.forEach(id => { if (!newIds.has(id)) keepSync.tomb[id] = now; });
  await store.put('meta', keepSync);
  await loadAll();
  if (sync.enabled) { markAllDirty(); await saveSync(); scheduleSync(500); }
  toast('Backup restored');
  go('home');
}
async function wipeAll() {
  const ok = await confirmBox('Delete all data?', 'Your profile, results, tests, limits and PIN will be removed from this phone. Save a backup first if you may need them. If cloud backup is on, this phone signs out and your cloud copy is kept. This cannot be undone.', 'Delete everything', true);
  if (!ok) return;
  if (sync.enabled) await turnOffSync();
  await store.clear('visits'); await store.clear('meta');
  await loadAll();
  toast('All data deleted');
  go('welcome');
}

function renderAbout() {
  setTitle('About');
  view().innerHTML = `<div class="card about">
    <h2>Health Track</h2>
    <p class="muted" style="margin-top:0">Version ${APP_VERSION} · by Ndu Apps</p>
    <p>Health Track lets you record your annual health check results, see whether each one is normal, borderline or abnormal, follow your trends over the years, and keep track of when each check and screening test is next due. All values are in SI units.</p>
    <p><b>Your privacy:</b> your results are stored on this device. Nothing is sent anywhere unless you turn on cloud backup, which keeps a copy in your own private account (Google Firebase) that only you can open in the app when signed in. The PIN lock hides the app from others; it does not encrypt the data.</p>
    <h3>Where the default limits come from</h3>
    <ul>
      <li>Blood pressure: International Society of Hypertension (ISH) 2020 guideline</li>
      <li>Glucose and HbA1c: American Diabetes Association (ADA) Standards of Care</li>
      <li>Lipids: common international targets (ESC/EAS); tighter targets for diabetes or heart disease</li>
      <li>Kidney: KDIGO 2024 CKD guideline; eGFR by CKD-EPI 2021 (without race)</li>
      <li>BMI: World Health Organization; waist-to-height ratio below 0.5</li>
      <li>Liver and electrolytes: your laboratory's reference range when entered, otherwise typical adult ranges</li>
      <li>Eye pressure: usual normal range 10–21 mmHg</li>
      <li>PSA: age-specific upper limits</li>
      <li>Cancer screening intervals: WHO and national screening guidance</li>
    </ul>
    <p class="muted small">Limits shown are for adults and are general guides. You can change them in Settings, and your doctor may set different targets for you.</p>
  </div>${disclaimerHTML()}`;
}

/* ---------------------------------------------------------
   19. Cloud backup and sync (optional, off by default)
   Firebase Auth + Cloud Firestore on the free Spark plan.
   The Firebase library is only downloaded when the user turns this on.
   Firestore layout (only the signed-in user can read or write their own):
     users/{uid}                 profile, custom, limits, settings  ({data, updated} each)
     users/{uid}/visits/{id}     one check date (no photo); deleted:true when removed
     users/{uid}/photos/{id}     lab report photo (JPEG as text), only if photos are switched on
   Conflicts: the most recently saved version wins, record by record.
   --------------------------------------------------------- */
const META_SYNC_KEYS = ['profile', 'custom', 'limits', 'settings'];
const PHOTO_MAX_CHARS = 900000; // a Firestore document holds at most 1 MiB
let sync = null;
function blankSync() {
  return { k: 'sync', enabled: false, uid: null, email: null, photos: false, consentAt: 0, lastPulled: 0, lastSyncAt: 0, dirty: { v: {}, m: {}, t: {} }, tomb: {} };
}
let fb = null;                // { auth, fs }
const SERVER_TIME = () => firebase.firestore.FieldValue.serverTimestamp();
let syncBusy = false, syncTimer = null, syncStatus = '';

const cloudConfigured = () => !!(window.HT_FIREBASE_CONFIG && window.HT_FIREBASE_CONFIG.apiKey);

async function saveSync() { await store.put('meta', sync); }
function setSyncStatus(t) {
  syncStatus = t;
  const el = document.getElementById('syncStatus');
  if (el) el.textContent = t;
}
function syncSummary() {
  if (!sync.enabled) return 'Off';
  if (syncStatus && syncStatus !== 'Synced') return syncStatus;
  return sync.lastSyncAt ? 'On · last synced ' + fmtDateTime(sync.lastSyncAt) : 'On · not synced yet';
}
function fmtDateTime(ms) {
  const d = new Date(ms), p = n => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// Record that something changed locally and needs uploading
function markDirty(kind, id) {
  if (!sync) return;
  sync.dirty[kind][id] = 1;
  saveSync();
  if (sync.enabled) scheduleSync();
}
function markAllDirty() {
  state.visits.forEach(v => { sync.dirty.v[v.id] = 1; });
  Object.keys(sync.tomb).forEach(id => { sync.dirty.t[id] = 1; });
  META_SYNC_KEYS.forEach(k => { if (localMeta(k)) sync.dirty.m[k] = 1; });
}
function scheduleSync(ms) {
  if (!sync || !sync.enabled) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => syncNow(), ms == null ? 3000 : ms);
}

// Local meta records and their "updated" stamps
function localMeta(key) {
  if (key === 'profile') return state.profile ? { data: stripK(state.profile), updated: state.profile.updated || 1 } : null;
  if (key === 'custom') return customTests.length || metaStamp.custom ? { data: customTests, updated: metaStamp.custom || 1 } : null;
  if (key === 'limits') return Object.keys(limitOverrides).length || metaStamp.limits ? { data: limitOverrides, updated: metaStamp.limits || 1 } : null;
  if (key === 'settings') return { data: stripK(settings), updated: settings.updated || 1 };
  return null;
}
function stripK(o) { const c = Object.assign({}, o); delete c.k; return c; }
let metaStamp = { custom: 0, limits: 0 };
async function applyMeta(key, data, updated) {
  if (key === 'profile') { state.profile = Object.assign({}, data, { k: 'profile', updated }); await store.put('meta', state.profile); }
  if (key === 'custom') { customTests = Array.isArray(data) ? data : []; metaStamp.custom = updated; await store.put('meta', { k: 'custom', list: customTests, updated }); registerCustom(); }
  if (key === 'limits') { limitOverrides = data || {}; metaStamp.limits = updated; await store.put('meta', { k: 'limits', o: limitOverrides, updated }); }
  if (key === 'settings') { settings = Object.assign({ dentalMonths: 12 }, data, { k: 'settings', updated }); await store.put('meta', settings); }
}

// Firebase library, loaded on demand from the app's own folder
function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src));
    document.head.appendChild(s);
  });
}
async function ensureFirebase() {
  if (fb) return fb;
  if (!cloudConfigured()) throw new Error('not-configured');
  if (!window.firebase || !firebase.firestore) {
    if (!window.firebase) await loadScript('firebase/firebase-app-compat.js');
    if (!firebase.auth) await loadScript('firebase/firebase-auth-compat.js');
    if (!firebase.firestore) await loadScript('firebase/firebase-firestore-compat.js');
  }
  if (!firebase.apps.length) firebase.initializeApp(window.HT_FIREBASE_CONFIG);
  fb = { auth: firebase.auth(), fs: firebase.firestore() };
  return fb;
}
function waitForUser(auth) {
  return new Promise(res => { const un = auth.onAuthStateChanged(u => { un(); res(u); }); });
}
function authMessage(e) {
  const c = (e && e.code) || '';
  const M = {
    'auth/invalid-credential': 'Email or password is wrong.', 'auth/wrong-password': 'Email or password is wrong.',
    'auth/user-not-found': 'No account with that email. Tap "Create account" instead.',
    'auth/invalid-email': 'That email address does not look right.',
    'auth/email-already-in-use': 'An account with that email already exists. Tap "Sign in".',
    'auth/weak-password': 'Choose a password of at least 6 characters.',
    'auth/network-request-failed': 'No internet connection. Try again when you are online.',
    'auth/popup-closed-by-user': 'Sign-in was cancelled.', 'auth/cancelled-popup-request': 'Sign-in was cancelled.',
    'auth/popup-blocked': 'The sign-in window was blocked. Use email and password instead.',
    'auth/operation-not-supported-in-this-environment': 'Google sign-in is not available here. Use email and password instead.',
    'auth/unauthorized-domain': 'This web address is not yet allowed in Firebase (Authentication > Settings > Authorized domains).',
    'auth/operation-not-allowed': 'This sign-in method is not switched on in Firebase yet.',
    'auth/too-many-requests': 'Too many attempts. Please wait a few minutes and try again.'
  };
  if (e && e.message === 'not-configured') return 'Cloud backup is not set up in this copy of the app.';
  return M[c] || ('Something went wrong' + (c ? ' (' + c + ')' : '') + '. Please try again.');
}

// Make a photo small enough for one Firestore document
function shrinkPhoto(dataURL, maxSide, quality) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => resolve(null);
    img.src = dataURL;
  });
}
async function photoForCloud(p) {
  if (!p) return null;
  if (p.length <= PHOTO_MAX_CHARS) return p;
  for (const [side, q] of [[1200, 0.6], [1000, 0.55], [800, 0.5], [640, 0.45]]) {
    const s = await shrinkPhoto(p, side, q);
    if (s && s.length <= PHOTO_MAX_CHARS) return s;
  }
  return null;
}

function visitToRemote(v, photosOn) {
  return JSON.parse(JSON.stringify({
    date: v.date, v: v.v || {}, ranges: v.ranges || {}, note: v.note || '',
    bp: (v.bp || []).map(r => ({ s: r[0], d: r[1] })), // Firestore cannot store lists inside lists
    created: v.created || 0, updated: v.updated || 1,
    photoAt: v.photo ? (v.photoAt || 1) : null, hasPhoto: !!(photosOn && v.photo), deleted: false
  }));
}
function visitFromRemote(id, r, local) {
  const keepPhoto = local && local.photo && (local.photoAt || 1) === r.photoAt;
  return {
    id, date: r.date, v: r.v || {}, ranges: r.ranges || {}, note: r.note || '',
    bp: (r.bp || []).map(o => [o.s, o.d]), created: r.created || 0, updated: r.updated || 1,
    photoAt: r.photoAt || null, photo: keepPhoto ? local.photo : null
  };
}

async function syncNow(manual) {
  if (!sync || !sync.enabled || syncBusy) return;
  if (!navigator.onLine) { setSyncStatus('Waiting for internet'); return; }
  syncBusy = true; setSyncStatus('Syncing…');
  let changed = false;
  try {
    const { auth, fs } = await ensureFirebase();
    const user = await waitForUser(auth);
    if (!user || user.uid !== sync.uid) { setSyncStatus('Signed out. Open Cloud backup and sign in again.'); return; }
    const uref = fs.collection('users').doc(user.uid);

    // 1. Download check dates changed on other phones since the last sync
    // Uses the server's clock (serverAt), so phones with wrong clocks still sync. Small overlap is harmless.
    const since = firebase.firestore.Timestamp.fromMillis(Math.max(0, (sync.lastPulled || 0) - 5000));
    const snap = await uref.collection('visits').where('serverAt', '>', since).orderBy('serverAt').get();
    let maxPulled = sync.lastPulled || 0;
    for (const doc of snap.docs) {
      const id = doc.id, r = doc.data();
      const sa = r.serverAt && r.serverAt.toMillis ? r.serverAt.toMillis() : 0;
      if (sa > maxPulled) maxPulled = sa;
      const local = state.visits.find(v => v.id === id);
      const tomb = sync.tomb[id] || 0;
      if (r.deleted) {
        if (local && (local.updated || 0) <= r.updated) {
          await store.del('visits', id);
          state.visits = state.visits.filter(v => v.id !== id);
          delete sync.dirty.v[id]; changed = true;
        }
        if (tomb < r.updated) sync.tomb[id] = r.updated;
        continue;
      }
      if (tomb >= r.updated) continue;                       // deleted here more recently
      if (local && (local.updated || 0) >= r.updated) continue; // this phone has the newer copy
      const v = visitFromRemote(id, r, local);
      if (r.hasPhoto && !v.photo) {
        try { const ps = await uref.collection('photos').doc(id).get(); if (ps.exists) v.photo = ps.data().data || null; } catch (e) { /* photo stays empty */ }
      }
      if (!v.photo && local && local.photo && r.photoAt && !r.hasPhoto) v.photo = local.photo; // photo not uploaded from the other phone
      await store.put('visits', v);
      const i = state.visits.findIndex(x => x.id === id);
      if (i >= 0) state.visits[i] = v; else state.visits.push(v);
      delete sync.dirty.v[id]; delete sync.tomb[id];
      changed = true;
    }

    sync.lastPulled = maxPulled;

    // 2. Profile, my tests, limits and settings
    const us = await uref.get();
    const ud = us.exists ? (us.data() || {}) : {};
    for (const key of META_SYNC_KEYS) {
      const r = ud[key];
      if (!r || r.updated == null) continue;
      const l = localMeta(key);
      if (!l || r.updated > l.updated) { await applyMeta(key, r.data, r.updated); delete sync.dirty.m[key]; changed = true; }
    }

    // 3. Upload what changed on this phone
    let batch = fs.batch(), ops = 0, bytes = 0;
    const flush = async () => { if (ops) { await batch.commit(); batch = fs.batch(); ops = 0; bytes = 0; } };
    const add = async (fn, size) => { if (ops >= 400 || bytes + size > 8000000) await flush(); fn(batch); ops++; bytes += size; };

    for (const id of Object.keys(sync.dirty.t)) {
      const at = sync.tomb[id] || Date.now();
      await add(b => b.set(uref.collection('visits').doc(id), { deleted: true, updated: at, serverAt: SERVER_TIME() }), 100);
      await add(b => b.delete(uref.collection('photos').doc(id)), 50);
    }
    const pushedV = Object.keys(sync.dirty.v);
    for (const id of pushedV) {
      const v = state.visits.find(x => x.id === id);
      if (!v) continue;
      let cloudPhoto = null;
      if (sync.photos && v.photo) cloudPhoto = await photoForCloud(v.photo);
      const doc = visitToRemote(v, !!cloudPhoto);
      doc.serverAt = SERVER_TIME();
      await add(b => b.set(uref.collection('visits').doc(id), doc), 4000);
      if (cloudPhoto) await add(b => b.set(uref.collection('photos').doc(id), { data: cloudPhoto, updated: v.updated || 1 }), cloudPhoto.length);
      else await add(b => b.delete(uref.collection('photos').doc(id)), 50);
    }
    const metaOut = {};
    Object.keys(sync.dirty.m).forEach(k => { const l = localMeta(k); if (l) metaOut[k] = JSON.parse(JSON.stringify(l)); });
    if (Object.keys(metaOut).length) await add(b => b.set(uref, metaOut, { merge: true }), 20000);
    await flush();

    sync.dirty = { v: {}, m: {}, t: {} };
    sync.lastSyncAt = Date.now();
    await saveSync();
    setSyncStatus('Synced');
    if (manual) toast('Sync complete');
  } catch (e) {
    console.warn('sync', e);
    const offline = (e && (e.code === 'unavailable' || e.code === 'auth/network-request-failed')) || !navigator.onLine;
    setSyncStatus(offline ? 'Waiting for internet' : 'Sync failed: ' + (e.code || e.message || 'error') + '. Will try again.');
    if (manual) toast(offline ? 'No internet connection. Will sync when you are online.' : 'Sync failed. Please try again later.', 3500);
    await saveSync();
  } finally {
    syncBusy = false;
    if (changed) {
      updateBadge();
      const page = (location.hash || '#home').slice(1).split('/')[0];
      if (['home', 'history', 'reminders', 'param', 'visit', ''].includes(page)) route();
    }
  }
}

async function enableSync(user) {
  sync.enabled = true; sync.uid = user.uid; sync.email = user.email || '';
  sync.lastPulled = 0; sync.consentAt = sync.consentAt || Date.now();
  markAllDirty();
  await saveSync();
  await syncNow(true);
}
async function turnOffSync() {
  try { if (fb) await fb.auth.signOut(); } catch (e) {}
  const tomb = sync.tomb, photos = sync.photos;
  sync = blankSync(); sync.tomb = tomb; sync.photos = photos;
  await saveSync();
  setSyncStatus('');
}
async function deleteCloudCopy() {
  const { auth, fs } = await ensureFirebase();
  const user = await waitForUser(auth);
  if (!user) throw new Error('signed-out');
  const uref = fs.collection('users').doc(user.uid);
  for (const sub of ['visits', 'photos']) {
    const snap = await uref.collection(sub).get();
    let batch = fs.batch(), n = 0;
    for (const d of snap.docs) { batch.delete(d.ref || uref.collection(sub).doc(d.id)); if (++n >= 400) { await batch.commit(); batch = fs.batch(); n = 0; } }
    if (n) await batch.commit();
  }
  await uref.delete();
}

/* Cloud backup screen */
function renderCloud() {
  setTitle('Cloud backup');
  if (!cloudConfigured()) {
    view().innerHTML = `<div class="card"><h2>Cloud backup</h2><p class="muted">Cloud backup is not set up in this copy of the app yet. Your results are safe on this phone; use Save backup in Settings to keep a copy.</p></div>`;
    return;
  }
  if (sync.enabled) {
    view().innerHTML = `<div class="card"><h2><span class="grow">Cloud backup is on</span>${chip('g', 'On')}</h2>
        <div class="row static"><div class="lbl">Signed in as<small>${esc(sync.email || 'your account')}</small></div></div>
        <div class="row static"><div class="lbl">Status<small id="syncStatus">${esc(syncSummary())}</small></div></div>
        <button class="btn block" id="syncBtn" style="margin-top:8px">&#8635; Sync now</button>
        <p class="muted small" style="margin-bottom:0">Health Track syncs by itself when you open the app, after you save results and when the internet comes back. To use the same records on another phone, install Health Track there and sign in with the same account.</p>
      </div>
      <div class="card"><h2>Lab report photos</h2>
        <div class="checks"><label><input type="checkbox" id="photoSync" ${sync.photos ? 'checked' : ''}> Also back up lab report photos</label></div>
        <p class="muted small" style="margin:0">Photos are shrunk before upload. Leave this off to keep cloud space small; photos then stay on this phone only.</p>
      </div>
      <div class="card"><h2>Stop or delete</h2>
        <button class="btn light block" id="offBtn">Turn off and sign out</button>
        <p class="muted small">Keeps everything on this phone. Your cloud copy stays until you delete it.</p>
        <button class="btn danger block" id="delCloud">Delete my cloud copy</button>
        <p class="muted small" style="margin-bottom:0">Removes your results from the cloud and turns cloud backup off. Results on this phone are kept.</p>
      </div>${disclaimerHTML()}`;
    $('#syncBtn').onclick = () => syncNow(true);
    $('#photoSync').onchange = async e => {
      sync.photos = e.target.checked;
      state.visits.forEach(v => { if (v.photo) sync.dirty.v[v.id] = 1; });
      await saveSync(); syncNow();
      toast(sync.photos ? 'Photos will be backed up' : 'Photos will stay on this phone only');
    };
    $('#offBtn').onclick = async () => {
      const ok = await confirmBox('Turn off cloud backup?', 'This phone stops syncing and signs out. Your results stay on this phone and your cloud copy is kept.', 'Turn off');
      if (!ok) return;
      await turnOffSync(); toast('Cloud backup turned off'); renderCloud();
    };
    $('#delCloud').onclick = async () => {
      const ok = await confirmBox('Delete your cloud copy?', 'All Health Track records in your cloud account will be deleted for good, including from any other phone that syncs. Results on this phone are kept.', 'Delete cloud copy', true);
      if (!ok) return;
      if (!navigator.onLine) { toast('You need internet to delete the cloud copy'); return; }
      try { toast('Deleting…', 8000); await deleteCloudCopy(); await turnOffSync(); toast('Cloud copy deleted'); renderCloud(); }
      catch (e) { toast('Could not delete the cloud copy: ' + authMessage(e), 4000); }
    };
    return;
  }

  view().innerHTML = `<div class="card"><h2>Back up and sync your results</h2>
      <p>Cloud backup keeps a copy of your results in your own private online account, so you can restore them if you lose or change your phone, and use the same records on more than one phone.</p>
      <ul class="small">
        <li>What is stored: your profile, results, notes, your own tests, limits and settings. Lab report photos only if you choose.</li>
        <li>Where: Google Firebase servers, which may be outside Nigeria.</li>
        <li>Who can see it: only you, through the app. The database is run by Ndu Apps on Google Firebase and is not shared with anyone.</li>
        <li>Cost: free.</li>
        <li>You can turn it off or delete your cloud copy at any time.</li>
      </ul>
      <div class="checks"><label><input type="checkbox" id="consent"> I understand and agree to keep a copy of my health results in the cloud.</label></div>
    </div>
    <div class="card" id="signin" style="opacity:.5;pointer-events:none">
      <h2>Sign in</h2>
      <button class="btn block ghost" id="gBtn">Continue with Google</button>
      <p class="muted small" style="text-align:center;margin:10px 0">or use email and password</p>
      <div class="field"><label for="em">Email</label><input type="email" id="em" autocomplete="email" placeholder="you@example.com"></div>
      <div class="field"><label for="pw">Password</label><input type="password" id="pw" autocomplete="current-password" placeholder="At least 6 characters"></div>
      <div class="btn-row"><button class="btn" id="siBtn">Sign in</button><button class="btn ghost" id="caBtn">Create account</button></div>
      <button class="range-toggle" id="fpBtn" style="margin-top:8px">Forgot password?</button>
      <div class="err" id="authErr" hidden></div>
    </div>${disclaimerHTML()}`;
  const box = $('#signin');
  $('#consent').onchange = e => { box.style.opacity = e.target.checked ? 1 : .5; box.style.pointerEvents = e.target.checked ? 'auto' : 'none'; };
  const showErr = t => { const el = $('#authErr'); el.textContent = t; el.hidden = !t; };
  const done = async cred => {
    sync.consentAt = Date.now();
    toast('Signed in. Syncing your results…', 3000);
    await enableSync(cred.user);
    renderCloud();
  };
  const busy = async (fn) => {
    showErr('');
    if (!navigator.onLine) { showErr('No internet connection. Connect and try again.'); return; }
    box.style.pointerEvents = 'none';
    try { await fn(); } catch (e) { showErr(authMessage(e)); }
    finally { if (document.getElementById('signin')) box.style.pointerEvents = 'auto'; }
  };
  $('#gBtn').onclick = () => busy(async () => {
    const { auth } = await ensureFirebase();
    const cred = await auth.signInWithPopup(new firebase.auth.GoogleAuthProvider());
    await done(cred);
  });
  const emailPw = () => {
    const e = $('#em').value.trim(), p = $('#pw').value;
    if (!e || !p) throw { code: !e ? 'auth/invalid-email' : 'auth/weak-password' };
    return [e, p];
  };
  $('#siBtn').onclick = () => busy(async () => { const [e, p] = emailPw(); const { auth } = await ensureFirebase(); await done(await auth.signInWithEmailAndPassword(e, p)); });
  $('#caBtn').onclick = () => busy(async () => { const [e, p] = emailPw(); const { auth } = await ensureFirebase(); await done(await auth.createUserWithEmailAndPassword(e, p)); });
  $('#fpBtn').onclick = () => busy(async () => {
    const e = $('#em').value.trim();
    if (!e) { showErr('Type your email above first.'); return; }
    const { auth } = await ensureFirebase();
    await auth.sendPasswordResetEmail(e);
    toast('Password reset email sent. Check your inbox.', 4000);
  });
}

/* ---------------------------------------------------------
   18. Start-up, service worker, updates
   --------------------------------------------------------- */
async function loadAll() {
  state.profile = (await store.get('meta', 'profile')) || null;
  state.visits = (await store.all('visits')) || [];
  const c = await store.get('meta', 'custom');
  customTests = (c && Array.isArray(c.list)) ? c.list : [];
  const l = await store.get('meta', 'limits');
  limitOverrides = (l && l.o) || {};
  const s = await store.get('meta', 'settings');
  settings = Object.assign({ k: 'settings', dentalMonths: 12 }, s || {});
  pinRec = (await store.get('meta', 'pin')) || null;
  metaStamp = { custom: (c && c.updated) || 0, limits: (l && l.updated) || 0 };
  const sy = await store.get('meta', 'sync');
  sync = Object.assign(blankSync(), sy || {});
  sync.dirty = Object.assign({ v: {}, m: {}, t: {} }, sync.dirty || {});
  sync.tomb = sync.tomb || {};
  registerCustom();
}

function registerSW() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  // Only offer updates (and reload) when an older version was already running.
  // On the very first install there is nothing to update, and a reload could wipe what the user is typing.
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('service-worker.js').then(reg => {
    const showUpdate = w => {
      $('#updateBar').hidden = false;
      $('#updateBtn').onclick = () => w.postMessage('skipWaiting');
    };
    if (reg.waiting && hadController) showUpdate(reg.waiting);
    const track = w => w && w.addEventListener('statechange', () => {
      if (w.state === 'installed' && hadController) showUpdate(w);
    });
    if (reg.installing) track(reg.installing);
    reg.addEventListener('updatefound', () => track(reg.installing));
    setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
  }).catch(() => {});
  let refreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing || !hadController) return; refreshing = true; location.reload();
  });
}

async function init() {
  $('#verTag').textContent = 'v' + APP_VERSION;
  db = await openDB();
  if (!db) toast('Storage is not available in this browser. Results will be lost when you close the app.', 6000);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  await loadAll();
  if (pinRec) showLock();
  document.querySelectorAll('.bottomnav button').forEach(b => b.onclick = () => go(b.dataset.go));
  $('#backBtn').onclick = () => { if (history.length > 1) history.back(); else go('home'); };
  window.addEventListener('hashchange', route);
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (pinRec && hiddenAt && Date.now() - hiddenAt > 60000) showLock();
  });
  const welcomed = await store.get('meta', 'welcomed');
  if (!state.profile && !welcomed && !state.visits.length && !location.hash) location.hash = 'welcome';
  route();
  registerSW();
  // Cloud sync triggers (only when the user has turned it on)
  if (sync.enabled) scheduleSync(1500);
  window.addEventListener('online', () => scheduleSync(500));
  setInterval(() => scheduleSync(0), 10 * 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && sync.enabled && Date.now() - (sync.lastSyncAt || 0) > 120000) scheduleSync(800);
  });
}

document.addEventListener('DOMContentLoaded', init);
