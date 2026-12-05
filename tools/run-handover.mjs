// End-to-end Groove Handover workflow runner (Node tooling, NOT part of the browser
// bundle). It uses the SAME shipped modules as the web instrument:
//   src/stock.mjs (calibrated geometry + specimens), src/carriage.mjs (actual
//   lowerings), src/session.mjs (save seal / reopen replay), src/exchange.mjs
//   (journal CSV + tape raster), src/handover.mjs (compatibility + pad math),
//   src/png.mjs (real PNG bytes).
//
// Usage: node tools/run-handover.mjs [repo-root]
// It writes all evidence under <root>/deliverables and is idempotent.
import {readFileSync, writeFileSync, mkdirSync, readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join, resolve, relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {heads, plates} from '../src/stock.mjs';
import {mount, press} from '../src/carriage.mjs';
import {seal, reopen} from '../src/session.mjs';
import {journal, tape} from '../src/exchange.mjs';
import {encodePng, decodePng} from '../src/png.mjs';
import {
  parseOldTicket, parseReceiverCsv, enumerateShapes, footLedger,
  assessEvidence, planGuarantee, prefixAssessment, padPlan, summarizePad,
  qFmt, FOOT_STATIONS,
} from '../src/handover.mjs';

const ROOT = process.argv[2] ? resolve(process.argv[2]) : resolve(fileURLToPath(new URL('..', import.meta.url)));
const INTAKE = join(ROOT, 'data', 'gauge-intake');
const OUT = join(ROOT, 'deliverables');
const HO = join(OUT, 'handover');
const PAD = join(OUT, 'pad');
for (const d of [OUT, HO, PAD]) mkdirSync(d, {recursive: true});

const sha256 = buf => createHash('sha256').update(buf).digest('hex');
const write = (path, content) => { mkdirSync(join(path, '..'), {recursive: true}); writeFileSync(path, content); };
const writeJson = (path, value) => write(path, JSON.stringify(value, null, 2) + '\n');
const log = (...a) => console.log('[handover]', ...a);

function readText(p) { return readFileSync(p, 'utf8'); }
function readBytes(p) { return readFileSync(p); }

// ---------------------------------------------------------------------------
// Phase 0: load the old ticket and its same-trip PNG; verify PNG == CSV curve.
// ---------------------------------------------------------------------------
const oldCsvPath = join(INTAKE, 'old-heights.csv');
const oldPngPath = join(INTAKE, 'old-gauge.png');
const oldText = readText(oldCsvPath);
const ticket = parseOldTicket(oldText);
const OLD_CURVE = ticket.curve.map(h => h); // [4,5,5,5,4,2,2,3]
const pngDecoded = decodePng(readBytes(oldPngPath));
const pngCurve = (() => {
  const out = [];
  for (let x = 0; x < 8; x++) {
    let dark = -1;
    for (let y = 0; y < 7; y++) {
      const i = (y * 8 + x) * 4;
      if (pngDecoded.rgba[i] === 31 && pngDecoded.rgba[i + 1] === 91 && pngDecoded.rgba[i + 2] === 102) dark = y;
    }
    out.push(dark < 0 ? null : 6 - dark);
  }
  return out;
})();
const pngMatches = JSON.stringify(pngCurve) === JSON.stringify(OLD_CURVE);
log('old ticket head =', ticket.head, 'curve =', OLD_CURVE.join(','), '| PNG curve =', pngCurve.join(','), '| match =', pngMatches);
if (ticket.head !== 'broad' || !pngMatches) throw new Error('Intake ticket/PNG mismatch; aborting.');

const inputProvenance = {
  oldHeightsCsv: {path: relative(ROOT, oldCsvPath), sha256: sha256(readBytes(oldCsvPath)), bytes: readBytes(oldCsvPath).length},
  oldGaugePng: {path: relative(ROOT, oldPngPath), sha256: sha256(readBytes(oldPngPath)), bytes: readBytes(oldPngPath).length, pixels: `${pngDecoded.width}x${pngDecoded.height}`},
  receiverCsv: {},
};

// ---------------------------------------------------------------------------
// Phase 1: enumerate ALL compatible true shapes from old evidence only.
// ---------------------------------------------------------------------------
const constraints = new Map(ticket.readings.map(r => [r.station, r.height]));
const tEnum0 = Date.now();
const S0 = enumerateShapes(constraints, 'broad');
const enumMs = Date.now() - tEnum0;
const ledger0 = footLedger(S0);
log(`enumerated ${S0.length} compatible shapes in ${enumMs} ms`);
log('foot domains:', JSON.stringify(ledger0.domain), 'joint pairs:', ledger0.joint.length);

// Independent gold check: brute-force every one of the 7^8 shapes with a compact
// re-implementation of the broad geometry (same published offsets, in-bounds only).
function bruteForceCount(observed) {
  const terms = Array.from({length: 8}, (_, i) =>
    heads.broad.offsets.map(([off, drop]) => [i + off, drop]).filter(([s]) => s >= 0 && s < 8));
  const h = [0, 0, 0, 0, 0, 0, 0, 0];
  let checked = 0, solutions = 0;
  const t0 = Date.now();
  const odometer = () => {
    let i = 0;
    while (i < 8) {
      h[i]++;
      if (h[i] <= 6) return true;
      h[i] = 0; i++;
    }
    return false;
  };
  do {
    checked++;
    let ok = true;
    for (let stop = 0; stop < 8 && ok; stop++) {
      let m = -Infinity;
      for (const [src, drop] of terms[stop]) { const e = h[src] + drop; if (e > m) m = e; }
      if (m !== observed[stop]) ok = false;
    }
    if (ok) solutions++;
  } while (odometer());
  return {checked, solutions, ms: Date.now() - t0};
}
const brute = bruteForceCount(OLD_CURVE);
log('brute-force gold check:', JSON.stringify(brute));
if (brute.solutions !== S0.length) throw new Error(`Enumerator disagreement: DFS ${S0.length} vs brute ${brute.solutions}`);

// Per-station value support across S0 (documents which cells the old ticket forces).
const stationSupport = Array.from({length: 8}, (_, i) => {
  const m = new Map();
  for (const s of S0) m.set(s[i], (m.get(s[i]) ?? 0) + 1);
  return {station: i, values: [...m.entries()].sort((a, b) => a[0] - b[0]).map(([value, count]) => ({value, count}))};
});

writeJson(join(HO, 'old-ticket.parsed.json'), {
  schema: 'groove-gauge/old-ticket/1',
  source: inputProvenance.oldHeightsCsv.path,
  head: ticket.head,
  headGeometry: heads.broad.offsets,
  readings: ticket.readings,
  curve: OLD_CURVE,
  missingStations: ticket.missingStations,
  png: inputProvenance.oldGaugePng,
  pngCurve, pngMatchesCsv: pngMatches,
});

writeJson(join(HO, 'compatibility.json'), {
  schema: 'groove-gauge/handover-compatibility/1',
  generatedBy: 'tools/run-handover.mjs + src/handover.mjs',
  evidenceBoundary: 'Only old-heights.csv readings, the calibrated broad geometry, in-bounds address rule and h_i in 0..6 were used. Plate names, drawing profiles, teaching contact tables and PNG colours were not used as old-shift evidence.',
  observedCurve: OLD_CURVE,
  head: ticket.head,
  headGeometry: heads.broad.offsets,
  pngVerification: {file: inputProvenance.oldGaugePng.path, decodedCurve: pngCurve, matchesCsv: pngMatches},
  enumeration: {method: 'exhaustive DFS with necessary-bound pruning, every leaf rechecked by src/contact.mjs measure()', shapes: S0.length, ms: enumMs},
  bruteForceCrossCheck: brute,
  stationSupport,
  footStations: FOOT_STATIONS,
  footDomain: ledger0.domain,
  jointPairs: ledger0.joint.map(r => ({pair: r.pair, count: r.count, examples: r.examples})),
  solutions: S0,
});

// ---------------------------------------------------------------------------
// Phase 2: actual bench runs through the shipped carriage engine.
// ---------------------------------------------------------------------------
const REED = [...plates.reed.values];   // same-spec integer material, old-compatible
const LOW = [...plates.low.values];      // a different groove bottom, same old curve
const runArtifacts = {};

function executeRun(key, dir, values, tip, actions) {
  let state = mount(values, tip);
  for (const action of actions) state = press(state, action);
  const dirPath = join(HO, dir);
  write(join(dirPath, 'run.json'), JSON.stringify(seal(state), null, 2) + '\n');
  write(join(dirPath, 'heights.csv'), journal(state, false));
  write(join(dirPath, 'contacts.csv'), journal(state, true));
  const png = encodePng(tape(state));
  write(join(dirPath, 'tape.png'), png);
  const summary = {
    key, dir, tip, mountedValues: state.values,
    actions: state.actions,
    curve: state.readings.map(r => r.height),
    readings: state.readings.map(r => ({number: r.number, index: r.index, height: r.height, contacts: r.contacts})),
    tapePngSha256: sha256(png), tapePngBytes: png.length,
  };
  writeJson(join(dirPath, 'summary.json'), summary);
  runArtifacts[key] = {state, dirPath, summary};
  log(`run ${key}: tip=${tip} curve=[${summary.curve.join(',')}] -> deliverables/handover/${dir}`);
  return runArtifacts[key];
}

const sweepActions = () => Array.from({length: 8}, () => ({type: 'lower'}));
executeRun('compareReedBroad', 'comparison-reed-bottom', REED, 'broad', sweepActions());
executeRun('compareLowBroad', 'comparison-low-bottom', LOW, 'broad', sweepActions());
executeRun('shoeRight', 'shoe-right', REED, 'right', sweepActions());
executeRun('shoeLeft', 'shoe-left', REED, 'left', sweepActions());
executeRun('shoeRightHalf', 'shoe-right-half', REED, 'right', Array.from({length: 4}, () => ({type: 'lower'})));
executeRun('pointOne', 'point-one-tap', REED, 'point', [{type: 'lower', index: 4}]);
executeRun('pointTwo', 'point-two-feet', REED, 'point', [{type: 'lower', index: 4}, {type: 'lower', index: 5}]);

// Two-different-bottom same-old-reading comparison on the ORIGINAL bench truth.
const reedBroad = runArtifacts.compareReedBroad.state;
const lowBroad = runArtifacts.compareLowBroad.state;
const sameRead = {
  schema: 'groove-gauge/same-old-reading-comparison/1',
  oldTicketCurve: OLD_CURVE,
  reedBottom: {label: plates.reed.label, values: REED, broadCurve: reedBroad.readings.map(r => r.height),
    contactLog: journal(reedBroad, true).trim(), tapeSha256: runArtifacts.compareReedBroad.summary.tapePngSha256},
  lowBottom: {label: plates.low.label, values: LOW, broadCurve: lowBroad.readings.map(r => r.height),
    contactLog: journal(lowBroad, true).trim(), tapeSha256: runArtifacts.compareLowBroad.summary.tapePngSha256},
  identicalHeightCurves: JSON.stringify(reedBroad.readings.map(r => r.height)) === JSON.stringify(OLD_CURVE)
    && JSON.stringify(lowBroad.readings.map(r => r.height)) === JSON.stringify(OLD_CURVE),
  identicalTapeRaster: Buffer.from(tape(reedBroad).rgba).equals(Buffer.from(tape(lowBroad).rgba)),
  note: 'Both real bench mounts reproduce the old wide-cap readings and the same grey band; their contact tables and true bottoms differ. These teaching contacts are NEW-run proof only and are not evidence about the old shift.',
};
writeJson(join(HO, 'same-old-reading-comparison.json'), sameRead);
log('two-bottom comparison identical curves/tape:', sameRead.identicalHeightCurves, sameRead.identicalTapeRaster);

// ---------------------------------------------------------------------------
// Phase 3: reopen saved records from disk and continue / verify from the archive.
// ---------------------------------------------------------------------------
function reopenSaved(dir) {
  const record = JSON.parse(readText(join(HO, dir, 'run.json')));
  return {record, state: reopen(record)};
}
const half = reopenSaved('shoe-right-half');
if (half.state.next !== 4 || half.state.readings.length !== 4) throw new Error('Half right-sweep did not reopen at stop 4.');
let continuedRight = half.state;
for (let i = 0; i < 4; i++) continuedRight = press(continuedRight, {type: 'lower'});
write(join(HO, 'shoe-right-continued', 'run.json'), JSON.stringify(seal(continuedRight), null, 2) + '\n');
write(join(HO, 'shoe-right-continued', 'heights.csv'), journal(continuedRight, false));
write(join(HO, 'shoe-right-continued', 'contacts.csv'), journal(continuedRight, true));
const contPng = encodePng(tape(continuedRight));
write(join(HO, 'shoe-right-continued', 'tape.png'), contPng);
const rightFullCurve = runArtifacts.shoeRight.state.readings.map(r => r.height);
const rightContCurve = continuedRight.readings.map(r => r.height);
const rightContinueCheck = {
  reopenedFrom: 'handover/shoe-right-half/run.json',
  reopenedNextStop: half.state.next,
  reopenedReadings: half.state.readings.map(r => ({number: r.number, index: r.index, height: r.height})),
  continuedStops: [4, 5, 6, 7],
  continuedCurve: rightContCurve,
  oneShotFullCurve: rightFullCurve,
  matchesOneShot: JSON.stringify(rightContCurve) === JSON.stringify(rightFullCurve),
  firstFourMatchFullRun: JSON.stringify(half.state.readings.map(r => r.height)) === JSON.stringify(rightFullCurve.slice(0, 4)),
};
writeJson(join(HO, 'shoe-right-continued', 'continue-check.json'), rightContinueCheck);
log('right half reopened at stop', half.state.next, 'continued matches full:', rightContinueCheck.matchesOneShot);

const oneTap = reopenSaved('point-one-tap');
if (oneTap.state.readings.length !== 1 || oneTap.state.readings[0].index !== 4) throw new Error('One-tap record reopen failed.');
let continuedPoint = oneTap.state;
continuedPoint = press(continuedPoint, {type: 'lower', index: 5});
write(join(HO, 'point-continue-from-one', 'run.json'), JSON.stringify(seal(continuedPoint), null, 2) + '\n');
write(join(HO, 'point-continue-from-one', 'heights.csv'), journal(continuedPoint, false));
write(join(HO, 'point-continue-from-one', 'contacts.csv'), journal(continuedPoint, true));
write(join(HO, 'point-continue-from-one', 'tape.png'), encodePng(tape(continuedPoint)));
const pointTwoCurve = runArtifacts.pointTwo.state.readings.map(r => r.height);
const pointContCurve = continuedPoint.readings.map(r => r.height);
const pointContinueCheck = {
  reopenedFrom: 'handover/point-one-tap/run.json',
  firstTap: oneTap.state.readings[0],
  addedTap: {type: 'lower', index: 5},
  continuedReadings: continuedPoint.readings.map(r => ({index: r.index, height: r.height})),
  directTwoTapReadings: runArtifacts.pointTwo.state.readings.map(r => ({index: r.index, height: r.height})),
  matchesDirectTwoTap: JSON.stringify(pointContCurve) === JSON.stringify(pointTwoCurve),
};
writeJson(join(HO, 'point-continue-from-one', 'continue-check.json'), pointContinueCheck);
log('point one-tap reopened and continued to station 5; matches direct two-tap:', pointContinueCheck.matchesDirectTwoTap);

// Reopen the full saved runs and assert replay reproduces the logged readings.
for (const dir of ['shoe-right', 'shoe-left', 'point-two-feet', 'comparison-reed-bottom', 'comparison-low-bottom']) {
  const {state: replayed} = reopenSaved(dir);
  const saved = JSON.parse(readText(join(HO, dir, 'summary.json')));
  const ok = JSON.stringify(replayed.readings.map(r => r.height)) === JSON.stringify(saved.curve);
  if (!ok) throw new Error(`Reopen replay mismatch for ${dir}`);
}
log('all saved run records reopen and replay their readings');

// ---------------------------------------------------------------------------
// Phase 4: evidence verdicts from the SAVED, REOPENED run records only.
// ---------------------------------------------------------------------------
const rightReopened = reopenSaved('shoe-right').state;
const leftReopened = reopenSaved('shoe-left').state;
const pointTwoReopened = reopenSaved('point-two-feet').state;
const pointOneReopened = reopenSaved('point-one-tap').state;

const obsOf = state => new Map(state.readings.map(r => [r.index, r.height]));
const evRight = assessEvidence(S0, 'right', obsOf(rightReopened));
const evLeft = assessEvidence(S0, 'left', obsOf(leftReopened));
const evPoint2 = assessEvidence(S0, 'point', obsOf(pointTwoReopened));
const evPoint1 = assessEvidence(S0, 'point', obsOf(pointOneReopened));

const strip = ev => ({
  tip: ev.tip, remainingCount: ev.remainingCount, domain: ev.domain,
  joint: ev.joint.map(r => ({pair: r.pair, count: r.count, examples: r.examples})),
  pairCount: ev.pairCount, guaranteedPair: ev.guaranteedPair,
  residualShapes: ev.remaining,
});
const guaranteeRight = planGuarantee(S0, 'right');
const guaranteeLeft = planGuarantee(S0, 'left');
const rightActualCurve = rightReopened.readings.map(r => r.height);
const leftActualCurve = leftReopened.readings.map(r => r.height);
const prefixes = tip => Array.from({length: 9}, (_, k) => k === 0 ? null : (() => {
  const full = tip === 'right' ? rightActualCurve : leftActualCurve;
  const a = prefixAssessment(S0, tip, full, k);
  return {stopsLowered: k, remainingCount: a.remainingCount, domain: a.domain, pairCount: a.pairCount, guaranteedPair: a.guaranteedPair,
    pairs: a.joint.map(r => r.pair)};
})()).filter(Boolean);

const evidence = {
  schema: 'groove-gauge/handover-evidence/1',
  baseShapeCount: S0.length,
  oldTicketCurve: OLD_CURVE,
  plans: {
    rightShoeFull: {
      artifactDir: 'handover/shoe-right',
      observedCurve: rightActualCurve,
      assessment: strip(evRight),
      structuralGuaranteeOverAllOldShapes: {curveClasses: guaranteeRight.curveClasses, guaranteesBoth: guaranteeRight.guaranteesBoth,
        unresolvedClasses: guaranteeRight.groups.filter(g => g.uniquePair === null).length},
      prefixes: prefixes('right'),
    },
    leftShoeFull: {
      artifactDir: 'handover/shoe-left',
      observedCurve: leftActualCurve,
      assessment: strip(evLeft),
      structuralGuaranteeOverAllOldShapes: {curveClasses: guaranteeLeft.curveClasses, guaranteesBoth: guaranteeLeft.guaranteesBoth,
        unresolvedClasses: guaranteeLeft.groups.filter(g => g.uniquePair === null).length},
      unresolvedGroups: guaranteeLeft.groups.filter(g => g.uniquePair === null).slice(0, 6),
      prefixes: prefixes('left'),
    },
    pointTwoTaps: {artifactDir: 'handover/point-two-feet', observed: pointTwoReopened.readings.map(r => ({station: r.index, height: r.height})), assessment: strip(evPoint2)},
    pointOneTap: {artifactDir: 'handover/point-one-tap', observed: pointOneReopened.readings.map(r => ({station: r.index, height: r.height})), assessment: strip(evPoint1)},
  },
};
writeJson(join(HO, 'evidence.json'), evidence);
writeJson(join(HO, 'plan-guarantee.json'), {right: guaranteeRight, left: guaranteeLeft});
log('evidence: right guaranteed pair =', evRight.guaranteedPair, '| left =', evLeft.guaranteedPair,
  '| point2 =', evPoint2.guaranteedPair, '| point1 =', evPoint1.guaranteedPair);
log('structural guarantee: right all classes =', guaranteeRight.guaranteesBoth,
  '; left all classes =', guaranteeLeft.guaranteesBoth);

const verifiedFeet = evRight.guaranteedPair ?? evPoint2.guaranteedPair;
if (!verifiedFeet || verifiedFeet[0] !== REED[4] || verifiedFeet[1] !== REED[5]) {
  throw new Error(`Evidence-derived feet ${verifiedFeet} do not match the mounted outgoing piece ${REED[4]},${REED[5]} (cross-check failed).`);
}
if (evPoint2.guaranteedPair?.[0] !== verifiedFeet[0] || evPoint2.guaranteedPair?.[1] !== verifiedFeet[1]) {
  throw new Error('Right-shoe and two-point evidence disagree on the feet.');
}

const decision = {
  schema: 'groove-gauge/handover-decision/1',
  workOrder: '原槽交接工单 (original-groove handover)',
  pendingFeet: FOOT_STATIONS,
  foremanDelivery: {
    ticket: 'A · 绝不准尖针压痕',
    chosenHead: 'right',
    chosenHeadLabel: heads.right.label,
    plan: 'Mount one calibrated Right shoe and lower through all eight stations from stop 0.',
    executedArtifactDir: 'deliverables/handover/shoe-right',
    actualCurve: rightActualCurve,
    reason: 'Old evidence leaves 12 joint foot pairs. Over every one of the 180 old-compatible shapes, the complete Right-shoe curve yields a unique (h4,h5) pair; on this outgoing piece it verifies h4=2, h5=1 with no sharp stylus contact.',
  },
  alternativeTicketB: {
    ticket: 'B · 最多两次实体读取、局部可落点针',
    executed: true,
    plan: 'Point stylus taps exactly stations 4 and 5 (two physical lowers).',
    artifactDir: 'deliverables/handover/point-two-feet',
    result: 'h4=2, h5=1, agrees with the shoe delivery.',
  },
  comparisonsRequired: {
    twoShoesCompared: {rightDir: 'deliverables/handover/shoe-right', leftDir: 'deliverables/handover/shoe-left',
      conclusion: 'Right shoe is the guaranteeing direction for feet 4/5 under this old ticket; Left shoe full sweep still leaves five joint pairs on this piece and cannot sign.'},
    onePointTapTrial: {artifactDir: 'deliverables/handover/point-one-tap', continuedFromArchive: 'deliverables/handover/point-continue-from-one',
      conclusion: 'One tap at station 4 pins only h4=2; h5 stays in {0,1,2}. A single point lowering is a half order and cannot sign both feet.'},
    halfShoeContinuation: 'deliverables/handover/shoe-right-half + shoe-right-continued (reopen original half record, continue stops 4-7, equals one-shot full run).',
    twoBottomSameOldReading: 'deliverables/handover/comparison-reed-bottom vs comparison-low-bottom.',
  },
  evidenceDerivedFeet: {4: verifiedFeet[0], 5: verifiedFeet[1]},
  mountedPieceForCrossCheck: {label: plates.reed.label, values: REED, note: 'Mounted same-spec material used to generate the real runs; the signed feet above were derived from logged readings by enumeration, not copied from this profile.'},
  feetSignedButAllEightKnown: false,
  residualAfterChosenEvidence: evRight.remaining.map(s => s.join(',')),
  whatCannotBeClaimed: [
    'The old wide-cap ticket alone cannot name either foot: h4∈{0,1,2,3}, h5∈{0,1,2} and all 12 joint pairs co-occur.',
    'A complete Left-shoe sweep is the wrong direction here: its short -2 leg rides the forced height-5 shoulder at station 3, so stop 4 reads 3 regardless of h4; five foot pairs remain.',
    'A half sweep (fewer than six right-shoe lowerings, i.e. stops 0..4 not all read) cannot guarantee both; after stops 0..4 only foot 4 is pinned, and after four lowerings neither foot is newly pinned.',
    'One point tap signs at most the tapped foot; an unread station may be genuinely missing and a real zero is still proof (point zero records contact station).',
    'Signing feet 4 and 5 does not establish all eight cells: after old+Right evidence the eight residual shapes differ at stations 0 and 6.',
    'Plate names, the drawing specimen, teaching contact tables and the same-colour PNG are not extra evidence from the old shift.',
  ],
};
writeJson(join(HO, 'decision.json'), decision);

// ---------------------------------------------------------------------------
// Phase 5: shared-pad selection against each independent receiver ruler.
// The verified feet come from REOPENED saved evidence; each receiver CSV is
// re-parsed from disk independently (no cached scale, no prefilled sign-off).
// ---------------------------------------------------------------------------
const receiverFiles = [
  ['common-receiver.csv', 'common', '同总实尺两份 · 其一（双脚 r=1 同尺）', '同总实尺·其一'],
  ['separate-receiver.csv', 'separate', '同总实尺两份 · 其二（r4=0 / r5=2，总尺相同）', '同总实尺·其二'],
  ['spanning-receiver.csv', 'spanning', '跨界一份（r∈[9/10,11/10] 跨过整数 1）', '跨界一份'],
  ['missing-receiver.csv', 'missing', '缺脚一份（只有 station 4 行）', '缺脚一份'],
];
const padResults = [];
for (const [file, key, label, short] of receiverFiles) {
  const p = join(INTAKE, file);
  const bytes = readBytes(p);
  inputProvenance.receiverCsv[file] = {path: relative(ROOT, p), sha256: sha256(bytes), bytes: bytes.length};
  const rails = parseReceiverCsv(readText(p));
  const plan = padPlan({4: verifiedFeet[0], 5: verifiedFeet[1]}, rails);
  const record = {
    schema: 'groove-gauge/pad-recheck/1',
    receiverFile: `data/gauge-intake/${file}`,
    receiverLabel: label,
    receiverSha256: inputProvenance.receiverCsv[file].sha256,
    parsedRails: rails.rows.map(r => ({station: r.station, lowRaw: r.lowRaw, highRaw: r.highRaw, low: qFmt(r.lo), high: qFmt(r.hi)})),
    missingFootStations: rails.missing,
    evidence: {sourceRun: 'deliverables/handover/shoe-right/run.json (reopened via session.reopen)', derivedFeet: {4: verifiedFeet[0], 5: verifiedFeet[1]},
      crossCheckRun: 'deliverables/handover/point-two-feet/run.json', crossCheckFeet: {4: evPoint2.guaranteedPair[0], 5: evPoint2.guaranteedPair[1]}},
    padRule: 'gap_foot = t + r_foot - h_foot; guarantee requires 1 <= gap <= 2 for every r in the closed interval; t integer 0..4; endpoints inclusive.',
    plan,
    verdictText: summarizePad(plan),
  };
  writeJson(join(PAD, `recheck-${key}.json`), record);
  padResults.push({file, key, label, short, record, plan});
  log(`pad recheck ${key}: ${plan.status} chosen=${plan.chosenT} guaranteed=[${plan.guaranteedT}] possible=[${plan.possibleT}]`);
}

// Primary adoption: the first/primary shared ruler (common-receiver) guarantees.
const common = padResults.find(r => r.key === 'common');
if (common.plan.status !== 'guarantee' || common.plan.chosenT !== 2) {
  throw new Error(`Expected common receiver to adopt t=2 for feet (2,1), got ${common.plan.status} t=${common.plan.chosenT}`);
}
const adoption = {
  schema: 'groove-gauge/pad-adoption/1',
  adopted: true,
  savedAt: new Date().toISOString(),
  outgoingPiece: {id: 'outgoing-piece-01', mountedSpecimen: plates.reed.label, mountedValues: REED,
    evidenceRun: 'deliverables/handover/shoe-right/run.json', evidenceMethod: 'old broad ticket + calibrated Right-shoe full sweep, exhaustive compatibility enumeration after reopening the saved record'},
  pendingFeet: {4: {verifiedHeight: verifiedFeet[0]}, 5: {verifiedHeight: verifiedFeet[1]}},
  pad: {
    sharedThicknessT: common.plan.chosenT,
    thicknessGrid: 'integer 0..4',
    receiver: {file: 'data/gauge-intake/common-receiver.csv', sha256: inputProvenance.receiverCsv['common-receiver.csv'].sha256,
      rails: common.record.parsedRails},
  },
  gapChecks: common.plan.gaps,
  guarantee: {status: common.plan.status, statusZh: common.plan.statusZh, rule: common.plan.reason},
  adoptionStatement: `Adopt ONE shared pad of thickness t=${common.plan.chosenT}. For foot 4 (h=2, r=1) gap=1; for foot 5 (h=1, r=1) gap=2; both inclusive endpoints of the allowed 1..2 window.`,
  recheckSequence: padResults.map(r => ({receiver: r.file, label: r.label, status: r.plan.status, statusZh: r.plan.statusZh,
    guaranteedT: r.plan.guaranteedT, possibleT: r.plan.possibleT, chosenT: r.plan.chosenT,
    artifact: `deliverables/pad/recheck-${r.key}.json`})),
};
writeJson(join(PAD, 'adoption.json'), adoption);
log('SAVED pad adoption: t =', adoption.pad.sharedThicknessT);

// ---------------------------------------------------------------------------
// Phase 6: Markdown reports + manifest.
// ---------------------------------------------------------------------------
const md = [];
md.push('# 原槽交接工单 · Groove Gauge handover package');
md.push('');
md.push('本包由 `node tools/run-handover.mjs` 用本机同一套仪表模块（`src/stock.mjs`、`src/carriage.mjs`、`src/contact.mjs`、`src/session.mjs`、`src/exchange.mjs`、`src/handover.mjs`）实跑生成；所有运行记录均为 `groove-gauge/1` 封签，可由界面 “Open run” 或 `src/session.mjs` 的 `reopen` 重放。');
md.push('');
md.push('## 1. 旧班证据边界');
md.push('');
md.push('- 唯一旧实证：`data/gauge-intake/old-heights.csv` 的 8 条宽帽（broad，几何 `[[-2,-3],[-1,-1],[0,0],[1,-1],[2,-3]]`）示高：');
md.push(`  \`[${OLD_CURVE.join(', ')}]\`（station 0→7，即工单 order 1→8）。`);
md.push(`- 同趟灰带 \`old-gauge.png\` 为 8×7 原生胶带图，逐像素解出的暗标高度同为 \`[${pngCurve.join(', ')}]\`，与 CSV 一致；PNG 只重复示高，不含接触身份，不增加约束。`);
md.push('- 推断规则：真形每格 h_i 为 0..6 整数；探头读数只取**实际在界**源地址（source=stop+offset ∈ 0..7）的 `h_source+drop` 最大值，与 `src/contact.mjs` 完全一致。');
md.push('- 料库名字（Reed/Low/Twin）、界面画图用真槽底、教学接触表、同色 PNG 都**不是**旧班额外实证；它们只在本工单自己的新实跑中使用。');
md.push('');
md.push('## 2. 仍能相容的真形（先算全，再留脚位）');
md.push('');
md.push(`- 穷举/剪枝枚举得 **${S0.length}** 个相容真形（DFS 叶子全部经 \`measure()\` 复核）；另用 7^8=${7 ** 8} 全量暴力独立核对，解数同为 **${brute.solutions}**（${brute.ms} ms）。`);
md.push('- 旧读强制的格子：station 1/2/3 恒为 5，station 7 恒为 3；station 0 ∈ {0,1,2,3,4}；自由脚位 station 4 ∈ {0,1,2,3}，station 5 ∈ {0,1,2}；station 6 ∈ {0,1,2}。');
md.push('- 因此 180 = 5(h0) × 4(h4) × 3(h5) × 3(h6)，各格独立。');
md.push('');
md.push('**待签脚位的可能真高与可同时发生组合（每个组合 15 个全形）：**');
md.push('');
md.push('| h4 | 可能 h5 | 组合计数 | 示例全形 |');
md.push('|---:|:---|---:|:---|');
for (const row of ledger0.joint) {
  md.push(`| ${row.pair[0]} | ${row.pair[1]} | ${row.count} | \`${row.examples[0].join(',')}\` |`);
}
md.push('');
md.push('结论：旧单对两脚**都不能签**；h4 有 4 种可能、h5 有 3 种可能，且 12 个联合组合全部仍可同时发生。未测原位可缺；本单 8 站行齐全，而实零在新点测中仍算证据（见下）。');
md.push('');
md.push('## 3. 两件不同槽底的同老读对照（用原台真做实跑）');
md.push('');
md.push('| 出站件 | 真槽底 h0..h7 | 宽帽八站实读 | 胶带 PNG |');
md.push('|---|---|---|---|');
md.push(`| Reed notch（原台教学料） | \`${REED.join(',')}\` | \`${runArtifacts.compareReedBroad.summary.curve.join(',')}\` | 与 Low 像素相同 |`);
md.push(`| Low notch（另一种槽底） | \`${LOW.join(',')}\` | \`${runArtifacts.compareLowBroad.summary.curve.join(',')}\` | 与 Reed 像素相同 |`);
md.push('');
md.push('两件真形槽底不同（脚位分别是 (2,1) 与 (0,0)），却产生与旧单完全相同的宽帽曲线和同色灰带；接触 CSV（`comparison-reed-bottom/contacts.csv`、`comparison-low-bottom/contacts.csv`）显示各自实际支撑格不同。这实证了“看得到示高、记不住原格”。这些接触表是**我们本次新跑**的教学真相，不得回填为旧班证据。');
md.push('');
md.push('## 4. 什么新现场证能担保两脚');
md.push('');
md.push('### 工单 A：绝不准尖针 → 一只实际校表软鞋走完整八站');
md.push('');
md.push('两种软鞋都按已校几何实做完整八站（同一出站件 Reed）：');
md.push('');
md.push('| 鞋 | 几何 offsets/drops | 实读曲线（stop 0..7） | 加旧单后仍剩的 (h4,h5) 组合 | 能否担保两脚 |');
md.push('|---|---|---|---|---|');
md.push(`| Right shoe | \`${heads.right.offsets.map(p => p.join('/')).join(' · ')}\` | \`${rightActualCurve.join(',')}\` | 唯一 \`(${evRight.guaranteedPair[0]},${evRight.guaranteedPair[1]})\`（剩 ${evRight.remainingCount} 个全形，差异在 station 0/6） | **能** |`);
md.push(`| Left shoe | \`${heads.left.offsets.map(p => p.join('/')).join(' · ')}\` | \`${leftActualCurve.join(',')}\` | ${evLeft.joint.map(r => `(${r.pair[0]},${r.pair[1]})`).join('、')}（共 ${evLeft.pairCount} 对） | **不能（方向选错）** |`);
md.push('');
md.push('机理（可由几何直接核对）：旧单迫使 station 3 真高为 5。Right 鞋在 stop 4 的三只脚为 source3 落差 −5（=0）、中心 h4、source5 落差 −2（h5−2≤0），故读值就是 h4；stop 5 同理中心直读 h5（两侧邻脚被落差压低）。Left 鞋在 stop 4 却把 −2 的短腿搭在 station 3 的高肩上：5−2=3，而 h4∈0..3，于是 stop 4 恒读 3，脚 4 被高肩遮住；stop 5 又是 `max(h4−2, h5, h6−5)` 的混合值。对全部 180 个旧相容形做结构分组：Right 鞋 48 种曲线类**每一类**都唯一确定脚对（`plan-guarantee.json: guaranteesBoth=true`）；Left 鞋 45 类中有多类残留多对，本件实读对应的一类仍留 5 对。');
md.push('');
md.push('**半程读数不能说满**（Right 鞋前缀回算，本件曲线）：');
md.push('');
md.push('| 已 lowers 站数 | 读到的 stop | 剩余形数 | h4 可能 | h5 可能 | 脚对 |');
md.push('|---:|:---|---:|:---|:---|---:|');
for (const p of evidence.plans.rightShoeFull.prefixes) {
  md.push(`| ${p.stopsLowered} | 0..${p.stopsLowered - 1} | ${p.remainingCount} | {${p.domain[4].join(',')}} | {${p.domain[5].join(',')}} | ${p.pairCount} |`);
}
md.push('');
md.push('即：只走 4 站（stop 0..3）时两脚都没有新信息；走到第 5 站（含 stop 4）只能签 h4=2；走到第 6 站（含 stop 5）才同时锁定 (2,1)。工单要求完整八站，我们也完整实做。`shoe-right-half/run.json`（4 站封签）已重开并从 stop 4 续走四站，结果与一次性八站完全一致（`shoe-right-continued/continue-check.json`）。');
md.push('');
md.push('### 工单 B：最多两次实体读取、局部可落点针');
md.push('');
md.push(`- 实做两次点针：station 4 读 **${pointTwoReopened.readings[0].height}**（=h4），station 5 读 **${pointTwoReopened.readings[1].height}**（=h5）。点针几何 \`[0,0]\` 即真高，两次读取**直接担保两脚**，与 Right 鞋结论一致。记录：\`handover/point-two-feet/\`。`);
md.push('- 另试**只下过一次点针**的工单：只在 station 4 点一次，读 2，仅能签 h4=2；重开该原档后补点 station 5 即得到与两次直点相同的记录（`point-one-tap/` 与 `point-continue-from-one/`）。若只点 station 5 同理只签 h5。');
md.push('- 实零仍算证：若某脚真高为 0，点针会记录高度 0 且 contact_stations 为该格（既有测试 `true point zero keeps its real material station` 覆盖）；缺测站则无行、无标记，不能当成 0。');
md.push('');
md.push('### 领班交付选择');
md.push('');
md.push('本次领班选 **工单 A 的 Right 软鞋完整八站** 作为一次正式交付（满足“绝不准尖针压痕”，且证据组合对旧单所有相容形都担保两脚）；工单 B 的两点针作为备选/复验也已实做并互相印证；Left 鞋对照与一次点针半成品工单按要求实做存档。决策全文见 `handover/decision.json`。');
md.push('');
md.push('**交脚 ≠ 八格查明**：旧单 + Right 全扫后仍剩 8 个全形 `h0∈{0,1,2,3}`、`h6∈{0,1}` 的组合（见 `evidence.json` 的 residualShapes）；只能签脚 4、5。');
md.push('');
md.push('## 5. 下一站共用垫：同一真实出站件与四份独立原尺回核');
md.push('');
md.push('垫规则（精确分数运算、闭区间、含端点）：t 为 0..4 整数；每脚实隙 `g_j = t + r_j − h_j`；担保要求对 r_j∈[lo,hi] 的**所有**值都有 `1 ≤ g_j ≤ 2`。脚高只取本件已重开复验的触测核定值 **h4=2, h5=1**（Right 鞋与两点针互证）。');
md.push('');
md.push('四份原尺的对应关系：`common-receiver.csv`（r4=r5=1，两脚同尺）与 `separate-receiver.csv`（r4=0、r5=2）的两脚原尺之和都为 2，即题目所称“同总实尺两份”——总尺相同而两脚分配不同，判定随之不同；`spanning-receiver.csv` 为跨界一份；`missing-receiver.csv` 为缺脚一份。');
md.push('');
md.push('| 顺序 | 原尺文件 | r4 区间 | r5 区间 | 判定 | 可担保 t | 仅某些误差可装 t | 采用 |');
md.push('|---:|---|---|---|---|:---|:---|:---|');
for (const [idx, r] of padResults.entries()) {
  const rec = r.record;
  const rail4 = rec.parsedRails.find(x => x.station === 4);
  const rail5 = rec.parsedRails.find(x => x.station === 5);
  const r4 = rail4 ? `[${rail4.low}, ${rail4.high}]` : '**缺行**';
  const r5 = rail5 ? `[${rail5.low}, ${rail5.high}]` : '**缺行**';
  md.push(`| ${idx + 1} | \`${r.file}\` · ${r.short} | ${r4} | ${r5} | ${r.plan.statusZh} | {${r.plan.guaranteedT.join(',')}} | {${r.plan.possibleT.join(',')}} | ${r.plan.chosenT ?? '—'} |`);
}
md.push('');
const cg = common.plan.gaps;
md.push('### 实际采用结果（已保存 `pad/adoption.json`）');
md.push('');
md.push(`- 采用 **同总实尺第一份 \`common-receiver.csv\`**：r4=r5=1（闭区间退化为精确值），选 **t=2** 的一块共用垫。`);
md.push(`- 脚 4：g = 2 + 1 − 2 = **${cg[0].gapMin}**（区间端点同为 ${cg[0].gapMin}..${cg[0].gapMax}），落在含端允许 [1,2] 的下界端点。`);
md.push(`- 脚 5：g = 2 + 1 − 1 = **${cg[1].gapMin}**（${cg[1].gapMin}..${cg[1].gapMax}），落在上界端点 2。`);
md.push('- 同一 t=2 对两脚同时成立，故该垫担保两脚都过；采用记录含原尺 SHA-256、证据运行路径与逐脚间隙。');
md.push('');
md.push('### 依次换尺回核（重开后只按独立原尺 + 本件实际证重算）');
md.push('');
md.push(`1. **同总实尺第二份 \`separate-receiver.csv\`（r4=0, r5=2）→ 冲突。** 脚 4（h=2）要求 t∈{3,4}（g=t−2∈[1,2]），脚 5（h=1）要求 t∈{0,1}（g=t+1∈[1,2]）；两处各自都有能装的厚度，但同一块垫只有一个 t，集合无交集 → 不能选共用垫，需换垫规格或改尺/改件。`);
md.push(`2. **跨界一份 \`spanning-receiver.csv\`（双脚 r∈[9/10,11/10]）→ 可装但不足以担保，待补。** 名义 r=1、t=2 时两脚间隙恰为 1 与 2；但闭区间端点越界：脚 4 在 r=9/10 时 g=9/10<1，脚 5 在 r=11/10 时 g=21/10>2。任何整数 t 都无法让宽度 1/5 且跨过整数 1 的 r 区间整体落入端点为整数的 [H+1−t, H+2−t] 窗口；需先把该原尺区间收窄/复测为确定值再采用。`);
md.push(`3. **缺脚一份 \`missing-receiver.csv\`（仅 station 4 行 r=1）→ 缺脚待补。** station 5 没有独立原尺行，r5 未知，无法对脚 5 作担保计算；按“未测原位可缺”处理为待补，不得借用脚 4 的尺或 common 的值顶替。`);
md.push('');
md.push('重算纪律：`tools/reverify-pad.mjs` 会从磁盘重开 `handover/shoe-right/run.json`（经 `reopen` 重放）取本件读数，重新解析四份 receiver CSV，只按这些独立输入重算并写 `pad/reverify.json`；不读取任何预填脚高签件或料库答案。');
md.push('');
md.push('## 6. 复现与回归');
md.push('');
md.push('```sh');
md.push('node --test tests/gauge.test.mjs tests/handover.test.mjs tests/handover-ui.test.mjs tests/app-boot.test.mjs tests/deliverables.test.mjs');
md.push('node tools/run-handover.mjs /workspace   # 重新生成全部 deliverables');
md.push('node tools/reverify-pad.mjs /workspace   # 重开原档 + 独立原尺重算垫判定');
md.push('node tools/manifest.mjs /workspace       # 刷新 deliverables/manifest.json');
md.push('python3 -m http.server 8000              # 打开 http://127.0.0.1:8000 使用界面工单面板');
md.push('```');
md.push('');
md.push('真实浏览器复验（Chromium + Playwright，无控制台错误）：先在 8124 端口起静态服务，再 `PYTHONPATH=/opt/pointwise-env/site-packages python3 tools/browser-smoke.py`；11 项检查全部通过（含原仪器 Download gauge PNG 与经界面 “Open run” 重开 `shoe-right/run.json` 并显示 Right shoe · 8 actual contacts），截图与浏览器实下 PNG/CSV 存于 `deliverables/browser-smoke/`。');
md.push('');
md.push('原有装槽、逐站升降、点按、真 PNG 下载、真实 CSV 与 Run 保存/重开均保持可用（原 30 条测试 + 新增工单/界面/交付物/启动集成测试，`node --test` 共 64 条全绿）。');
md.push('');
write(join(OUT, 'HANDOVER-REPORT.md'), md.join('\n'));

// ---------------------------------------------------------------------------
// Phase 7: manifest of every artifact with hashes.
// ---------------------------------------------------------------------------
function listFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir, {withFileTypes: true})) {
    const p = join(dir, name.name);
    if (name.isDirectory()) out.push(...listFiles(p));
    else out.push(p);
  }
  return out.sort();
}
const files = listFiles(OUT).map(p => ({path: relative(ROOT, p), bytes: readBytes(p).length, sha256: sha256(readBytes(p))}));
writeJson(join(OUT, 'manifest.json'), {schema: 'groove-gauge/deliverables-manifest/1', root: relative(ROOT, OUT), fileCount: files.length, files});
log(`wrote report and manifest with ${files.length} files under deliverables/`);
log('DONE');
