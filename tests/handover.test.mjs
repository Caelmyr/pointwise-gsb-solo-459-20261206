import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {
  parseOldTicket, parseReceiverCsv, enumerateShapes, footLedger,
  assessEvidence, planGuarantee, prefixAssessment, padPlan, qParse, qCmp, qFmt,
  tapeCurveFromPixels, curveFor,
} from '../src/handover.mjs';
import {mount, press} from '../src/carriage.mjs';
import {tape} from '../src/exchange.mjs';
import {encodePng, decodePng} from '../src/png.mjs';
import {measure} from '../src/contact.mjs';
import {plates} from '../src/stock.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const intake = name => readFileSync(`${ROOT}/data/gauge-intake/${name}`, 'utf8');
const OLD_CURVE = [4, 5, 5, 5, 4, 2, 2, 3];

const ticket = parseOldTicket(intake('old-heights.csv'));
const S0 = enumerateShapes(new Map(ticket.readings.map(r => [r.station, r.height])), 'broad');

test('intake old ticket parses the eight wide-cap readings in station order', () => {
  assert.equal(ticket.head, 'broad');
  assert.deepEqual(ticket.curve, OLD_CURVE);
  assert.deepEqual(ticket.missingStations, []);
  assert.equal(ticket.readings.length, 8);
  assert.deepEqual(ticket.readings.map(r => r.station), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.throws(() => parseOldTicket('order,station,head,height\n1,0,nope,4\n'), /uncalibrated/);
});

test('ruler fractions are parsed exactly and compared', () => {
  assert.deepEqual(qParse('9/10'), {n: 9, d: 10});
  assert.deepEqual(qParse('11/10'), {n: 11, d: 10});
  assert.deepEqual(qParse('1'), {n: 1, d: 1});
  assert.equal(qFmt(qParse('1')), '1');
  assert.ok(qCmp(qParse('9/10'), qParse('1')) < 0);
  assert.ok(qCmp(qParse('11/10'), qParse('1')) > 0);
  assert.throws(() => qParse('1/0'));
});

test('old broad ticket admits exactly 180 whole shapes and the full foot cartesian product', () => {
  assert.equal(S0.length, 180);
  const ledger = footLedger(S0);
  assert.deepEqual(ledger.domain[4], [0, 1, 2, 3]);
  assert.deepEqual(ledger.domain[5], [0, 1, 2]);
  assert.equal(ledger.joint.length, 12);
  for (const row of ledger.joint) assert.equal(row.count, 15);
  const pairs = new Set(ledger.joint.map(r => r.pair.join(',')));
  for (let h4 = 0; h4 <= 3; h4++) for (let h5 = 0; h5 <= 2; h5++) {
    assert.ok(pairs.has(`${h4},${h5}`), `missing joint pair ${h4},${h5}`);
  }
  // the two scaffold bottoms that share the old curve are both in the set
  assert.ok(S0.some(s => s.every((v, i) => v === plates.reed.values[i])));
  assert.ok(S0.some(s => s.every((v, i) => v === plates.low.values[i])));
});

test('every enumerated solution is independently reproduced by the shipped measure', () => {
  for (const shape of S0) {
    for (let stop = 0; stop < 8; stop++) {
      assert.equal(measure(shape, 'broad', stop).height, OLD_CURVE[stop]);
    }
  }
});

test('Right shoe full sweep plus old ticket uniquely signs feet (2,1) on the reed piece', () => {
  const curve = curveFor(plates.reed.values, 'right');
  assert.deepEqual(curve, [3, 5, 5, 5, 2, 1, 1, 3]);
  const ev = assessEvidence(S0, 'right', new Map(curve.map((h, i) => [i, h])));
  assert.deepEqual(ev.guaranteedPair, [2, 1]);
  assert.equal(ev.remainingCount, 8); // h0 in 0..3, h6 in 0..1 remain
  assert.deepEqual(ev.domain[4], [2]);
  assert.deepEqual(ev.domain[5], [1]);
});

test('Left shoe full sweep is the wrong direction and leaves five foot pairs', () => {
  const curve = curveFor(plates.reed.values, 'left');
  assert.deepEqual(curve, [1, 5, 5, 5, 3, 1, 0, 3]);
  const ev = assessEvidence(S0, 'left', new Map(curve.map((h, i) => [i, h])));
  assert.equal(ev.guaranteedPair, null);
  assert.equal(ev.pairCount, 5);
  assert.deepEqual(ev.joint.map(r => r.pair), [[0, 1], [1, 1], [2, 1], [3, 0], [3, 1]]);
});

test('structural plan guarantee over all 180 old shapes separates the two shoes', () => {
  assert.equal(planGuarantee(S0, 'right').guaranteesBoth, true);
  assert.equal(planGuarantee(S0, 'left').guaranteesBoth, false);
});

test('two point taps at stations 4 and 5 guarantee both feet; one tap does not', () => {
  const two = assessEvidence(S0, 'point', new Map([[4, 2], [5, 1]]));
  assert.deepEqual(two.guaranteedPair, [2, 1]);
  assert.equal(two.remainingCount, 15);
  const one = assessEvidence(S0, 'point', new Map([[4, 2]]));
  assert.equal(one.guaranteedPair, null);
  assert.deepEqual(one.domain[4], [2]);
  assert.deepEqual(one.domain[5], [0, 1, 2]);
  const oneAt5 = assessEvidence(S0, 'point', new Map([[5, 1]]));
  assert.equal(oneAt5.guaranteedPair, null);
  assert.deepEqual(oneAt5.domain[4], [0, 1, 2, 3]);
});

test('right-shoe prefixes show exactly when each foot becomes signable', () => {
  const full = curveFor(plates.reed.values, 'right');
  const p4 = prefixAssessment(S0, 'right', full, 4);
  assert.equal(p4.pairCount, 12);
  const p5 = prefixAssessment(S0, 'right', full, 5);
  assert.equal(p5.domain[4].length, 1);
  assert.deepEqual(p5.domain[4], [2]);
  assert.equal(p5.pairCount, 3);
  const p6 = prefixAssessment(S0, 'right', full, 6);
  assert.deepEqual(p6.guaranteedPair, [2, 1]);
});

test('receiver CSVs parse with exact intervals and the missing foot is recorded', () => {
  const common = parseReceiverCsv(intake('common-receiver.csv'));
  assert.equal(common.missing.length, 0);
  assert.deepEqual([common.byStation.get(4).lo.n, common.byStation.get(4).lo.d], [1, 1]);
  const separate = parseReceiverCsv(intake('separate-receiver.csv'));
  assert.equal(separate.byStation.get(4).hi.n, 0);
  assert.equal(separate.byStation.get(5).hi.n, 2);
  const spanning = parseReceiverCsv(intake('spanning-receiver.csv'));
  assert.deepEqual([spanning.byStation.get(4).lo.n, spanning.byStation.get(4).lo.d], [9, 10]);
  assert.deepEqual([spanning.byStation.get(4).hi.n, spanning.byStation.get(4).hi.d], [11, 10]);
  const missing = parseReceiverCsv(intake('missing-receiver.csv'));
  assert.deepEqual(missing.missing, [5]);
  assert.ok(missing.byStation.has(4));
  assert.ok(!missing.byStation.has(5));
});

test('pad plan adopts t=2 on the common exact ruler for verified feet (2,1) with endpoint gaps', () => {
  const rails = parseReceiverCsv(intake('common-receiver.csv'));
  const plan = padPlan({4: 2, 5: 1}, rails);
  assert.equal(plan.status, 'guarantee');
  assert.deepEqual(plan.guaranteedT, [2]);
  assert.equal(plan.chosenT, 2);
  assert.deepEqual(plan.gaps.map(g => [g.foot, g.gapMin, g.gapMax, g.passes]),
    [[4, '1', '1', true], [5, '2', '2', true]]);
});

test('separate ruler makes the two feet individually fit but no shared t exists (conflict)', () => {
  const rails = parseReceiverCsv(intake('separate-receiver.csv'));
  const plan = padPlan({4: 2, 5: 1}, rails);
  assert.equal(plan.status, 'conflict');
  assert.deepEqual(plan.guaranteedT, []);
  assert.deepEqual(plan.possibleT, []);
  assert.deepEqual(plan.perFoot[4].guaranteeT, [3, 4]);
  assert.deepEqual(plan.perFoot[5].guaranteeT, [0, 1]);
});

test('cross-boundary interval is installable at nominal t=2 but never guarantees (pending)', () => {
  const rails = parseReceiverCsv(intake('spanning-receiver.csv'));
  const plan = padPlan({4: 2, 5: 1}, rails);
  assert.equal(plan.status, 'install-only-pending');
  assert.deepEqual(plan.guaranteedT, []);
  assert.deepEqual(plan.possibleT, [2]);
  assert.deepEqual(plan.perFoot[4].guaranteeT, []);
  assert.deepEqual(plan.perFoot[5].guaranteeT, []);
});

test('missing receiver row for foot 5 is a pending-supplement verdict, not a guess', () => {
  const rails = parseReceiverCsv(intake('missing-receiver.csv'));
  const plan = padPlan({4: 2, 5: 1}, rails);
  assert.equal(plan.status, 'missing-foot-pending');
  assert.equal(plan.perFoot[5].missing, true);
  assert.deepEqual(plan.guaranteedT, []);
});

test('inclusive gap endpoints count as passing and t stays inside 0..4', () => {
  const rails = parseReceiverCsv('station,rail_low,rail_high\n4,1,1\n5,1,1\n');
  const zeroFeet = padPlan({4: 0, 5: 0}, rails);
  assert.deepEqual(zeroFeet.guaranteedT, [0, 1]);
  assert.equal(zeroFeet.chosenT, 0); // tie on worst slack -> thinner pad
  assert.ok(zeroFeet.gaps.every(g => g.passes && g.gapMin === '1'));
  assert.throws(() => padPlan({4: 7, 5: 1}, rails), /integer 0\.\.6/);
});

test('encoded tape PNG is a real decodable image with the exact tape pixels', () => {
  const state = press(mount(plates.reed.values, 'point'), {type: 'lower', index: 6});
  const raster = tape(state);
  const png = encodePng(raster);
  assert.ok(png.length > 30);
  assert.equal(png.subarray(0, 8).toString('latin1'), '\x89PNG\r\n\x1a\n');
  const decoded = decodePng(png);
  assert.equal(decoded.width, 8);
  assert.equal(decoded.height, 7);
  assert.deepEqual([...decoded.rgba], [...raster.rgba]);
  assert.deepEqual(tapeCurveFromPixels(decoded.rgba), [null, null, null, null, null, null, 0, null]);
});
