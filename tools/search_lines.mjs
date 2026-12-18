import fs from 'node:fs';

const DISK_N = 96;
const disk = Array.from({ length: DISK_N }, (_, i) => {
  const a = (i / DISK_N) * Math.PI * 2;
  return [Math.cos(a), Math.sin(a)];
});
const EPS = 1e-9;
const MIN_A = 8e-4;

function area(poly) {
  if (poly.length < 3) return 0;
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}
function clean(poly) {
  const out = [];
  for (const p of poly) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-8) out.push(p);
  }
  if (out.length > 1) {
    const a = out[0], b = out[out.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) <= 1e-8) out.pop();
  }
  return out;
}
function clip(poly, nx, ny, d, sign) {
  const out = [];
  const f = (p) => (nx * p[0] + ny * p[1] - d) * sign;
  for (let i = 0; i < poly.length; i++) {
    const A = poly[i], B = poly[(i + 1) % poly.length];
    const fa = f(A), fb = f(B);
    const ia = fa >= -EPS, ib = fb >= -EPS;
    if (ia) out.push(A);
    if (ia !== ib) {
      const t = fa / (fa - fb);
      out.push([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]);
    }
  }
  return clean(out);
}
function split(poly, line) {
  const [nx, ny] = [Math.cos(line.theta), Math.sin(line.theta)];
  const neg = clip(poly, nx, ny, line.d, -1);
  const pos = clip(poly, nx, ny, line.d, 1);
  const an = area(neg), ap = area(pos);
  if (an > MIN_A && ap > MIN_A) return { split: true, neg, pos };
  return { split: false };
}
function evaluate(lines) {
  let cells = [disk];
  const counts = [1];
  for (const line of lines) {
    const next = [];
    let add = 0;
    for (const c of cells) {
      const r = split(c, line);
      if (r.split) { next.push(r.neg, r.pos); add++; } else next.push(c);
    }
    cells = next;
    counts.push(cells.length);
  }
  const areas = cells.map(area);
  return { counts, areas, minArea: Math.min(...areas), cells };
}
function mulberry32(seed) {
  return function () {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const want = [1, 2, 4, 7, 11, 16];
const rng = mulberry32(424242);
const cands = [];
for (let it = 0; it < 120000; it++) {
  const lines = [];
  for (let i = 0; i < 5; i++) lines.push({ theta: rng() * Math.PI, d: (rng() * 2 - 1) * 0.85 });
  const r = evaluate(lines);
  if (r.counts.join(',') !== want.join(',')) continue;
  cands.push({ minArea: r.minArea, lines });
  cands.sort((a, b) => b.minArea - a.minArea);
  if (cands.length > 12) cands.length = 12;
}
function objective(areas) {
  const tau = 0.03;
  let mn = Math.min(...areas);
  let s = 0;
  for (const a of areas) s += Math.exp(-(a - mn) / tau);
  return mn - tau * Math.log(s / areas.length);
}
function optimize(start) {
  let cur = start.map((l) => ({ theta: l.theta, d: l.d }));
  let cr = evaluate(cur);
  let curObj = objective(cr.areas);
  let step = 0.08;
  for (let it = 0; it < 60000; it++) {
    if (it > 0 && it % 600 === 0) step *= 0.9;
    if (step < 1e-5) break;
    const prog = it / 60000;
    const trial = cur.map((l) => ({ theta: l.theta + (rng() * 2 - 1) * step, d: l.d + (rng() * 2 - 1) * step * 0.8 }));
    const tr = evaluate(trial);
    if (tr.counts.join(',') !== want.join(',')) continue;
    const obj = objective(tr.areas);
    if (obj < curObj) { cur = trial; cr = tr; curObj = obj; }
  }
  return { minArea: cr.minArea, areas: cr.areas, counts: cr.counts, lines: cur };
}
const optimized = [];
for (let i = 0; i < Math.min(cands.length, 8); i++) {
  const o = optimize(cands[i].lines);
  optimized.push(o);
  console.log('opt', i, 'minArea', o.minArea.toFixed(4), 'areas', o.areas.map((a) => a.toFixed(3)).join(' '));
}
optimized.sort((a, b) => b.minArea - a.minArea);
console.log('BEST minArea', optimized[0].minArea);
for (const l of optimized[0].lines) console.log(`theta=${(((l.theta % Math.PI) + Math.PI) % Math.PI).toFixed(5)} d=${l.d.toFixed(5)}`);
fs.writeFileSync('tools/best_lines.json', JSON.stringify(optimized.slice(0, 3), null, 2));
