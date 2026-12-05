// Browser controller for the 原槽交接工单 panel. It drives the SAME carriage
// engine, sealed run records and CSV/PNG exporters as the main instrument, and
// uses src/handover.mjs for the compatibility ledger and pad arithmetic.
// This module is only imported by src/app.mjs (browser); all heavy logic is pure.
import {
  parseOldTicket, parseReceiverCsv, enumerateShapes, footLedger,
  assessEvidence, padPlan, summarizePad,
} from './handover.mjs';
import {profile} from './stock.mjs';
import {mount, press} from './carriage.mjs';
import {seal} from './session.mjs';
import {journal, tape, photo, download} from './exchange.mjs';

const BUNDLED = 'data/gauge-intake';
const $ = id => document.getElementById(id);

export function initHandover() {
  const panel = $('ho-panel');
  if (!panel) return;

  const ho = {
    ticket: null,
    shapes: null,
    ledger: null,
    runs: new Map(),   // key -> {key,label,state}
    evidence: new Map(), // key -> assessment
    railText: null,
    railName: null,
    lastPad: null,
    runSeq: 0,
  };

  function status(message, error = false) {
    const node = $('ho-status');
    if (node) { node.textContent = message; node.style.color = error ? '#89432e' : '#245a53'; }
  }

  function analysisText() {
    const L = ho.ledger;
    const lines = [
      `旧单头: ${ho.ticket.head}  八站示高: [${ho.ticket.curve.join(', ')}]`,
      `仍相容真形: ${ho.shapes.length} 个 (每格 0..6, 仅实际在界源地址)`,
      `脚位 4 可能真高: {${L.domain[4].join(', ')}}`,
      `脚位 5 可能真高: {${L.domain[5].join(', ')}}`,
      `可同时发生的 (h4,h5) 组合 (各 ${L.joint[0]?.count ?? 0} 形起):`,
      ...L.joint.map(r => `  (h4=${r.pair[0]}, h5=${r.pair[1]})  x${r.count}  例: ${r.examples[0].join(',')}`),
      '',
      '旧单不能单独签脚 4/5；需新现场证（Right 软鞋全扫或 4/5 两点针）。',
    ];
    return lines.join('\n');
  }

  function loadTicketText(text, source) {
    const ticket = parseOldTicket(text);
    const shapes = enumerateShapes(new Map(ticket.readings.map(r => [r.station, r.height])), ticket.head);
    ho.ticket = ticket;
    ho.shapes = shapes;
    ho.ledger = footLedger(shapes);
    $('ho-ticket-state').textContent = `Loaded ${source}: ${ticket.readings.length} readings, head ${ticket.head}.`;
    $('ho-analysis').textContent = analysisText();
    status(`旧工单已载入：${shapes.length} 个相容真形，12 个脚对组合。`);
    return ticket;
  }

  async function loadBundledTicket() {
    const response = await fetch(`${BUNDLED}/old-heights.csv`);
    if (!response.ok) throw new Error(`HTTP ${response.status} for bundled ticket`);
    loadTicketText(await response.text(), 'data/gauge-intake/old-heights.csv');
  }

  async function ensureTicket() {
    if (ho.ticket) return;
    await loadBundledTicket();
  }

  $('ho-load-bundled').addEventListener('click', () => {
    loadBundledTicket().then(() => status('已载入随仓旧工单。')).catch(error =>
      status(`无法直接读取随仓 CSV（${error.message}）。请用 “Load old-heights.csv…” 选择 data/gauge-intake/old-heights.csv，或经 python3 -m http.server 8000 打开。`, true));
  });
  $('ho-load-file').addEventListener('click', () => $('ho-ticket-file').click());
  $('ho-ticket-file').addEventListener('change', async event => {
    const file = event.target.files[0];
    if (!file) return;
    try { loadTicketText(await file.text(), file.name); }
    catch (error) { status(`旧工单解析失败：${error.message}`, true); }
    finally { event.target.value = ''; }
  });

  // ---- actual new evidence runs on the mounted outgoing piece ----------------
  function currentProfile() {
    return profile($('ho-profile').value);
  }

  function addRunCard(run, assessment) {
    ho.runSeq += 1;
    const key = `run-${ho.runSeq}-${run.kind}`;
    run.key = key;
    ho.runs.set(key, run);
    ho.evidence.set(key, assessment);

    const select = $('ho-evidence');
    const option = document.createElement('option');
    option.value = key;
    option.textContent = `${run.label} · [${run.state.readings.map(r => r.height).join(',')}]`;
    select.append(option);
    select.value = key;

    const card = document.createElement('div');
    card.className = 'ho-run-card';
    const verdict = assessment.guaranteedPair
      ? `证据推导脚位 (4,5) = (${assessment.guaranteedPair[0]}, ${assessment.guaranteedPair[1]})；加旧单后剩 ${assessment.remainingCount} 个相容全形（交脚≠八格全明）。`
      : `仍不能唯一担保两脚：剩 ${assessment.remainingCount} 形、${assessment.pairCount} 个脚对 {${assessment.joint.map(r => `(${r.pair[0]},${r.pair[1]})`).join(' ')}}。`;
    card.innerHTML = '';
    const title = document.createElement('strong');
    title.textContent = `${run.label} — 实读 [${run.state.readings.map(r => `${r.index}:${r.height}`).join(' ')}]`;
    const ver = document.createElement('p');
    ver.className = 'readback';
    ver.textContent = verdict;
    const buttons = document.createElement('div');
    buttons.className = 'row';
    const mkButton = (text, onClick) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'ho-mini'; b.textContent = text;
      b.addEventListener('click', onClick);
      buttons.append(b);
    };
    mkButton('Save run JSON', () => download(`ho-${key}-run.json`, new Blob([JSON.stringify(seal(run.state), null, 2) + '\n'], {type: 'application/json'})));
    mkButton('Height CSV', () => download(`ho-${key}-heights.csv`, new Blob([journal(run.state, false)], {type: 'text/csv'})));
    mkButton('Contact CSV', () => download(`ho-${key}-contacts.csv`, new Blob([journal(run.state, true)], {type: 'text/csv'})));
    mkButton('Tape PNG', async () => {
      try { download(`ho-${key}-tape.png`, await photo(tape(run.state))); }
      catch (error) { status(`PNG 导出失败：${error.message}`, true); }
    });
    card.append(title, ver, buttons);
    $('ho-runs').prepend(card);
    status(verdict);
  }

  async function executePlan(kind) {
    try {
      await ensureTicket();
      const values = currentProfile();
      if (kind === 'right' || kind === 'left') {
        const tip = kind;
        let state = mount(values, tip);
        for (let i = 0; i < 8; i++) state = press(state, {type: 'lower'});
        const labels = {right: 'Right shoe full 8 stops', left: 'Left shoe full 8 stops'};
        const assessment = assessEvidence(ho.shapes, tip, new Map(state.readings.map(r => [r.index, r.height])));
        addRunCard({kind, label: labels[kind], state}, assessment);
      } else if (kind === 'point2') {
        let state = mount(values, 'point');
        state = press(state, {type: 'lower', index: 4});
        state = press(state, {type: 'lower', index: 5});
        const assessment = assessEvidence(ho.shapes, 'point', new Map(state.readings.map(r => [r.index, r.height])));
        addRunCard({kind, label: 'Point stylus two taps at 4 and 5', state}, assessment);
      } else if (kind === 'point1') {
        const state = press(mount(values, 'point'), {type: 'lower', index: 4});
        const assessment = assessEvidence(ho.shapes, 'point', new Map(state.readings.map(r => [r.index, r.height])));
        addRunCard({kind, label: 'Point stylus one tap at station 4', state}, assessment);
      }
    } catch (error) {
      status(`工单执行失败：${error.message}`, true);
    }
  }

  $('ho-run-right').addEventListener('click', () => executePlan('right'));
  $('ho-run-left').addEventListener('click', () => executePlan('left'));
  $('ho-run-point2').addEventListener('click', () => executePlan('point2'));
  $('ho-run-point1').addEventListener('click', () => executePlan('point1'));

  // ---- receiver rulers and pad decision --------------------------------------
  $('ho-load-rail-file').addEventListener('click', () => $('ho-rail-file').click());
  $('ho-rail-file').addEventListener('change', async event => {
    const file = event.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      parseReceiverCsv(text); // validate now
      ho.railText = text; ho.railName = file.name;
      $('ho-pad-result').textContent = `已载入独立原尺 ${file.name}（${parseReceiverCsv(text).rows.length} 行）。选择证据来源后点 “Recompute pad verdict”。`;
    } catch (error) { status(`原尺 CSV 解析失败：${error.message}`, true); }
    finally { event.target.value = ''; }
  });

  async function currentRail() {
    if (ho.railText) return {text: ho.railText, name: ho.railName};
    const file = $('ho-rail').value;
    const response = await fetch(`${BUNDLED}/${file}`);
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${file}`);
    return {text: await response.text(), name: file};
  }

  $('ho-pad').addEventListener('click', async () => {
    try {
      const key = $('ho-evidence').value;
      const assessment = key ? ho.evidence.get(key) : null;
      if (!assessment || !assessment.guaranteedPair) {
        $('ho-pad-result').textContent = assessment
          ? `选中的证据方案不能唯一担保两脚：加旧单后仍剩 ${assessment.remainingCount} 个相容全形、${assessment.pairCount} 个脚对 {${assessment.joint.map(r => `(${r.pair[0]},${r.pair[1]})`).join(' ')}}。请改选 Right shoe 完整八站或 4/5 两点针的证据来源。`
          : '请先执行一个能唯一担保两脚的证据方案（Right shoe 全八站或 4/5 两点针），并在 “Evidence source” 中选中它。';
        status('证据尚未唯一核定脚 4/5，不能进入垫担保。', true);
        return;
      }
      const rail = await currentRail();
      const rails = parseReceiverCsv(rail.text);
      const heights = {4: assessment.guaranteedPair[0], 5: assessment.guaranteedPair[1]};
      const plan = padPlan(heights, rails);
      ho.lastPad = {plan, heights, railName: rail.name, evidenceKey: key};
      $('ho-pad-result').textContent = `证据来源 ${key}，核定 h4=${heights[4]}, h5=${heights[5]}；原尺 ${rail.name}\n\n${summarizePad(plan)}\n\n${plan.reason}`;
      status(plan.status === 'guarantee'
        ? `可采用共用垫 t=${plan.chosenT} 担保两脚。`
        : `判定：${plan.statusZh}（见说明）。`, plan.status !== 'guarantee');
    } catch (error) {
      status(`垫计算失败：${error.message}`, true);
    }
  });

  $('ho-save-adoption').addEventListener('click', () => {
    const last = ho.lastPad;
    if (!last) { status('请先计算一次垫判定。', true); return; }
    if (last.plan.status !== 'guarantee') {
      status(`当前判定为 ${last.plan.statusZh}，不能保存“采用”；请按待补/冲突处理后重算。`, true);
      return;
    }
    const record = {
      schema: 'groove-gauge/pad-adoption/1',
      adopted: true,
      savedBy: 'Groove Gauge handover panel',
      evidenceSource: last.evidenceKey,
      verifiedFeet: last.heights,
      receiver: {file: last.railName},
      pad: {sharedThicknessT: last.plan.chosenT, thicknessGrid: 'integer 0..4'},
      gapChecks: last.plan.gaps,
      verdict: last.plan.status,
    };
    download('pad-adoption.json', new Blob([JSON.stringify(record, null, 2) + '\n'], {type: 'application/json'}));
    status(`已保存采用结果 pad-adoption.json：t=${last.plan.chosenT}。`);
  });

  // Best-effort auto-load of the bundled ticket when served over HTTP.
  loadBundledTicket().catch(() => {
    $('ho-analysis').textContent = '随仓 CSV 未能自动读取（若以 file:// 打开请改用文件选择，或运行 python3 -m http.server 8000）。\n\n' + $('ho-analysis').textContent;
  });
}
