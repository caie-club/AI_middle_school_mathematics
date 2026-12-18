// Close-up preview shots of tools/guide/guide.html for layout QA.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = join(__dirname, 'guide', 'qa');
mkdirSync(OUT, { recursive: true });
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9335;
const profile = mkdtempSync(join(tmpdir(), 'edge-gqa-'));
const url = 'file:///' + join(__dirname, 'guide', 'guide.html').replace(/\\/g, '/');
const proc = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--window-size=900,1200', '--no-first-run', '--no-default-browser-check', url], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let target;
for (let i = 0; i < 60 && !target; i++) {
  try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(t => t.type === 'page' && t.url.includes('guide.html')); } catch {}
  if (!target) await sleep(250);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0; const pending = new Map();
ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise(res => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
const evalJS = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result.result.value;
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 1200, deviceScaleFactor: 1, mobile: false });
await send('Page.reload');
await sleep(1200);
const items = [
  ['p1_header', 'document.querySelector(".hero")'],
  ['p1_header_title', null],
  ['p1_overview', 'document.querySelector(".overview")'],
  ['p1_legend', 'document.querySelector(".legend")'],
  ['p1_dims', 'document.querySelector(".dims")'],
  ['p1_note', 'document.querySelector(".note")'],
  ['p2_steps', 'document.querySelector(".steps")'],
  ['p2_hintrow', 'document.querySelector(".hint-row")'],
  ['p2_reveal', 'document.querySelector(".reveal-fig")'],
];
const pageTops = await evalJS(`JSON.stringify([...document.querySelectorAll('.page')].map(p => { const r = p.getBoundingClientRect(); return { top: r.top + scrollY, h: r.height, left: r.left, w: r.width }; }))`);
console.log('pages', pageTops);
for (const [name, sel] of items) {
  if (!sel) continue;
  const r = JSON.parse(await evalJS(`(() => { const r = ${sel}.getBoundingClientRect(); return JSON.stringify({ x: r.left, y: r.top + scrollY, w: r.width, h: r.height }); })()`));
  const pad = 6;
  const res = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: r.x - pad, y: r.y - pad, width: r.w + pad * 2, height: r.h + pad * 2, scale: 2 } });
  writeFileSync(join(OUT, name + '.png'), Buffer.from(res.result.data, 'base64'));
  console.log('saved', name, Math.round(r.w), 'x', Math.round(r.h));
}
ws.close(); proc.kill(); await sleep(400);
try { rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(0);
