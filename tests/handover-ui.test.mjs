// DOM-stub smoke test for src/handover-ui.mjs: drives the panel controller through
// ticket load -> Right/Left/point runs -> pad recompute -> adoption download, using
// the real intake CSVs from data/gauge-intake. No browser or network required.
import assert from 'node:assert/strict';
import {test, before} from 'node:test';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const intakePath = name => `${ROOT}/data/gauge-intake/${name}`;

class El {
  constructor(tag = 'div') {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.listeners = {};
    this.style = {};
    this.value = '';
    this.textContent = '';
    this.className = '';
    this.hidden = false;
    this.files = [];
  }
  append(...kids) { for (const k of kids) { this.children.push(k); k.parent = this; } }
  prepend(...kids) { this.children.unshift(...kids); for (const k of kids) k.parent = this; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  click() { return this.listeners.click?.({}); }
  remove() {}
}

const byId = new Map();
const anchors = [];
globalThis.document = {
  getElementById(id) { if (!byId.has(id)) byId.set(id, new El('#' + id)); return byId.get(id); },
  createElement(tag) {
    const el = new El(tag);
    if (tag === 'a') anchors.push(el);
    return el;
  },
  body: new El('body'),
};
globalThis.URL = globalThis.URL ?? {};
const blobs = [];
const realCreate = URL.createObjectURL?.bind(URL);
URL.createObjectURL = blob => { blobs.push(blob); return 'blob:stub/' + blobs.length; };
URL.revokeObjectURL = () => {};
globalThis.fetch = async url => {
  const name = String(url).split('/').pop();
  return {ok: true, status: 200, text: async () => readFileSync(intakePath(name), 'utf8')};
};

const {initHandover} = await import('../src/handover-ui.mjs');

const el = id => globalThis.document.getElementById(id);
function click(id) { return el(id).click(); }
async function clickAsync(id) { await el(id).listeners.click({}); }
function optionValues(selectId) { return el(selectId).children.map(o => o.value); }

before(async () => {
  el('ho-profile').value = '1, 5, 5, 5, 2, 1, 0, 3'; // mirrors the HTML default mount
  el('ho-rail').value = 'common-receiver.csv';
  initHandover();
  await new Promise(r => setTimeout(r, 30)); // let the bundled ticket auto-load fetch settle
});

test('panel auto-loads the bundled old ticket and renders the 180-shape ledger', () => {
  const analysis = el('ho-analysis').textContent;
  assert.match(analysis, /仍相容真形: 180/);
  assert.match(analysis, /脚位 4 可能真高: \{0, 1, 2, 3\}/);
  assert.match(analysis, /脚位 5 可能真高: \{0, 1, 2\}/);
  assert.match(analysis, /\(h4=2, h5=1\)\s+x15/);
  assert.match(el('ho-ticket-state').textContent, /old-heights\.csv/);
});

test('Right shoe run signs (2,1) and creates an evidence option and download buttons', async () => {
  await clickAsync('ho-run-right');
  const runs = el('ho-runs');
  assert.equal(runs.children.length, 1);
  const card = runs.children[0];
  assert.match(collectText(card), /Right shoe/);
  assert.match(collectText(card), /\(2, 1\)/);
  assert.match(collectText(card), /剩 8 个相容全形/);
  const options = optionValues('ho-evidence');
  assert.equal(options.length, 1);
  assert.equal(el('ho-evidence').value, options[0]);
  // four artifact buttons on the card
  const buttons = collectButtons(card);
  assert.deepEqual(buttons.map(b => b.textContent), ['Save run JSON', 'Height CSV', 'Contact CSV', 'Tape PNG']);
});

test('Left shoe run is flagged as not uniquely guaranteeing the feet', async () => {
  await clickAsync('ho-run-left');
  const allText = collectText(el('ho-runs').children[0]); // newest prepended
  assert.match(allText, /仍不能唯一担保两脚/);
  assert.match(allText, /5 个脚对/);
  assert.equal(optionValues('ho-evidence').length, 2);
});

test('two point taps guarantee (2,1); one tap stays ambiguous', async () => {
  await clickAsync('ho-run-point2');
  assert.match(collectText(el('ho-runs').children[0]), /\(2, 1\)/);
  await clickAsync('ho-run-point1');
  const oneCard = el('ho-runs').children[0];
  assert.match(collectText(oneCard), /仍不能唯一担保两脚/);
  assert.match(collectText(oneCard), /剩 45 形、3 个脚对/);
});

test('pad recompute adopts t=2 on common ruler and saves an adoption JSON', async () => {
  // select the Right-shoe evidence (first option)
  const ev = el('ho-evidence');
  ev.value = optionValues('ho-evidence')[0];
  el('ho-rail').value = 'common-receiver.csv';
  await clickAsync('ho-pad');
  const result = el('ho-pad-result').textContent;
  assert.match(result, /核定 h4=2, h5=1/);
  assert.match(result, /adopted t=2/);
  assert.match(result, /foot 4: h=2, r∈\[1,1\]/);
  await clickAsync('ho-save-adoption');
  assert.equal(blobs.length, 1);
  const saved = JSON.parse(await blobs[0].text());
  assert.equal(saved.schema, 'groove-gauge/pad-adoption/1');
  assert.equal(saved.pad.sharedThicknessT, 2);
  assert.deepEqual(saved.verifiedFeet, {4: 2, 5: 1});
});

test('separate ruler reports conflict in the panel', async () => {
  const ev = el('ho-evidence');
  ev.value = optionValues('ho-evidence')[0];
  el('ho-rail').value = 'separate-receiver.csv';
  await clickAsync('ho-pad');
  assert.match(el('ho-pad-result').textContent, /冲突/);
  await clickAsync('ho-save-adoption'); // must refuse to save
  assert.equal(blobs.length, 1); // no new blob
});

test('spanning ruler reports install-only pending; missing ruler reports missing foot', async () => {
  const ev = el('ho-evidence');
  ev.value = optionValues('ho-evidence')[0];
  el('ho-rail').value = 'spanning-receiver.csv';
  await clickAsync('ho-pad');
  assert.match(el('ho-pad-result').textContent, /待补/);
  el('ho-rail').value = 'missing-receiver.csv';
  await clickAsync('ho-pad');
  assert.match(el('ho-pad-result').textContent, /缺脚待补/);
});

test('selecting the one-tap evidence refuses pad computation until feet are guaranteed', async () => {
  // the one-tap run is the newest option; find its value by label
  const ev = el('ho-evidence');
  const oneTapOption = ev.children.find(o => /one tap at station 4/.test(o.textContent));
  assert.ok(oneTapOption);
  ev.value = oneTapOption.value;
  el('ho-rail').value = 'common-receiver.csv';
  await clickAsync('ho-pad');
  assert.match(el('ho-pad-result').textContent, /不能唯一担保两脚/);
});

function collectText(el) {
  let out = el.textContent || '';
  for (const c of el.children || []) out += '\n' + collectText(c);
  return out;
}
function collectButtons(el) {
  const found = [];
  const walk = node => {
    if (node.tagName === 'BUTTON') found.push(node);
    for (const c of node.children || []) walk(c);
  };
  walk(el);
  return found;
}
