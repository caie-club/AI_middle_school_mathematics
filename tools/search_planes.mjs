import fs from 'node:fs';

const MIN_VOL = 2e-4;
const SIDE_EPS = 1e-9;

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => mul(a, 1 / (len(a) || 1));

function makeCube() {
  const v = (x, y, z) => [x, y, z];
  return {
    faces: [
      [v(1, -1, -1), v(1, 1, -1), v(1, 1, 1), v(1, -1, 1)],
      [v(-1, -1, -1), v(-1, -1, 1), v(-1, 1, 1), v(-1, 1, -1)],
      [v(-1, 1, -1), v(-1, 1, 1), v(1, 1, 1), v(1, 1, -1)],
      [v(-1, -1, -1), v(1, -1, -1), v(1, -1, 1), v(-1, -1, 1)],
      [v(-1, -1, 1), v(1, -1, 1), v(1, 1, 1), v(-1, 1, 1)],
      [v(-1, -1, -1), v(-1, 1, -1), v(1, 1, -1), v(1, -1, -1)],
    ],
  };
}

function planeBasis(n) {
  const helper = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const e1 = norm(cross(helper, n));
  const e2 = cross(n, e1);
  return [e1, e2];
}

function polyArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

function cellVolume(cell) {
  let vol = 0;
  for (const f of cell.faces) {
    for (let i = 1; i + 1 < f.length; i++) {
      vol += dot(f[0], cross(f[i], f[i + 1]));
    }
  }
  return Math.abs(vol) / 6;
}

function cellCentroid(cell) {
  const pts = [];
  for (const f of cell.faces) for (const p of f) pts.push(p);
  // average unique-ish
  const c = [0, 0, 0];
  for (const p of pts) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; }
  return mul(c, 1 / pts.length);
}

function cleanPolygon(poly) {
  // drop consecutive near-duplicates
  const out = [];
  for (const p of poly) {
    if (!out.length) { out.push(p); continue; }
    const q = out[out.length - 1];
    if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 1e-7) out.push(p);
  }
  if (out.length > 1) {
    const a = out[0], b = out[out.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= 1e-7) out.pop();
  }
  return out;
}

function clipFace(face, n, d, sign) {
  // keep sign*(n.x-d) >= -SIDE_EPS
  const out = [];
  const N = face.length;
  for (let i = 0; i < N; i++) {
    const A = face[i], B = face[(i + 1) % N];
    const fA = (dot(n, A) - d) * sign;
    const fB = (dot(n, B) - d) * sign;
    const inA = fA >= -SIDE_EPS, inB = fB >= -SIDE_EPS;
    if (inA) out.push(A);
    if (inA !== inB) {
      const t = fA / (fA - fB);
      out.push(add(A, mul(sub(B, A), t)));
    }
  }
  return cleanPolygon(out);
}

function splitCell(cell, plane) {
  const [n, d] = plane;
  let hasPos = false, hasNeg = false;
  for (const f of cell.faces) for (const p of f) {
    const v = dot(n, p) - d;
    if (v > 1e-7) hasPos = true;
    if (v < -1e-7) hasNeg = true;
  }
  if (!hasPos || !hasNeg) return { split: false, pos: null, neg: null };

  const posFaces = [], negFaces = [];
  const capPts = [];
  const pushCap = (p) => {
    for (const q of capPts) if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-6) return;
    capPts.push(p);
  };

  for (const f of cell.faces) {
    const pf = clipFace(f, n, d, 1);
    if (pf.length >= 3 && Math.abs(polyArea3(pf)) > 1e-10) posFaces.push(pf);
    const nf = clipFace(f, n, d, -1);
    if (nf.length >= 3 && Math.abs(polyArea3(nf)) > 1e-10) negFaces.push(nf);
    for (let i = 0; i < f.length; i++) {
      const A = f[i], B = f[(i + 1) % f.length];
      const a = dot(n, A) - d, b = dot(n, B) - d;
      if ((a > 1e-7 && b < -1e-7) || (a < -1e-7 && b > 1e-7)) {
        const t = a / (a - b);
        pushCap(add(A, mul(sub(B, A), t)));
      } else {
        if (Math.abs(a) <= 1e-7) pushCap(A);
      }
    }
  }
  if (capPts.length < 3) return { split: false, pos: null, neg: null };
  const c = [0, 0, 0];
  for (const p of capPts) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; }
  c[0] /= capPts.length; c[1] /= capPts.length; c[2] /= capPts.length;
  const [e1, e2] = planeBasis(n);
  capPts.sort((p, q) => {
    const pp = sub(p, c), qq = sub(q, c);
    return Math.atan2(dot(pp, e2), dot(pp, e1)) - Math.atan2(dot(qq, e2), dot(qq, e1));
  });
  const capCCW = capPts; // normal +n
  const capPos = capCCW.slice().reverse(); // outward normal -n for positive cell
  const pos = { faces: [...posFaces, capPos] };
  const neg = { faces: [...negFaces, capCCW] };
  const vp = cellVolume(pos), vn = cellVolume(neg);
  if (vp < MIN_VOL || vn < MIN_VOL) return { split: false, pos: null, neg: null };
  return { split: true, pos, neg };
}

function polyArea3(poly) {
  let a = [0, 0, 0];
  for (let i = 0; i < poly.length; i++) a = add(a, cross(poly[i], poly[(i + 1) % poly.length]));
  return len(a) / 2 * Math.sign(dot(a, polyNormal(poly)));
}

function polyNormal(poly) {
  let n = [0, 0, 0];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    n[0] += (p[1] - q[1]) * (p[2] + q[2]);
    n[1] += (p[2] - q[2]) * (p[0] + q[0]);
    n[2] += (p[0] - q[0]) * (p[1] + q[1]);
  }
  return norm(n);
}

function crossSectionCube(n, d) {
  // collect points of cube edges crossing plane
  const pts = [];
  const push = (p) => {
    for (const q of pts) if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-6) return;
    pts.push(p);
  };
  const cube = makeCube();
  for (const f of cube.faces) {
    for (let i = 0; i < f.length; i++) {
      const A = f[i], B = f[(i + 1) % f.length];
      const a = dot(n, A) - d, b = dot(n, B) - d;
      if ((a > 1e-7 && b < -1e-7) || (a < -1e-7 && b > 1e-7)) {
        const t = a / (a - b);
        push(add(A, mul(sub(B, A), t)));
      } else {
        if (Math.abs(a) <= 1e-7) push(A);
      }
    }
  }
  if (pts.length < 3) return [];
  const c = [0, 0, 0];
  for (let i = 0; i < pts.length; i++) c[i % 3] += 0;
  for (const p of pts) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; }
  c[0] /= pts.length; c[1] /= pts.length; c[2] /= pts.length;
  const [e1, e2] = planeBasis(n);
  pts.sort((p, q) => {
    const pp = sub(p, c), qq = sub(q, c);
    return Math.atan2(dot(pp, e2), dot(pp, e1)) - Math.atan2(dot(qq, e2), dot(qq, e1));
  });
  return pts;
}

function polyArea2D(poly, n) {
  if (poly.length < 3) return 0;
  const [e1, e2] = planeBasis(n);
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    a += dot(p, e1) * dot(q, e2) - dot(q, e1) * dot(p, e2);
  }
  return Math.abs(a) / 2;
}

function evaluate(planes) {
  const counts = [1];
  const minVols = [];
  let cells = [makeCube()];
  for (const plane of planes) {
    const next = [];
    let added = 0;
    for (const cell of cells) {
      const r = splitCell(cell, plane);
      if (r.split) {
        next.push(r.pos, r.neg);
        added++;
        minVols.push(cellVolume(r.pos), cellVolume(r.neg));
      } else {
        next.push(cell);
      }
    }
    cells = next;
    counts.push(cells.length);
    if (added === 0) return { counts, minVol: 0 };
  }
  const vols = cells.map(cellVolume);
  const areas = planes.map(([n, d]) => polyArea2D(crossSectionCube(n, d), n));
  return { counts, minVol: Math.min(...vols), vols, areas, cells };
}

function randDir(rng) {
  const z = rng() * 2 - 1;
  const a = rng() * Math.PI * 2;
  const r = Math.sqrt(1 - z * z);
  return [r * Math.cos(a), r * Math.sin(a), z];
}

function mulberry32(seed) {
  return function () {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const dbgPlanes = [
  [[1, 0.2, 0.1], 0.05],
  [[0.1, 1, 0.25], -0.04],
  [[0.25, 0.1, 1], 0.06],
  [[0.8, -0.6, 0.3], 0.03],
  [[-0.4, 0.5, 0.8], -0.02],
].map(([n, d]) => [norm(n), d]);
const dbg = evaluate(dbgPlanes);
console.log('debug counts', dbg.counts, 'minVol', dbg.minVol, 'areas', dbg.areas);

for (const off of [0.03, 0.1, 0.2]) {
  const planes = dbgPlanes.map(([n], i) => [n, (i % 2 ? -1 : 1) * off]);
  const c = evaluate(planes);
  console.log('debug off', off, c.counts, 'vols', c.vols ? c.vols.map(v => v.toFixed(4)).join(' ') : '', 'min', c.minVol);
}

const rng = mulberry32(20261216);
const wantCounts = [1, 2, 4, 8, 15, 26];
let best = [];
const N = 800000;
const DMAX = 0.3;
let hist2 = new Map();
for (let iter = 0; iter < N; iter++) {
  const planes = [];
  let ok = true;
  for (let i = 0; i < 5; i++) {
    const n = randDir(rng);
    const d = (rng() * 2 - 1) * DMAX;
    for (let j = 0; j < i; j++) {
      if (Math.abs(dot(n, planes[j][0])) > 0.86) { ok = false; break; }
    }
    if (ok) for (let j = 0; j < i; j++) for (let k = 0; k < j; k++) {
      if (Math.abs(dot(n, cross(planes[j][0], planes[k][0]))) < 0.16) { ok = false; break; }
    }
    if (!ok) break;
    planes.push([n, d]);
  }
  if (!ok) continue;
  const r = evaluate(planes);
  const key = r.counts.join(',');
  hist2.set(key, (hist2.get(key) || 0) + 1);
  if (key !== wantCounts.join(',')) continue;
  // visual score
  const avg = 8 / 26;
  const minRatio = r.minVol / avg;
  if (minRatio < 0.004 || Math.min(...r.areas) < 1.0) continue;
  // prefer planes with offsets and normal diversity
  let minAngle = 1e9;
  for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) {
    minAngle = Math.min(minAngle, Math.acos(Math.min(1, Math.abs(dot(planes[i][0], planes[j][0])))));
  }
  best.push({ minVol: r.minVol, minRatio, minAngle, areas: r.areas, planes });
  best.sort((a, b) => b.minVol - a.minVol);
  if (best.length > 16) best.length = 16;
}
console.log('valid candidates kept', best.length);

function perturb(planes, rng, step) {
  return planes.map(([n, d]) => {
    const dr = [rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1];
    const nn = norm(add(n, mul(dr, step)));
    const dd = d + (rng() * 2 - 1) * step * 0.8;
    return [nn, dd];
  });
}

function softMin(vols, tau) {
  let mn = Infinity;
  for (const v of vols) if (v < mn) mn = v;
  let s = 0;
  for (const v of vols) s += Math.exp(-(v - mn) / tau);
  return mn - tau * Math.log(s / vols.length);
}

function optimize(start, rngSeed, iters) {
  const rr = mulberry32(rngSeed);
  let cur = start.map(([n, d]) => [n.slice(), d]);
  let cr = evaluate(cur);
  let curGood = cr.counts.join(',') === wantCounts.join(',');
  let curObj = curGood ? softMin(cr.vols, 0.025) : Infinity;
  let bestTrue = { minVol: curGood ? cr.minVol : 0, planes: cur };
  let step = 0.07;
  for (let it = 0; it < iters; it++) {
    const prog = it / iters;
    if (it > 0 && it % 500 === 0) step *= 0.9;
    if (step < 1e-5) break;
    const tau = prog < 0.35 ? 0.025 : prog < 0.7 ? 0.01 : 0.004;
    const trial = perturb(cur, rr, step * (0.35 + 0.65 * (1 - prog)));
    const tr = evaluate(trial);
    if (tr.counts.join(',') !== wantCounts.join(',')) continue;
    const obj = softMin(tr.vols, tau);
    if (obj < curObj) {
      cur = trial; cr = tr; curObj = obj;
      if (tr.minVol > bestTrue.minVol) bestTrue = { minVol: tr.minVol, planes: trial, areas: tr.areas, vols: tr.vols };
    }
  }
  if (!bestTrue.areas) {
    const er = evaluate(bestTrue.planes);
    bestTrue.areas = er.areas; bestTrue.vols = er.vols;
  }
  return bestTrue;
}

const optimized = [];
for (let i = 0; i < Math.min(best.length, 6); i++) {
  const baseEval = evaluate(best[i].planes);
  let res = { ...best[i], vols: baseEval.vols };
  for (let r = 0; r < 2; r++) {
    const o = optimize(best[i].planes, 777 + i * 31 + r, 50000);
    if (o.minVol > res.minVol) res = o;
  }
  optimized.push(res);
  console.log('opt', i, 'minVol', res.minVol.toFixed(5), 'vols', res.vols.slice().sort((a, b) => a - b).map(x => x.toFixed(3)).join(' '));
}
optimized.sort((a, b) => b.minVol - a.minVol);
for (const b of optimized.slice(0, 5)) {
  console.log('\nOPTIMIZED minVol', b.minVol.toFixed(5), 'areas', b.areas.map(x => x.toFixed(2)).join(','));
  console.log('vols', b.vols.map(x => x.toFixed(4)).join(' '));
  for (const [n, d] of b.planes) {
    console.log(`  n=[${n.map(x => x.toFixed(5)).join(', ')}] d=${d.toFixed(5)}`);
  }
}
fs.writeFileSync('tools/best_planes.json', JSON.stringify(optimized.slice(0, 5).map(b => ({ minVol: b.minVol, planes: b.planes })), null, 2));
