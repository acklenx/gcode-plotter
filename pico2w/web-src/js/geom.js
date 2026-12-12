// Geometry on polylines ([[x, y], ...]) in millimetres.

// Where home is, in mm from the bottom-left corner of the drawing area.
export const homeXY = st => [st.homeDirX >= 0 ? st.areaW : 0, st.homeDirY >= 0 ? st.areaH : 0];

export function bbox(polys) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of polys) for (const [x, y] of p) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return {x0, y0, x1, y1, w: x1 - x0, h: y1 - y0};
}

export function length(p) {
  let d = 0;
  for (let i = 1; i < p.length; i++) d += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
  return d;
}

// Ramer-Douglas-Peucker: drop points within tol of a straight run.
export function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = pts[a][0], ay = pts[a][1], dx = pts[b][0] - ax, dy = pts[b][1] - ay, d2 = dx * dx + dy * dy;
    let worst = 0, wi = -1;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][0] - ax, py = pts[i][1] - ay;
      let d;
      if (d2 === 0) d = Math.hypot(px, py);
      else { const t = Math.max(0, Math.min(1, (px * dx + py * dy) / d2)); d = Math.hypot(px - t * dx, py - t * dy); }
      if (d > worst) { worst = d; wi = i; }
    }
    if (worst > tol) { keep[wi] = 1; stack.push([a, wi], [wi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

// Join strokes whose ends meet (within tol), so the pen is not lifted needlessly.
export function joinStrokes(polys, tol) {
  if (tol <= 0 || polys.length < 2) return polys;
  const left = polys.map(p => p.slice());
  const out = [];
  const t2 = tol * tol;
  const d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
  while (left.length) {
    let cur = left.pop(), grew = true;
    while (grew) {
      grew = false;
      for (let i = 0; i < left.length; i++) {
        const q = left[i], a = cur[0], b = cur[cur.length - 1];
        if (d2(b, q[0]) <= t2) cur = cur.concat(q.slice(1));
        else if (d2(b, q[q.length - 1]) <= t2) cur = cur.concat(q.slice(0, -1).reverse());
        else if (d2(a, q[q.length - 1]) <= t2) cur = q.concat(cur.slice(1));
        else if (d2(a, q[0]) <= t2) cur = q.slice(1).reverse().concat(cur);
        else continue;
        left.splice(i, 1);
        grew = true;
        break;
      }
    }
    out.push(cur);
  }
  return out.reverse();
}

// Nearest-neighbour ordering from `start`, drawing each stroke from whichever end is closer.
// Closed strokes may start at any vertex. Returns {polys, end}.
export function orderStrokes(polys, start = [0, 0], optimise = true) {
  if (!optimise) return {polys, end: polys.length ? polys[polys.length - 1].at(-1) : start};
  const left = polys.slice(), out = [];
  let cx = start[0], cy = start[1];
  // a coarse grid keeps big drawings fast
  while (left.length) {
    let best = 0, rev = false, bd = Infinity;
    for (let i = 0; i < left.length; i++) {
      const p = left[i], a = p[0], b = p[p.length - 1];
      const da = (a[0] - cx) ** 2 + (a[1] - cy) ** 2;
      if (da < bd) { bd = da; best = i; rev = false; }
      const db = (b[0] - cx) ** 2 + (b[1] - cy) ** 2;
      if (db < bd) { bd = db; best = i; rev = true; }
      if (bd === 0) break;
    }
    let p = left[best];
    left[best] = left[left.length - 1];
    left.pop();
    if (rev) p = p.slice().reverse();
    out.push(p);
    cx = p[p.length - 1][0];
    cy = p[p.length - 1][1];
  }
  return {polys: out, end: [cx, cy]};
}

export const isClosed = (p, tol = 0.05) => p.length > 2 && Math.hypot(p[0][0] - p.at(-1)[0], p[0][1] - p.at(-1)[1]) <= tol;

// Fill a group of closed outlines with parallel lines `spacing` apart at `angleDeg`.
// rule "evenodd" (the default) treats nested rings as holes; "nonzero" follows ring direction,
// as fonts do, so overlapping rings fill as one. Lines come back zig-zag ordered.
// link: join neighbouring rows into one continuous back-and-forth stroke where they sit
// next to each other (for solid fills: far fewer pen lifts).
export function hatch(rings, spacing, angleDeg, {rule = "evenodd", link = false} = {}) {
  const a = angleDeg * Math.PI / 180, ca = Math.cos(-a), sa = Math.sin(-a);
  const rot = rings.map(r => r.map(([x, y]) => [x * ca - y * sa, x * sa + y * ca]));
  let y0 = Infinity, y1 = -Infinity;
  for (const r of rot) for (const p of r) { if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  if (!isFinite(y0) || spacing <= 0) return [];
  const cb = Math.cos(a), sb = Math.sin(a), back = ([x, y]) => [x * cb - y * sb, x * sb + y * cb];
  const out = [], maxJoin = spacing * 3;
  let open = [], flip = false, rowNo = 0;
  for (let y = y0 + spacing / 2; y < y1; y += spacing, rowNo++) {
    const xs = [];
    for (const r of rot) {
      for (let i = 0, n = r.length; i < n; i++) {
        const p = r[i], q = r[(i + 1) % n];
        if (p[1] <= y && q[1] > y) xs.push([p[0] + (y - p[1]) / (q[1] - p[1]) * (q[0] - p[0]), 1]);
        else if (q[1] <= y && p[1] > y) xs.push([p[0] + (y - p[1]) / (q[1] - p[1]) * (q[0] - p[0]), -1]);
      }
    }
    xs.sort((m, n) => m[0] - n[0]);
    const spans = [];
    if (rule === "nonzero") {
      let w = 0, start = 0;
      for (const [x, d] of xs) { const was = w; w += d; if (!was && w) start = x; else if (was && !w) spans.push([start, x]); }
    } else for (let i = 0; i + 1 < xs.length; i += 2) spans.push([xs[i][0], xs[i + 1][0]]);
    const row = spans.filter(s => s[1] - s[0] >= 0.05);
    if (!link) {
      const segs = row.map(([x0, x1]) => [back([x0, y]), back([x1, y])]);
      if (flip) { segs.reverse(); segs.forEach(s => s.reverse()); }
      flip = !flip;
      out.push(...segs);
      continue;
    }
    const next = [];
    for (const [x0, x1] of row) {
      // carry on a stroke from the row before if it ends close by, turning round at its end
      const c = open.find(o => !o.used && o.row === rowNo - 1 && Math.min(x1, o.x1) > Math.max(x0, o.x0) && Math.abs((o.right ? x1 : x0) - o.end) <= maxJoin);
      if (c) {
        c.used = true;
        c.pts.push(c.right ? [x1, y] : [x0, y], c.right ? [x0, y] : [x1, y]);
        next.push({pts: c.pts, row: rowNo, x0, x1, right: !c.right, end: c.right ? x0 : x1});
      } else {
        const o = {pts: [[x0, y], [x1, y]], row: rowNo, x0, x1, right: true, end: x1};
        out.push(o.pts);
        next.push(o);
      }
    }
    open = next;
  }
  return link ? out.map(p => p.map(back)) : out;
}

// Time for one straight move of d mm: start speed v0, acceleration a, top speed v.
export function moveTime(d, v, v0, a) {
  if (d <= 0) return 0;
  if (v <= v0) return d / v;
  const ramp = (v * v - v0 * v0) / (2 * a);
  if (d >= 2 * ramp) return 2 * (v - v0) / a + (d - 2 * ramp) / v;
  const peak = Math.sqrt(v0 * v0 + a * d);
  return 2 * (peak - v0) / a;
}
