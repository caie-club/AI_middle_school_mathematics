
(function(){
'use strict';

/* ============================================================
   Basic helpers
   ============================================================ */
const TAU = Math.PI * 2;
const MAX_CUTS = 5;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const vLerp = (a, b, t) => a + (b - a) * t;
const easeOutCubic = t => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
const easeInOutCubic = t => { t = clamp(t, 0, 1); return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
const fmt = n => (Math.round(n * 1000) / 1000).toString();

const vAdd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vSub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vMul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const vDot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vCross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vLen = a => Math.hypot(a[0], a[1], a[2]);
const vNorm = a => { const l = vLen(a); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0]; };
const vDist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const vLerp3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const rotateAround = (v, axis, angle) => {
  const c = Math.cos(angle), s = Math.sin(angle);
  return vAdd(vAdd(vMul(v, c), vMul(vCross(axis, v), s)), vMul(axis, vDot(axis, v) * (1 - c)));
};
const clonePlane = (dim, p) => dim === '3d' ? { n: p.n.slice(), d: p.d } : dim === '2d' ? { theta: p.theta, d: p.d } : { x: p.x };

const DIM_META = {
  '1d': { label: '一维', max: 6, caption: '一维 · 线段小棒', mini: '切点放大镜' },
  '2d': { label: '二维', max: 16, caption: '二维 · 圆形薄饼', mini: '直线放大镜' },
  '3d': { label: '三维', max: 26, caption: '三维 · 立方体蛋糕', mini: '切面放大镜' },
};

/* ============================================================
   Colors
   ============================================================ */
function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360;
  let r, g, b;
  if (s === 0) { r = g = b = l; }
  else {
    const hue2rgb = (p, q, t) => {
      if (t < 0) t += 1; if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    const q = l < .5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, h + 1 / 3); g = hue2rgb(p, q, h); b = hue2rgb(p, q, h - 1 / 3);
  }
  return [r * 255, g * 255, b * 255];
}
const RGB_CACHE = new Map();
function pieceRGB(id) {
  const key = ((id % 64) + 64) % 64;
  if (!RGB_CACHE.has(key)) {
    const h = 14 + key * 137.508;
    const l = 0.672 + (key % 4 === 0 ? .02 : key % 4 === 2 ? -.02 : 0);
    RGB_CACHE.set(key, hslToRgb(h, 0.63, l));
  }
  return RGB_CACHE.get(key);
}
function pieceCSS(id, factor, alpha) {
  const c = pieceRGB(id); factor = factor == null ? 1 : factor;
  const r = clamp(Math.round(c[0] * factor), 0, 255);
  const g = clamp(Math.round(c[1] * factor), 0, 255);
  const b = clamp(Math.round(c[2] * factor), 0, 255);
  return alpha == null || alpha >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha})`;
}

/* ============================================================
   3D geometry: convex polyhedron splitting by planes
   ============================================================ */
const MIN_VOL_3D = 0.0012;
const SIDE_EPS = 1e-9;
const POINT_EPS = 1e-7;
const DEDUPE_3D = 1e-5;

function makeCubeFaces() {
  const v = (x, y, z) => [x, y, z];
  return [
    [v(1, -1, -1), v(1, 1, -1), v(1, 1, 1), v(1, -1, 1)],
    [v(-1, -1, -1), v(-1, -1, 1), v(-1, 1, 1), v(-1, 1, -1)],
    [v(-1, 1, -1), v(-1, 1, 1), v(1, 1, 1), v(1, 1, -1)],
    [v(-1, -1, -1), v(1, -1, -1), v(1, -1, 1), v(-1, -1, 1)],
    [v(-1, -1, 1), v(1, -1, 1), v(1, 1, 1), v(-1, 1, 1)],
    [v(-1, -1, -1), v(-1, 1, -1), v(1, 1, -1), v(1, -1, -1)],
  ];
}
const BASE_CUBE_FACES = makeCubeFaces();

function planeBasis(n) {
  const helper = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const e1 = vNorm(vCross(helper, n));
  const e2 = vCross(n, e1);
  return [e1, e2];
}
function polyNormal(f) {
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < f.length; i++) {
    const p = f[i], q = f[(i + 1) % f.length];
    nx += (p[1] - q[1]) * (p[2] + q[2]);
    ny += (p[2] - q[2]) * (p[0] + q[0]);
    nz += (p[0] - q[0]) * (p[1] + q[1]);
  }
  const l = Math.hypot(nx, ny, nz);
  return l > 1e-12 ? [nx / l, ny / l, nz / l] : [0, 0, 0];
}
function polyArea3(poly) {
  if (poly.length < 3) return 0;
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    x += (p[1] - q[1]) * (p[2] + q[2]);
    y += (p[2] - q[2]) * (p[0] + q[0]);
    z += (p[0] - q[0]) * (p[1] + q[1]);
  }
  return Math.hypot(x, y, z) / 2;
}
function cellCentroid3(faces) {
  let x = 0, y = 0, z = 0, n = 0;
  for (const f of faces) for (const p of f) { x += p[0]; y += p[1]; z += p[2]; n++; }
  return n ? [x / n, y / n, z / n] : [0, 0, 0];
}
function makeCell3D(faces, color) {
  return { faces, color, centroid: cellCentroid3(faces) };
}
function cellVolume3(faces) {
  let vol = 0;
  for (const f of faces) {
    for (let i = 1; i + 1 < f.length; i++) {
      vol += vDot(f[0], vCross(f[i], f[i + 1]));
    }
  }
  return Math.abs(vol) / 6;
}
function cleanPoly3(poly) {
  const out = [];
  for (const p of poly) {
    const q = out[out.length - 1];
    if (!q || vDist(p, q) > 1e-7) out.push(p);
  }
  if (out.length > 1 && vDist(out[0], out[out.length - 1]) <= 1e-7) out.pop();
  return out;
}
function clipFaceByPlane(face, n, d, sign) {
  const out = [];
  const N = face.length;
  for (let i = 0; i < N; i++) {
    const A = face[i], B = face[(i + 1) % N];
    const fa = (vDot(n, A) - d) * sign;
    const fb = (vDot(n, B) - d) * sign;
    const ia = fa >= -SIDE_EPS, ib = fb >= -SIDE_EPS;
    if (ia) out.push(A);
    if (ia !== ib) {
      const t = fa / (fa - fb);
      out.push(vLerp3(A, B, t));
    }
  }
  return cleanPoly3(out);
}
function planeSection3(faces, n, d) {
  const pts = [];
  const push = p => {
    for (const q of pts) if (vDist(p, q) < DEDUPE_3D) return;
    pts.push(p);
  };
  for (const f of faces) {
    for (let i = 0; i < f.length; i++) {
      const A = f[i], B = f[(i + 1) % f.length];
      const fa = vDot(n, A) - d, fb = vDot(n, B) - d;
      if ((fa > POINT_EPS && fb < -POINT_EPS) || (fa < -POINT_EPS && fb > POINT_EPS)) {
        push(vLerp3(A, B, fa / (fa - fb)));
      } else if (Math.abs(fa) <= POINT_EPS) {
        push(A);
      }
    }
  }
  if (pts.length < 3) return null;
  const c = [0, 0, 0];
  for (const p of pts) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; }
  c[0] /= pts.length; c[1] /= pts.length; c[2] /= pts.length;
  const [e1, e2] = planeBasis(n);
  pts.sort((p, q) => {
    const pp = vSub(p, c), qq = vSub(q, c);
    return Math.atan2(vDot(pp, e2), vDot(pp, e1)) - Math.atan2(vDot(qq, e2), vDot(qq, e1));
  });
  const clean = [];
  for (const p of pts) {
    const q = clean[clean.length - 1];
    if (!q || vDist(p, q) > DEDUPE_3D) clean.push(p);
  }
  if (clean.length > 1 && vDist(clean[0], clean[clean.length - 1]) <= DEDUPE_3D) clean.pop();
  if (clean.length < 3 || polyArea3(clean) < 1e-6) return null;
  return clean;
}
function splitCellFaces(faces, n, d) {
  let hasPos = false, hasNeg = false;
  for (const f of faces) for (const p of f) {
    const v = vDot(n, p) - d;
    if (v > POINT_EPS) hasPos = true;
    else if (v < -POINT_EPS) hasNeg = true;
  }
  if (!hasPos || !hasNeg) return null;
  const posFaces = [], negFaces = [];
  for (const f of faces) {
    const pf = clipFaceByPlane(f, n, d, 1);
    if (pf.length >= 3 && polyArea3(pf) > 1e-10) posFaces.push(pf);
    const nf = clipFaceByPlane(f, n, d, -1);
    if (nf.length >= 3 && polyArea3(nf) > 1e-10) negFaces.push(nf);
  }
  const cap = planeSection3(faces, n, d);
  if (!cap) return null;
  // cap is CCW around +n. The negative cell (lies on -n side) uses it as is;
  // the positive cell needs reversed order so its outward normal is -n.
  negFaces.push(cap);
  posFaces.push(cap.slice().reverse());
  if (cellVolume3(posFaces) < MIN_VOL_3D || cellVolume3(negFaces) < MIN_VOL_3D) return null;
  return { pos: posFaces, neg: negFaces };
}
function planCut3D(cells, plane, colorSeq) {
  const n = plane.n, d = plane.d;
  const next = [];
  let split = 0, cs = colorSeq;
  for (const cell of cells) {
    const r = splitCellFaces(cell.faces, n, d);
    if (r) {
      next.push(makeCell3D(r.pos, cell.color));
      next.push(makeCell3D(r.neg, cs++));
      split++;
    } else {
      next.push(cell);
    }
  }
  return { cells: next, split, colorSeq: cs };
}

/* ============================================================
   3D "cutting plane magnifier": cross-section polygons and regions
   ============================================================ */
function cleanPoly2(poly) {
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
function polyArea2(poly) {
  if (poly.length < 3) return 0;
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}
function clipPoly2ByLine(poly, A, B, C, sign) {
  const out = [];
  const EPS = 1e-9;
  const f = p => (A * p[0] + B * p[1] - C) * sign;
  for (let i = 0; i < poly.length; i++) {
    const P = poly[i], Q = poly[(i + 1) % poly.length];
    const fp = f(P), fq = f(Q);
    const ip = fp >= -EPS, iq = fq >= -EPS;
    if (ip) out.push(P);
    if (ip !== iq) {
      const t = fp / (fp - fq);
      out.push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t]);
    }
  }
  return cleanPoly2(out);
}
function splitRegionByLine(poly, A, B, C) {
  const neg = clipPoly2ByLine(poly, A, B, C, -1);
  const pos = clipPoly2ByLine(poly, A, B, C, 1);
  if (polyArea2(neg) > 1e-5 && polyArea2(pos) > 1e-5) return { neg, pos };
  return null;
}
function lineClipPoly2(poly, A, B, C) {
  const pts = [];
  const push = p => {
    for (const q of pts) if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-7) return;
    pts.push(p);
  };
  for (let i = 0; i < poly.length; i++) {
    const P = poly[i], Q = poly[(i + 1) % poly.length];
    const fp = A * P[0] + B * P[1] - C, fq = A * Q[0] + B * Q[1] - C;
    if (Math.abs(fp) < 1e-9) push(P);
    if ((fp > 1e-9 && fq < -1e-9) || (fp < -1e-9 && fq > 1e-9)) {
      const t = fp / (fp - fq);
      push([P[0] + (Q[0] - P[0]) * t, P[1] + (Q[1] - P[1]) * t]);
    }
  }
  if (pts.length < 2) return null;
  let best = null, bd = -1;
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
    const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
    if (d > bd) { bd = d; best = [pts[i], pts[j]]; }
  }
  return bd > 1e-6 ? best : null;
}
function makeMag3D(s, plane, colorBase) {
  const poly3 = planeSection3(BASE_CUBE_FACES, plane.n, plane.d);
  if (!poly3) return { poly3: null, poly2: null, regions: [], creases: [], colorBase };
  const [e1, e2] = planeBasis(plane.n);
  const orig = vMul(plane.n, plane.d);
  const poly2 = poly3.map(p => { const q = vSub(p, orig); return [vDot(q, e1), vDot(q, e2)]; });
  let regions = [poly2];
  const creases = [];
  for (const h of s.history) {
    const pn = h.planeUsed.n, pd = h.planeUsed.d;
    const A = vDot(pn, e1), B = vDot(pn, e2), C = pd - vDot(pn, orig);
    if (Math.hypot(A, B) < 1e-7) continue;
    const seg = lineClipPoly2(poly2, A, B, C);
    if (seg) creases.push(seg);
    const next = [];
    for (const reg of regions) {
      const r = splitRegionByLine(reg, A, B, C);
      if (r) next.push(r.neg, r.pos); else next.push(reg);
    }
    regions = next;
  }
  return { poly3, poly2, regions, creases, colorBase };
}

/* ============================================================
   2D geometry: convex polygons cut by lines
   ============================================================ */
const MIN_AREA_2D = 0.0012;
const DISK_RADIUS = 1;
function makeDiskPoly(n) {
  const pts = [];
  for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + i / n * TAU; pts.push([Math.cos(a) * DISK_RADIUS, Math.sin(a) * DISK_RADIUS]); }
  return pts;
}
const BASE_DISK_POLY = makeDiskPoly(96);
function polyCentroid2(poly) {
  let x = 0, y = 0;
  for (const p of poly) { x += p[0]; y += p[1]; }
  return poly.length ? [x / poly.length, y / poly.length] : [0, 0];
}
function makeCell2D(poly, color) {
  return { poly, color, centroid: polyCentroid2(poly) };
}
function planCut2D(cells, line, colorSeq) {
  const nx = Math.cos(line.theta), ny = Math.sin(line.theta);
  const next = [];
  let split = 0, cs = colorSeq;
  for (const cell of cells) {
    const neg = clipPoly2ByLine(cell.poly, nx, ny, line.d, -1);
    const pos = clipPoly2ByLine(cell.poly, nx, ny, line.d, 1);
    if (polyArea2(neg) > MIN_AREA_2D && polyArea2(pos) > MIN_AREA_2D) {
      next.push(makeCell2D(neg, cell.color));
      next.push(makeCell2D(pos, cs++));
      split++;
    } else {
      next.push(cell);
    }
  }
  return { cells: next, split, colorSeq: cs };
}
function makeMag2D(s, line) {
  const nx = Math.cos(line.theta), ny = Math.sin(line.theta);
  const tx = -ny, ty = nx;
  const foot = [nx * line.d, ny * line.d];
  const prev = s.history.map(h => h.planeUsed);
  if (Math.abs(line.d) >= DISK_RADIUS - 1e-4) {
    return { hit: false, foot, nx, ny, tx, ty, half: 0, inner: [], segs: [], prev, colorBase: s.colorSeq };
  }
  const half = Math.sqrt(Math.max(0, 1 - line.d * line.d));
  const inner = [];
  for (const p of prev) {
    const pnx = Math.cos(p.theta), pny = Math.sin(p.theta);
    const den = pnx * tx + pny * ty;
    if (Math.abs(den) < 1e-7) continue;
    const t = (p.d - pnx * foot[0] - pny * foot[1]) / den;
    if (t > -half + 1e-4 && t < half - 1e-4) {
      let dup = false;
      for (const u of inner) if (Math.abs(u - t) < 2e-4) { dup = true; break; }
      if (!dup) inner.push(t);
    }
  }
  inner.sort((a, b) => a - b);
  const bounds = [-half, ...inner, half];
  const segs = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const ta = bounds[i], tb = bounds[i + 1];
    if (tb - ta > 1e-4) segs.push({ ta, tb, a: [foot[0] + tx * ta, foot[1] + ty * ta], b: [foot[0] + tx * tb, foot[1] + ty * tb] });
  }
  return { hit: true, foot, nx, ny, tx, ty, half, inner, segs, prev, colorBase: s.colorSeq };
}
function chordOfLine(line) {
  const nx = Math.cos(line.theta), ny = Math.sin(line.theta);
  if (Math.abs(line.d) >= 1 - 1e-5) return null;
  const tx = -ny, ty = nx, foot = [nx * line.d, ny * line.d], half = Math.sqrt(Math.max(0, 1 - line.d * line.d));
  return { a: [foot[0] - tx * half, foot[1] - ty * half], b: [foot[0] + tx * half, foot[1] + ty * half] };
}

/* ============================================================
   1D geometry
   ============================================================ */
const MIN_LEN_1D = 0.018;
function planCut1D(cells, x, colorSeq) {
  const next = [];
  let split = 0, cs = colorSeq;
  for (const c of cells) {
    if (split === 0 && x > c.a + MIN_LEN_1D && x < c.b - MIN_LEN_1D) {
      next.push({ a: c.a, b: x, color: c.color, centroid: [(c.a + x) / 2, 0, 0] });
      next.push({ a: x, b: c.b, color: cs++, centroid: [(x + c.b) / 2, 0, 0] });
      split = 1;
    } else {
      next.push(c);
    }
  }
  return { cells: next, split, colorSeq: cs };
}
function makeMag1D(s, x) {
  let target = null;
  for (const c of s.cells) {
    if (x > c.a + MIN_LEN_1D && x < c.b - MIN_LEN_1D) { target = { a: c.a, b: c.b, x, color: c.color }; break; }
  }
  return { target, hit: !!target, k: target ? 1 : 0 };
}

/* ============================================================
   Auto-cut configurations
   ============================================================ */
// Five planes in general position inside the cube: verified to make 1→2→4→8→15→26.
const AUTO_3D = [
  { n: [-0.0732963915, 0.6814648984, 0.7281711552], d: 0.0303868189 },
  { n: [0.7306093155, 0.0073107832, -0.6827566041], d: 0.0945880780 },
  { n: [-0.7216855327, -0.0886119039, -0.6865259808], d: -0.0609069901 },
  { n: [-0.6302860634, 0.4968574009, -0.5965502506], d: 0.3142853107 },
  { n: [0.4831297512, 0.6294483647, -0.6085888593], d: -0.2269414523 },
];
// Five lines: the sides of a small regular pentagon (circumradius 0.225, rotated 0.17 rad).
// All ten pairwise intersections lie inside the disk, giving 1→2→4→7→11→16.
const PENTAGON_R = 0.225, PENTAGON_ROT = 0.17;
const AUTO_2D = Array.from({ length: 5 }, (_, j) => {
  const phi = PENTAGON_ROT + j * TAU / 5;
  const a = PENTAGON_R * Math.cos(Math.PI / 5);
  let theta = ((phi % Math.PI) + Math.PI) % Math.PI;
  const d = Math.cos(phi) * Math.cos(theta) + Math.sin(phi) * Math.sin(theta) > 0 ? a : -a;
  return { theta, d };
});
const AUTO_1D = [0, -0.56, 0.56, -0.29, 0.29];
const AUTO_TARGETS = { '1d': AUTO_1D.map(x => ({ x })), '2d': AUTO_2D, '3d': AUTO_3D };

const START_3D = { n: vNorm([0.27, 0.86, -0.33]), d: 0.05 };
const START_2D = { theta: 1.36, d: 0.05 };
const START_1D = { x: 0 };
function defaultPlane0(dim) {
  if (dim === '3d') return clonePlane('3d', START_3D);
  if (dim === '2d') return clonePlane('2d', START_2D);
  return clonePlane('1d', START_1D);
}
function defaultNext3D(prev, nextIdx) {
  const n = vNorm(prev.n);
  const wobble = [0.28 + 0.11 * ((nextIdx * 7) % 5), 0.16, -0.38 + 0.13 * ((nextIdx * 3) % 4)];
  let axis = vCross(n, wobble);
  if (vLen(axis) < 1e-3) axis = vCross(n, [1, 0.2, 0.1]);
  axis = vNorm(axis);
  const nn = vNorm(rotateAround(n, axis, 0.16 + 0.025 * nextIdx));
  let dd = prev.d + (nextIdx % 2 ? -0.27 : 0.27);
  if (dd > 0.86) dd = 0.58;
  if (dd < -0.86) dd = -0.58;
  return { n: nn, d: dd };
}
function defaultNext2D(prev, nextIdx) {
  const theta = prev.theta + (nextIdx % 2 ? 0.085 : -0.075) + 0.012 * nextIdx;
  let d = prev.d + (nextIdx % 2 ? 0.235 : -0.225);
  if (Math.abs(d) > 0.78) d = prev.d - Math.sign(prev.d || 1) * 0.3;
  return { theta, d };
}
function defaultNextX1D(s) {
  const used = s.history.map(h => h.planeUsed.x);
  for (const x of AUTO_1D) {
    if (used.every(u => Math.abs(u - x) > 0.06)) return x;
  }
  const bounds = [-1, ...used.slice().sort((a, b) => a - b), 1];
  let best = 0, bestGap = 0;
  for (let i = 0; i < bounds.length - 1; i++) {
    const gap = bounds[i + 1] - bounds[i];
    if (gap > bestGap) { bestGap = gap; best = (bounds[i] + bounds[i + 1]) / 2; }
  }
  return best;
}
function defaultNextFromState(s) {
  const idx = s.history.length;
  if (idx >= MAX_CUTS) return null;
  if (s.dim === '1d') return { x: defaultNextX1D(s) };
  const last = s.history.length ? s.history[s.history.length - 1].planeUsed : null;
  if (s.dim === '3d') return last ? defaultNext3D(last, idx) : defaultPlane0('3d');
  return last ? defaultNext2D(last, idx) : defaultPlane0('2d');
}

/* ============================================================
   State
   ============================================================ */
const states = {};
let mode = '3d';
let auto = null;             // { dim, step, phase, t, paused }
let patternRevealed = false; // becomes true after finishing 5 cuts in any dimension
let revealInfo = null;       // { dim, count, max }
let hintOpen = false;
const AUTO_PHASES = { bring: 0.42, open: 0.5, hold: 0.26, close: 0.28 };

function makeBaseCells(dim) {
  if (dim === '3d') return [makeCell3D(BASE_CUBE_FACES, 0)];
  if (dim === '2d') return [makeCell2D(BASE_DISK_POLY, 0)];
  return [{ a: -1, b: 1, color: 0, centroid: [0, 0, 0] }];
}

function tempState(dim, cells, history, colorSeq, plane) {
  return { dim, cells, history, colorSeq, plane, preview: null };
}
function refreshPreview(s) {
  if (s.dim === '3d') {
    const plan = planCut3D(s.cells, s.plane, s.colorSeq);
    const mag = makeMag3D(s, s.plane, s.colorSeq);
    s.preview = { k: plan.split, cells: plan.cells, colorSeq: plan.colorSeq, mag };
  } else if (s.dim === '2d') {
    const plan = planCut2D(s.cells, s.plane, s.colorSeq);
    const mag = makeMag2D(s, s.plane);
    s.preview = { k: plan.split, cells: plan.cells, colorSeq: plan.colorSeq, mag };
  } else {
    const plan = planCut1D(s.cells, s.plane.x, s.colorSeq);
    const mag = makeMag1D(s, s.plane.x);
    s.preview = { k: plan.split, cells: plan.cells, colorSeq: plan.colorSeq, mag };
  }
}
function createState(dim) {
  const s = {
    dim, history: [], cells: makeBaseCells(dim), colorSeq: 1, plane: defaultPlane0(dim),
    gap: 0, gapTarget: 0, autoCloseAt: 0, pendingCut: false,
    flash: null, justCut: false, lastDelta: 0, lastMag: null, preview: null, gizmoAuto: 0,
  };
  refreshPreview(s);
  return s;
}
function state() { return states[mode]; }
function cutCountOf(s) { return s.history.length; }

/* ============================================================
   DOM references
   ============================================================ */
const $ = id => document.getElementById(id);
const el = {
  canvas: $('stage'), mini: $('mini'), stageCard: $('stageCard'),
  tabs: Array.from(document.querySelectorAll('.seg-btn')),
  guideChips: $('guideChips'), resetViewBtn: $('resetViewBtn'),
  stageCaption: $('stageCaption'), explodeBtn: $('explodeBtn'), explodeLabel: $('explodeLabel'),
  cutCount: $('cutCount'), dots: $('dots'), bigCount: $('bigCount'),
  deltaBadge: $('deltaBadge'), deltaMain: $('deltaMain'), deltaSub: $('deltaSub'), statusText: $('statusText'),
  hintBox: $('hintBox'), hintText: $('hintText'), cutBtn: $('cutBtn'), cutLabel: $('cutLabel'),
  autoBtn: $('autoBtn'), autoIcon: $('autoIcon'), autoLabel: $('autoLabel'),
  hintBtn: $('hintBtn'), undoBtn: $('undoBtn'), resetBtn: $('resetBtn'),
  miniTitle: $('miniTitle'), miniBadge: $('miniBadge'), miniText: $('miniText'),
  revealCard: $('revealCard'), revealNote: $('revealNote'),
};
const ctx = el.canvas.getContext('2d');
const miniCtx = el.mini.getContext('2d');
for (let i = 0; i < MAX_CUTS; i++) { const d = document.createElement('span'); d.className = 'dot-step'; el.dots.appendChild(d); }

/* ============================================================
   Icons / guides
   ============================================================ */
const ICON_ORBIT = '<span class="orbit"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/></svg></span>';
const GUIDES = {
  '1d': [{ ico: '<span class="dot"></span>', text: '拖动切点，左右移动' }],
  '2d': [{ ico: '<span class="dot"></span>', text: '拖圆点，平移直线' }, { ico: '<span class="ring"></span>', text: '拖圆环，转动直线' }],
  '3d': [{ ico: ICON_ORBIT, text: '拖空白，转视角' }, { ico: '<span class="dot"></span>', text: '拖圆点，移切面' }, { ico: '<span class="ring"></span>', text: '拖圆环，斜切面' }],
};
const ICON_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.2v13.6c0 .8.9 1.3 1.6.8l10-6.8c.6-.4.6-1.2 0-1.6l-10-6.8c-.7-.5-1.6 0-1.6.8Z"/></svg>';
const ICON_PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4.4" height="14" rx="1.4"/><rect x="13.6" y="5" width="4.4" height="14" rx="1.4"/></svg>';

/* ============================================================
   Camera & views
   ============================================================ */
const DEFAULT_CAM = { az: 0.64, el: 0.46, dist: 7.05 };
const cam = { ...DEFAULT_CAM };
function getCam3D(W, H) {
  const ce = Math.cos(cam.el), se = Math.sin(cam.el);
  const pos = [cam.dist * ce * Math.sin(cam.az), cam.dist * se, cam.dist * ce * Math.cos(cam.az)];
  const forward = vNorm(vSub([0, 0, 0], pos));
  const right = vNorm(vCross(forward, [0, 1, 0]));
  const up = vCross(right, forward);
  const base = Math.min(W * 0.90, H * 0.88);
  const f = base * 0.5 / Math.tan(17 * Math.PI / 180);
  return { pos, forward, right, up, f, cx: W * 0.5, cy: H * 0.5, W, H, base };
}
function project(p, c) {
  const rel = vSub(p, c.pos);
  const x = vDot(rel, c.right), y = vDot(rel, c.up), z = vDot(rel, c.forward);
  const inv = c.f / Math.max(z, 0.12);
  return { x: c.cx + x * inv, y: c.cy - y * inv, z, inv };
}
function getHandleScale(W, H) {
  return clamp(Math.min(W, H) / 620, 0.66, 1);
}
function get3DGizmoGeometry(s, W, H) {
  const c = getCam3D(W, H);
  const hs = getHandleScale(W, H);
  const n = s.plane.n, d = s.plane.d;
  const a = vMul(n, d);
  const [e1, e2] = planeBasis(n);
  const ringR = 1.64 * hs;
  const knobD = 1.14 * hs;
  const knobW = vAdd(a, vMul(n, knobD));
  const ring3 = [];
  const RING_N = 64;
  for (let i = 0; i < RING_N; i++) {
    const t = i / RING_N * TAU;
    ring3.push(vAdd(a, vAdd(vMul(e1, Math.cos(t) * ringR), vMul(e2, Math.sin(t) * ringR))));
  }
  const BADGE_ANG = -1.05;
  const badgeW = vAdd(a, vAdd(vMul(e1, Math.cos(BADGE_ANG) * ringR), vMul(e2, Math.sin(BADGE_ANG) * ringR)));
  const ringS = ring3.map(p => project(p, c));
  return { c, hs, n, d, a, e1, e2, ringR, knobD, knobW, ring3, badgeW, ringS, badgeS: project(badgeW, c), knobS: project(knobW, c), aS: project(a, c) };
}
function get2DView(W, H) {
  const scale = Math.min(W * 0.30, H * 0.355);
  return { cx: W * 0.5, cy: H * 0.505, scale };
}
const ROT2D = 1.08;
function get2DGizmo(s, W, H) {
  const v = get2DView(W, H);
  const nx = Math.cos(s.plane.theta), ny = Math.sin(s.plane.theta), tx = -ny, ty = nx;
  const d = s.plane.d;
  const foot = [nx * d, ny * d];
  const rotW = [foot[0] + tx * ROT2D, foot[1] + ty * ROT2D];
  const toS = p => [v.cx + p[0] * v.scale, v.cy - p[1] * v.scale];
  return { ...v, nx, ny, tx, ty, d, foot, rotW, footS: toS(foot), rotS: toS(rotW) };
}
function get1DView(W, H) {
  const scale = Math.min(W * 0.335, H * 0.40, 268);
  const barH = clamp(H * 0.135, 54, 84);
  return { cx: W * 0.5, cy: H * 0.5, scale, barH };
}
function getGizmoAlpha(s) {
  if (auto && auto.active && auto.dim === s.dim) {
    return auto.phase === 'bring' ? easeOutCubic(clamp(auto.t / AUTO_PHASES.bring, 0, 1)) : 0;
  }
  if (s.history.length >= MAX_CUTS) return 0;
  return clamp(1 - s.gap / 0.3, 0, 1);
}
function getActiveMag(s) {
  if (s.justCut && s.lastMag) return { mag: s.lastMag, k: s.lastDelta, isLast: true };
  if (s.preview) return { mag: s.preview.mag, k: s.preview.k, isLast: false };
  if (s.lastMag) return { mag: s.lastMag, k: s.lastDelta, isLast: true };
  return { mag: null, k: 0, isLast: false };
}

/* ============================================================
   Canvas utilities
   ============================================================ */
function setupCanvas(canvas, c, W, H, dpr) {
  const pw = Math.max(1, Math.round(W * dpr)), ph = Math.max(1, Math.round(H * dpr));
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, W, H);
}
function tracePoly(c, pts) {
  c.beginPath();
  c.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) c.lineTo(pts[i].x, pts[i].y);
  c.closePath();
}
function tracePoly2(c, pts) {
  c.beginPath();
  c.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
  c.closePath();
}
function drawKnob(c, x, y, r, fill, stroke, text, textColor, fontSize) {
  c.save();
  c.shadowColor = 'rgba(72,42,22,.28)'; c.shadowBlur = 10; c.shadowOffsetY = 3;
  c.beginPath(); c.arc(x, y, r, 0, TAU); c.fillStyle = fill; c.fill();
  c.shadowColor = 'transparent';
  c.lineWidth = 2.6; c.strokeStyle = stroke; c.stroke();
  c.fillStyle = textColor || '#fff';
  c.font = `800 ${fontSize || 13}px "PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif`;
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(text, x, y + 0.7);
  c.restore();
}
function drawSoftShadow(c, cx, cy, rx, ry, alpha) {
  c.save();
  c.translate(cx, cy); c.scale(1, ry / rx);
  const g = c.createRadialGradient(0, 0, rx * 0.18, 0, 0, rx);
  g.addColorStop(0, `rgba(104,68,44,${alpha})`);
  g.addColorStop(0.55, `rgba(104,68,44,${alpha * 0.42})`);
  g.addColorStop(1, 'rgba(104,68,44,0)');
  c.fillStyle = g;
  c.beginPath(); c.arc(0, 0, rx, 0, TAU); c.fill();
  c.restore();
}
function roundRectPath(c, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}
function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = clamp(t, 0, 1);
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

/* ============================================================
   Stage rendering: 3D
   ============================================================ */
const LIGHT = vNorm([-0.42, 0.82, 0.58]);
const PLANE_HALF = 1.95;

function drawStage3D(c, W, H, s) {
  const g = get3DGizmoGeometry(s, W, H);
  const camInfo = g.c;
  const alpha = getGizmoAlpha(s);

  // soft ground shadow under the original cube
  const gp = project([0, -1.03, 0], camInfo);
  const sr = (1.38 + 0.22 * s.gap) * camInfo.f / gp.z;
  drawSoftShadow(c, gp.x, gp.y + sr * 0.015, sr * 1.35, sr * 0.36, 0.30 - 0.04 * s.gap);

  // translucent cutting plane (drawn under the pieces)
  if (alpha > 0.01) {
    const S = PLANE_HALF;
    const corners = [
      vAdd(g.a, vAdd(vMul(g.e1, S), vMul(g.e2, S))),
      vAdd(g.a, vAdd(vMul(g.e1, -S), vMul(g.e2, S))),
      vAdd(g.a, vAdd(vMul(g.e1, -S), vMul(g.e2, -S))),
      vAdd(g.a, vAdd(vMul(g.e1, S), vMul(g.e2, -S))),
    ].map(p => project(p, camInfo));
    c.save();
    c.globalAlpha = alpha;
    tracePoly(c, corners);
    const grd = c.createLinearGradient(corners[0].x, corners[0].y, corners[2].x, corners[2].y);
    grd.addColorStop(0, 'rgba(52,166,170,.095)');
    grd.addColorStop(1, 'rgba(15,138,140,.04)');
    c.fillStyle = grd; c.fill();
    c.strokeStyle = 'rgba(15,138,140,.42)';
    c.lineWidth = 1.4; c.setLineDash([7, 6]); c.lineJoin = 'round'; c.stroke();
    c.restore();
  }

  // pieces, far to near
  const gapOff = s.gap * 0.27;
  const items = [];
  for (const cell of s.cells) {
    const l = vLen(cell.centroid);
    const dir = l > 1e-5 ? [cell.centroid[0] / l, cell.centroid[1] / l, cell.centroid[2] / l] : [0, 0, 0];
    const off = [dir[0] * gapOff, dir[1] * gapOff, dir[2] * gapOff];
    const centerW = vAdd(cell.centroid, off);
    items.push({ cell, off, depth: project(centerW, camInfo).z });
  }
  items.sort((a, b) => b.depth - a.depth);

  for (const it of items) {
    const cell = it.cell, off = it.off;
    for (const face of cell.faces) {
      const normal = polyNormal(face);
      const mid = vAdd(face[0], off);
      if (vDot(normal, vSub(camInfo.pos, mid)) <= 1e-4) continue;
      const lam = Math.max(0, vDot(normal, LIGHT));
      const shade = 0.72 + 0.31 * lam + 0.055 * Math.max(0, normal[1]);
      const pts = new Array(face.length);
      for (let i = 0; i < face.length; i++) pts[i] = project(vAdd(face[i], off), camInfo);
      tracePoly(c, pts);
      c.fillStyle = pieceCSS(cell.color, shade);
      c.fill();
      c.strokeStyle = 'rgba(68,42,25,.27)';
      c.lineWidth = 1.15; c.lineJoin = 'round';
      c.stroke();
    }
  }

  // flash after a cut
  if (s.flash && s.flash.poly3 && s.flash.t > 0) {
    const f = s.flash.t;
    const pts = s.flash.poly3.map(p => project(p, camInfo));
    c.save();
    c.globalAlpha = clamp(f, 0, 1);
    tracePoly(c, pts);
    c.fillStyle = 'rgba(255,255,255,.62)'; c.fill();
    c.strokeStyle = 'rgba(255,255,255,.95)'; c.lineWidth = 3.2; c.lineJoin = 'round'; c.stroke();
    c.restore();
  }

  // cutting-plane cross-section overlay with old crease lines
  if (alpha > 0.01 && s.preview && s.preview.mag && s.preview.mag.poly3) {
    const mag = s.preview.mag;
    c.save();
    c.globalAlpha = alpha;
    const polyS = mag.poly3.map(p => project(p, camInfo));
    tracePoly(c, polyS);
    c.fillStyle = 'rgba(255,255,255,.15)'; c.fill();
    c.lineJoin = 'round';
    c.strokeStyle = 'rgba(255,255,255,.88)'; c.lineWidth = 4.6; c.stroke();
    c.strokeStyle = 'rgba(61,43,32,.84)'; c.lineWidth = 1.9; c.stroke();
    // crease segments from previous cuts
    for (const seg of mag.creases) {
      const p3 = u => vAdd(g.a, vAdd(vMul(g.e1, u[0]), vMul(g.e2, u[1])));
      const A = project(p3(seg[0]), camInfo), B = project(p3(seg[1]), camInfo);
      c.beginPath(); c.moveTo(A.x, A.y); c.lineTo(B.x, B.y);
      c.lineCap = 'round';
      c.strokeStyle = 'rgba(255,255,255,.84)'; c.lineWidth = 4; c.stroke();
      c.strokeStyle = 'rgba(54,38,28,.8)'; c.lineWidth = 1.55; c.stroke();
    }
    c.restore();
  }

  // handles
  if (alpha > 0.01) {
    c.save();
    c.globalAlpha = alpha;
    // rotation ring
    c.lineCap = 'round'; c.lineJoin = 'round';
    const ringPath = () => { c.beginPath(); c.moveTo(g.ringS[0].x, g.ringS[0].y); for (let i = 1; i < g.ringS.length; i++) c.lineTo(g.ringS[i].x, g.ringS[i].y); c.closePath(); };
    ringPath(); c.strokeStyle = 'rgba(255,255,255,.82)'; c.lineWidth = 6.5; c.stroke();
    ringPath(); c.strokeStyle = '#0F8A8C'; c.lineWidth = 2.3; c.stroke();
    // dashes on ring for texture
    c.setLineDash([2, 12]); ringPath(); c.strokeStyle = 'rgba(255,255,255,.75)'; c.lineWidth = 1.6; c.stroke(); c.setLineDash([]);

    // translation stem
    const dx = g.knobS.x - g.aS.x, dy = g.knobS.y - g.aS.y;
    const dl = Math.hypot(dx, dy) || 1;
    const ux = dx / dl, uy = dy / dl;
    const stop = Math.min(dl, 18);
    const ex = g.knobS.x - ux * stop, ey = g.knobS.y - uy * stop;
    c.beginPath(); c.moveTo(g.aS.x, g.aS.y); c.lineTo(ex, ey);
    c.strokeStyle = 'rgba(255,255,255,.88)'; c.lineWidth = 6; c.lineCap = 'round'; c.stroke();
    c.strokeStyle = '#F06A3B'; c.lineWidth = 2.6; c.stroke();
    // little anchor dot
    c.beginPath(); c.arc(g.aS.x, g.aS.y, 4.2, 0, TAU); c.fillStyle = '#FFF7F0'; c.fill();
    c.lineWidth = 2; c.strokeStyle = 'rgba(240,106,59,.85)'; c.stroke();

    drawKnob(c, g.badgeS.x, g.badgeS.y, 12.5, '#0F8A8C', '#FFFFFF', '转', '#fff', 12.5);
    drawKnob(c, g.knobS.x, g.knobS.y, 15, '#F06A3B', '#FFFFFF', '移', '#fff', 14);
    c.restore();
  }
}

/* ============================================================
   Stage rendering: 2D
   ============================================================ */
function drawStage2D(c, W, H, s) {
  const v = get2DView(W, H);
  const toS = p => ({ x: v.cx + p[0] * v.scale, y: v.cy - p[1] * v.scale });
  const alpha = getGizmoAlpha(s);
  const plateR = 1.17 * v.scale;

  // shadow + plate
  drawSoftShadow(c, v.cx, v.cy + plateR * 0.16, plateR * 1.08, plateR * 0.42, 0.24);
  c.save();
  c.beginPath(); c.arc(v.cx, v.cy + 6, plateR, 0, TAU);
  c.fillStyle = 'rgba(255,253,249,.96)'; c.fill();
  c.strokeStyle = 'rgba(233,214,195,.95)'; c.lineWidth = 1.4; c.stroke();
  c.beginPath(); c.arc(v.cx, v.cy, 1.035 * v.scale, 0, TAU);
  c.strokeStyle = 'rgba(238,220,202,.85)'; c.lineWidth = 1; c.stroke();
  c.restore();

  // pieces (exploded along centroid direction)
  const gapW = s.gap * 0.085;
  for (const cell of s.cells) {
    const l = Math.hypot(cell.centroid[0], cell.centroid[1]);
    const dx = l > 1e-5 ? cell.centroid[0] / l * gapW : 0;
    const dy = l > 1e-5 ? cell.centroid[1] / l * gapW : 0;
    const pts = cell.poly.map(p => toS([p[0] + dx, p[1] + dy]));
    tracePoly(c, pts);
    c.fillStyle = pieceCSS(cell.color, 1.03); c.fill();
    let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
    for (const p of pts) { if (p.x < minx) minx = p.x; if (p.x > maxx) maxx = p.x; if (p.y < miny) miny = p.y; if (p.y > maxy) maxy = p.y; }
    const gr = c.createLinearGradient(minx, miny, maxx, maxy);
    gr.addColorStop(0, 'rgba(255,255,255,.22)');
    gr.addColorStop(.48, 'rgba(255,255,255,0)');
    gr.addColorStop(1, 'rgba(74,38,18,.075)');
    c.fillStyle = gr; c.fill();
    tracePoly(c, pts);
    c.strokeStyle = 'rgba(76,46,27,.34)'; c.lineWidth = 1.3; c.lineJoin = 'round'; c.stroke();
  }

  // flash from last cut
  if (s.flash && s.flash.chord && s.flash.t > 0) {
    const A = toS(s.flash.chord[0]), B = toS(s.flash.chord[1]);
    c.save(); c.globalAlpha = clamp(s.flash.t, 0, 1); c.lineCap = 'round';
    c.beginPath(); c.moveTo(A.x, A.y); c.lineTo(B.x, B.y);
    c.strokeStyle = 'rgba(255,255,255,.92)'; c.lineWidth = 12; c.stroke();
    c.strokeStyle = 'rgba(255,255,255,.85)'; c.lineWidth = 3; c.stroke();
    c.restore();
  }

  // line gizmo
  if (alpha > 0.01) {
    const g = get2DGizmo(s, W, H);
    const L = 1.72;
    const A = toS([g.foot[0] - g.tx * L, g.foot[1] - g.ty * L]);
    const B = toS([g.foot[0] + g.tx * L, g.foot[1] + g.ty * L]);
    c.save();
    c.globalAlpha = alpha;
    c.lineCap = 'round';
    // soft plane strip
    c.beginPath(); c.moveTo(A.x, A.y); c.lineTo(B.x, B.y);
    c.strokeStyle = 'rgba(255,255,255,.62)'; c.lineWidth = 15; c.stroke();
    c.strokeStyle = 'rgba(15,138,140,.38)'; c.lineWidth = 2.2; c.setLineDash([9, 7]); c.stroke(); c.setLineDash([]);
    // intersection chord with the pancake
    if (Math.abs(s.plane.d) < 1 - 1e-4) {
      const half = Math.sqrt(Math.max(0, 1 - s.plane.d * s.plane.d));
      const C = toS([g.foot[0] - g.tx * half, g.foot[1] - g.ty * half]);
      const D = toS([g.foot[0] + g.tx * half, g.foot[1] + g.ty * half]);
      c.beginPath(); c.moveTo(C.x, C.y); c.lineTo(D.x, D.y);
      c.strokeStyle = 'rgba(255,255,255,.82)'; c.lineWidth = 7; c.stroke();
      c.strokeStyle = '#0F8A8C'; c.lineWidth = 3; c.stroke();
    }
    drawKnob(c, g.rotS[0], g.rotS[1], 14, '#0F8A8C', '#FFFFFF', '转', '#fff', 13);
    drawKnob(c, g.footS[0], g.footS[1], 15, '#F06A3B', '#FFFFFF', '移', '#fff', 14);
    c.restore();
  }
}

/* ============================================================
   Stage rendering: 1D
   ============================================================ */
function drawStage1D(c, W, H, s) {
  const v = get1DView(W, H);
  const alpha = getGizmoAlpha(s);
  const n = s.cells.length;
  const gapW = s.gap * 0.095;

  drawSoftShadow(c, v.cx, v.cy + v.barH * 0.86, Math.min(W * 0.44, v.scale * 1.28), v.barH * 0.42, 0.2);

  // faint track behind the pieces
  c.save();
  roundRectPath(c, v.cx - v.scale * 1.04, v.cy - v.barH * 0.35, v.scale * 2.08, v.barH * 0.7, 14);
  c.fillStyle = 'rgba(244,228,210,.45)'; c.fill();
  c.restore();

  for (let i = 0; i < n; i++) {
    const cell = s.cells[i];
    const shift = (i - (n - 1) / 2) * gapW;
    const x0 = v.cx + (cell.a + shift) * v.scale;
    const x1 = v.cx + (cell.b + shift) * v.scale;
    const y0 = v.cy - v.barH / 2;
    const w = Math.max(2, x1 - x0);
    const r = Math.min(v.barH / 2, w / 2, 20);
    roundRectPath(c, x0, y0, w, v.barH, r);
    c.fillStyle = pieceCSS(cell.color, 1.02); c.fill();
    const gr = c.createLinearGradient(0, y0, 0, y0 + v.barH);
    gr.addColorStop(0, 'rgba(255,255,255,.30)');
    gr.addColorStop(.42, 'rgba(255,255,255,.02)');
    gr.addColorStop(1, 'rgba(76,38,16,.12)');
    c.fillStyle = gr; c.fill();
    roundRectPath(c, x0, y0, w, v.barH, r);
    c.strokeStyle = 'rgba(76,46,27,.32)'; c.lineWidth = 1.5; c.stroke();
  }

  // flash after a cut
  if (s.flash && s.flash.x != null && s.flash.t > 0) {
    const fx = v.cx + s.flash.x * v.scale;
    c.save(); c.globalAlpha = clamp(s.flash.t, 0, 1); c.lineCap = 'round';
    c.beginPath(); c.moveTo(fx, v.cy - v.barH / 2 - 8); c.lineTo(fx, v.cy + v.barH / 2 + 8);
    c.strokeStyle = 'rgba(255,255,255,.92)'; c.lineWidth = 9; c.stroke();
    c.restore();
  }

  if (alpha > 0.01) {
    const px = v.cx + s.plane.x * v.scale;
    const topY = v.cy - v.barH / 2, botY = v.cy + v.barH / 2;
    c.save();
    c.globalAlpha = alpha;
    // vertical cut line through the bar
    c.beginPath(); c.moveTo(px, topY - 8); c.lineTo(px, botY + 8);
    c.lineCap = 'round';
    c.strokeStyle = 'rgba(255,255,255,.94)'; c.lineWidth = 6; c.stroke();
    c.strokeStyle = '#F06A3B'; c.lineWidth = 2.6; c.setLineDash([7, 6]); c.stroke(); c.setLineDash([]);
    // stem from knob to the bar
    const knobY = topY - 48;
    c.beginPath(); c.moveTo(px, topY - 12); c.lineTo(px, knobY + 15);
    c.strokeStyle = 'rgba(255,255,255,.9)'; c.lineWidth = 5.5; c.stroke();
    c.strokeStyle = '#F06A3B'; c.lineWidth = 2.6; c.stroke();
    // arrow hints along the bar
    drawKnob(c, px, knobY, 16, '#F06A3B', '#FFFFFF', '移', '#fff', 14);
    c.restore();
  }
}

/* ============================================================
   Mini magnifier rendering
   ============================================================ */
function drawMiniEmpty(c, W, H, text) {
  c.save();
  c.setLineDash([5, 5]);
  c.strokeStyle = 'rgba(168,140,116,.45)'; c.lineWidth = 1.4;
  roundRectPath(c, W / 2 - 46, H / 2 - 24, 92, 48, 14); c.stroke();
  c.setLineDash([]);
  c.fillStyle = 'rgba(140,112,92,.72)';
  c.font = '700 12px "PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif';
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(text, W / 2, H / 2 + 1);
  c.restore();
}
function drawMini3D(c, W, H, mag) {
  if (!mag || !mag.poly2 || !mag.poly2.length) { drawMiniEmpty(c, W, H, '切面没有碰到蛋糕'); return; }
  let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
  for (const p of mag.poly2) { minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]); miny = Math.min(miny, p[1]); maxy = Math.max(maxy, p[1]); }
  const w = Math.max(1e-3, maxx - minx), h = Math.max(1e-3, maxy - miny);
  const padX = 26, padY = 12;
  const sc = Math.min((W - padX * 2) / w, (H - padY * 2) / h) * 0.94;
  const ox = W / 2 - (minx + maxx) / 2 * sc;
  const oy = H / 2 + (miny + maxy) / 2 * sc;
  const T = p => [ox + p[0] * sc, oy - p[1] * sc];
  const base = mag.colorBase == null ? 0 : mag.colorBase;
  // regions
  for (let i = 0; i < mag.regions.length; i++) {
    const pts = mag.regions[i].map(T);
    tracePoly2(c, pts);
    c.fillStyle = pieceCSS(base + i, 1.02); c.fill();
    c.strokeStyle = 'rgba(255,255,255,.72)'; c.lineWidth = 1.1; c.lineJoin = 'round'; c.stroke();
  }
  // outer boundary
  tracePoly2(c, mag.poly2.map(T));
  c.strokeStyle = 'rgba(56,38,27,.68)'; c.lineWidth = 1.8; c.lineJoin = 'round'; c.stroke();
  // old crease lines
  for (const seg of mag.creases) {
    const A = T(seg[0]), B = T(seg[1]);
    c.beginPath(); c.moveTo(A[0], A[1]); c.lineTo(B[0], B[1]);
    c.lineCap = 'round';
    c.strokeStyle = 'rgba(255,255,255,.55)'; c.lineWidth = 3.2; c.stroke();
    c.strokeStyle = 'rgba(44,34,28,.66)'; c.lineWidth = 1.3; c.stroke();
  }
}
function drawMini2D(c, W, H, mag, baseColor) {
  if (!mag || !mag.hit) {
    drawMiniEmpty(c, W, H, '直线没有碰到圆饼');
    return;
  }
  const sc = Math.min(W * 0.9, H * 0.9) / (2 * 1.06) * 0.5 * 2;
  const R = Math.min(W / 2.3, H / 2.3) * 0.94;
  const cx = W / 2, cy = H / 2;
  const T = p => [cx + p[0] * R, cy - p[1] * R];
  // disk
  c.beginPath(); c.arc(cx, cy, R, 0, TAU);
  c.fillStyle = '#FFF8EE'; c.fill();
  c.strokeStyle = 'rgba(96,68,48,.35)'; c.lineWidth = 1.4; c.stroke();
  // previous lines inside disk
  for (const p of mag.prev) {
    const ch = chordOfLine(p);
    if (!ch) continue;
    const A = T(ch.a), B = T(ch.b);
    c.beginPath(); c.moveTo(A[0], A[1]); c.lineTo(B[0], B[1]);
    c.lineCap = 'round';
    c.strokeStyle = 'rgba(122,96,78,.28)'; c.lineWidth = 1.3; c.stroke();
  }
  // new line: colored segments
  const base = baseColor == null ? 0 : baseColor;
  c.lineCap = 'butt';
  for (let i = 0; i < mag.segs.length; i++) {
    const A = T(mag.segs[i].a), B = T(mag.segs[i].b);
    c.beginPath(); c.moveTo(A[0], A[1]); c.lineTo(B[0], B[1]);
    c.strokeStyle = 'rgba(255,255,255,.92)'; c.lineWidth = 8; c.stroke();
    c.strokeStyle = pieceCSS(base + i, 0.98); c.lineWidth = 5; c.stroke();
  }
  // intersection points
  for (const t of mag.inner) {
    const P = T([mag.foot[0] + mag.tx * t, mag.foot[1] + mag.ty * t]);
    c.beginPath(); c.arc(P[0], P[1], 3.6, 0, TAU);
    c.fillStyle = '#FFFFFF'; c.fill();
    c.strokeStyle = 'rgba(45,34,28,.82)'; c.lineWidth = 1.6; c.stroke();
  }
  // disk outline again for crispness
  c.beginPath(); c.arc(cx, cy, R, 0, TAU);
  c.strokeStyle = 'rgba(96,68,48,.35)'; c.lineWidth = 1.4; c.stroke();
}
function drawMini1D(c, W, H, mag) {
  const cy = H / 2;
  const barH = 22;
  if (!mag || !mag.hit || !mag.target) {
    const sc = Math.max(20, W * 0.30 / 1.35);
    const x0 = W / 2 - sc * 1.35, x1 = W / 2 + sc * 1.35;
    c.save();
    roundRectPath(c, x0, cy - barH / 2, x1 - x0, barH, barH / 2);
    c.fillStyle = 'rgba(226,205,186,.45)'; c.fill();
    c.strokeStyle = 'rgba(120,92,72,.28)'; c.lineWidth = 1.2; c.stroke();
    c.restore();
    return;
  }
  const { a, b, x } = mag.target;
  const span = b - a;
  const left = a - span * 0.1, right = b + span * 0.1;
  const sc = (W - 44) / (right - left);
  const X = u => 22 + (u - left) * sc;
  // faint full segment underneath
  const Y = cy + 20;
  // zoomed target piece: two colored halves
  const xa = X(a), xb = X(x), xc = X(b);
  const gap = 4;
  c.save();
  roundRectPath(c, xa, cy - barH / 2, Math.max(2, xb - xa - gap / 2), barH, 9);
  c.fillStyle = pieceCSS(mag.target.color, 1.02); c.fill();
  c.strokeStyle = 'rgba(76,46,27,.32)'; c.lineWidth = 1.3; c.stroke();
  roundRectPath(c, xb + gap / 2, cy - barH / 2, Math.max(2, xc - xb - gap / 2), barH, 9);
  c.fillStyle = pieceCSS(mag.target.color + 1, 1.02); c.fill();
  c.strokeStyle = 'rgba(76,46,27,.32)'; c.lineWidth = 1.3; c.stroke();
  // cut marker
  c.beginPath(); c.moveTo(xb, cy - barH / 2 - 20); c.lineTo(xb, cy + barH / 2 + 12);
  c.lineCap = 'round';
  c.strokeStyle = 'rgba(255,255,255,.95)'; c.lineWidth = 6; c.stroke();
  c.strokeStyle = '#F06A3B'; c.lineWidth = 2.4; c.setLineDash([5, 5]); c.stroke(); c.setLineDash([]);
  c.beginPath(); c.arc(xb, cy - barH / 2 - 24, 9, 0, TAU);
  c.fillStyle = '#F06A3B'; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 2.4; c.stroke();
  c.beginPath(); c.moveTo(xb - 4, cy - barH / 2 - 24); c.lineTo(xb + 4, cy - barH / 2 - 24);
  c.strokeStyle = '#fff'; c.lineWidth = 2; c.lineCap = 'round'; c.stroke();
  c.restore();
  // hint ticks at the two ends
  c.fillStyle = 'rgba(126,100,82,.7)';
  c.font = '600 11px "PingFang SC","Microsoft YaHei",sans-serif';
  c.textBaseline = 'top';
  c.textAlign = 'left'; c.fillText('1 段', xa + 1, cy + barH / 2 + 8);
  c.textAlign = 'right'; c.fillText('分成 2 段', xc - 1, cy + barH / 2 + 8);
}
function drawMini(act) {
  const s = state();
  const W = el.mini.clientWidth, H = el.mini.clientHeight;
  if (!W || !H) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  setupCanvas(el.mini, miniCtx, W, H, dpr);
  const mag = act.mag;
  if (s.dim === '3d') drawMini3D(miniCtx, W, H, mag);
  else if (s.dim === '2d') drawMini2D(miniCtx, W, H, mag, mag ? mag.colorBase : s.colorSeq);
  else drawMini1D(miniCtx, W, H, mag);
}

/* ============================================================
   UI text helpers
   ============================================================ */
function getStatusText(s, autoOn) {
  const n = s.history.length, pieces = s.cells.length, pred = s.preview ? s.preview.k : 0;
  const dim = s.dim;
  if (autoOn) {
    if (auto.paused) return `已暂停。点“继续演示”，接着切第 ${auto.step + 1} 刀。`;
    if (auto.phase === 'bring') return `自动演示：准备切第 ${auto.step + 1} 刀…`;
    if (auto.phase === 'open' || auto.phase === 'hold') return `第 ${n} 刀新增 ${s.lastDelta} 块，现在共有 ${pieces} 块。`;
    return '把碎片合拢，准备下一刀…';
  }
  if (n === 0) {
    if (pred > 0) {
      if (dim === '1d') return '拖动橙色圆点，把切点移到小棒内部，再切下第一刀。';
      if (dim === '2d') return '拖动直线，让它穿过圆饼；拖圆环还能转动方向。';
      return '拖动切面，让它切过蛋糕；拖空白处还能旋转视角。';
    }
    if (dim === '1d') return '切点跑到小棒外面了，把它拖回小棒上。';
    if (dim === '2d') return '直线没有穿过圆饼，拖动圆点把它移回来。';
    return '切面还没有碰到蛋糕，拖动圆点把它移回来。';
  }
  if (s.pendingCut) return '先把分开的碎片合拢，再切下一刀…';
  if (n >= MAX_CUTS) {
    const max = DIM_META[dim].max;
    if (pieces >= max) return `5 刀切满！你切出了最多 ${pieces} 块。`;
    return `5 刀切完，这次得到 ${pieces} 块；5 刀最多能切出 ${max} 块。看看下面的规律，再试一次吧。`;
  }
  if (s.justCut) return `第 ${n} 刀新增 ${s.lastDelta} 块，现在共有 ${pieces} 块。`;
  if (pred > 0) {
    if (dim === '1d') return `这一刀会新增 1 块，切下去就有 ${pieces + 1} 块。`;
    return `这一刀预计新增 ${pred} 块，切下去会有 ${pieces + pred} 块。`;
  }
  if (dim === '1d') return '切点要落在某一段的内部，而且不能和已有切点重合，才会新增 1 块。';
  if (dim === '2d') return '这样切不会新增块数：可能没碰到圆饼，或和旧直线重合了。移动、转动一下再试试。';
  return '这样切不会新增块数：可能没碰到蛋糕，或与旧切痕重合了。移动、转动一下再试试。';
}
function buildHint(s, pred) {
  const n = s.history.length;
  if (s.dim === '1d') {
    return `每个切点只会把它所在的 1 段分成 2 段，所以每切一刀最多新增 1 块。已经有 ${n} 刀，下一刀最多能到 ${s.cells.length + 1} 块。`;
  }
  if (s.dim === '2d') {
    if (n === 0) return '第一条直线只要穿过圆饼，就会把圆饼分成 2 块。拖橙色圆点可以平移直线，拖青色圆环可以转动直线。';
    const maxAdd = n + 1;
    return `前面有 ${n} 条直线。让新直线和它们都在圆饼内部相交，并且不要经过已有的交点，它就会被这 ${n} 个交点分成 ${maxAdd} 段，最多新增 ${maxAdd} 块。现在预计新增 ${pred} 块。`;
  }
  if (n === 0) return '第一刀只要切面穿过蛋糕，就会把它分成 2 块。拖橙色圆点可以平移切面，拖青色圆环可以倾斜切面，拖空白处可以旋转视角。';
  if (n === 1) return `前面 1 个切面只留下 1 条切痕。新切面只要穿过这条切痕，就被分成最多 2 块，所以这一刀最多新增 2 块。现在预计新增 ${pred} 块。`;
  if (n === 2) return `前面 2 个切面留下 2 条切痕。让这两条切痕在蛋糕内部相交，新切面就被分成最多 4 块，所以这一刀最多新增 4 块。现在预计新增 ${pred} 块。`;
  const maxAdd = 1 + n + n * (n - 1) / 2;
  return `前面 ${n} 个切面留下 ${n} 条切痕。让它们两两都在蛋糕内部相交，并且不交于同一点，新切面最多被分成 ${maxAdd} 块，所以这一刀最多新增 ${maxAdd} 块。现在预计新增 ${pred} 块。`;
}
function updateMiniInfo(s, act) {
  const meta = DIM_META[s.dim];
  el.miniTitle.textContent = meta.mini;
  const { mag, k, isLast } = act;
  let badgeCls = 'mini-badge', badgeText = '', text = '';
  if (s.dim === '3d') {
    if (!mag || k <= 0 || !mag.poly3) {
      badgeCls += ' miss'; badgeText = mag && mag.poly3 ? '不新增' : '没切到';
      text = mag && mag.poly3
        ? '切面穿过了蛋糕，但没有切出新的部分（可能和之前的切面重合，或只擦过边角），所以不会新增块数。'
        : '切面没有穿过蛋糕，所以这一刀不会新增块数。';
    } else {
      if (isLast) badgeCls += ' last';
      badgeText = `${isLast ? '本刀' : '预计'} +${k} 块`;
      const m = mag.creases.length;
      if (m === 0) text = isLast ? '这一刀的新切面还没有旧切痕，它本身就是 1 块，所以新增 1 块。' : '还没有旧切痕，新切面本身就是 1 块，所以这一刀最多新增 1 块。';
      else text = `${isLast ? '这一刀' : '新'}切面被 ${m} 条旧切痕分成 ${k} 块，每一块都把它所在的蛋糕一分为二，所以${isLast ? '新增' : '最多新增'} ${k} 块。`;
    }
  } else if (s.dim === '2d') {
    if (!mag || k <= 0 || !mag.hit) {
      badgeCls += ' miss'; badgeText = mag && mag.hit ? '不新增' : '没切到';
      text = mag && mag.hit
        ? '这条直线没有在圆饼内部切出新的一段（可能和旧直线重合），所以不会新增块数。'
        : '直线没有穿过圆饼，所以这一刀不会新增块数。';
    } else {
      if (isLast) badgeCls += ' last';
      badgeText = `${isLast ? '本刀' : '预计'} +${k} 块`;
      if (k <= 1) text = isLast ? '这条直线只把圆饼分成 2 块，所以新增 1 块。' : '它还没有和旧直线在圆饼内相交，只会把圆饼分成 2 块，所以最多新增 1 块。';
      else text = `${isLast ? '这条直线' : '新直线'}被 ${k - 1} 个交点分成 ${k} 段，每一段都多切出 1 块，所以${isLast ? '新增' : '最多新增'} ${k} 块。`;
    }
  } else {
    if (!mag || k <= 0 || !mag.target) {
      badgeCls += ' miss'; badgeText = '没切到';
      text = '切点要落在线段内部，而且不能和已有切点重合，才会新增 1 块。';
    } else {
      if (isLast) badgeCls += ' last';
      badgeText = `${isLast ? '本刀' : '预计'} +1 块`;
      text = isLast ? '切点落在其中一段上，把它分成 2 段，所以新增 1 块。' : '切点落在其中一段上，把它分成 2 段，所以这一刀最多新增 1 块。';
    }
  }
  el.miniBadge.className = badgeCls;
  el.miniBadge.textContent = badgeText;
  el.miniText.textContent = text;
}

/* ============================================================
   Reveal panel
   ============================================================ */
function updateReveal(animate) {
  if (!patternRevealed) { el.revealCard.hidden = true; return; }
  el.revealCard.hidden = false;
  el.revealNote.innerHTML = revealInfo ? revealNoteHTML(revealInfo) : '规律已经揭晓。换一个维度试试，或者重新挑战一次。';
  el.revealCard.querySelectorAll('tbody tr').forEach(tr => tr.classList.toggle('active-row', tr.dataset.row === mode));
  if (animate) {
    el.revealCard.classList.remove('pop');
    void el.revealCard.offsetWidth;
    el.revealCard.classList.add('pop');
  }
}
function revealNoteHTML(info) {
  const meta = DIM_META[info.dim];
  const label = info.count === 1 ? '1 块' : `${info.count} 块`;
  if (info.count >= info.max) {
    return `你在${meta.label}里用 5 刀切出了 <b class="hot">${info.count} 块</b>，正好是 5 刀能切出的最多块数！下面把三个维度的结果放在一起，看看每多一维，新增块数发生了什么变化。`;
  }
  const retry = `<button class="link-btn" id="retryBtn" type="button">再挑战一次</button>`;
  return `你在${meta.label}里用 5 刀切出了 <b>${label}</b>；${meta.label} 5 刀最多能切出 <b class="hot">${info.max} 块</b>。看看下面的规律，想想怎样让每一刀切到更多块，或者点“一键切出最多块”验证。${retry}`;
}
function revealPattern(dim) {
  const s = states[dim];
  patternRevealed = true;
  revealInfo = { dim, count: s.cells.length, max: DIM_META[dim].max };
  updateReveal(true);
}

/* ============================================================
   Core actions
   ============================================================ */
function makeFlash(s, planeUsed) {
  if (s.dim === '3d') {
    const poly3 = planeSection3(BASE_CUBE_FACES, planeUsed.n, planeUsed.d);
    return { poly3, kind: '3d' };
  }
  if (s.dim === '2d') {
    const ch = chordOfLine(planeUsed);
    return ch ? { chord: [ch.a, ch.b], kind: '2d' } : null;
  }
  return { x: planeUsed.x, kind: '1d' };
}
function refreshPreviewForLast(s) {
  if (s.history.length >= MAX_CUTS) { s.preview = null; return; }
  const next = defaultNextFromState(s);
  if (next) { s.plane = next; refreshPreview(s); }
}
function executeCut(s, isAuto) {
  const pv = s.preview;
  if (!pv || pv.k <= 0) return false;
  const planeUsed = clonePlane(s.dim, s.plane);
  s.history.push({ cells: s.cells, colorSeq: s.colorSeq, planeUsed });
  s.lastDelta = pv.k;
  s.lastMag = pv.mag;
  s.cells = pv.cells;
  s.colorSeq = pv.colorSeq;
  s.flash = makeFlash(s, planeUsed);
  s.justCut = true;
  s.pendingCut = false;
  s.autoCloseAt = 0;
  hintOpen = false;
  if (isAuto) {
    s.gap = 0; s.gapTarget = 1;
    s.preview = null;
    syncUI();
  } else {
    s.gap = 0; s.gapTarget = 1;
    if (s.history.length < MAX_CUTS) {
      s.autoCloseAt = performance.now() + 1200;
      const next = defaultNextFromState(s);
      if (next) { s.plane = next; refreshPreview(s); }
    } else {
      s.preview = null;
    }
    syncUI();
    if (s.history.length >= MAX_CUTS) revealPattern(s.dim);
  }
  bumpBigCount();
  return true;
}
function bumpBigCount() {
  el.bigCount.classList.remove('bump');
  void el.bigCount.offsetWidth;
  el.bigCount.classList.add('bump');
}
function doUndo() {
  if (auto && auto.active) return;
  const s = state();
  if (!s.history.length) return;
  const entry = s.history.pop();
  s.cells = entry.cells;
  s.colorSeq = entry.colorSeq;
  s.plane = clonePlane(s.dim, entry.planeUsed);
  s.gap = 0; s.gapTarget = 0; s.autoCloseAt = 0; s.pendingCut = false;
  s.flash = null; s.justCut = false; s.gizmoAuto = 0;
  hintOpen = false;
  refreshPreview(s);
  if (revealInfo && revealInfo.dim === s.dim && s.history.length < MAX_CUTS) revealInfo = null;
  updateReveal(false);
  syncUI();
}
function resetDim(dim, opts) {
  const s = states[dim];
  s.history = []; s.cells = makeBaseCells(dim); s.colorSeq = 1; s.plane = defaultPlane0(dim);
  s.gap = 0; s.gapTarget = 0; s.autoCloseAt = 0; s.pendingCut = false;
  s.flash = null; s.justCut = false; s.lastDelta = 0; s.lastMag = null; s.preview = null; s.gizmoAuto = 0;
  hintOpen = false;
  if (dim === '1d') s.cells = [{ a: -1, b: 1, color: 0, centroid: [0, 0, 0] }];
  refreshPreview(s);
  if (revealInfo && revealInfo.dim === dim) revealInfo = null;
  updateReveal(false);
}
function doReset() {
  if (auto && auto.active) { auto = null; }
  resetDim(mode);
  syncUI();
}
function cancelAuto() {
  if (!auto) return;
  const s = states[auto.dim];
  auto = null;
  s.pendingCut = false; s.autoCloseAt = 0; s.gizmoAuto = 0;
  if (s.history.length >= MAX_CUTS) {
    s.gap = 1; s.gapTarget = 1; s.justCut = true; s.preview = null;
    revealPattern(s.dim);
  } else {
    s.gap = 0; s.gapTarget = 0; s.justCut = false;
    const next = defaultNextFromState(s);
    if (next) s.plane = next;
    refreshPreview(s);
  }
}
function startAuto(dim) {
  auto = null;
  resetDim(dim);
  const s = states[dim];
  auto = { dim, step: 0, phase: 'bring', t: 0, paused: false, active: true };
  s.plane = clonePlane(dim, AUTO_TARGETS[dim][0]);
  s.gap = 0; s.gapTarget = 0; s.justCut = false; s.preview = null; s.gizmoAuto = 0;
  refreshPreview(s);
  hintOpen = false;
  updateReveal(false);
  syncUI();
}
function finishAuto() {
  const s = state();
  auto = null;
  s.gap = 1; s.gapTarget = 1; s.justCut = true; s.preview = null; s.autoCloseAt = 0;
  revealPattern(s.dim);
  syncUI();
}
function tickAuto(dt) {
  if (!auto || auto.paused) return;
  const s = states[auto.dim];
  auto.t += dt;
  if (auto.phase === 'bring') {
    const dur = AUTO_PHASES.bring;
    s.gizmoAuto = easeOutCubic(clamp(auto.t / dur, 0, 1));
    if (auto.t >= dur) {
      s.gap = 0;
      if (!executeCut(s, true)) {
        auto = null; s.gap = 0; s.gapTarget = 0; s.justCut = false;
        refreshPreview(s); syncUI(); return;
      }
      auto.phase = 'open'; auto.t = 0; s.gap = 0; s.gapTarget = 1;
    }
  } else if (auto.phase === 'open') {
    const dur = AUTO_PHASES.open;
    s.gap = easeOutCubic(clamp(auto.t / dur, 0, 1));
    if (auto.t >= dur) { auto.phase = 'hold'; auto.t = 0; s.gap = 1; }
  } else if (auto.phase === 'hold') {
    s.gap = 1;
    if (auto.t >= AUTO_PHASES.hold) {
      if (auto.step >= MAX_CUTS - 1) { finishAuto(); return; }
      auto.phase = 'close'; auto.t = 0;
    }
  } else if (auto.phase === 'close') {
    const dur = AUTO_PHASES.close;
    s.gap = 1 - easeInOutCubic(clamp(auto.t / dur, 0, 1));
    if (auto.t >= dur) {
      s.gap = 0; s.gapTarget = 0;
      auto.step += 1; auto.phase = 'bring'; auto.t = 0;
      s.justCut = false; s.preview = null; s.plane = clonePlane(s.dim, AUTO_TARGETS[s.dim][auto.step]);
      refreshPreview(s);
      syncUI();
    }
  }
}
function updateManual(dt, now) {
  const s = state();
  if (s.pendingCut && s.gapTarget !== 0) s.gapTarget = 0;
  if (s.autoCloseAt && now >= s.autoCloseAt) {
    s.autoCloseAt = 0;
    if (s.gapTarget === 1 && !s.pendingCut) { s.gapTarget = 0; syncUI(); }
  }
  const rate = s.pendingCut ? 24 : 12;
  s.gap += (s.gapTarget - s.gap) * (1 - Math.exp(-rate * dt));
  if (Math.abs(s.gapTarget - s.gap) < 0.002) s.gap = s.gapTarget;
  if (s.pendingCut && s.gap < 0.035) {
    s.gap = 0; s.gapTarget = 0; s.pendingCut = false;
    executeCut(s, false);
  }
}
function beginAdjust(s) {
  if (s.pendingCut) s.pendingCut = false;
  s.autoCloseAt = 0;
  s.gapTarget = 0;
  s.justCut = false;
}
function onCutClick() {
  if (auto && auto.active) return;
  const s = state();
  if (s.history.length >= MAX_CUTS || s.pendingCut || !s.preview || s.preview.k <= 0) return;
  if (s.gap > 0.035) {
    s.gapTarget = 0; s.autoCloseAt = 0; s.pendingCut = true; hintOpen = false;
    syncUI();
  } else {
    executeCut(s, false);
  }
}
function onAutoClick() {
  if (auto && auto.active) { auto.paused = !auto.paused; syncUI(); return; }
  startAuto(mode);
}
function setMode(dim) {
  if (mode === dim && !(auto && auto.active)) return;
  if (auto && auto.active) cancelAuto();
  const prev = state();
  // If the user leaves while pieces are closing for a pending cut, cancel that pending cut.
  prev.pendingCut = false; prev.autoCloseAt = 0;
  if (prev.history.length >= MAX_CUTS) { prev.gap = 1; prev.gapTarget = 1; prev.justCut = true; }
  else {
    prev.gapTarget = 0; prev.justCut = false;
    if (!prev.preview) refreshPreview(prev);
  }
  mode = dim;
  hintOpen = false;
  const s = state();
  if (!s.preview && s.history.length < MAX_CUTS) { s.justCut = false; refreshPreview(s); }
  syncUI();
  updateReveal(false);
}

/* ============================================================
   syncUI
   ============================================================ */
function syncUI() {
  const s = state();
  const n = s.history.length, pieces = s.cells.length, meta = DIM_META[s.dim];
  const autoOn = !!(auto && auto.active);
  const pred = s.preview ? s.preview.k : 0;

  el.tabs.forEach(t => { const on = t.dataset.dim === mode; t.classList.toggle('active', on); t.setAttribute('aria-selected', on ? 'true' : 'false'); });
  el.guideChips.innerHTML = GUIDES[mode].map(g => `<span class="chip"><span class="ico">${g.ico}</span>${g.text}</span>`).join('');
  el.resetViewBtn.hidden = mode !== '3d';
  el.stageCaption.textContent = meta.caption;

  el.cutCount.textContent = n;
  Array.from(el.dots.children).forEach((d, i) => { d.className = 'dot-step' + (i < n ? ' done' : (i === n && n < MAX_CUTS ? ' current' : '')); });
  const countStr = String(pieces);
  if (el.bigCount.textContent !== countStr) el.bigCount.textContent = countStr;

  // delta badge
  let main = '', sub = '', dcls = 'delta-badge ';
  if (s.justCut) {
    main = `+${s.lastDelta} 块`; sub = `第 ${n} 刀新增`; dcls += 'last';
  } else if (n >= MAX_CUTS) {
    main = `+${s.lastDelta} 块`; sub = `第 ${n} 刀新增`; dcls += 'last';
  } else if (pred > 0) {
    main = autoOn ? `预计 +${pred} 块` : `预计 +${pred} 块`; sub = n === 0 ? '第一刀' : '下一刀'; dcls += 'preview';
  } else {
    main = '还没切到'; sub = '换个位置试试'; dcls += 'miss';
  }
  el.deltaBadge.className = dcls;
  el.deltaMain.textContent = main;
  el.deltaSub.textContent = sub;

  el.statusText.textContent = getStatusText(s, autoOn);

  // hint button + hint box
  const hintAllowed = !autoOn && n < MAX_CUTS;
  if (!hintAllowed) hintOpen = false;
  el.hintBtn.disabled = !hintAllowed;
  el.hintBtn.classList.toggle('hint-on', hintOpen && hintAllowed);
  el.hintBtn.setAttribute('aria-expanded', hintOpen && hintAllowed ? 'true' : 'false');
  if (hintOpen && hintAllowed) {
    el.hintBox.hidden = false;
    el.hintText.textContent = buildHint(s, pred);
  } else el.hintBox.hidden = true;

  // primary cut button
  let cutLabel = '切下这一刀', cutDisabled = false;
  if (autoOn) { cutLabel = '自动演示中'; cutDisabled = true; }
  else if (n >= MAX_CUTS) { cutLabel = '已切满 5 刀'; cutDisabled = true; }
  else if (s.pendingCut) { cutLabel = '合拢中…'; cutDisabled = true; }
  else if (pred <= 0) { cutLabel = '切不到新块，调整一下'; cutDisabled = true; }
  el.cutLabel.textContent = cutLabel;
  el.cutBtn.disabled = cutDisabled;

  // auto button
  if (autoOn) {
    el.autoLabel.textContent = auto.paused ? '继续演示' : '暂停演示';
    el.autoIcon.innerHTML = auto.paused ? ICON_PLAY : ICON_PAUSE;
    el.autoBtn.classList.add('is-on');
    el.autoBtn.classList.toggle('paused', auto.paused);
  } else {
    el.autoLabel.textContent = '一键切出最多块';
    el.autoIcon.innerHTML = ICON_PLAY;
    el.autoBtn.classList.remove('is-on', 'paused');
  }

  // secondary buttons
  el.undoBtn.disabled = autoOn || s.pendingCut || n === 0;
  el.resetBtn.disabled = autoOn ? false : (n === 0 && !s.pendingCut);

  // explode toggle + caption + reset view
  if (n === 0 || autoOn) {
    el.explodeBtn.hidden = true;
  } else {
    el.explodeBtn.hidden = false;
    el.explodeBtn.disabled = s.pendingCut;
    el.explodeLabel.textContent = s.gapTarget > 0.5 ? (n >= MAX_CUTS ? '合拢看看' : '合拢继续') : '分开看看';
  }

  // mini info + drawing
  const act = getActiveMag(s);
  updateMiniInfo(s, act);
  drawMini(act);

  el.canvas.setAttribute('aria-label', `${meta.caption}切割演示，已切 ${n} 刀，当前 ${pieces} 块`);
}

/* ============================================================
   Hit testing
   ============================================================ */
function hitTest3D(s, x, y) {
  if (auto && auto.active) return null;
  if (getGizmoAlpha(s) < 0.72) return null;
  const W = el.canvas.clientWidth, H = el.canvas.clientHeight;
  if (!W || !H) return null;
  const g = get3DGizmoGeometry(s, W, H);
  if (Math.hypot(x - g.knobS.x, y - g.knobS.y) <= 26) {
    const p0 = g.aS;
    const p1 = project(vAdd(g.a, vMul(g.n, 0.5)), g.c);
    return { kind: 'move', sx: p1.x - p0.x, sy: p1.y - p0.y, forwardDot: vDot(g.n, g.c.forward), g };
  }
  if (Math.hypot(x - g.badgeS.x, y - g.badgeS.y) <= 21) return { kind: 'rotate', g };
  let md = 1e9;
  for (let i = 0; i < g.ringS.length; i++) {
    const A = g.ringS[i], B = g.ringS[(i + 1) % g.ringS.length];
    md = Math.min(md, distToSegment(x, y, A.x, A.y, B.x, B.y));
  }
  if (md <= 13) return { kind: 'rotate', g };
  return null;
}
function hitTest2D(s, x, y) {
  if (auto && auto.active) return null;
  if (getGizmoAlpha(s) < 0.72) return null;
  const W = el.canvas.clientWidth, H = el.canvas.clientHeight;
  if (!W || !H) return null;
  const g = get2DGizmo(s, W, H);
  if (Math.hypot(x - g.footS[0], y - g.footS[1]) <= 26) return { kind: 'move', g };
  if (Math.hypot(x - g.rotS[0], y - g.rotS[1]) <= 26) return { kind: 'rotate', g };
  return null;
}
function hitTest1D(s, x, y) {
  if (auto && auto.active) return null;
  if (getGizmoAlpha(s) < 0.72) return null;
  const W = el.canvas.clientWidth, H = el.canvas.clientHeight;
  const v = get1DView(W, H);
  const band = Math.abs(y - v.cy) <= v.barH / 2 + 62 && Math.abs(x - v.cx) <= v.scale * 1.38;
  return band ? { kind: 'move' } : null;
}
function toWorld2D(g, x, y) {
  return { x: (x - g.cx) / g.scale, y: (g.cy - y) / g.scale };
}

/* ============================================================
   Pointer interactions
   ============================================================ */
const pointers = new Map();
let drag = null;
let pinch = null;

function eventPos(e) {
  const r = el.canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}
function pointerDistance() {
  const a = Array.from(pointers.values());
  if (a.length < 2) return 0;
  return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
}
function updateCursor(x, y) {
  let cur = 'default';
  if (drag) cur = 'grabbing';
  else if (mode === '3d') {
    cur = 'grab';
    if (hitTest3D(state(), x, y)) cur = 'pointer';
  } else if (mode === '2d') {
    if (hitTest2D(state(), x, y)) cur = 'pointer';
  } else {
    if (hitTest1D(state(), x, y)) cur = 'pointer';
  }
  el.canvas.style.cursor = cur;
}
function update1DPlaneFromX(s, x, v) {
  const wx = clamp((x - v.cx) / v.scale, -1.28, 1.28);
  s.plane = { x: wx };
  refreshPreview(s);
  syncUI();
}

el.canvas.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  e.preventDefault();
  try { el.canvas.setPointerCapture(e.pointerId); } catch (_) {}
  const p = eventPos(e);
  pointers.set(e.pointerId, { x: p.x, y: p.y });

  if (mode === '3d' && pointers.size === 2) {
    drag = null;
    pinch = { d0: cam.dist, dist: pointerDistance() };
    return;
  }
  if (pointers.size > 1) return;

  const s = state();
  if (mode === '3d') {
    const hit = hitTest3D(s, p.x, p.y);
    if (hit) {
      beginAdjust(s);
      if (hit.kind === 'move') {
        drag = {
          kind: 'move3d', pointerId: e.pointerId, startX: p.x, startY: p.y, startD: s.plane.d, n: s.plane.n.slice(),
          sx: hit.sx, sy: hit.sy, fallback: Math.hypot(hit.sx, hit.sy) < 16, forwardDot: hit.forwardDot,
        };
      } else {
        const a = vMul(s.plane.n, s.plane.d);
        drag = {
          kind: 'rotate3d', pointerId: e.pointerId, startX: p.x, startY: p.y,
          startN: s.plane.n.slice(), anchor: a, right: hit.g.c.right.slice(), up: hit.g.c.up.slice(),
        };
      }
      syncUI();
    } else {
      drag = { kind: 'orbit3d', pointerId: e.pointerId, lastX: p.x, lastY: p.y };
    }
  } else if (mode === '2d') {
    const hit = hitTest2D(s, p.x, p.y);
    if (hit) {
      beginAdjust(s);
      const w = toWorld2D(hit.g, p.x, p.y);
      if (hit.kind === 'move') {
        drag = { kind: 'move2d', pointerId: e.pointerId, startP: w, startLine: { theta: s.plane.theta, d: s.plane.d }, g: hit.g };
      } else {
        drag = { kind: 'rotate2d', pointerId: e.pointerId, startTheta: s.plane.theta, startD: s.plane.d, phi0: Math.atan2(w.y, w.x), g: hit.g };
      }
      syncUI();
    }
  } else {
    if (hitTest1D(s, p.x, p.y)) {
      beginAdjust(s);
      const v = get1DView(el.canvas.clientWidth, el.canvas.clientHeight);
      drag = { kind: 'move1d', pointerId: e.pointerId };
      update1DPlaneFromX(s, p.x, v);
    }
  }
  updateCursor(p.x, p.y);
}, { passive: false });

el.canvas.addEventListener('pointermove', e => {
  const p = eventPos(e);
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: p.x, y: p.y });
  if (pinch && pointers.size >= 2 && mode === '3d') {
    const d = pointerDistance();
    if (d > 1) cam.dist = clamp(pinch.d0 * pinch.dist / d, 5.0, 10.6);
    e.preventDefault();
    return;
  }
  if (!drag || drag.pointerId !== e.pointerId) { updateCursor(p.x, p.y); return; }
  const s = state();
  if (drag.kind === 'orbit3d') {
    const dx = p.x - drag.lastX, dy = p.y - drag.lastY;
    drag.lastX = p.x; drag.lastY = p.y;
    cam.az -= dx * 0.0072;
    cam.el = clamp(cam.el - dy * 0.0064, 0.1, 1.28);
  } else if (drag.kind === 'move3d') {
    const dx = p.x - drag.startX, dy = p.y - drag.startY;
    let nd;
    if (drag.fallback) {
      // plane is almost face-on to the viewer: use vertical drag as depth movement
      nd = drag.startD + (drag.forwardDot < 0 ? 1 : -1) * (-dy) * 0.012;
    } else {
      const den = drag.sx * drag.sx + drag.sy * drag.sy;
      nd = drag.startD + (dx * drag.sx + dy * drag.sy) / Math.max(1, den) * 0.5;
    }
    nd = clamp(nd, -1.4, 1.4);
    s.plane = { n: drag.n.slice(), d: nd };
    refreshPreview(s);
    syncUI();
  } else if (drag.kind === 'rotate3d') {
    const dx = p.x - drag.startX, dy = p.y - drag.startY;
    let nn = rotateAround(drag.startN, drag.up, dx * 0.0076);
    nn = vNorm(rotateAround(nn, drag.right, -dy * 0.0076));
    const nd = vDot(nn, drag.anchor);
    s.plane = { n: nn, d: nd };
    refreshPreview(s);
    syncUI();
  } else if (drag.kind === 'move2d') {
    const w = toWorld2D(drag.g, p.x, p.y);
    const dwx = w.x - drag.startP.x, dwy = w.y - drag.startP.y;
    const nd = clamp(drag.startLine.d + dwx * drag.g.nx + dwy * drag.g.ny, -ROT2D, ROT2D);
    s.plane = { theta: drag.startLine.theta, d: nd };
    refreshPreview(s);
    syncUI();
  } else if (drag.kind === 'rotate2d') {
    const w = toWorld2D(drag.g, p.x, p.y);
    let dphi = Math.atan2(w.y, w.x) - drag.phi0;
    dphi = Math.atan2(Math.sin(dphi), Math.cos(dphi));
    s.plane = { theta: drag.startTheta + dphi, d: drag.startD };
    refreshPreview(s);
    syncUI();
  } else if (drag.kind === 'move1d') {
    const v = get1DView(el.canvas.clientWidth, el.canvas.clientHeight);
    update1DPlaneFromX(s, p.x, v);
  }
  e.preventDefault();
}, { passive: false });

function endPointer(e) {
  const p = eventPos(e);
  pointers.delete(e.pointerId);
  if (pinch) {
    if (pointers.size < 2) pinch = null;
    drag = null;
  } else if (drag && drag.pointerId === e.pointerId) {
    drag = null;
  }
  updateCursor(p.x, p.y);
}
el.canvas.addEventListener('pointerup', endPointer);
el.canvas.addEventListener('pointercancel', endPointer);
el.canvas.addEventListener('pointerleave', e => { if (!drag && !pinch) el.canvas.style.cursor = 'default'; });
el.canvas.addEventListener('wheel', e => {
  if (mode !== '3d') return;
  e.preventDefault();
  cam.dist = clamp(cam.dist * Math.exp(e.deltaY * 0.001), 5.0, 10.6);
}, { passive: false });
el.canvas.addEventListener('contextmenu', e => e.preventDefault());

/* ============================================================
   Button wiring
   ============================================================ */
el.tabs.forEach(t => t.addEventListener('click', () => setMode(t.dataset.dim)));
el.cutBtn.addEventListener('click', onCutClick);
el.autoBtn.addEventListener('click', onAutoClick);
el.undoBtn.addEventListener('click', doUndo);
el.resetBtn.addEventListener('click', doReset);
el.hintBtn.addEventListener('click', () => {
  if (auto && auto.active) return;
  const s = state();
  if (s.history.length >= MAX_CUTS) return;
  hintOpen = !hintOpen;
  syncUI();
});
el.explodeBtn.addEventListener('click', () => {
  if (auto && auto.active) return;
  const s = state();
  if (s.history.length === 0) return;
  s.pendingCut = false; s.autoCloseAt = 0;
  s.gapTarget = s.gapTarget > 0.5 ? 0 : 1;
  syncUI();
});
el.resetViewBtn.addEventListener('click', () => { cam.az = DEFAULT_CAM.az; cam.el = DEFAULT_CAM.el; cam.dist = DEFAULT_CAM.dist; });
el.revealCard.addEventListener('click', e => {
  if (e.target && e.target.id === 'retryBtn') {
    if (auto && auto.active) return;
    resetDim(mode);
    syncUI();
  }
});

/* ============================================================
   Animation loop
   ============================================================ */
let lastTime = 0;
function frame(now) {
  if (!lastTime) lastTime = now;
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;
  const s = state();
  if (s.flash) {
    s.flash.t -= dt / 0.55;
    if (s.flash.t <= 0) s.flash = null;
  }
  if (auto && auto.active) {
    tickAuto(dt);
  } else {
    updateManual(dt, now);
  }
  drawStage(s);
  requestAnimationFrame(frame);
}
function drawStage(s) {
  const W = el.canvas.clientWidth, H = el.canvas.clientHeight;
  if (!W || !H) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  setupCanvas(el.canvas, ctx, W, H, dpr);
  if (s.dim === '3d') drawStage3D(ctx, W, H, s);
  else if (s.dim === '2d') drawStage2D(ctx, W, H, s);
  else drawStage1D(ctx, W, H, s);
}

/* ============================================================
   Init
   ============================================================ */
states['1d'] = createState('1d');
states['2d'] = createState('2d');
states['3d'] = createState('3d');
mode = '3d';
syncUI();
updateReveal(false);
requestAnimationFrame(frame);

// Small debug / test hook, harmless for classroom use.
window.__cakeLab = {
  getMode: () => mode,
  getStates: () => states,
  startAuto: d => startAuto(d || mode),
  setMode,
  tickAuto,
  tickManual: (dt, now) => updateManual(dt, now == null ? performance.now() : now),
  getAuto: () => auto,
  handles: () => {
    const s = state(), W = el.canvas.clientWidth, H = el.canvas.clientHeight;
    if (mode === '3d') { const g = get3DGizmoGeometry(s, W, H); return { move: g.knobS, rotate: g.badgeS, anchor: g.aS }; }
    if (mode === '2d') { const g = get2DGizmo(s, W, H); return { move: { x: g.footS[0], y: g.footS[1] }, rotate: { x: g.rotS[0], y: g.rotS[1] } }; }
    const v = get1DView(W, H); return { move: { x: v.cx + s.plane.x * v.scale, y: v.cy - v.barH / 2 - 48 } };
  },
};

})();
