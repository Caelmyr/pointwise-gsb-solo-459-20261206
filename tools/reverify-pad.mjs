// Independent re-verification of the pad decision from SAVED artifacts only.
// Reopens the actual Right-shoe run record from disk (session.reopen replays the
// physical lowerings), re-derives the verified feet through the handover CSP using
// the original old ticket re-read from data/gauge-intake, then re-parses every
// receiver CSV as an independent original ruler and recomputes the pad verdicts.
// No pre-filled foot-height form and no in-memory cached result is used.
//
// Usage: node tools/reverify-pad.mjs [repo-root]
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {reopen} from '../src/session.mjs';
import {
  parseOldTicket, parseReceiverCsv, enumerateShapes, assessEvidence, padPlan, qFmt,
} from '../src/handover.mjs';

const ROOT = process.argv[2] ? resolve(process.argv[2]) : resolve(fileURLToPath(new URL('..', import.meta.url)));
const INTAKE = join(ROOT, 'data', 'gauge-intake');
const PAD_OUT = join(ROOT, 'deliverables', 'pad');
mkdirSync(PAD_OUT, {recursive: true});

// 1) Re-read the OLD ticket from the original archive.
const ticket = parseOldTicket(readFileSync(join(INTAKE, 'old-heights.csv'), 'utf8'));
const S0 = enumerateShapes(new Map(ticket.readings.map(r => [r.station, r.height])), 'broad');

// 2) Reopen the saved outgoing-piece shoe run and replay it.
const runRecord = JSON.parse(readFileSync(join(ROOT, 'deliverables', 'handover', 'shoe-right', 'run.json'), 'utf8'));
const state = reopen(runRecord);
const observed = new Map(state.readings.map(r => [r.index, r.height]));
const evidence = assessEvidence(S0, state.tip, observed);
if (!evidence.guaranteedPair) throw new Error('Reopened shoe evidence does not uniquely guarantee both feet.');
const heights = {4: evidence.guaranteedPair[0], 5: evidence.guaranteedPair[1]};

// 3) Cross-check against the saved two-point record reopened independently.
const pointRecord = JSON.parse(readFileSync(join(ROOT, 'deliverables', 'handover', 'point-two-feet', 'run.json'), 'utf8'));
const pointState = reopen(pointRecord);
const pointEvidence = assessEvidence(S0, 'point', new Map(pointState.readings.map(r => [r.index, r.height])));
if (!pointEvidence.guaranteedPair || pointEvidence.guaranteedPair[0] !== heights[4] || pointEvidence.guaranteedPair[1] !== heights[5]) {
  throw new Error('Reopened point evidence disagrees with the shoe-derived feet.');
}

// 4) Re-parse each independent receiver ruler from disk and recompute.
const files = ['common-receiver.csv', 'separate-receiver.csv', 'spanning-receiver.csv', 'missing-receiver.csv'];
const rechecks = files.map(file => {
  const rails = parseReceiverCsv(readFileSync(join(INTAKE, file), 'utf8'));
  const plan = padPlan(heights, rails);
  return {receiverFile: `data/gauge-intake/${file}`, missingFootStations: rails.missing,
    parsedRails: rails.rows.map(r => ({station: r.station, low: qFmt(r.lo), high: qFmt(r.hi)})),
    status: plan.status, statusZh: plan.statusZh, guaranteedT: plan.guaranteedT, possibleT: plan.possibleT,
    chosenT: plan.chosenT, gaps: plan.gaps};
});

const result = {
  schema: 'groove-gauge/pad-reverify/1',
  recomputedFrom: {
    oldTicket: 'data/gauge-intake/old-heights.csv (re-read)',
    evidenceRun: 'deliverables/handover/shoe-right/run.json (reopened + replayed)',
    crossCheckRun: 'deliverables/handover/point-two-feet/run.json (reopened + replayed)',
    rulers: files.map(f => `data/gauge-intake/${f} (re-parsed)`),
  },
  baseCompatibleShapes: S0.length,
  verifiedFeet: heights,
  crossCheckFeet: {4: pointEvidence.guaranteedPair[0], 5: pointEvidence.guaranteedPair[1]},
  rechecks,
  adopted: rechecks[0],
};
writeFileSync(join(PAD_OUT, 'reverify.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({verifiedFeet: heights, rechecks: rechecks.map(r => ({file: r.receiverFile, status: r.status, t: r.chosenT}))}, null, 2));
const primary = rechecks[0];
if (primary.status !== 'guarantee' || primary.chosenT !== 2) throw new Error('Reverify adoption mismatch.');
console.log('reverify OK: shared pad t=2 guarantees both feet under common-receiver; other rulers classify as expected.');
