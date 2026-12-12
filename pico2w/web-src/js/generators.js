// Pattern generators. Each returns shapes in millimetre-like units with y up;
// the Draw screen scales them to the paper.
const TAU = Math.PI * 2;
export const PALETTE = ["#1f2d3d", "#c62828", "#1f5fb4", "#2e8b57", "#e06a10", "#7b3fa0", "#b8861b", "#d6336c"];

export function rng(seed) {
  let a = (seed >>> 0) || 1;
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
// smooth 2D value noise in 0..1
function noise2(seed) {
  const r = rng(seed), perm = new Uint8Array(512), vals = new Float32Array(256);
  for (let i = 0; i < 256; i++) { perm[i] = i; vals[i] = r(); }
  for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
  for (let i = 0; i < 256; i++) perm[i + 256] = perm[i];
  const f = t => t * t * (3 - 2 * t);
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, X = xi & 255, Y = yi & 255;
    const a = vals[perm[perm[X] + Y]], b = vals[perm[perm[X + 1] + Y]], c = vals[perm[perm[X] + Y + 1]], d = vals[perm[perm[X + 1] + Y + 1]];
    const u = f(xf), v = f(yf);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}
const line = (color, pts, closed = false) => ({stroke: color, fill: null, subs: [{pts, closed}]});
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
function circle(cx, cy, r, n = 0) {
  n = n || Math.max(12, Math.ceil(r * 4));
  const p = [];
  for (let i = 0; i <= n; i++) p.push([cx + r * Math.cos(TAU * i / n), cy + r * Math.sin(TAU * i / n)]);
  return p;
}
const num = (key, label, min, max, def, step = 1) => ({key, label, min, max, def, step});
const COLORS = {key: "colors", label: "Colours", min: 1, max: 4, def: 1, step: 1};
const SEED = {key: "seed", label: "Variation", min: 1, max: 999, def: 7, step: 1};

export const GENERATORS = [
  {id: "spiro", name: "Spirograph", params: [num("R", "Outer ring", 20, 120, 96), num("r", "Wheel", 5, 90, 36), num("d", "Pen offset", 5, 90, 50), COLORS],
    make(p) {
      const out = [];
      for (let c = 0; c < p.colors; c++) {
        const R = p.R, r = Math.max(1, Math.round(p.r - c * 3)), d = p.d * (1 - c * 0.18), turns = r / gcd(R, r);
        const n = Math.min(6000, Math.ceil(turns * 140)), pts = [];
        for (let i = 0; i <= n; i++) {
          const t = TAU * turns * i / n;
          pts.push([(R - r) * Math.cos(t) + d * Math.cos((R - r) / r * t), (R - r) * Math.sin(t) - d * Math.sin((R - r) / r * t)]);
        }
        out.push(line(PALETTE[c + 1], pts, true));
      }
      return out;
    }},
  {id: "rose", name: "Rose", params: [num("n", "Petal number", 1, 12, 5), num("d", "Divider", 1, 9, 3), num("rings", "Rings", 1, 5, 2), COLORS],
    make(p) {
      const out = [];
      for (let k = 0; k < p.rings; k++) {
        const pts = [], turns = p.d * (((p.n + p.d) % 2) ? 2 : 1), n = Math.ceil(turns * 220), R = 50 * (1 - k * 0.17);
        for (let i = 0; i <= n; i++) { const t = Math.PI * turns * i / n, r = R * Math.cos(p.n / p.d * t); pts.push([r * Math.cos(t), r * Math.sin(t)]); }
        out.push(line(PALETTE[(k % p.colors) + 1], pts, true));
      }
      return out;
    }},
  {id: "lissajous", name: "Lissajous", params: [num("a", "Across", 1, 12, 3), num("b", "Up", 1, 12, 4), num("phase", "Twist", 0, 180, 45, 5), num("turns", "Loops", 1, 8, 1), num("decay", "Fade", 0, 30, 0), COLORS],
    make(p) {
      const out = [];
      for (let c = 0; c < p.colors; c++) {
        const pts = [], n = 900 * p.turns, ph = (p.phase + c * 12) * Math.PI / 180;
        for (let i = 0; i <= n; i++) {
          const t = TAU * p.turns * i / n, k = Math.exp(-p.decay / 100 * t / TAU);
          pts.push([50 * k * Math.sin(p.a * t + ph), 50 * k * Math.sin(p.b * t)]);
        }
        out.push(line(PALETTE[c + 1], pts));
      }
      return out;
    }},
  {id: "spiral", name: "Spiral", params: [num("turns", "Turns", 2, 40, 14), num("wobble", "Wobble", 0, 10, 3), num("waves", "Waves", 0, 30, 9), COLORS],
    make(p) {
      const out = [];
      for (let c = 0; c < p.colors; c++) {
        const pts = [], n = p.turns * 160;
        for (let i = 0; i <= n; i++) {
          const t = TAU * p.turns * i / n + c * TAU / p.colors, r = 50 * i / n + p.wobble * (i / n) * Math.sin(p.waves * t);
          pts.push([r * Math.cos(t), r * Math.sin(t)]);
        }
        out.push(line(PALETTE[c + 1], pts));
      }
      return out;
    }},
  {id: "star", name: "Star tunnel", params: [num("points", "Points", 3, 12, 5), num("inner", "Sharpness %", 20, 100, 45, 5), num("rings", "Rings", 1, 30, 14), num("twist", "Twist", 0, 30, 6), COLORS],
    make(p) {
      const out = [];
      for (let k = 0; k < p.rings; k++) {
        const R = 50 * (1 - k / (p.rings + 0.5)), rot = k * p.twist * Math.PI / 180 + Math.PI / 2, pts = [];
        for (let i = 0; i <= p.points * 2; i++) {
          const r = i % 2 ? R * p.inner / 100 : R, a = rot + Math.PI * i / p.points;
          pts.push([r * Math.cos(a), r * Math.sin(a)]);
        }
        out.push(line(PALETTE[(k % p.colors) + 1], pts, true));
      }
      return out;
    }},
  {id: "maze", name: "Maze", params: [num("n", "Size", 4, 28, 12), SEED],
    make(p) {
      const n = p.n, r = rng(p.seed), seen = new Uint8Array(n * n), right = new Uint8Array(n * n).fill(1), top = new Uint8Array(n * n).fill(1);
      const stack = [0];
      seen[0] = 1;
      while (stack.length) {
        const c = stack[stack.length - 1], x = c % n, y = (c / n) | 0, opts = [];
        if (x > 0 && !seen[c - 1]) opts.push(c - 1);
        if (x < n - 1 && !seen[c + 1]) opts.push(c + 1);
        if (y > 0 && !seen[c - n]) opts.push(c - n);
        if (y < n - 1 && !seen[c + n]) opts.push(c + n);
        if (!opts.length) { stack.pop(); continue; }
        const d = opts[Math.floor(r() * opts.length)];
        if (d === c + 1) right[c] = 0; else if (d === c - 1) right[d] = 0; else if (d === c + n) top[c] = 0; else top[d] = 0;
        seen[d] = 1;
        stack.push(d);
      }
      const s = 100 / n, out = [];
      // walls as long runs, to keep pen lifts down
      for (let y = 0; y < n; y++) { let start = -1; for (let x = 0; x <= n; x++) { const w = x < n && top[y * n + x] && y < n - 1; if (w && start < 0) start = x; if (!w && start >= 0) { out.push(line(PALETTE[0], [[start * s, (y + 1) * s], [x * s, (y + 1) * s]])); start = -1; } } }
      for (let x = 0; x < n; x++) { let start = -1; for (let y = 0; y <= n; y++) { const w = y < n && right[y * n + x] && x < n - 1; if (w && start < 0) start = y; if (!w && start >= 0) { out.push(line(PALETTE[0], [[(x + 1) * s, start * s], [(x + 1) * s, y * s]])); start = -1; } } }
      // outer wall, open at the bottom-left (way in) and top-right (way out)
      out.push(line(PALETTE[0], [[s, 0], [100, 0], [100, 100 - s]]), line(PALETTE[0], [[100 - s, 100], [0, 100], [0, s]]));
      return out;
    }},
  {id: "flow", name: "Flow field", params: [num("lines", "Lines", 20, 400, 160, 10), num("len", "Length", 10, 200, 70, 5), num("scale", "Swirl size", 5, 60, 22), SEED, COLORS],
    make(p) {
      const nz = noise2(p.seed), r = rng(p.seed + 99), out = [];
      for (let i = 0; i < p.lines; i++) {
        let x = r() * 100, y = r() * 100;
        const pts = [[x, y]];
        for (let s = 0; s < p.len; s++) {
          const a = nz(x / p.scale, y / p.scale) * TAU * 2;
          x += Math.cos(a) * 0.9; y += Math.sin(a) * 0.9;
          if (x < 0 || y < 0 || x > 100 || y > 100) break;
          pts.push([x, y]);
        }
        if (pts.length > 4) out.push(line(PALETTE[(i % p.colors) + 1], pts));
      }
      return out;
    }},
  {id: "truchet", name: "Truchet tiles", params: [num("n", "Tiles", 3, 24, 10), SEED, COLORS],
    make(p) {
      const r = rng(p.seed), s = 100 / p.n, out = [];
      const arc = (cx, cy, a0) => { const pts = []; for (let i = 0; i <= 10; i++) { const a = a0 + Math.PI / 2 * i / 10; pts.push([cx + s / 2 * Math.cos(a), cy + s / 2 * Math.sin(a)]); } return pts; };
      for (let y = 0; y < p.n; y++) for (let x = 0; x < p.n; x++) {
        const c = PALETTE[(Math.floor(r() * p.colors)) + 1], X = x * s, Y = y * s;
        if (r() < 0.5) out.push(line(c, arc(X, Y, 0)), line(c, arc(X + s, Y + s, Math.PI)));
        else out.push(line(c, arc(X + s, Y, Math.PI / 2)), line(c, arc(X, Y + s, -Math.PI / 2)));
      }
      return out;
    }},
  {id: "hilbert", name: "Hilbert curve", params: [num("order", "Detail", 1, 6, 4)],
    make(p) {
      const n = 1 << p.order, pts = [];
      for (let d = 0; d < n * n; d++) {
        let x = 0, y = 0, t = d;
        for (let s = 1; s < n; s *= 2) {
          const rx = 1 & (t / 2), ry = 1 & (t ^ rx);
          if (!ry) { if (rx) { x = s - 1 - x; y = s - 1 - y; } [x, y] = [y, x]; }
          x += s * rx; y += s * ry; t = Math.floor(t / 4);
        }
        pts.push([x * 100 / (n - 1 || 1), y * 100 / (n - 1 || 1)]);
      }
      return [line(PALETTE[2], pts)];
    }},
  {id: "koch", name: "Snowflake", params: [num("depth", "Detail", 0, 5, 3), num("rings", "Rings", 1, 4, 1), COLORS],
    make(p) {
      const out = [];
      for (let k = 0; k < p.rings; k++) {
        const R = 50 * (1 - k * 0.24);
        let pts = [0, 1, 2, 3].map(i => [R * Math.cos(Math.PI / 2 - TAU * i / 3), R * Math.sin(Math.PI / 2 - TAU * i / 3)]);
        for (let d = 0; d < p.depth; d++) {
          const nx = [pts[0]];
          for (let i = 1; i < pts.length; i++) {
            const [ax, ay] = pts[i - 1], [bx, by] = pts[i], dx = (bx - ax) / 3, dy = (by - ay) / 3;
            nx.push([ax + dx, ay + dy], [ax + dx * 1.5 - dy * Math.sqrt(3) / 2, ay + dy * 1.5 + dx * Math.sqrt(3) / 2], [ax + 2 * dx, ay + 2 * dy], [bx, by]);
          }
          pts = nx;
        }
        out.push(line(PALETTE[(k % p.colors) + 2], pts, true));
      }
      return out;
    }},
  {id: "tree", name: "Tree", params: [num("depth", "Branching", 3, 11, 8), num("angle", "Spread", 8, 50, 24), num("shrink", "Shrink %", 55, 85, 72), SEED, COLORS],
    make(p) {
      const r = rng(p.seed), out = [];
      const grow = (x, y, a, len, d) => {
        const x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len;
        out.push(line(d <= 2 && p.colors > 1 ? PALETTE[3] : (p.colors > 2 && d <= 4 ? PALETTE[4] : PALETTE[0]), [[x, y], [x2, y2]]));
        if (d <= 1) return;
        const sp = p.angle * Math.PI / 180;
        grow(x2, y2, a + sp * (0.7 + r() * 0.6), len * p.shrink / 100 * (0.85 + r() * 0.3), d - 1);
        grow(x2, y2, a - sp * (0.7 + r() * 0.6), len * p.shrink / 100 * (0.85 + r() * 0.3), d - 1);
      };
      grow(50, 0, Math.PI / 2, 26, p.depth);
      return out;
    }},
  {id: "sunflower", name: "Sunflower", params: [num("n", "Seeds", 30, 500, 220, 10), num("size", "Seed size", 0, 3, 1.2, 0.1), COLORS],
    make(p) {
      const out = [], ga = Math.PI * (3 - Math.sqrt(5));
      for (let i = 1; i <= p.n; i++) {
        const r = 50 * Math.sqrt(i / p.n), a = i * ga, s = p.size * (0.5 + i / p.n);
        const c = PALETTE[(Math.floor(i / p.n * p.colors * 0.999) % p.colors) + 4];
        out.push(s < 0.25 ? line(c, [[r * Math.cos(a), r * Math.sin(a)], [r * Math.cos(a) + 0.4, r * Math.sin(a)]]) : line(c, circle(r * Math.cos(a), r * Math.sin(a), s, 10), true));
      }
      return out;
    }},
  {id: "waves", name: "Ridgelines", params: [num("lines", "Lines", 8, 70, 34), num("height", "Peak height", 2, 40, 16), num("rough", "Roughness", 4, 40, 14), SEED],
    make(p) {
      const nz = noise2(p.seed), out = [], horizon = new Float32Array(201).fill(-Infinity);
      // front to back, hiding what falls behind nearer ridges
      for (let j = 0; j < p.lines; j++) {
        const base = j * 100 / p.lines;
        let cur = null;
        for (let i = 0; i <= 200; i++) {
          const x = i / 2, env = Math.exp(-(((x - 50) / 22) ** 2));
          const y = base + env * p.height * (nz(x / p.rough, j * 0.35) * 1.4 + nz(x / 3, j) * 0.25);
          if (y > horizon[i]) { horizon[i] = y; (cur ||= []).push([x, y]); }
          else if (cur) { if (cur.length > 1) out.push(line(PALETTE[0], cur)); cur = null; }
        }
        if (cur && cur.length > 1) out.push(line(PALETTE[0], cur));
      }
      return out;
    }},
  {id: "moire", name: "Moiré", params: [num("rings", "Rings", 6, 50, 26), num("shift", "Offset", 2, 40, 14), COLORS],
    make(p) {
      const out = [], n = Math.max(2, p.colors + 1);
      for (let c = 0; c < n; c++) {
        const a = TAU * c / n, cx = p.shift * Math.cos(a), cy = p.shift * Math.sin(a);
        for (let k = 1; k <= p.rings; k++) out.push(line(PALETTE[(c % 4) + 1], circle(cx, cy, 45 * k / p.rings, 90), true));
      }
      return out;
    }},
];

// Test patterns drawn at their true size (not scaled to the paper).
export const CALIBRATIONS = [
  {id: "square50", name: "50 mm square", note: "Measure the square with a ruler: both sides should be 50 mm. Enter what you measure in Settings, Calibration.",
    make() { return {shapes: [line(PALETTE[0], [[0, 0], [50, 0], [50, 50], [0, 50], [0, 0]]), line(PALETTE[0], [[0, 0], [50, 50]]), line(PALETTE[0], [[0, 50], [50, 0]]), line(PALETTE[0], circle(25, 25, 20, 120), true)]}; }},
  {id: "ruler", name: "Rulers", note: "Two rulers with a tick every 5 mm, along X and Y.",
    make(st) {
      const out = [], w = Math.floor((st.areaW - 10) / 10) * 10, hh = Math.floor((st.areaH - 10) / 10) * 10;
      out.push(line(PALETTE[0], [[0, 0], [w, 0]]), line(PALETTE[0], [[0, 0], [0, hh]]));
      for (let x = 0; x <= w; x += 5) out.push(line(PALETTE[0], [[x, 0], [x, x % 10 ? 2 : 4]]));
      for (let y = 5; y <= hh; y += 5) out.push(line(PALETTE[0], [[0, y], [y % 10 ? 2 : 4, y]]));
      return {shapes: out};
    }},
  {id: "pressure", name: "Pen pressure", note: "Five lines, each drawn with a different pen-down angle around your current one. Pick the one that looks best and save that angle.",
    make(st) {
      const shapes = [], hints = {};
      [-8, -4, 0, 4, 8].forEach((d, i) => {
        const c = PALETTE[i + 1], y = i * 8;
        shapes.push(line(c, [[0, y], [40, y]]), line(c, [[44, y - 2], [48, y + 2], [52, y - 2], [56, y + 2]]));
        hints[c] = {name: `Angle ${Math.round(st.penDown + d)}`, angle: Math.max(0, Math.min(180, st.penDown + d)), pause: false};
      });
      return {shapes, hints};
    }},
  {id: "speed", name: "Speed test", note: "The same zig-zag at four speeds. If the fast ones look jagged or lose position, lower the top speed or acceleration.",
    make(st) {
      const shapes = [], hints = {};
      [0.25, 0.5, 0.75, 1].forEach((f, i) => {
        const c = PALETTE[i + 1], y = i * 14, pts = [];
        for (let k = 0; k <= 12; k++) pts.push([k * 5, y + (k % 2) * 9]);
        shapes.push(line(c, pts));
        hints[c] = {name: `${(st.maxSpeed * f).toFixed(1)} mm/s`, speed: st.maxSpeed * f, pause: false};
      });
      return {shapes, hints};
    }},
  {id: "circles", name: "Circles", note: "Nested circles and a cross. Ovals mean the two axes need different steps per mm; gaps where a circle closes mean slack in the gears.",
    make() {
      const out = [];
      for (const r of [5, 10, 15, 20, 25]) out.push(line(PALETTE[0], circle(25, 25, r, 100), true));
      out.push(line(PALETTE[0], [[0, 25], [50, 25]]), line(PALETTE[0], [[25, 0], [25, 50]]));
      return {shapes: out};
    }},
];
