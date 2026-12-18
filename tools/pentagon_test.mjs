const DISK_N = 96;
const disk = Array.from({ length: DISK_N }, (_, i) => {
  const a = (i / DISK_N) * Math.PI * 2;
  return [Math.cos(a), Math.sin(a)];
});
const EPS = 1e-9, MIN_A = 8e-4;
function area(poly) { let a = 0; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) / 2; }
function clean(poly) { const out = []; for (const p of poly) { const q = out[out.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-8) out.push(p); } if (out.length > 1) { const a = out[0], b = out[out.length - 1]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) <= 1e-8) out.pop(); } return out; }
function clip(poly, nx, ny, d, sign) { const out = []; const f = (p) => (nx * p[0] + ny * p[1] - d) * sign; for (let i = 0; i < poly.length; i++) { const A = poly[i], B = poly[(i + 1) % poly.length]; const fa = f(A), fb = f(B); const ia = fa >= -EPS, ib = fb >= -EPS; if (ia) out.push(A); if (ia !== ib) { const t = fa / (fa - fb); out.push([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t]); } } return clean(out); }
function evaluate(lines) {
  let cells = [disk]; const counts = [1];
  for (const line of lines) {
    const nx = Math.cos(line.theta), ny = Math.sin(line.theta); const next = []; let add = 0;
    for (const c of cells) { const neg = clip(c, nx, ny, line.d, -1), pos = clip(c, nx, ny, line.d, 1); if (area(neg) > MIN_A && area(pos) > MIN_A) { next.push(neg, pos); add++; } else next.push(c); }
    cells = next; counts.push(cells.length);
  }
  const areas = cells.map(area);
  return { counts, minArea: Math.min(...areas), areas };
}
function pentagon(Rv, rot) {
  const a = Rv * Math.cos(Math.PI / 5);
  return Array.from({ length: 5 }, (_, j) => {
    const phi = rot + j * Math.PI * 2 / 5;
    let theta = phi % Math.PI, d = a;
    if (theta < 0) theta += Math.PI;
    const c = Math.cos(phi), s = Math.sin(phi);
    // normalized line with theta in [0,pi): if original normal is negative x-axis flip sign
    const cosT = Math.cos(theta), sinT = Math.sin(theta);
    d = (c * cosT + s * sinT) > 0 ? a : -a;
    return { theta, d };
  });
}
let best = null;
for (let Rv = 0.12; Rv <= 0.38; Rv += 0.005) {
  for (let rot = 0; rot < Math.PI / 5; rot += 0.03) {
    const lines = pentagon(Rv, rot);
    const r = evaluate(lines);
    if (r.counts.join(',') !== '1,2,4,7,11,16') continue;
    if (!best || r.minArea > best.minArea) best = { Rv, rot, lines, ...r };
  }
}
console.log('best regular pentagon', best ? { Rv: best.Rv, rot: best.rot, minArea: best.minArea, areas: best.areas.sort((a, b) => a - b), lines: best.lines } : null);
