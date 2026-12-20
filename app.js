/* =========================================================
   Health Track — Phase 1
   By Ndu Apps. All data is stored only on this device (IndexedDB).
   SI units throughout. British English.
   ========================================================= */
'use strict';

const APP_VERSION = '1.0.0';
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
  if (age < 50) return 2.5;
  if (age < 60) return 3.5;
  if (age < 70) return 4.5;
  return 6.5;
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
   6. Parameter definitions
   kind: num | sel | multi | text | derived
   --------------------------------------------------------- */
const P = {};
function def(key, o) { P[key] = Object.assign({ key, dp: 1, kind: 'num' }, o); }

// 1. Blood pressure (stored as the average of the readings)
def('bp_sys', { label: 'Systolic BP', unit: 'mmHg', dp: 0, min: 60, max: 260, kind: 'bp',
  bands: () => cuts([[null, 130, 'g'], [130, 140, 'a'], [140, null, 'r']]) });
def('bp_dia', { label: 'Diastolic BP', unit: 'mmHg', dp: 0, min: 30, max: 160, kind: 'bp',
  bands: () => cuts([[null, 85, 'g'], [85, 90, 'a'], [90, null, 'r']]) });

// 2. Glucose
def('fpg', { label: 'Fasting plasma glucose', unit: 'mmol/L', min: 1, max: 40,
  bands: () => cuts([[null, 5.6, 'g'], [5.6, 7.0, 'a'], [7.0, null, 'r']]) });
def('rpg', { label: 'Random plasma glucose', unit: 'mmol/L', min: 1, max: 50,
  bands: () => cuts([[null, 7.8, 'g'], [7.8, 11.1, 'a'], [11.1, null, 'r']]) });
def('hba1c', { label: 'HbA1c', unit: 'mmol/mol', dp: 0, min: 15, max: 200,
  hint: 'If your report gives %, the app shows both. Enter the mmol/mol value.',
  bands: () => cuts([[null, 39, 'g'], [39, 48, 'a'], [48, null, 'r']]),
  extra: v => `${round(v / 10.929 + 2.15, 1)}%` });

// 3. Lipids
def('tc', { label: 'Total cholesterol', unit: 'mmol/L', dp: 2, min: 1, max: 20,
  bands: () => cuts([[null, 5.2, 'g'], [5.2, 6.2, 'a'], [6.2, null, 'r']]) });
def('ldl', { label: 'LDL cholesterol', unit: 'mmol/L', dp: 2, min: 0.1, max: 15,
  bands: ctx => highRisk(ctx)
    ? cuts([[null, 1.8, 'g'], [1.8, 2.5 + EPS, 'a'], [2.5 + EPS, null, 'r']])
    : cuts([[null, 3.0, 'g'], [3.0, 4.0 + EPS, 'a'], [4.0 + EPS, null, 'r']]),
  note: ctx => highRisk(ctx) ? 'Tighter target used because diabetes or heart disease is ticked in your profile.' : '' });
def('hdl', { label: 'HDL cholesterol', unit: 'mmol/L', dp: 2, min: 0.1, max: 5,
  bands: ctx => { const c = ctx.sex === 'F' ? 1.2 : 1.0; return cuts([[null, c, 'r'], [c, null, 'g']]); } });
def('tg', { label: 'Triglycerides', unit: 'mmol/L', dp: 2, min: 0.1, max: 50,
  bands: () => cuts([[null, 1.7, 'g'], [1.7, 2.3, 'a'], [2.3, null, 'r']]) });
def('nonhdl', { label: 'Non-HDL cholesterol', unit: 'mmol/L', dp: 2, kind: 'derived', calcNote: 'Worked out: total cholesterol minus HDL',
  bands: ctx => highRisk(ctx)
    ? cuts([[null, 2.6, 'g'], [2.6, 3.4, 'a'], [3.4, null, 'r']])
    : cuts([[null, 4.0, 'g'], [4.0, 5.0, 'a'], [5.0, null, 'r']]) });

// 4. Kidney
def('creat', { label: 'Creatinine', unit: 'µmol/L', dp: 0, min: 20, max: 2000, lab: true,
  defRange: ctx => ctx.sex === 'F' ? [44, 80] : [62, 106],
  bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'generic', 0.1) });
def('egfr', { label: 'eGFR', unit: 'mL/min/1.73m²', dp: 0, kind: 'derived', calcNote: 'Worked out from creatinine, age and sex (CKD-EPI 2021)',
  bands: () => cuts([[null, 45, 'r'], [45, 60, 'a'], [60, null, 'g']]),
  extra: v => egfrStage(v) });
def('urea', { label: 'Urea', unit: 'mmol/L', min: 0.5, max: 80, lab: true,
  defRange: () => [2.5, 7.8], bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'generic', 0.25) });
def('na', { label: 'Sodium', unit: 'mmol/L', dp: 0, min: 100, max: 180, lab: true,
  defRange: () => [135, 145], bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'generic', 0.05) });
def('k', { label: 'Potassium', unit: 'mmol/L', min: 1.5, max: 9, lab: true,
  defRange: () => [3.5, 5.1], bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'generic', 0.1) });
def('cl', { label: 'Chloride', unit: 'mmol/L', dp: 0, min: 70, max: 140, lab: true,
  defRange: () => [98, 107], bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'generic', 0.05) });
def('acr', { label: 'Urine ACR', unit: 'mg/mmol', min: 0, max: 500,
  hint: 'Albumin-to-creatinine ratio',
  bands: () => cuts([[null, 3, 'g'], [3, 30 + EPS, 'a'], [30 + EPS, null, 'r']]),
  extra: v => v < 3 ? 'A1' : v <= 30 ? 'A2' : 'A3' });
def('kdigo', { label: 'KDIGO kidney risk', kind: 'derived', calcNote: 'From eGFR and urine ACR' });
def('u_pro', { label: 'Urine protein', kind: 'sel', options: URINE_OPTS, status: urineStatus, group: 'dip' });
def('u_glu', { label: 'Urine glucose', kind: 'sel', options: URINE_OPTS, status: urineStatus, group: 'dip' });
def('u_bld', { label: 'Urine blood', kind: 'sel', options: URINE_OPTS, status: urineStatus, group: 'dip' });
def('u_leu', { label: 'Urine leucocytes', kind: 'sel', options: URINE_OPTS, status: urineStatus, group: 'dip' });
def('u_nit', { label: 'Urine nitrites', kind: 'sel', options: NIT_OPTS, status: urineStatus, group: 'dip' });
def('u_ket', { label: 'Urine ketones', kind: 'sel', options: URINE_OPTS, status: urineStatus, group: 'dip' });
def('u_sg', { label: 'Specific gravity', kind: 'sel', options: SG_OPTS, status: () => 'i', group: 'dip' });
def('u_ph', { label: 'Urine pH', kind: 'sel', options: PH_OPTS, status: () => 'i', group: 'dip' });

// 5. Body measurements
def('weight', { label: 'Weight', unit: 'kg', min: 2, max: 300, status: () => 'i' });
def('height', { label: 'Height', unit: 'cm', dp: 0, min: 50, max: 250, status: () => 'i', hint: 'Filled in from your profile. Change it if needed.' });
def('waist', { label: 'Waist circumference', unit: 'cm', dp: 0, min: 30, max: 250, status: () => 'i', hint: 'Measured midway between the lowest rib and the top of the hip bone' });
def('bmi', { label: 'BMI', unit: 'kg/m²', kind: 'derived', calcNote: 'Worked out from weight and height',
  bands: () => cuts([[null, 18.5, 'a'], [18.5, 25, 'g'], [25, 30, 'a'], [30, null, 'r']]),
  extra: v => v < 18.5 ? 'Underweight' : v < 25 ? 'Healthy weight' : v < 30 ? 'Overweight' : 'Obesity' });
def('whtr', { label: 'Waist-to-height ratio', unit: '', dp: 2, kind: 'derived', calcNote: 'Worked out from waist and height',
  bands: () => cuts([[null, 0.5, 'g'], [0.5, 0.6, 'a'], [0.6, null, 'r']]) });

// 6. Liver
def('alt', { label: 'ALT', unit: 'U/L', dp: 0, min: 0, max: 5000, lab: true, defRange: () => [0, 40], bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'liver') });
def('ast', { label: 'AST', unit: 'U/L', dp: 0, min: 0, max: 5000, lab: true, defRange: () => [0, 40], bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'liver') });
def('alp', { label: 'ALP', unit: 'U/L', dp: 0, min: 0, max: 5000, lab: true, defRange: () => [30, 130], bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'liver') });
def('ggt', { label: 'GGT', unit: 'U/L', dp: 0, min: 0, max: 5000, lab: true, defRange: () => [0, 60], bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'liver') });
def('tbil', { label: 'Total bilirubin', unit: 'µmol/L', dp: 0, min: 0, max: 800, lab: true, defRange: () => [3, 21], bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'liver') });
def('alb', { label: 'Albumin', unit: 'g/L', dp: 0, min: 5, max: 70, lab: true, defRange: () => [35, 50], bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'protein') });
def('tp', { label: 'Total protein', unit: 'g/L', dp: 0, min: 20, max: 120, lab: true, defRange: () => [60, 80], bands: ctx => rangeBands(ctx.range[0], ctx.range[1], 'protein') });

// 7. Eye
def('va_r', { label: 'Visual acuity, right eye', kind: 'sel', options: VA_OPTS, status: vaStatus });
def('va_l', { label: 'Visual acuity, left eye', kind: 'sel', options: VA_OPTS, status: vaStatus });
def('iop_r', { label: 'Eye pressure, right', unit: 'mmHg', dp: 0, min: 2, max: 70,
  bands: () => cuts([[null, 10, 'a'], [10, 21 + EPS, 'g'], [21 + EPS, null, 'r']]) });
def('iop_l', { label: 'Eye pressure, left', unit: 'mmHg', dp: 0, min: 2, max: 70,
  bands: () => cuts([[null, 10, 'a'], [10, 21 + EPS, 'g'], [21 + EPS, null, 'r']]) });
def('eye_res', { label: 'Overall eye result', kind: 'sel', options: RESULT_OPTS, status: resultStatus });
def('eye_find', { label: 'Eye findings (fundus, other)', kind: 'text' });

// 8. Cancer screening
def('cerv', { label: 'Cervical screening', kind: 'sel', options: SCREEN_RES, status: resultStatus,
  typeKey: 'cerv_type', types: CERV_TYPES, applies: ctx => ctx.sex !== 'M' && (ctx.age == null || (ctx.age >= 25 && ctx.age <= 65)),
  hint: 'Women 25 to 65. Usually every 3 years after a normal Pap smear, or every 5 years after a negative HPV test.' });
def('cbe', { label: 'Clinical breast examination', kind: 'sel', options: SCREEN_RES, status: resultStatus,
  applies: ctx => ctx.sex !== 'M' && (ctx.age == null || ctx.age >= 25), hint: 'Women, yearly from 25.' });
def('mammo', { label: 'Breast imaging', kind: 'sel', options: SCREEN_RES, status: resultStatus,
  typeKey: 'mammo_type', types: MAMMO_TYPES, applies: ctx => ctx.sex !== 'M', hint: 'Mammogram every 2 years from 40.' });
def('psa', { label: 'PSA', unit: 'µg/L', dp: 2, min: 0, max: 1000,
  applies: ctx => ctx.sex !== 'F', hint: 'Men, yearly from 45. The limit used depends on age.',
  bands: ctx => { const L = psaLimit(ctx.age); return cuts([[null, L + EPS, 'g'], [L + EPS, null, 'r']]); },
  note: ctx => `Upper limit for age ${ctx.age == null ? '(age not set)' : ctx.age}: ${psaLimit(ctx.age)} µg/L` });
def('bowel', { label: 'Bowel cancer screening', kind: 'sel', options: SCREEN_RES, status: resultStatus,
  typeKey: 'bowel_type', types: BOWEL_TYPES, applies: () => true, hint: 'Optional. Everyone from 45.' });

// 9. Dental
def('den_res', { label: 'Overall dental result', kind: 'sel', options: RESULT_OPTS, status: resultStatus });
def('den_find', { label: 'Dental findings', kind: 'multi', options: DEN_FIND, status: () => 'i' });
def('den_note', { label: 'Dental notes', kind: 'text' });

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

const TOP = ['home', 'add', 'history', 'settings'];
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
    case 'welcome': renderWelcome(); break;
    default: renderHome();
  }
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
    updated: Date.now(),
    date: form.date.value || todayISO(),
    v: {}, ranges: {}, bp: [], photo: formPhoto || null,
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
   13. Settings, profile, backup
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
  await store.put('meta', pr);
  state.profile = pr;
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
  view().innerHTML = `<div class="card"><h2>Profile</h2>${profileFormHTML(state.profile)}
      <button class="btn block" id="saveP">Save profile</button></div>
    <div class="card"><h2>Backup</h2>
      <p class="muted small" style="margin-top:0">Your results are stored only on this phone. Save a backup file regularly and keep it somewhere safe (for example Google Drive or email it to yourself).</p>
      <div class="btn-row"><button class="btn ghost" id="exp">&#8681; Save backup</button><button class="btn ghost" id="imp">&#8679; Restore backup</button></div>
      <input type="file" id="impFile" accept=".json,application/json" hidden>
    </div>
    <div class="card"><h2>Danger zone</h2>
      <button class="btn danger block" id="wipe">Delete all data</button></div>
    <div class="card"><div class="row" onclick="go('about')"><div class="lbl">About Health Track<small>Version ${APP_VERSION} · sources of the limits</small></div><span class="chev">&#8250;</span></div></div>
    ${disclaimerHTML()}`;
  $('#saveP').onclick = saveProfile;
  $('#exp').onclick = exportData;
  $('#imp').onclick = () => $('#impFile').click();
  $('#impFile').onchange = importData;
  $('#wipe').onclick = wipeAll;
}

function exportData() {
  const data = { app: 'Health Track', format: 1, version: APP_VERSION, exported: new Date().toISOString(), profile: state.profile, visits: sortedVisits() };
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
  const ok = await confirmBox('Restore this backup?', `It has ${data.visits.length} check date(s)${data.exported ? ' saved on ' + fmtDate(data.exported.slice(0, 10)) : ''}. It will replace everything currently in the app.`, 'Restore');
  if (!ok) return;
  await store.clear('visits'); await store.clear('meta');
  for (const v of data.visits) { if (v && v.id && v.date && v.v) await store.put('visits', v); }
  if (data.profile) await store.put('meta', Object.assign({}, data.profile, { k: 'profile' }));
  await loadAll();
  toast('Backup restored');
  go('home');
}
async function wipeAll() {
  const ok = await confirmBox('Delete all data?', 'Your profile and all results will be removed from this phone. Save a backup first if you may need them. This cannot be undone.', 'Delete everything', true);
  if (!ok) return;
  await store.clear('visits'); await store.clear('meta');
  state.profile = null; state.visits = [];
  toast('All data deleted');
  go('welcome');
}

function renderAbout() {
  setTitle('About');
  view().innerHTML = `<div class="card about">
    <h2>Health Track</h2>
    <p class="muted" style="margin-top:0">Version ${APP_VERSION} · by Ndu Apps</p>
    <p>Health Track lets you record your annual health check results, see whether each one is normal, borderline or abnormal, and follow your trends over the years. All values are in SI units.</p>
    <p><b>Your privacy:</b> your results are stored only on this device. Nothing is sent to any server.</p>
    <h3>Where the default limits come from</h3>
    <ul>
      <li>Blood pressure: International Society of Hypertension (ISH) 2020 guideline</li>
      <li>Glucose and HbA1c: American Diabetes Association (ADA) Standards of Care</li>
      <li>Lipids: common international targets (ESC/EAS); tighter LDL target for diabetes or heart disease</li>
      <li>Kidney: KDIGO 2024 CKD guideline; eGFR by CKD-EPI 2021 (without race)</li>
      <li>BMI: World Health Organization; waist-to-height ratio below 0.5</li>
      <li>Liver and electrolytes: your laboratory's reference range when entered, otherwise typical adult ranges</li>
      <li>Eye pressure: usual normal range 10–21 mmHg</li>
      <li>PSA: age-specific upper limits</li>
      <li>Cancer screening: national and international screening guidance</li>
    </ul>
    <p class="muted small">Limits shown are for adults and are general guides. Your doctor may set different targets for you.</p>
  </div>${disclaimerHTML()}`;
}

/* ---------------------------------------------------------
   14. Start-up, service worker, updates
   --------------------------------------------------------- */
async function loadAll() {
  state.profile = (await store.get('meta', 'profile')) || null;
  state.visits = (await store.all('visits')) || [];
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
  document.querySelectorAll('.bottomnav button').forEach(b => b.onclick = () => go(b.dataset.go));
  $('#backBtn').onclick = () => { if (history.length > 1) history.back(); else go('home'); };
  window.addEventListener('hashchange', route);
  const welcomed = await store.get('meta', 'welcomed');
  if (!state.profile && !welcomed && !state.visits.length && !location.hash) location.hash = 'welcome';
  route();
  registerSW();
}

document.addEventListener('DOMContentLoaded', init);
