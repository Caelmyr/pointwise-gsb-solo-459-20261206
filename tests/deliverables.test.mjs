// Verifies the ACTUAL saved work-order package under deliverables/: run records
// reopen and replay their logged readings, PNGs decode to the logged marks, and the
// persisted compatibility/evidence/pad decisions match fresh recomputation.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync, readdirSync, existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {reopen} from '../src/session.mjs';
import {decodePng} from '../src/png.mjs';
import {tapeCurveFromPixels, parseOldTicket, enumerateShapes, assessEvidence, padPlan, parseReceiverCsv} from '../src/handover.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEL = join(ROOT, 'deliverables');
const HO = join(DEL, 'handover');
const PAD = join(DEL, 'pad');
const readJson = p => JSON.parse(readFileSync(p, 'utf8'));

test('the handover package and pad adoption exist with the agreed primary decision', () => {
  for (const p of [
    join(DEL, 'HANDOVER-REPORT.md'),
    join(DEL, 'manifest.json'),
    join(HO, 'compatibility.json'),
    join(HO, 'evidence.json'),
    join(HO, 'decision.json'),
    join(HO, 'same-old-reading-comparison.json'),
    join(PAD, 'adoption.json'),
    join(PAD, 'reverify.json'),
    join(PAD, 'recheck-common.json'),
    join(PAD, 'recheck-separate.json'),
    join(PAD, 'recheck-spanning.json'),
    join(PAD, 'recheck-missing.json'),
  ]) assert.ok(existsSync(p), `missing ${p}`);

  const adoption = readJson(join(PAD, 'adoption.json'));
  assert.equal(adoption.adopted, true);
  assert.equal(adoption.pad.sharedThicknessT, 2);
  assert.equal(adoption.pendingFeet[4].verifiedHeight, 2);
  assert.equal(adoption.pendingFeet[5].verifiedHeight, 1);
  assert.deepEqual(adoption.gapChecks.map(g => [g.foot, g.gapMin, g.gapMax, g.passes]),
    [[4, '1', '1', true], [5, '2', '2', true]]);
  assert.deepEqual(adoption.recheckSequence.map(r => [r.receiver, r.status, r.chosenT]), [
    ['common-receiver.csv', 'guarantee', 2],
    ['separate-receiver.csv', 'conflict', null],
    ['spanning-receiver.csv', 'install-only-pending', null],
    ['missing-receiver.csv', 'missing-foot-pending', null],
  ]);

  const reverify = readJson(join(PAD, 'reverify.json'));
  assert.deepEqual(reverify.verifiedFeet, {4: 2, 5: 1});
  assert.equal(reverify.rechecks[0].chosenT, 2);

  const decision = readJson(join(HO, 'decision.json'));
  assert.equal(decision.foremanDelivery.chosenHead, 'right');
  assert.deepEqual(decision.evidenceDerivedFeet, {4: 2, 5: 1});
  assert.equal(decision.feetSignedButAllEightKnown, false);
});

test('compatibility artifact records 180 shapes and the 12 co-occurring foot pairs', () => {
  const comp = readJson(join(HO, 'compatibility.json'));
  assert.equal(comp.solutionCount ?? comp.enumeration.shapes, 180);
  assert.equal(comp.solutions.length, 180);
  assert.deepEqual(comp.footDomain[4], [0, 1, 2, 3]);
  assert.deepEqual(comp.footDomain[5], [0, 1, 2]);
  assert.equal(comp.jointPairs.length, 12);
  assert.ok(comp.jointPairs.every(r => r.count === 15));
  assert.equal(comp.pngVerification.matchesCsv, true);
  assert.deepEqual(comp.pngVerification.decodedCurve, [4, 5, 5, 5, 4, 2, 2, 3]);
  assert.equal(comp.bruteForceCrossCheck.solutions, 180);
  assert.equal(comp.bruteForceCrossCheck.checked, 7 ** 8);
});

test('every saved run record reopens and replays exactly its summary readings', () => {
  const dirs = readdirSync(HO, {withFileTypes: true}).filter(d => d.isDirectory()).map(d => d.name);
  assert.ok(dirs.length >= 9);
  for (const dir of dirs) {
    const runPath = join(HO, dir, 'run.json');
    const summaryPath = join(HO, dir, 'summary.json');
    if (!existsSync(runPath) || !existsSync(summaryPath)) continue; // continued dir has no summary
    const summary = readJson(summaryPath);
    const state = reopen(readJson(runPath));
    assert.deepEqual(state.readings.map(r => r.height), summary.curve, `replay curve mismatch in ${dir}`);
    assert.equal(state.tip, summary.tip, `head mismatch in ${dir}`);
  }
  // the continued archive replays the same full curve as the one-shot right run
  const halfCheck = readJson(join(HO, 'shoe-right-continued', 'continue-check.json'));
  assert.equal(halfCheck.matchesOneShot, true);
  assert.equal(halfCheck.firstFourMatchFullRun, true);
  const pointCheck = readJson(join(HO, 'point-continue-from-one', 'continue-check.json'));
  assert.equal(pointCheck.matchesDirectTwoTap, true);
});

test('every saved tape PNG decodes and its dark marks match the logged heights', () => {
  const dirs = readdirSync(HO, {withFileTypes: true}).filter(d => d.isDirectory()).map(d => d.name);
  for (const dir of dirs) {
    const pngPath = join(HO, dir, 'tape.png');
    const runPath = join(HO, dir, 'run.json');
    if (!existsSync(pngPath) || !existsSync(runPath)) continue;
    const png = decodePng(readFileSync(pngPath));
    assert.equal(png.width, 8);
    assert.equal(png.height, 7);
    const curve = tapeCurveFromPixels(png.rgba);
    const state = reopen(readJson(runPath));
    for (const r of state.readings) {
      assert.equal(curve[r.index], r.height, `PNG mark mismatch in ${dir} at station ${r.index}`);
    }
  }
  // the two different bottoms shipped byte-identical tapes (same old reading band)
  const a = readFileSync(join(HO, 'comparison-reed-bottom', 'tape.png'));
  const b = readFileSync(join(HO, 'comparison-low-bottom', 'tape.png'));
  assert.ok(a.equals(b));
  const cmp = readJson(join(HO, 'same-old-reading-comparison.json'));
  assert.equal(cmp.identicalHeightCurves, true);
  assert.equal(cmp.identicalTapeRaster, true);
});

test('fresh recomputation from intake + reopened shoe record reproduces the adoption', () => {
  const ticket = parseOldTicket(readFileSync(join(ROOT, 'data', 'gauge-intake', 'old-heights.csv'), 'utf8'));
  const S0 = enumerateShapes(new Map(ticket.readings.map(r => [r.station, r.height])), 'broad');
  const state = reopen(readJson(join(HO, 'shoe-right', 'run.json')));
  const ev = assessEvidence(S0, state.tip, new Map(state.readings.map(r => [r.index, r.height])));
  assert.deepEqual(ev.guaranteedPair, [2, 1]);
  const rails = parseReceiverCsv(readFileSync(join(ROOT, 'data', 'gauge-intake', 'common-receiver.csv'), 'utf8'));
  const plan = padPlan({4: ev.guaranteedPair[0], 5: ev.guaranteedPair[1]}, rails);
  assert.equal(plan.status, 'guarantee');
  assert.equal(plan.chosenT, 2);
});

test('manifest lists the saved package files with readable sizes and hashes', () => {
  const manifest = readJson(join(DEL, 'manifest.json'));
  assert.ok(manifest.fileCount >= 50);
  for (const f of manifest.files) {
    assert.ok(existsSync(join(ROOT, f.path)), `manifest entry missing: ${f.path}`);
    assert.match(f.sha256, /^[0-9a-f]{64}$/);
    assert.ok(f.bytes > 0);
  }
});
