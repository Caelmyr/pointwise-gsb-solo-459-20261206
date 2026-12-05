// Boots the REAL browser entry src/app.mjs under a minimal DOM stub and drives the
// original carriage controls plus the new handover panel. This guards the integration
// (index.html wires src/app.mjs, which now also initializes the handover panel).
import assert from 'node:assert/strict';
import {test, before} from 'node:test';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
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
    this.disabled = false;
    this.files = [];
    this.dataset = {};
    this.width = 675; this.height = 350;
  }
  append(...kids) { for (const k of kids) { this.children.push(k); k.parent = this; } }
  prepend(...kids) { this.children.unshift(...kids); }
  replaceChildren(...kids) { this.children = kids; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  click() { return this.listeners.click?.({}); }
  getContext() {
    return new Proxy({}, {get: (t, prop) => {
      if (prop === 'canvas') return this;
      return typeof prop === 'string' ? () => {} : undefined;
    }, set: () => true});
  }
}
const byId = new Map();
globalThis.document = {
  getElementById(id) { if (!byId.has(id)) byId.set(id, new El(id)); return byId.get(id); },
  createElement(tag) { return new El(tag); },
  body: new El('body'),
};
globalThis.Option = class Option { constructor(text = '', value = '') { this.textContent = text; this.value = value; } };
const storage = new Map();
globalThis.localStorage = {
  getItem: k => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: k => storage.delete(k),
};
globalThis.fetch = async url => ({
  ok: true, status: 200,
  text: async () => readFileSync(`${ROOT}/data/gauge-intake/${String(url).split('/').pop()}`, 'utf8'),
});
URL.createObjectURL = () => 'blob:stub';
URL.revokeObjectURL = () => {};

const el = id => globalThis.document.getElementById(id);

before(async () => {
  await import('../src/app.mjs'); // boots the whole page controller; must not throw
  await new Promise(r => setTimeout(r, 40)); // handover bundled-ticket auto-load
});

test('the original instrument boots on its default wide-cap mount with zero contacts', () => {
  assert.match(el('summary').textContent, /Wide cap · 0 actual contacts/);
  assert.equal(el('motion').textContent, 'Next unmeasured stop 0 of 7.');
  assert.equal(el('lower').disabled, false);
  assert.equal(el('measurements').children.length, 0);
});

test('the original Lower button still performs a real stop and persists the run', async () => {
  await el('lower').listeners.click({});
  assert.match(el('summary').textContent, /Wide cap · 1 actual contacts/);
  assert.equal(el('motion').textContent, 'Next unmeasured stop 1 of 7.');
  assert.equal(el('measurements').children.length, 1);
  const saved = JSON.parse(storage.get('groove-gauge.v1'));
  assert.equal(saved.format, 'groove-gauge/1');
  assert.equal(saved.head, 'broad');
  assert.deepEqual(saved.actions, [{type: 'lower', index: 0}]);
});

test('the new handover panel initialized inside app and loaded the old ticket', () => {
  assert.match(el('ho-analysis').textContent, /仍相容真形: 180/);
  for (const id of ['ho-load-bundled', 'ho-run-right', 'ho-run-left', 'ho-run-point2', 'ho-run-point1', 'ho-pad', 'ho-save-adoption']) {
    assert.equal(typeof el(id).listeners.click, 'function', `${id} wired`);
  }
});

test('the handover Right-shoe plan runs through the app-initialized panel', async () => {
  el('ho-profile').value = '1, 5, 5, 5, 2, 1, 0, 3';
  await el('ho-run-right').listeners.click({});
  const text = collect(el('ho-runs'));
  assert.match(text, /\(2, 1\)/);
  assert.match(el('ho-status').textContent, /\(2, 1\)/);
});

function collect(node) {
  let out = node.textContent || '';
  for (const c of node.children || []) out += '\n' + collect(c);
  return out;
}
