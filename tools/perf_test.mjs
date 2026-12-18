// Real-browser timing check for index.html (Edge headless + CDP over WebSocket).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9333;
const URL = process.argv[2] || 'http://127.0.0.1:8765/index.html?perf=1';
const profile = mkdtempSync(join(tmpdir(), 'edge-perf-'));

const proc = spawn(EDGE, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--window-size=1366,768', '--no-first-run', '--no-default-browser-check', URL,
], { stdio: 'ignore' });

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getTarget() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find(t => t.type === 'page' && t.url.includes('index.html'));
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
await send('Runtime.enable');
await sleep(1500);

const expr = `(async () => {
  const L = window.__cakeLab;
  const rafCount = n => new Promise(res => { let c = 0, t0 = performance.now(); const f = () => { c++; if (performance.now() - t0 >= n) res(c / ((performance.now() - t0) / 1000)); else requestAnimationFrame(f); }; requestAnimationFrame(f); });
  const fpsIdle = await rafCount(1000);
  const out = [];
  for (const dim of ['1d', '2d', '3d']) {
    L.setMode(dim);
    await new Promise(r => setTimeout(r, 300));
    const t0 = performance.now();
    L.startAuto(dim);
    while (performance.now() - t0 < 60000) {
      await new Promise(r => setTimeout(r, 200));
      const s = L.getStates()[dim];
      if (s.history.length >= 5 && !L.getAuto()) break;
    }
    const s = L.getStates()[dim];
    out.push({ dim, ms: Math.round(performance.now() - t0), cuts: s.history.length, cells: s.cells.length, big: s.bigN });
  }
  const fpsBusy = await rafCount(500);
  return JSON.stringify({ fpsIdle: Math.round(fpsIdle), fpsBusy: Math.round(fpsBusy), out });
})()`;

const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
console.log(JSON.stringify(r.result?.result?.value ?? r, null, 2));
ws.close();
proc.kill();
await sleep(500);
try { rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(0);
