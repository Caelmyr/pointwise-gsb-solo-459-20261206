// 原槽交接工单 (original-groove handover work order) for Groove Gauge.
//
// Evidence discipline
// -------------------
// The OLD shift ticket (data/gauge-intake/old-heights.csv) records only the wide-cap
// indicated height at each carriage stop. It never records which original cells
// supported the head. This module therefore:
//   1. parses the old readings and the calibrated head geometry shipped in stock.mjs;
//   2. enumerates EVERY integer specimen shape h[0..7] in 0..6 that reproduces the
//      old readings using only addresses physically inside 0..7 (the same rule as
//      contact.mjs);
//   3. keeps, for the pending signature feet (stations 4 and 5), both the marginal
//      possible heights and the joint pairs that can co-occur;
//   4. filters those shapes by NEW field evidence (a calibrated shoe sweep or point
//      taps) and reports exactly which foot pairs remain;
//   5. selects a shared pad thickness t in 0..4 against each receiver's own original
//      ruler r interval using exact rational arithmetic and the inclusive gap rule
//      1 <= t + r - h_foot <= 2 for every r in the closed interval (guarantee).
//
// Nothing here reads stock preset names, the drawing profile, contact tables of
// teaching runs or the colours of a PNG as OLD-shift evidence. Those may only be used
// afterwards as our own new bench runs / cross-checks.

import {heads, WIDTH, MAX_HEIGHT} from './stock.mjs';
import {measure} from './contact.mjs';

export const FOOT_STATIONS = Object.freeze([4, 5]);
export const T_MIN = 0;
export const T_MAX = 4;
export const GAP_MIN = 1;
export const GAP_MAX = 2;

// ---------------------------------------------------------------------------
// Small CSV reader (the intake files are simple, no quoted commas in practice,
// but quoted fields are handled anyway).
// ---------------------------------------------------------------------------
export function parseCsv(text) {
  const lines = String(text).replace(/^﻿/, '').split(/\r\n|\n|\r/).filter(line => line.length > 0);
  if (lines.length === 0) return {headers: [], rows: []};
  const splitLine = line => {
    const out = [];
    let cur = '', quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (quoted && line[i + 1] === '"') { cur += '"'; i++; }
        else quoted = !quoted;
      } else if (ch === ',' && !quoted) {
        out.push(cur.trim()); cur = '';
      } else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };
  const headers = splitLine(lines[0]);
  const rows = lines.slice(1).map(line => {
    const cells = splitLine(line);
    const row = {};
    headers.forEach((h, i) => { row[h] = cells[i] ?? ''; });
    return row;
  });
  return {headers, rows};
}

function intIn(value, lo, hi, label) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < lo || n > hi) {
    throw new RangeError(`${label} must be an integer in ${lo}..${hi}, got ${String(value)}`);
  }
  return n;
}

// ---------------------------------------------------------------------------
// Exact rational arithmetic for receiver ruler intervals such as 9/10, 11/10.
// ---------------------------------------------------------------------------
export function qParse(value) {
  const s = String(value).trim();
  let n, d;
  const frac = /^([+-]?\d+)\/(\d+)$/.exec(s);
  if (frac) { n = Number(frac[1]); d = Number(frac[2]); }
  else if (/^[+-]?\d+$/.test(s)) { n = Number(s); d = 1; }
  else if (/^[+-]?\d*\.\d+$/.test(s)) {
    const [whole, dot] = s.replace('+', '').split('.');
    d = 10 ** dot.length;
    n = Number((whole === '' ? '0' : whole) + dot);
    if (s.startsWith('-')) n = -n;
  } else throw new RangeError(`Cannot read ruler value ${JSON.stringify(value)} as a rational.`);
  if (d === 0) throw new RangeError('Ruler denominator is zero.');
  if (d < 0) { n = -n; d = -d; }
  const gcd = (a, b) => (b ? gcd(b, a % b) : Math.abs(a));
  const g = gcd(n, d) || 1;
  return Object.freeze({n: n / g, d: d / g});
}
export const qAdd = (a, b) => ({n: a.n * b.d + b.n * a.d, d: a.d * b.d});
export const qSub = (a, b) => ({n: a.n * b.d - b.n * a.d, d: a.d * b.d});
export const qCmp = (a, b) => a.n * b.d - b.n * a.d; // >0 iff a>b
export const qCeil = q => Math.ceil(q.n / q.d);
export const qFloor = q => Math.floor(q.n / q.d);
export function qFmt(q) { return q.d === 1 ? String(q.n) : `${q.n}/${q.d}`; }
const qOne = Object.freeze({n: 1, d: 1});
const qTwo = Object.freeze({n: 2, d: 1});
const qZero = Object.freeze({n: 0, d: 1});

// ---------------------------------------------------------------------------
// Old ticket parsing.
// ---------------------------------------------------------------------------
// Returns {head, readings:[{order,station,head,height}], byStation:Map, curve:
// number[] indexed by station (null for an absent row), missingStations}.
export function parseOldTicket(text) {
  const {rows} = parseCsv(text);
  if (rows.length === 0) throw new RangeError('The old ticket has no rows.');
  const readings = [];
  const byStation = new Map();
  let headName = null;
  for (const row of rows) {
    const order = intIn(row.order, 1, Number.MAX_SAFE_INTEGER, 'order');
    const station = intIn(row.station, 0, WIDTH - 1, 'station');
    const headKey = String(row.head ?? '').trim();
    const height = intIn(row.height, 0, MAX_HEIGHT + 2, 'probe height');
    if (!Object.hasOwn(heads, headKey)) throw new RangeError(`Old ticket names an uncalibrated head: ${headKey}`);
    if (headName === null) headName = headKey;
    else if (headName !== headKey) throw new RangeError('The old ticket mixes head types in one sweep.');
    if (byStation.has(station)) throw new RangeError(`Old ticket repeats station ${station}.`);
    const record = {order, station, head: headKey, height};
    readings.push(record);
    byStation.set(station, record);
  }
  readings.sort((a, b) => a.order - b.order);
  const curve = Array.from({length: WIDTH}, (_, i) => byStation.get(i)?.height ?? null);
  const missingStations = curve.map((h, i) => (h === null ? i : -1)).filter(i => i >= 0);
  return {head: headName, readings, byStation, curve, missingStations};
}

// The intake PNG is the native 8x7 tape of the same indicated heights. Decoding its
// dark mark rows must reproduce the CSV curve; it contains no contact identities.
// This helper is used by the verification tooling/tests (the browser already decodes
// images visually; the runner decodes the file with tools/decode-png.mjs).
export function tapeCurveFromPixels(rgba, width = WIDTH, height = MAX_HEIGHT + 1) {
  const out = [];
  for (let x = 0; x < width; x++) {
    let darkRow = -1;
    for (let y = 0; y < height; y++) {
      const i = (y * width + x) * 4;
      if (rgba[i] === 31 && rgba[i + 1] === 91 && rgba[i + 2] === 102 && rgba[i + 3] === 255) darkRow = y;
    }
    out.push(darkRow < 0 ? null : MAX_HEIGHT - darkRow);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Exhaustive compatibility enumeration against a calibrated head's readings.
// ---------------------------------------------------------------------------
// constraints: Map<stopStation, observedHeight> or an iterable of [station,height].
// Returns every shape (array of 8 integers 0..6) whose measured curve satisfies
// every constraint through the shipped measure() semantics. The DFS pruning only
// applies necessary bounds, and every leaf is re-checked with measure(), so the
// result is exhaustive.
export function enumerateShapes(constraints, tipName = 'broad') {
  const tip = heads[tipName];
  if (!tip) throw new RangeError(`Fit a calibrated head.`);
  const map = constraints instanceof Map ? constraints : new Map(constraints);
  for (const [i, h] of map) {
    if (!Number.isInteger(i) || i < 0 || i >= WIDTH) throw new RangeError('Constraint station out of range.');
    if (!Number.isInteger(h) || h < 0 || h > MAX_HEIGHT + 2) throw new RangeError('Constraint height out of range.');
  }
  const termsAt = Array.from({length: WIDTH}, (_, i) =>
    tip.offsets.map(([offset, drop]) => ({source: i + offset, drop}))
      .filter(t => t.source >= 0 && t.source < WIDTH));
  const h = new Array(WIDTH);
  const solutions = [];

  function partialFeasible(stop) {
    const target = map.get(stop);
    if (target === undefined) return true;
    let knownMax = -Infinity;
    let knownHit = false;
    let unknownCanHit = false;
    let upper = -Infinity;
    for (const {source, drop} of termsAt[stop]) {
      if (h[source] === undefined) {
        upper = Math.max(upper, MAX_HEIGHT + drop);
        if (target - drop >= 0 && target - drop <= MAX_HEIGHT) unknownCanHit = true;
      } else {
        const e = h[source] + drop;
        knownMax = Math.max(knownMax, e);
        upper = Math.max(upper, e);
        if (e === target) knownHit = true;
      }
    }
    if (knownMax > target) return false;          // a placed cell already exceeds the read
    if (upper < target) return false;           // no in-bounds foot can reach the read
    return knownHit || unknownCanHit;            // the exact indicated height must be reachable
  }

  function rec(pos) {
    if (pos === WIDTH) {
      for (const stop of map.keys()) {
        if (measure(h, tipName, stop).height !== map.get(stop)) return;
      }
      solutions.push([...h]);
      return;
    }
    for (let value = 0; value <= MAX_HEIGHT; value++) {
      h[pos] = value;
      let ok = true;
      for (const stop of map.keys()) {
        if (!partialFeasible(stop)) { ok = false; break; }
      }
      if (ok) rec(pos + 1);
    }
    h[pos] = undefined;
  }
  rec(0);
  return solutions;
}

export function curveFor(values, tipName) {
  return Array.from({length: WIDTH}, (_, i) => measure(values, tipName, i).height);
}

export function filterShapes(shapes, tipName, observed) {
  const map = observed instanceof Map ? observed : new Map(observed);
  return shapes.filter(shape => [...map].every(([station, height]) =>
    measure(shape, tipName, station).height === height));
}

// ---------------------------------------------------------------------------
// Foot possibility ledger: marginal domains + still-co-occurring joint pairs.
// ---------------------------------------------------------------------------
export function footLedger(shapes, stations = FOOT_STATIONS) {
  const domains = {};
  const joint = new Map();
  for (const s of shapes) {
    for (const j of stations) domains[j] ??= new Map();
    const key = stations.map(j => s[j]).join(',');
    if (!joint.has(key)) {
      joint.set(key, {pair: stations.map(j => s[j]), count: 0, examples: []});
    }
    const entry = joint.get(key);
    entry.count++;
    if (entry.examples.length < 3) entry.examples.push([...s]);
    for (const j of stations) domains[j].set(s[j], (domains[j].get(s[j]) ?? 0) + 1);
  }
  const domain = {};
  for (const j of stations) domain[j] = [...(domains[j] ?? new Map()).keys()].sort((a, b) => a - b);
  const jointRows = [...joint.values()].sort((a, b) =>
    a.pair[0] - b.pair[0] || a.pair[1] - b.pair[1]);
  return {stations: [...stations], count: shapes.length, domain, joint: jointRows};
}

// After a real new-evidence run, which foot pairs survive?
export function assessEvidence(baseShapes, tipName, observed) {
  const remaining = filterShapes(baseShapes, tipName, observed);
  const ledger = footLedger(remaining);
  const pairs = new Set(ledger.joint.map(r => r.pair.join(',')));
  const guaranteed = pairs.size === 1 ? ledger.joint[0].pair : null;
  return {
    tip: tipName,
    remainingCount: remaining.length,
    domain: ledger.domain,
    joint: ledger.joint,
    pairCount: pairs.size,
    guaranteedPair: guaranteed,
    remaining,
  };
}

// Structural plan guarantee: for EVERY observation curve the plan can produce over
// the old-compatible set, does the residual joint foot pair become unique?
export function planGuarantee(baseShapes, tipName) {
  const groups = new Map();
  for (const shape of baseShapes) {
    const curve = curveFor(shape, tipName).join(',');
    if (!groups.has(curve)) groups.set(curve, []);
    groups.get(curve).push(shape);
  }
  const report = [];
  let guaranteesBoth = true;
  for (const [curve, shapes] of [...groups.entries()].sort()) {
    const ledger = footLedger(shapes);
    const unique = ledger.joint.length === 1;
    if (!unique) guaranteesBoth = false;
    report.push({
      curve: curve.split(',').map(Number),
      groupSize: shapes.length,
      footPairs: ledger.joint.map(r => ({pair: r.pair, count: r.count})),
      uniquePair: unique ? ledger.joint[0].pair : null,
    });
  }
  return {tip: tipName, curveClasses: groups.size, guaranteesBoth, groups: report};
}

// Prefix sweep behaviour (stops 0..k-1 have actually been lowered).
export function prefixAssessment(baseShapes, tipName, fullCurve, k) {
  const observed = new Map();
  for (let i = 0; i < k && i < fullCurve.length; i++) observed.set(i, fullCurve[i]);
  return assessEvidence(baseShapes, tipName, observed);
}

// ---------------------------------------------------------------------------
// Receiver / pad ruler parsing and shared-pad decision.
// ---------------------------------------------------------------------------
// Receiver CSV: station,rail_low,rail_high with integer or a/b rational cells.
// An absent station row simply means that foot has no independent ruler reading.
export function parseReceiverCsv(text) {
  const {rows} = parseCsv(text);
  const byStation = new Map();
  const parsed = [];
  for (const row of rows) {
    const station = intIn(row.station, 0, WIDTH - 1, 'receiver station');
    const lo = qParse(row.rail_low);
    const hi = qParse(row.rail_high);
    if (qCmp(lo, hi) > 0) throw new RangeError(`Receiver station ${station} has rail_low above rail_high.`);
    const entry = {station, lowRaw: row.rail_low, highRaw: row.rail_high, lo, hi};
    parsed.push(entry);
    byStation.set(station, entry);
  }
  parsed.sort((a, b) => a.station - b.station);
  const missing = FOOT_STATIONS.filter(j => !byStation.has(j));
  return {rows: parsed, byStation, missing};
}

function gapRange(height, t, rail) {
  // gap = t + r - height, r in [lo, hi] (closed, exact)
  const gapMin = qSub(qAdd({n: t, d: 1}, rail.lo), {n: height, d: 1});
  const gapMax = qSub(qAdd({n: t, d: 1}, rail.hi), {n: height, d: 1});
  return {gapMin, gapMax};
}

// Per-foot integer t values that GUARANTEE the inclusive gap window for every r.
function guaranteeTRange(height, rail) {
  // t + lo - H >= 1  -> t >= H + 1 - lo
  const tMin = qCeil(qSub(qAdd({n: height, d: 1}, qOne), rail.lo));
  // t + hi - H <= 2  -> t <= H + 2 - hi
  const tMax = qFloor(qSub(qAdd({n: height, d: 1}, qTwo), rail.hi));
  return {tMin, tMax};
}

// t values for which SOME r in the closed interval lands the gap in [1,2].
function possibleTForFoot(height, rail) {
  const out = [];
  for (let t = T_MIN; t <= T_MAX; t++) {
    // required r window [H+1-t, H+2-t] intersects [lo, hi]
    const needLo = {n: height + GAP_MIN - t, d: 1};
    const needHi = {n: height + GAP_MAX - t, d: 1};
    const intersects = qCmp(rail.lo, needHi) <= 0 && qCmp(needLo, rail.hi) <= 0;
    if (intersects) out.push(t);
  }
  return out;
}

// heights: {4:h4, 5:h5} verified by contact evidence on the real outgoing piece.
// rails: parseReceiverCsv() result (or its byStation Map).
export function padPlan(heights, rails) {
  const railMap = rails instanceof Map ? rails : rails.byStation;
  const perFoot = {};
  let missingFoot = false;
  let sharedMin = T_MIN, sharedMax = T_MAX;
  const sharedPossible = [];
  for (const j of FOOT_STATIONS) {
    const h = heights[j];
    if (!Number.isInteger(h) || h < 0 || h > MAX_HEIGHT) {
      throw new RangeError(`Verified height for foot ${j} must be an integer 0..6.`);
    }
    const rail = railMap.get(j);
    if (!rail) {
      perFoot[j] = {missing: true, height: h};
      missingFoot = true;
      continue;
    }
    const range = guaranteeTRange(h, rail);
    const guaranteeT = [];
    for (let t = Math.max(T_MIN, range.tMin); t <= Math.min(T_MAX, range.tMax); t++) {
      if (range.tMin <= range.tMax) guaranteeT.push(t);
    }
    const possibleT = possibleTForFoot(h, rail);
    perFoot[j] = {
      height: h,
      rail: {low: qFmt(rail.lo), high: qFmt(rail.hi), lowQ: rail.lo, highQ: rail.hi},
      guaranteeTRaw: range,
      guaranteeT,
      possibleT,
    };
    sharedMin = Math.max(sharedMin, range.tMin);
    sharedMax = Math.min(sharedMax, range.tMax);
  }

  if (missingFoot) {
    return {
      status: 'missing-foot-pending',
      statusZh: '缺脚待补',
      reason: 'One pending foot has no row on this receiver ruler; its r interval is unknown, so no shared pad can guarantee both feet.',
      perFoot, guaranteedT: [], possibleT: [], chosenT: null, gaps: [],
    };
  }

  const guaranteedT = [];
  for (let t = T_MIN; t <= T_MAX; t++) {
    if (t >= sharedMin && t <= sharedMax) guaranteedT.push(t);
  }
  for (let t = T_MIN; t <= T_MAX; t++) {
    if (FOOT_STATIONS.every(j => perFoot[j].possibleT.includes(t))) sharedPossible.push(t);
  }

  let status, statusZh, reason;
  if (guaranteedT.length > 0) {
    status = 'guarantee';
    statusZh = '同一块垫可担保两脚';
    reason = 'For every r in both closed ruler intervals and the chosen integer t, both gaps stay within the inclusive 1..2 window.';
  } else if (sharedPossible.length > 0) {
    status = 'install-only-pending';
    statusZh = '误差下可装但不足以担保·待补';
    reason = 'Some thickness is installable for at least one r in the intervals (often the nominal r), but the closed intervals cross a window boundary; an endpoint can push a gap outside 1..2. Re-measure/narrow the independent ruler before adoption.';
  } else {
    status = 'conflict';
    statusZh = '两脚各自可装但无同一块垫·冲突';
    reason = 'Each foot has thicknesses that fit it individually, but the two allowed t sets have no integer in common for one shared pad.';
  }

  const chosenT = status === 'guarantee' ? chooseRobustT(heights, railMap, guaranteedT) : null;
  const gaps = chosenT === null ? [] : FOOT_STATIONS.map(j => {
    const rail = railMap.get(j);
    const {gapMin, gapMax} = gapRange(heights[j], chosenT, rail);
    return {
      foot: j, height: heights[j], t: chosenT,
      rLow: qFmt(rail.lo), rHigh: qFmt(rail.hi),
      gapMin: qFmt(gapMin), gapMax: qFmt(gapMax),
      gapMinExact: `${gapMin.n}/${gapMin.d}`, gapMaxExact: `${gapMax.n}/${gapMax.d}`,
      passes: qCmp(gapMin, qOne) >= 0 && qCmp(gapMax, qTwo) <= 0,
    };
  });
  return {status, statusZh, reason, perFoot, guaranteedT, possibleT: sharedPossible, chosenT, gaps};
}

// Pick the guaranteed t with the largest worst-case slack inside [1,2]; tie -> thinner.
export function chooseRobustT(heights, railMap, candidates) {
  let best = candidates[0];
  let bestSlack = null; // rational {n,d}
  for (const t of candidates) {
    let worst = null;
    const consider = slack => {
      if (worst === null || qCmp(slack, worst) < 0) worst = slack;
    };
    for (const j of FOOT_STATIONS) {
      const rail = railMap.get(j);
      const {gapMin, gapMax} = gapRange(heights[j], t, rail);
      consider(qSub(gapMin, qOne));   // gapMin - 1 >= 0
      consider(qSub(qTwo, gapMax));   // 2 - gapMax >= 0
    }
    if (bestSlack === null || qCmp(worst, bestSlack) > 0 ||
        (qCmp(worst, bestSlack) === 0 && t < best)) {
      bestSlack = worst;
      best = t;
    }
  }
  return best;
}

// Human-readable one-line verdict used by the UI and reports.
export function summarizePad(plan) {
  const lines = [`${plan.statusZh} (${plan.status})`];
  for (const j of FOOT_STATIONS) {
    const f = plan.perFoot[j];
    if (f.missing) { lines.push(`  foot ${j}: no receiver row -> r unknown`); continue; }
    lines.push(`  foot ${j}: h=${f.height}, r∈[${f.rail.low},${f.rail.high}], guarantee t∈{${f.guaranteeT.join(',') || '∅'}}, possible t∈{${f.possibleT.join(',') || '∅'}}`);
  }
  lines.push(`  shared guaranteed t ∈ {${plan.guaranteedT.join(',') || '∅'}}; shared possible t ∈ {${plan.possibleT.join(',') || '∅'}}`);
  if (plan.chosenT !== null) lines.push(`  adopted t=${plan.chosenT}; gaps: ${plan.gaps.map(g => `foot${g.foot} [${g.gapMin}..${g.gapMax}]`).join(' / ')}`);
  return lines.join('\n');
}
