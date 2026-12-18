// Capture guide screenshots from the built index.html using Edge headless + CDP.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = join(__dirname, 'guide');
mkdirSync(OUT, { recursive: true });

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9334;
const BASE = 'http://127.0.0.1:8765/index.html';
const profile = mkdtempSync(join(tmpdir(), 'edge-guide-'));

const proc = spawn(EDGE, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--window-size=1440,900', '--no-first-run', '--no-default-browser-check', 'about:blank',
], { stdio: 'ignore' });

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getTarget() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find(t => t.type === 'page');
      if (page) return page;
    } catch {}
    await sleep(250);
  }
  throw new Error('no page target');
}

const target = await getTarget();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0;
const pending = new Map();
ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
function send(method, params = {}) {
  return new Promise(res => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
}
async function evalJS(expression, awaitPromise = false) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error('eval failed: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 600));
  return r.result?.result?.value;
}
async function navigate(tag) {
  await send('Page.navigate', { url: `${BASE}?shot=${tag}` });
  await sleep(900);
}
async function shot(name, clip) {
  const params = { format: 'png' };
  if (clip) {
    params.clip = { x: clip.x, y: clip.y, width: clip.width, height: clip.height, scale: clip.scale ?? 1 };
    params.captureBeyondViewport = !!clip.beyond;
  }
  const r = await send('Page.captureScreenshot', params);
  if (!r.result?.data) throw new Error('screenshot failed: ' + JSON.stringify(r).slice(0, 400));
  writeFileSync(join(OUT, name + '.png'), Buffer.from(r.result.data, 'base64'));
  console.log('saved', name, clip ? `${Math.round(clip.width)}x${Math.round(clip.height)}` : '');
}
async function rect(sel) {
  return evalJS(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
}
async function waitAuto(dim, timeout = 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const done = await evalJS(`(() => { const L = window.__cakeLab; const s = L.getStates()[${JSON.stringify(dim)}]; return s.history.length >= 5 && !L.getAuto(); })()`);
    if (done) return true;
    await sleep(150);
  }
  return false;
}

await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });

/* A. overview + geometry of annotated regions */
await navigate('overview');
const sels = {
  seg: '.seg', chips: '.guide-chips', stage: '#stageCard', resetView: '#resetViewBtn',
  hero: '.hero-card', actionsMain: '.actions-main', actionsSub: '.actions-sub',
  cut: '#cutBtn', auto: '#autoBtn', hint: '#hintBtn', undo: '#undoBtn', reset: '#resetBtn',
  bigCount: '#bigCount', delta: '#deltaBadge', mini: '.mini-card', miniTitle: '.mini-title',
  status: '#statusText',
};
const rects = {};
for (const [k, sel] of Object.entries(sels)) rects[k] = await rect(sel);
rects.viewport = { w: 1440, h: 900 };
writeFileSync(join(OUT, 'rects.json'), JSON.stringify(rects, null, 2));
await shot('overview');
console.log('rects', JSON.stringify(rects));

/* B. one manual cut + hint opened */
await navigate('hint');
await evalJS(`document.querySelector('#cutBtn').click()`);
{
  const t0 = Date.now();
  while (Date.now() - t0 < 6000) {
    const ok = await evalJS(`(() => { const s = window.__cakeLab.getStates()['3d']; return s.history.length === 1 && !s.pendingCut; })()`);
    if (ok) break;
    await sleep(120);
  }
  await sleep(650);
}
await evalJS(`document.querySelector('#hintBtn').click()`);
await sleep(350);
console.log('hint state', await evalJS(`JSON.stringify({ cuts: window.__cakeLab.getStates()['3d'].history.length, hintVisible: !document.querySelector('#hintBox').hidden, hint: document.querySelector('#hintText').textContent, panelScrollH: document.querySelector('#panel').scrollHeight })`));
{
  const panel = await rect('#panel');
  await shot('panel_hint', { x: panel.x - 10, y: panel.y - 10, width: panel.w + 20, height: panel.h + 20 });
  const stage = await rect('#stageCard');
  await shot('stage_after1', { x: stage.x - 8, y: stage.y - 8, width: stage.w + 16, height: stage.h + 16 });
}

/* C. auto final 3D + reveal */
await navigate('final');
await evalJS(`window.__cakeLab.startAuto('3d')`);
console.log('auto3d done?', await waitAuto('3d'));
await sleep(700);
await evalJS(`window.scrollTo(0,0)`);
await shot('final3d');
{
  const mf = await rect('.mini-card');
  await shot('mini_final', { x: mf.x - 8, y: mf.y - 8, width: mf.w + 16, height: mf.h + 16 });
  const hf = await rect('.hero-card');
  await shot('hero_final', { x: hf.x - 8, y: hf.y - 8, width: hf.w + 16, height: hf.h + 16 });
}
{
  const info = await evalJS(`(() => { const s = window.__cakeLab.getStates()['3d']; const rc = document.querySelector('#revealCard'); const r = rc.getBoundingClientRect(); return JSON.stringify({ cuts: s.history.length, cells: s.cells.length, big: document.querySelector('#bigCount').textContent, hidden: rc.hidden, y: r.top + window.scrollY, h: r.height, w: r.width }); })()`);
  console.log('final3d info', info);
  const o = JSON.parse(info);
  if (!o.hidden) await shot('reveal_closed', { x: 32, y: o.y - 8, width: o.w + 16, height: o.h + 16, beyond: true });
  await evalJS(`document.querySelector('details.ext').open = true`);
  await sleep(400);
  const info2 = await evalJS(`(() => { const rc = document.querySelector('#revealCard'); const r = rc.getBoundingClientRect(); return JSON.stringify({ y: r.top + window.scrollY, h: r.height, w: r.width }); })()`);
  console.log('reveal open', info2);
  const o2 = JSON.parse(info2);
  await shot('reveal_open', { x: 32, y: o2.y - 8, width: o2.w + 16, height: o2.h + 16, beyond: true });
}

/* D. dimensions final stage crops */
await navigate('dims');
for (const dim of ['1d', '2d', '3d']) {
  await evalJS(`window.__cakeLab.setMode(${JSON.stringify(dim)})`);
  await sleep(300);
  await evalJS(`window.__cakeLab.startAuto(${JSON.stringify(dim)})`);
  const ok = await waitAuto(dim);
  await sleep(650);
  await evalJS(`window.scrollTo(0,0)`);
  console.log('dim', dim, 'done?', ok, await evalJS(`JSON.stringify({ cells: window.__cakeLab.getStates()[${JSON.stringify(dim)}].cells.length })`));
  const st = await rect('#stageCard');
  await shot('dim_' + dim, { x: st.x - 4, y: st.y - 4, width: st.w + 8, height: st.h + 8 });
}

/* E. clean crops for step figures */
await navigate('extra');
{
  const st0 = await rect('#stageCard');
  await shot('stage_initial', { x: st0.x - 4, y: st0.y - 4, width: st0.w + 8, height: st0.h + 8 });
  await shot('buttons_initial', { x: 930, y: 276, width: 458, height: 168 });
}

ws.close();
proc.kill();
await sleep(400);
try { rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(0);
