/* =========================================================
   Financial Calculator Engine
   Replicates Texas Instruments BA II Plus functionality
   ========================================================= */

'use strict';

// ============== STATE ==============
const state = {
  display: '0',
  entry: '',          // raw entry buffer
  entered: false,     // a number is currently being entered
  ans: 0,
  acc: 0,             // accumulator for arithmetic
  pendingOp: null,    // '+', '-', '*', '/', 'yx'
  isSecond: false,
  isInverse: false,
  bgnMode: false,     // BGN annuity mode
  pyValue: 1,         // Payments per year (P/Y)
  cyValue: 1,         // Compoundings per year (C/Y), default = P/Y
  decimals: 4,        // FORMAT digits
  memory: [0,0,0,0,0,0,0,0,0,0],
  pendingMem: null,   // 'STO' | 'RCL'

  // TVM
  tvm: { N: 0, IY: 0, PV: 0, PMT: 0, FV: 0 },

  // Cash flows
  cf: { CF0: 0, flows: [] /* {value,freq} */, irr: null, npv: null },

  // Worksheet
  ws: null,           // active worksheet object or null

  // Last operator-equals operands (for repeat with =)
  lastOp: null,
  lastOperand: null,
};

// ============== DOM ==============
const dispEl = document.getElementById('main-display');
const wsLineEl = document.getElementById('worksheet-line');
const hintEl = document.getElementById('hint-line');
const modeLabelEl = document.getElementById('mode-label');
const ind2nd = document.getElementById('ind-2nd');
const indInv = document.getElementById('ind-inv');
const indHyp = document.getElementById('ind-hyp');
const indBgn = document.getElementById('ind-bgn');
const indWs  = document.getElementById('ind-worksheet');

// ============== UTIL ==============
function formatNumber(num) {
  if (num === undefined || num === null || Number.isNaN(num)) return 'Error';
  if (!Number.isFinite(num)) return 'Error';
  const abs = Math.abs(num);
  if (abs !== 0 && (abs < 1e-6 || abs >= 1e10)) {
    // scientific notation
    return num.toExponential(state.decimals);
  }
  const fixed = num.toFixed(state.decimals);
  // trim trailing zeros but keep at least one decimal
  return fixed.replace(/(\.\d*?)0+$/,'$1').replace(/\.$/, '.');
}

function setDisplay(val) {
  if (typeof val === 'number') {
    state.display = formatNumber(val);
  } else {
    state.display = String(val);
  }
  dispEl.textContent = state.display;
}

function setHint(text) { hintEl.textContent = text || ''; }
function setWsLine(text) { wsLineEl.textContent = text || ''; }
function setModeLabel(text) { modeLabelEl.textContent = text || ''; }

function getEntryAsNumber() {
  if (state.entered && state.entry !== '') {
    return parseFloat(state.entry);
  }
  return parseFloat(state.display) || 0;
}

function clearEntry() {
  state.entry = '';
  state.entered = false;
}

function updateIndicators() {
  ind2nd.classList.toggle('active', state.isSecond);
  indInv.classList.toggle('active', state.isInverse);
  indBgn.classList.toggle('active', state.bgnMode);
  document.querySelector('[data-key="2ND"]').classList.toggle('active', state.isSecond);
}

function flashHint(msg) {
  setHint(msg);
}

// ============== NUMBER ENTRY ==============
function inputDigit(d) {
  if (state.ws) {
    wsHandleDigit(d);
    return;
  }
  if (!state.entered) {
    state.entry = (d === '.') ? '0.' : d;
    state.entered = true;
  } else {
    if (d === '.' && state.entry.includes('.')) return;
    if (state.entry.length >= 12) return;
    state.entry += d;
  }
  setDisplay(state.entry);
  setHint('');
}

function toggleSign() {
  if (state.ws) { wsHandleSign(); return; }
  if (state.entered) {
    if (state.entry.startsWith('-')) state.entry = state.entry.slice(1);
    else state.entry = '-' + state.entry;
    setDisplay(state.entry);
  } else {
    const n = parseFloat(state.display) || 0;
    setDisplay(-n);
  }
}

// ============== ARITHMETIC ==============
function performPending() {
  if (!state.pendingOp) return;
  const b = getEntryAsNumber();
  const a = state.acc;
  let r = 0;
  switch (state.pendingOp) {
    case '+': r = a + b; break;
    case '-': r = a - b; break;
    case '*': r = a * b; break;
    case '/': r = b === 0 ? NaN : a / b; break;
    case 'yx': r = Math.pow(a, b); break;
    default: r = b;
  }
  state.acc = r;
  state.lastOp = state.pendingOp;
  state.lastOperand = b;
  setDisplay(r);
  state.pendingOp = null;
  clearEntry();
}

function applyOp(op) {
  if (state.entered || state.pendingOp === null) {
    if (state.pendingOp) {
      performPending();
    } else {
      state.acc = getEntryAsNumber();
    }
  }
  state.pendingOp = op;
  clearEntry();
  setHint(`pending: ${op === 'yx' ? 'y^x' : op}`);
}

function pressEquals() {
  if (state.pendingOp) {
    performPending();
    state.ans = state.acc;
  } else if (state.lastOp && state.lastOperand !== null) {
    // repeat last
    state.acc = getEntryAsNumber();
    state.pendingOp = state.lastOp;
    state.entry = String(state.lastOperand);
    state.entered = true;
    performPending();
    state.ans = state.acc;
  } else {
    state.ans = getEntryAsNumber();
    setDisplay(state.ans);
  }
  setHint('');
}

// ============== UNARY OPS ==============
function unary(fn, label) {
  const x = getEntryAsNumber();
  const r = fn(x);
  state.acc = r;
  state.ans = r;
  setDisplay(r);
  clearEntry();
  setHint(label || '');
}

// ============== TVM ENGINE ==============
// Solves any one TVM variable given the other four.
// Convention (BA II Plus): PV + PMT*annuity + FV*disc = 0  (cash-flow sign)
// Specifically: PV + PMT * [(1-(1+i)^-N)/i] * (1 + i*bgn) + FV/(1+i)^N = 0
// where i = (I/Y / 100) / C/Y  effectively -- here we use periodic rate
//       = (I/Y/100) / (C/Y / P/Y) doing P/Y conversion
// We follow the standard simplification: treat i as periodic rate per payment period.
// i_periodic = (1 + (I/Y/100)/CY)^(CY/PY) - 1  — for C/Y != P/Y compounding.
function periodicRate(iyPct) {
  const iy = iyPct / 100;
  if (state.cyValue === state.pyValue) {
    return iy / state.pyValue;
  }
  // Compound to periodic rate per payment period
  return Math.pow(1 + iy / state.cyValue, state.cyValue / state.pyValue) - 1;
}

function tvmFV_from_others(N, i, PV, PMT, bgn) {
  // FV equation rearranged: FV = -[PV*(1+i)^N + PMT*(1+i*bgn)*((1+i)^N - 1)/i]
  if (i === 0) {
    return -(PV + PMT * N);
  }
  const f = Math.pow(1 + i, N);
  const annuity = ((f - 1) / i) * (1 + i * (bgn ? 1 : 0));
  return -(PV * f + PMT * annuity);
}
function tvmPV_from_others(N, i, PMT, FV, bgn) {
  if (i === 0) return -(PMT * N + FV);
  const f = Math.pow(1 + i, N);
  const annuity = ((f - 1) / i) * (1 + i * (bgn ? 1 : 0));
  return -(PMT * annuity + FV) / f;
}
function tvmPMT_from_others(N, i, PV, FV, bgn) {
  if (i === 0) return -(PV + FV) / N;
  const f = Math.pow(1 + i, N);
  const annuityFactor = ((f - 1) / i) * (1 + i * (bgn ? 1 : 0));
  return -(PV * f + FV) / annuityFactor;
}
function tvmN_from_others(i, PV, PMT, FV, bgn) {
  if (i === 0) {
    if (PMT === 0) return NaN;
    return -(PV + FV) / PMT;
  }
  const adjPMT = PMT * (1 + i * (bgn ? 1 : 0));
  const num = adjPMT - i * FV;
  const den = adjPMT + i * PV;
  if (num <= 0 || den <= 0) return NaN;
  return Math.log(num / den) / Math.log(1 + i);
}
function tvmIY_from_others(N, PV, PMT, FV, bgn) {
  // Newton's method for i, then convert to I/Y
  const f = (i) => {
    if (i === 0) return PV + PMT * N + FV;
    const factor = Math.pow(1 + i, N);
    const annuity = ((factor - 1) / i) * (1 + i * (bgn ? 1 : 0));
    return PV * factor + PMT * annuity + FV;
  };
  // Binary search bracketing
  let lo = -0.9999, hi = 10;
  let fLo = f(lo), fHi = f(hi);
  // Try to find a sign change
  if (fLo * fHi > 0) {
    // try expanding hi
    let extended = false;
    for (let ehi = 100; ehi <= 1e6; ehi *= 10) {
      if (f(ehi) * fLo < 0) { hi = ehi; fHi = f(hi); extended = true; break; }
    }
    if (!extended) {
      // try lo near -1
      for (let elo = -0.9999; elo > -0.999999; elo = elo - (1-elo)*0.5) {
        if (f(elo) * fHi < 0) { lo = elo; fLo = f(lo); extended = true; break; }
      }
      if (!extended) return NaN;
    }
  }
  for (let k = 0; k < 200; k++) {
    const mid = (lo + hi) / 2;
    const fm = f(mid);
    if (Math.abs(fm) < 1e-10) { return mid * state.pyValue * 100; }
    if (fm * fLo < 0) { hi = mid; fHi = fm; } else { lo = mid; fLo = fm; }
    if (Math.abs(hi - lo) < 1e-12) break;
  }
  const i = (lo + hi) / 2;
  return i * state.pyValue * 100;
}

function computeTVM(target) {
  const t = state.tvm;
  const i = periodicRate(t.IY);
  const bgn = state.bgnMode;
  let result;
  switch (target) {
    case 'N':   result = tvmN_from_others(i, t.PV, t.PMT, t.FV, bgn); t.N = result; break;
    case 'IY':  result = tvmIY_from_others(t.N, t.PV, t.PMT, t.FV, bgn); t.IY = result; break;
    case 'PV':  result = tvmPV_from_others(t.N, i, t.PMT, t.FV, bgn); t.PV = result; break;
    case 'PMT': result = tvmPMT_from_others(t.N, i, t.PV, t.FV, bgn); t.PMT = result; break;
    case 'FV':  result = tvmFV_from_others(t.N, i, t.PV, t.PMT, bgn); t.FV = result; break;
  }
  setDisplay(result);
  state.ans = result;
  setHint(`Computed ${target} = ${formatNumber(result)}`);
}

// ============== WORKSHEETS ==============
// A worksheet is an object with label, fields[], handlers
// fields: { label, key, value, readOnly, computable }
function startWorksheet(ws) {
  state.ws = ws;
  state.ws.idx = 0;
  state.ws.editing = false;
  state.ws.entryBuf = '';
  indWs.textContent = ws.title;
  setModeLabel(ws.title);
  renderWorksheet();
}
function exitWorksheet() {
  state.ws = null;
  indWs.textContent = '';
  setModeLabel('');
  setWsLine('');
  setHint('Exited worksheet');
}
function renderWorksheet() {
  if (!state.ws) return;
  const ws = state.ws;
  const f = ws.fields[ws.idx];
  setWsLine(f.label);
  if (ws.editing && ws.entryBuf !== '') {
    setDisplay(ws.entryBuf);
  } else {
    setDisplay(f.value);
  }
  let h = '';
  if (f.computable) h = 'CPT to compute';
  else if (f.readOnly) h = 'read-only';
  else h = 'ENTER to set';
  setHint(`${ws.idx+1}/${ws.fields.length} • ${h}`);
}
function wsNext() {
  if (!state.ws) return;
  state.ws.idx = (state.ws.idx + 1) % state.ws.fields.length;
  state.ws.editing = false;
  state.ws.entryBuf = '';
  renderWorksheet();
}
function wsPrev() {
  if (!state.ws) return;
  state.ws.idx = (state.ws.idx - 1 + state.ws.fields.length) % state.ws.fields.length;
  state.ws.editing = false;
  state.ws.entryBuf = '';
  renderWorksheet();
}
function wsHandleDigit(d) {
  if (!state.ws) return;
  const f = state.ws.fields[state.ws.idx];
  if (f.readOnly) { flashHint('field is read-only'); return; }
  if (!state.ws.editing) {
    state.ws.entryBuf = (d === '.') ? '0.' : d;
    state.ws.editing = true;
  } else {
    if (d === '.' && state.ws.entryBuf.includes('.')) return;
    state.ws.entryBuf += d;
  }
  setDisplay(state.ws.entryBuf);
}
function wsHandleSign() {
  if (!state.ws) return;
  if (state.ws.editing) {
    if (state.ws.entryBuf.startsWith('-')) state.ws.entryBuf = state.ws.entryBuf.slice(1);
    else state.ws.entryBuf = '-' + state.ws.entryBuf;
    setDisplay(state.ws.entryBuf);
  } else {
    const f = state.ws.fields[state.ws.idx];
    if (!f.readOnly) {
      f.value = -f.value;
      if (state.ws.onChange) state.ws.onChange(f);
      renderWorksheet();
    }
  }
}
function wsEnter() {
  if (!state.ws) return;
  const f = state.ws.fields[state.ws.idx];
  if (f.readOnly) { flashHint('read-only'); return; }
  if (state.ws.editing && state.ws.entryBuf !== '') {
    f.value = parseFloat(state.ws.entryBuf) || 0;
  } else {
    // commit current display
    f.value = parseFloat(state.display) || 0;
  }
  state.ws.editing = false;
  state.ws.entryBuf = '';
  if (state.ws.onChange) state.ws.onChange(f);
  setHint(`${f.label} = ${formatNumber(f.value)}`);
  setDisplay(f.value);
}
function wsCompute() {
  if (!state.ws) return;
  const f = state.ws.fields[state.ws.idx];
  if (!f.computable) { flashHint('not computable'); return; }
  if (state.ws.compute) state.ws.compute(f);
}

// === Specific worksheets ===

// ICONV — interest conversion (NOM <-> EFF given C/Y)
function wsICONV() {
  const ws = {
    title: 'I.CONV',
    fields: [
      { label: 'NOM', key: 'NOM', value: 0 },
      { label: 'EFF', key: 'EFF', value: 0 },
      { label: 'C/Y', key: 'CY',  value: state.cyValue },
    ],
    onChange(f) {},
    compute(f) {
      const NOM = ws.fields[0].value;
      const EFF = ws.fields[1].value;
      const CY  = ws.fields[2].value;
      if (CY <= 0) { flashHint('C/Y must be > 0'); return; }
      if (f.key === 'EFF') {
        const eff = (Math.pow(1 + (NOM/100)/CY, CY) - 1) * 100;
        f.value = eff; state.ans = eff;
      } else if (f.key === 'NOM') {
        const nom = (Math.pow(1 + EFF/100, 1/CY) - 1) * CY * 100;
        f.value = nom; state.ans = nom;
      } else {
        flashHint('cannot compute C/Y'); return;
      }
      renderWorksheet();
    }
  };
  ws.fields[0].computable = true;
  ws.fields[1].computable = true;
  startWorksheet(ws);
}

// AMORT
function wsAMORT() {
  const ws = {
    title: 'AMORT',
    fields: [
      { label: 'P1', key: 'P1', value: 1 },
      { label: 'P2', key: 'P2', value: 1 },
      { label: 'BAL', key: 'BAL', value: 0, readOnly: true },
      { label: 'PRN', key: 'PRN', value: 0, readOnly: true },
      { label: 'INT', key: 'INT', value: 0, readOnly: true },
    ],
    onChange() { recalc(); },
  };
  function recalc() {
    const P1 = Math.max(1, Math.round(ws.fields[0].value));
    const P2 = Math.max(P1, Math.round(ws.fields[1].value));
    const t = state.tvm;
    const i = periodicRate(t.IY);
    let bal = t.PV;
    let totalPrn = 0;
    let totalInt = 0;
    for (let k = 1; k <= P2; k++) {
      // For each period: interest = bal * i, principal = -PMT - interest (BA II convention)
      // (assuming end-of-period; BGN handled too)
      let intPaid;
      if (state.bgnMode && k === 1) {
        intPaid = 0; // first BGN period has no accrued interest
      } else {
        intPaid = bal * i;
      }
      const prnPaid = -t.PMT - intPaid;
      bal = bal + prnPaid;
      if (k >= P1) { totalPrn += prnPaid; totalInt += intPaid; }
    }
    ws.fields[2].value = bal + (state.bgnMode ? 0 : 0);
    ws.fields[3].value = totalPrn;
    ws.fields[4].value = totalInt;
  }
  recalc();
  startWorksheet(ws);
}

// BOND — basic bond pricing (between coupon dates not implemented; uses periodic)
function wsBOND() {
  const ws = {
    title: 'BOND',
    fields: [
      { label: 'SDT (yrs to maturity)', key: 'YRS', value: 5 },
      { label: 'CPN %', key: 'CPN', value: 5 },
      { label: 'RDV (redemption per 100)', key: 'RDV', value: 100 },
      { label: 'C/Y (coupons/yr)', key: 'CY', value: 2 },
      { label: 'YLD %', key: 'YLD', value: 5 },
      { label: 'PRI', key: 'PRI', value: 0, computable: true },
    ],
    onChange(){},
    compute(f) {
      const Y = ws.fields[0].value;
      const C = ws.fields[1].value;
      const RDV = ws.fields[2].value;
      const CY = ws.fields[3].value;
      const YLD = ws.fields[4].value;
      if (CY <= 0 || Y <= 0) { flashHint('check inputs'); return; }
      const N = Y * CY;
      const i = (YLD/100) / CY;
      const C_pmt = (C/100) * 100 / CY; // coupon per period per 100 face
      let pv = 0;
      if (i === 0) pv = C_pmt * N + RDV;
      else {
        const ann = (1 - Math.pow(1+i, -N)) / i;
        pv = C_pmt * ann + RDV / Math.pow(1+i, N);
      }
      f.value = pv; state.ans = pv;
      renderWorksheet();
    }
  };
  startWorksheet(ws);
}

// DEPR — depreciation (SL, SYD, DB)
function wsDEPR() {
  const ws = {
    title: 'DEPR',
    fields: [
      { label: 'METHOD (1=SL,2=SYD,3=DB)', key: 'M', value: 1 },
      { label: 'LIFE (yrs)', key: 'LIFE', value: 5 },
      { label: 'M01 (start month 1-12)', key: 'M01', value: 1 },
      { label: 'YR (which year)', key: 'YR', value: 1 },
      { label: 'COST', key: 'COST', value: 0 },
      { label: 'SAL (salvage)', key: 'SAL', value: 0 },
      { label: 'DB factor (200=DDB, 150=1.5)', key: 'DBF', value: 200 },
      { label: 'DEP (depreciation)', key: 'DEP', value: 0, readOnly: true },
      { label: 'RBV (remaining book val)', key: 'RBV', value: 0, readOnly: true },
      { label: 'RDV (remaining depr value)', key: 'RDV', value: 0, readOnly: true },
    ],
    onChange(){ recalc(); }
  };
  function recalc() {
    const M = Math.round(ws.fields[0].value);
    const LIFE = ws.fields[1].value;
    const YR = Math.round(ws.fields[3].value);
    const COST = ws.fields[4].value;
    const SAL = ws.fields[5].value;
    const DBF = ws.fields[6].value / 100;
    if (LIFE <= 0 || YR < 1 || YR > Math.ceil(LIFE)) { return; }
    let dep = 0, bv = COST;
    if (M === 1) {
      // Straight Line
      const annual = (COST - SAL) / LIFE;
      dep = annual;
      bv = COST - annual * YR;
    } else if (M === 2) {
      // Sum-of-Years-Digits
      const n = Math.ceil(LIFE);
      const sum = n * (n+1) / 2;
      dep = (COST - SAL) * (n - YR + 1) / sum;
      let cum = 0;
      for (let k = 1; k <= YR; k++) cum += (COST - SAL) * (n - k + 1) / sum;
      bv = COST - cum;
    } else if (M === 3) {
      // Declining Balance (with switch-over not implemented; pure DB)
      const rate = DBF / LIFE;
      let curr = COST;
      for (let k = 1; k <= YR; k++) {
        const d = curr * rate;
        if (k === YR) dep = d;
        curr -= d;
      }
      bv = curr;
      if (bv < SAL) { dep -= (SAL - bv); bv = SAL; }
    }
    ws.fields[7].value = dep;
    ws.fields[8].value = bv;
    ws.fields[9].value = bv - SAL;
  }
  recalc();
  startWorksheet(ws);
}

// PROFIT — Cost-Sell-Margin (gross profit margin %)
function wsPROFIT() {
  const ws = {
    title: 'PROFIT',
    fields: [
      { label: 'CST (cost)', key: 'CST', value: 0, computable: true },
      { label: 'SEL (selling price)', key: 'SEL', value: 0, computable: true },
      { label: 'MAR (margin %)', key: 'MAR', value: 0, computable: true },
    ],
    onChange(){},
    compute(f) {
      const CST = ws.fields[0].value;
      const SEL = ws.fields[1].value;
      const MAR = ws.fields[2].value;
      if (f.key === 'MAR') {
        if (SEL === 0) { flashHint('SEL=0'); return; }
        f.value = (SEL - CST) / SEL * 100;
      } else if (f.key === 'SEL') {
        if (MAR === 100) { flashHint('MAR=100%'); return; }
        f.value = CST / (1 - MAR/100);
      } else if (f.key === 'CST') {
        f.value = SEL * (1 - MAR/100);
      }
      state.ans = f.value;
      renderWorksheet();
    }
  };
  startWorksheet(ws);
}

// BRKEVN — Breakeven analysis  PFT = Q*(P - VC) - FC
function wsBRKEVN() {
  const ws = {
    title: 'BRKEVN',
    fields: [
      { label: 'FC (fixed cost)', key: 'FC', value: 0, computable: true },
      { label: 'VC (variable cost/unit)', key: 'VC', value: 0, computable: true },
      { label: 'P (price/unit)', key: 'P', value: 0, computable: true },
      { label: 'PFT (profit)', key: 'PFT', value: 0, computable: true },
      { label: 'Q (quantity)', key: 'Q', value: 0, computable: true },
    ],
    onChange(){},
    compute(f) {
      const FC = ws.fields[0].value;
      const VC = ws.fields[1].value;
      const P = ws.fields[2].value;
      const PFT = ws.fields[3].value;
      const Q = ws.fields[4].value;
      const m = P - VC;
      if (f.key === 'Q') {
        if (m === 0) { flashHint('P-VC=0'); return; }
        f.value = (FC + PFT) / m;
      } else if (f.key === 'PFT') {
        f.value = Q * m - FC;
      } else if (f.key === 'FC') {
        f.value = Q * m - PFT;
      } else if (f.key === 'P') {
        if (Q === 0) { flashHint('Q=0'); return; }
        f.value = (FC + PFT)/Q + VC;
      } else if (f.key === 'VC') {
        if (Q === 0) { flashHint('Q=0'); return; }
        f.value = P - (FC + PFT)/Q;
      }
      state.ans = f.value;
      renderWorksheet();
    }
  };
  startWorksheet(ws);
}

// DATE worksheet — days between dates / day-count
function wsDATE() {
  // Stored as serial day numbers
  const ws = {
    title: 'DATE',
    fields: [
      { label: 'DT1 (MM.DDYY)', key: 'D1', value: 1.0125 },  // 01.01.2025 default
      { label: 'DT2 (MM.DDYY)', key: 'D2', value: 1.0125 },
      { label: 'DBD (days between, ACT)', key: 'DBD', value: 0, computable: true, readOnly: false },
      { label: 'DBD/360 (30/360)', key: 'D360', value: 0, computable: true },
    ],
    onChange(){},
    compute(f) {
      const d1 = parseDate(ws.fields[0].value);
      const d2 = parseDate(ws.fields[1].value);
      if (!d1 || !d2) { flashHint('invalid date format MM.DDYY'); return; }
      if (f.key === 'DBD') {
        const ms = (d2 - d1);
        f.value = Math.round(ms / 86400000);
      } else if (f.key === 'D360') {
        // 30/360 day count
        let y1 = d1.getFullYear(), m1 = d1.getMonth()+1, dd1 = d1.getDate();
        let y2 = d2.getFullYear(), m2 = d2.getMonth()+1, dd2 = d2.getDate();
        if (dd1 === 31) dd1 = 30;
        if (dd2 === 31 && dd1 === 30) dd2 = 30;
        f.value = (y2-y1)*360 + (m2-m1)*30 + (dd2-dd1);
      }
      state.ans = f.value;
      renderWorksheet();
    }
  };
  function parseDate(num) {
    // BA II Plus uses MM.DDYY (e.g., 12.3125 = Dec 31, 2025 — interprets year < 50 as 20yy, else 19yy in classic, but we'll just take as 20yy for modern use)
    const s = num.toFixed(6);
    const dot = s.indexOf('.');
    if (dot < 0) return null;
    const mm = parseInt(s.slice(0, dot), 10);
    const rest = s.slice(dot+1).padEnd(4,'0');
    const dd = parseInt(rest.slice(0,2), 10);
    const yy = parseInt(rest.slice(2,4), 10);
    const year = yy < 50 ? 2000 + yy : 1900 + yy;
    if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
    return new Date(year, mm-1, dd);
  }
  startWorksheet(ws);
}

// STATS / DATA
const dataSet = { xs: [], ys: [] };
let statMode = 'LIN'; // LIN, Ln, EXP, PWR

function wsDATA() {
  const ws = {
    title: 'DATA',
    fields: [],
    onChange() {},
  };
  function rebuild() {
    ws.fields = [];
    const n = Math.max(1, dataSet.xs.length + 1);
    for (let i = 0; i < n; i++) {
      ws.fields.push({ label: `X${i+1}`, key:`X${i}`, value: dataSet.xs[i] ?? 0 });
      ws.fields.push({ label: `Y${i+1}`, key:`Y${i}`, value: dataSet.ys[i] ?? 1 });
    }
  }
  ws.onChange = (f) => {
    const m = f.key.match(/^([XY])(\d+)$/);
    if (!m) return;
    const idx = parseInt(m[2],10);
    while (dataSet.xs.length <= idx) { dataSet.xs.push(0); dataSet.ys.push(1); }
    if (m[1] === 'X') dataSet.xs[idx] = f.value;
    else dataSet.ys[idx] = f.value;
    rebuild();
    state.ws.fields = ws.fields;
  };
  rebuild();
  startWorksheet(ws);
}

function wsSTAT() {
  const ws = {
    title: `STAT (${statMode})`,
    fields: [
      { label: 'n', key: 'n', value: 0, readOnly: true },
      { label: 'x̄ (mean of X)', key: 'mx', value: 0, readOnly: true },
      { label: 'Sx (sample sd)', key: 'sx', value: 0, readOnly: true },
      { label: 'σx (pop sd)', key: 'sgx', value: 0, readOnly: true },
      { label: 'ȳ (mean of Y)', key: 'my', value: 0, readOnly: true },
      { label: 'Sy', key: 'sy', value: 0, readOnly: true },
      { label: 'σy', key: 'sgy', value: 0, readOnly: true },
      { label: 'a (intercept)', key: 'a', value: 0, readOnly: true },
      { label: 'b (slope)', key: 'b', value: 0, readOnly: true },
      { label: 'r (correlation)', key: 'r', value: 0, readOnly: true },
    ],
    onChange(){}
  };
  // Compute stats
  const xs = dataSet.xs.slice(0, dataSet.xs.length);
  const ys = dataSet.ys.slice(0, dataSet.ys.length);
  const n = xs.length;
  if (n > 0) {
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
    let xm = xs.slice(), ym = ys.slice();
    if (statMode === 'Ln' || statMode === 'PWR') xm = xm.map(v => Math.log(v));
    if (statMode === 'EXP' || statMode === 'PWR') ym = ym.map(v => Math.log(v));
    for (let i = 0; i < n; i++) { sx += xm[i]; sy += ym[i]; }
    const mx = sx/n, my = sy/n;
    for (let i = 0; i < n; i++) {
      sxx += (xm[i]-mx)**2;
      syy += (ym[i]-my)**2;
      sxy += (xm[i]-mx)*(ym[i]-my);
    }
    const sd_x_samp = n > 1 ? Math.sqrt(sxx/(n-1)) : 0;
    const sd_x_pop  = Math.sqrt(sxx/n);
    const sd_y_samp = n > 1 ? Math.sqrt(syy/(n-1)) : 0;
    const sd_y_pop  = Math.sqrt(syy/n);
    const slope = sxx === 0 ? 0 : sxy/sxx;
    const intercept = my - slope * mx;
    const r = (sxx*syy === 0) ? 0 : sxy / Math.sqrt(sxx*syy);
    ws.fields[0].value = n;
    ws.fields[1].value = mx;
    ws.fields[2].value = sd_x_samp;
    ws.fields[3].value = sd_x_pop;
    ws.fields[4].value = my;
    ws.fields[5].value = sd_y_samp;
    ws.fields[6].value = sd_y_pop;
    ws.fields[7].value = intercept;
    ws.fields[8].value = slope;
    ws.fields[9].value = r;
  }
  startWorksheet(ws);
}

// CASH FLOW worksheet
function wsCF() {
  const ws = {
    title: 'CF',
    fields: [],
    onChange(){ rebuild(); }
  };
  function rebuild() {
    ws.fields = [{ label: 'CF0', key: 'CF0', value: state.cf.CF0 }];
    state.cf.flows.forEach((cf, i) => {
      ws.fields.push({ label: `C${i+1}`, key:`C${i}`, value: cf.value });
      ws.fields.push({ label: `F${i+1} (frequency)`, key:`F${i}`, value: cf.freq });
    });
    // allow extending: keep one extra slot
    const next = state.cf.flows.length;
    ws.fields.push({ label: `C${next+1}`, key:`C${next}`, value: 0 });
    ws.fields.push({ label: `F${next+1} (frequency)`, key:`F${next}`, value: 1 });
  }
  ws.onChange = (f) => {
    if (f.key === 'CF0') { state.cf.CF0 = f.value; rebuild(); state.ws.fields = ws.fields; return; }
    const m = f.key.match(/^([CF])(\d+)$/);
    if (!m) return;
    const idx = parseInt(m[2],10);
    while (state.cf.flows.length <= idx) state.cf.flows.push({value:0, freq:1});
    if (m[1] === 'C') state.cf.flows[idx].value = f.value;
    else state.cf.flows[idx].freq = Math.max(1, Math.round(f.value));
    // trim trailing zero pairs for cleanliness — keep last edited
    while (state.cf.flows.length > 0) {
      const last = state.cf.flows[state.cf.flows.length-1];
      if (last.value === 0 && last.freq === 1 && idx < state.cf.flows.length-1) {
        state.cf.flows.pop();
      } else break;
    }
    rebuild();
    state.ws.fields = ws.fields;
  };
  rebuild();
  startWorksheet(ws);
}

function wsNPV() {
  const ws = {
    title: 'NPV',
    fields: [
      { label: 'I (discount rate %)', key: 'I', value: 10 },
      { label: 'NPV', key: 'NPV', value: 0, computable: true },
      { label: 'NFV (net future val.)', key: 'NFV', value: 0, computable: true },
    ],
    onChange(){},
    compute(f) {
      const I = ws.fields[0].value / 100;
      let pv = state.cf.CF0;
      let t = 0;
      let totalN = 0;
      for (const cf of state.cf.flows) {
        for (let k = 0; k < cf.freq; k++) {
          t++;
          pv += cf.value / Math.pow(1+I, t);
          totalN++;
        }
      }
      if (f.key === 'NPV') f.value = pv;
      else if (f.key === 'NFV') f.value = pv * Math.pow(1+I, t);
      state.ans = f.value;
      renderWorksheet();
    }
  };
  startWorksheet(ws);
}

function wsIRR() {
  // Compute IRR via bisection on cash flow series
  const fnNPV = (rate) => {
    let pv = state.cf.CF0;
    let t = 0;
    for (const cf of state.cf.flows) {
      for (let k = 0; k < cf.freq; k++) {
        t++;
        pv += cf.value / Math.pow(1+rate, t);
      }
    }
    return pv;
  };
  let lo = -0.999, hi = 10;
  let fLo = fnNPV(lo), fHi = fnNPV(hi);
  let irr = NaN;
  if (fLo * fHi < 0) {
    for (let k = 0; k < 200; k++) {
      const mid = (lo + hi) / 2;
      const fm = fnNPV(mid);
      if (Math.abs(fm) < 1e-10) { irr = mid; break; }
      if (fm * fLo < 0) { hi = mid; fHi = fm; } else { lo = mid; fLo = fm; }
    }
    if (Number.isNaN(irr)) irr = (lo+hi)/2;
  }
  if (Number.isNaN(irr)) {
    setHint('IRR: no real solution');
    setDisplay(NaN);
  } else {
    setDisplay(irr * 100);
    setHint(`IRR = ${formatNumber(irr*100)} %`);
    state.ans = irr * 100;
  }
}

// FORMAT — change decimal places
function wsFORMAT() {
  const ws = {
    title: 'FORMAT',
    fields: [
      { label: 'DEC (decimals 0-9)', key: 'DEC', value: state.decimals },
    ],
    onChange(f) {
      const v = Math.max(0, Math.min(9, Math.round(f.value)));
      state.decimals = v;
      f.value = v;
    }
  };
  startWorksheet(ws);
}

// MEM — view memory cells
function wsMEM() {
  const ws = {
    title: 'MEM',
    fields: state.memory.map((v,i) => ({ label: `M${i}`, key:`M${i}`, value: v })),
    onChange(f) {
      const m = f.key.match(/^M(\d)$/);
      if (m) state.memory[parseInt(m[1],10)] = f.value;
    }
  };
  startWorksheet(ws);
}

// P/Y worksheet
function wsPY() {
  const ws = {
    title: 'P/Y',
    fields: [
      { label: 'P/Y (payments/yr)', key: 'PY', value: state.pyValue },
      { label: 'C/Y (compounds/yr)', key: 'CY', value: state.cyValue },
    ],
    onChange(f) {
      if (f.key === 'PY') {
        state.pyValue = f.value;
        // BA II behavior: setting P/Y also sets C/Y
        state.cyValue = f.value;
        ws.fields[1].value = f.value;
      } else if (f.key === 'CY') {
        state.cyValue = f.value;
      }
    }
  };
  startWorksheet(ws);
}

// ============== KEY HANDLING ==============
function handleKey(key) {
  // Resolve secondary if 2ND active
  const second = state.isSecond;
  state.isSecond = false; // single-shot
  updateIndicators();

  // handle 2ND-prefixed keys
  if (second) return handleSecond(key);

  // STO/RCL pending
  if (state.pendingMem) {
    if (/^[0-9]$/.test(key)) {
      const idx = parseInt(key,10);
      if (state.pendingMem === 'STO') {
        state.memory[idx] = getEntryAsNumber();
        setHint(`stored to M${idx}`);
      } else {
        const v = state.memory[idx];
        setDisplay(v);
        state.entry = String(v);
        state.entered = true;
        setHint(`recalled M${idx}`);
      }
      state.pendingMem = null;
      return;
    } else {
      state.pendingMem = null;
    }
  }

  switch (key) {
    case '0': case '1': case '2': case '3': case '4':
    case '5': case '6': case '7': case '8': case '9':
      inputDigit(key); break;
    case 'DOT': inputDigit('.'); break;
    case 'SIGN': toggleSign(); break;

    case 'ADD': applyOp('+'); break;
    case 'SUB': applyOp('-'); break;
    case 'MUL': applyOp('*'); break;
    case 'DIV': applyOp('/'); break;
    case 'YX':  applyOp('yx'); break;

    case 'EQ':
      // = key — in worksheets, BA II Plus does not commit; we commit then exit edit
      if (state.ws && state.ws.editing) { wsEnter(); }
      else pressEquals();
      break;

    case 'CE':
      if (state.entered) {
        clearEntry();
        setDisplay(0);
      } else {
        // C: clear pending op too
        state.pendingOp = null;
        state.acc = 0;
        clearEntry();
        setDisplay(0);
        setHint('cleared');
      }
      break;

    case '2ND':
      state.isSecond = true;
      updateIndicators();
      setHint('2ND active');
      break;

    case 'INV':
      state.isInverse = !state.isInverse;
      indInv.classList.toggle('active', state.isInverse);
      setHint(state.isInverse ? 'INV active' : 'INV off');
      break;

    case 'SQRT':
      if (state.isInverse) { unary(x => x*x, 'x²'); state.isInverse=false; indInv.classList.remove('active'); }
      else unary(Math.sqrt, '√');
      break;
    case 'SQR': unary(x => x*x, 'x²'); break;
    case 'RECIP': unary(x => 1/x, '1/x'); break;

    case 'LN':
      if (state.isInverse) { unary(Math.exp, 'eˣ'); state.isInverse=false; indInv.classList.remove('active'); }
      else unary(Math.log, 'ln');
      break;

    case 'LP': case 'RP':
      flashHint('parentheses not used in standard mode');
      break;

    // TVM
    case 'N':
    case 'IY':
    case 'PV':
    case 'PMT':
    case 'FV': handleTVM(key); break;

    case 'CPT':
      if (state.ws) wsCompute();
      else { state.tvmComputeNext = true; setHint('CPT — press TVM key'); }
      break;

    case 'ENTER':
      if (state.ws) wsEnter();
      else setHint('ENTER — used in worksheets');
      break;

    case 'UP':
      if (state.ws) wsPrev();
      break;
    case 'DOWN':
    case 'NEXT':
      if (state.ws) wsNext();
      break;
    case 'MENU':
      // jump back to standard mode
      if (state.ws) exitWorksheet();
      else setHint('Standard mode');
      break;

    case 'CF': wsCF(); break;
    case 'NPV': wsNPV(); break;
    case 'IRR': wsIRR(); break;

    case 'PCT':
      // % key: take entry and divide by 100
      unary(x => x/100, '%');
      break;

    case 'STO':
      state.pendingMem = 'STO';
      setHint('STO — press 0-9');
      break;
    case 'RCL':
      state.pendingMem = 'RCL';
      setHint('RCL — press 0-9');
      break;

    default:
      setHint(`Key: ${key}`);
  }
  if (!state.isSecond) updateIndicators();
}

function handleTVM(key) {
  const target = key;
  if (state.tvmComputeNext) {
    state.tvmComputeNext = false;
    computeTVM(target);
    return;
  }
  // store value
  const v = getEntryAsNumber();
  state.tvm[target] = v;
  setDisplay(v);
  setHint(`${target} = ${formatNumber(v)} stored`);
  clearEntry();
}

function handleSecond(key) {
  // Map "key" pressed *after* 2ND to its secondary function
  switch (key) {
    case 'CPT': // QUIT
      exitWorksheet(); setHint('QUIT'); break;
    case 'ENTER': // SET — for BGN toggle / STAT mode etc.
      if (state.ws && state.ws.title === 'STAT') {
        const modes = ['LIN','Ln','EXP','PWR'];
        const i = modes.indexOf(statMode);
        statMode = modes[(i+1) % modes.length];
        wsSTAT();
      } else if (state.bgnPending) {
        state.bgnMode = !state.bgnMode;
        updateIndicators();
        setHint(state.bgnMode ? 'BGN mode ON' : 'END mode');
      } else setHint('SET');
      break;
    case 'UP': // DEL
      flashHint('DEL'); break;
    case 'DOWN': // INS
      flashHint('INS'); break;

    // ROW: 2ND  CF  NPV  IRR  →
    // (no secondaries on these except via context)

    // TVM
    case 'N': // xP/Y — multiplies entry by P/Y, stores in N
      { const v = getEntryAsNumber() * state.pyValue; state.tvm.N = v; setDisplay(v); setHint(`N = entry × P/Y = ${formatNumber(v)}`); clearEntry(); }
      break;
    case 'IY': // P/Y worksheet
      wsPY(); break;
    case 'PV': // AMORT
      wsAMORT(); break;
    case 'PMT': // BGN
      state.bgnPending = true;
      // BA II Plus shows END/BGN; here pressing 2ND ENTER toggles. We pre-arm.
      setHint('Now press 2ND ENTER to toggle BGN/END');
      break;
    case 'FV': // CLR TVM
      state.tvm = { N:0, IY:0, PV:0, PMT:0, FV:0 };
      setHint('TVM cleared'); setDisplay(0); break;

    // %  K
    case 'PCT':
      // K = constant (not commonly used in finance; show hint)
      setHint('K (constant) — not implemented'); break;

    // DIV  RAND
    case 'DIV':
      setDisplay(Math.random()); state.ans = parseFloat(state.display); break;

    // INV  HYP
    case 'INV':
      setHint('HYP — for hyperbolic trig (not commonly used)'); break;

    // (  )  yx  ×
    case 'LP': // SIN
      unary(Math.sin, 'sin (rad)'); break;
    case 'RP': // COS
      unary(Math.cos, 'cos (rad)'); break;
    case 'YX': // TAN
      unary(Math.tan, 'tan (rad)'); break;
    case 'MUL': // x! factorial
      unary(x => {
        if (x < 0 || x !== Math.floor(x) || x > 170) return NaN;
        let r = 1; for (let i=2;i<=x;i++) r *= i; return r;
      }, 'x!');
      break;

    // LN  eˣ
    case 'LN':
      unary(Math.exp, 'eˣ'); break;

    // 7  DATA
    case '7':
      wsDATA(); break;
    // 8  STAT
    case '8':
      wsSTAT(); break;
    // 9  BOND
    case '9':
      wsBOND(); break;
    // -  nPr
    case 'SUB':
      // nPr — uses two entries; here we use current display as r and previous ans as n
      { const n = state.acc, r = getEntryAsNumber(); 
        const nPr = perm(n, r);
        setDisplay(nPr); state.ans = nPr; clearEntry(); state.pendingOp = null;
        setHint(`${n} nPr ${r} = ${formatNumber(nPr)}`);
      }
      break;

    // STO  ROUND
    case 'STO':
      { const v = parseFloat(parseFloat(state.display).toFixed(state.decimals));
        setDisplay(v); state.ans = v; setHint('rounded'); }
      break;
    // 4  DEPR
    case '4': wsDEPR(); break;
    // 5  Δ%
    case '5':
      // Δ% = (NEW-OLD)/OLD * 100, here use ans as OLD and current as NEW
      { const oldV = state.acc, newV = getEntryAsNumber();
        if (oldV === 0) { flashHint('OLD=0'); break; }
        const d = (newV - oldV)/oldV * 100;
        setDisplay(d); state.ans = d; clearEntry(); state.pendingOp = null;
        setHint(`Δ% = ${formatNumber(d)}`);
      }
      break;
    // 6  BRKEVN
    case '6': wsBRKEVN(); break;
    // +  nCr
    case 'ADD':
      { const n = state.acc, r = getEntryAsNumber();
        const nCr = comb(n, r);
        setDisplay(nCr); state.ans = nCr; clearEntry(); state.pendingOp = null;
        setHint(`${n} nCr ${r} = ${formatNumber(nCr)}`);
      }
      break;

    // RCL  (none)
    case 'RCL':
      setHint('RCL — recall memory'); break;
    // 1  DATE
    case '1': wsDATE(); break;
    // 2  ICONV
    case '2': wsICONV(); break;
    // 3  PROFIT
    case '3': wsPROFIT(); break;
    // EQ  ANS
    case 'EQ':
      setDisplay(state.ans); state.entry = String(state.ans); state.entered=true;
      setHint('ANS recalled'); break;

    // CE|C  CLR WORK
    case 'CE':
      if (state.ws) {
        // Clear current worksheet values
        state.ws.fields.forEach(f => { if (!f.readOnly) f.value = 0; });
        if (state.ws.onChange) state.ws.fields.forEach(f => state.ws.onChange(f));
        renderWorksheet();
        setHint('CLR WORK');
      } else {
        // CLR WORK in standard = clear cash flows / data
        state.cf = { CF0: 0, flows: [] };
        dataSet.xs = []; dataSet.ys = [];
        setHint('CLR WORK — CF & data cleared');
      }
      break;
    // 0  MEM
    case '0': wsMEM(); break;
    // .  FORMAT
    case 'DOT': wsFORMAT(); break;
    // +/-  RESET
    case 'SIGN':
      if (confirm('Reset calculator to defaults?')) {
        state.tvm = { N:0,IY:0,PV:0,PMT:0,FV:0 };
        state.cf = { CF0:0, flows:[] };
        dataSet.xs = []; dataSet.ys = [];
        state.memory = [0,0,0,0,0,0,0,0,0,0];
        state.bgnMode = false;
        state.pyValue = 1; state.cyValue = 1;
        state.decimals = 4;
        state.acc = 0; state.pendingOp = null; state.ans = 0;
        clearEntry();
        setDisplay(0);
        setHint('Reset complete');
        updateIndicators();
      }
      break;
    default:
      setHint(`2ND ${key} — not bound`);
  }
}

function perm(n, r) {
  if (n<0||r<0||r>n||n!==Math.floor(n)||r!==Math.floor(r)) return NaN;
  let p = 1;
  for (let i = 0; i < r; i++) p *= (n - i);
  return p;
}
function comb(n, r) {
  const p = perm(n, r);
  if (Number.isNaN(p)) return NaN;
  let f = 1;
  for (let i = 2; i <= r; i++) f *= i;
  return p / f;
}

// ============== KEY BINDING ==============
document.querySelectorAll('.key').forEach(btn => {
  const key = btn.dataset.key;
  const press = (e) => {
    e.preventDefault();
    btn.classList.add('pressed');
    setTimeout(() => btn.classList.remove('pressed'), 100);
    handleKey(key);
  };
  btn.addEventListener('click', press);
});

// Keyboard shortcuts (desktop bonus)
document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;
  const map = {
    '0':'0','1':'1','2':'2','3':'3','4':'4','5':'5','6':'6','7':'7','8':'8','9':'9',
    '.':'DOT', '+':'ADD','-':'SUB','*':'MUL','/':'DIV',
    'Enter':'EQ','=':'EQ',
    'Backspace':'CE','Delete':'CE','Escape':'CE',
    'ArrowUp':'UP','ArrowDown':'DOWN',
  };
  const k = map[e.key];
  if (k) { e.preventDefault(); handleKey(k); }
});

// Initial render
setDisplay(0);
updateIndicators();
setHint('BA II Plus compatible • Press 2ND for gold functions');
