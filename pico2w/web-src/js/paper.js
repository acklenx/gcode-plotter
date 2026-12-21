// The live paper view: drawing area, grid, the planned strokes in their pen
// colours, progress, and the pen itself.
export class Paper {
  constructor(canvas, wrap) {
    this.cv = canvas;
    this.wrap = wrap;
    this.ctx = canvas.getContext("2d");
    this.area = {w: 80, h: 80};
    this.plan = null;
    this.pen = null;            // {x, y, down}
    this.progress = null;       // drawn distance in mm, or null
    this.showTravel = false;
    this.onTap = null;
    this.tapMode = false;
    this.ghost = null;          // {x0,y0,x1,y1} bounding box hint
    this.sketch = null;         // {down(x,y), move(x,y), up()}: set while the paper is being drawn on by hand
    this.live = null;           // {color, pts}: the stroke being drawn right now
    this.sketchOwner = null;    // () => id of the sketch layer being drawn: its handles stay out of the pen's way
    this.picker = null;         // {down(x,y,tol,grab) -> bool, move(x,y), up()}: selects, moves and resizes layers
    this.pick = false;          // the picker is listening (Draw and Upload screens)
    this.selMore = [];          // boxes of the other selected layers
    this.selBox = null;         // {x0,y0,x1,y1,move,resize}: box round the selected layer
    this.dragT = null;          // {id,s,ax,ay,dx,dy}: the selected layer as it is being dragged
    this.ref = null;            // {img, x, y, w, h, alpha, show}: a picture to trace over (refimg.js)
    this.refAdjust = false;     // dragging moves and resizes the picture instead of drawing
    this.onRefChange = null;    // called after the picture was moved or resized
    this.snap = false;          // snap to grid: taps, drawn points and dragged layers land on the grid
    this.grid = 10;             // the grid's size in mm (also the lines drawn)
    this.dirty = true;
    new ResizeObserver(() => this.resize()).observe(wrap);
    const at = e => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left - this.ox) / this.k, (this.oy - (e.clientY - r.top)) / this.k]; };
    const snapP = p => { if (!this.snap) return p; const g = this.grid; return [Math.round(p[0] / g) * g, Math.round(p[1] / g) * g]; };
    // a dragged layer moves in whole grid steps from where it was picked up, keeping its own offset from the grid
    let downRaw = null, downSnap = null;
    const dragP = p => { if (!this.snap || !downRaw) return p; const s = snapP(p); return [downRaw[0] + s[0] - downSnap[0], downRaw[1] + s[1] - downSnap[1]]; };
    const inside = ([x, y]) => x >= 0 && y >= 0 && x <= this.area.w && y <= this.area.h;
    const clampTo = ([x, y]) => [Math.min(this.area.w, Math.max(0, x)), Math.min(this.area.h, Math.max(0, y))];
    let drawing = false, picking = false;
    const grabPx = e => (e.pointerType === "touch" ? 22 : 11);
    // a corner handle of the selected layer wins over everything else, so a layer can always be resized
    const onHandle = (p, e) => { const b = this.selBox, g = grabPx(e) / this.k; return !!(b && b.resize && [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].some(c => Math.hypot(p[0] - c[0], p[1] - c[1]) <= g)); };
    // adjusting the picture to trace over: drag it to move it, drag its bottom-right corner to resize it (proportions kept)
    let refDrag = null;
    canvas.addEventListener("pointerdown", e => {
      if (this.refAdjust && this.ref && this.ref.show) {
        const p = at(e), r = this.ref, g = grabPx(e) / this.k;
        const mode = Math.hypot(p[0] - (r.x + r.w), p[1] - r.y) <= g ? "size" : (p[0] >= r.x && p[0] <= r.x + r.w && p[1] >= r.y && p[1] <= r.y + r.h ? "move" : null);
        if (!mode) return;
        e.preventDefault();
        canvas.setPointerCapture(e.pointerId);
        refDrag = {mode, p0: p, r0: {...r}};
        return;
      }
    }, true);
    canvas.addEventListener("pointermove", e => {
      if (!refDrag) return;
      e.stopImmediatePropagation();
      const p = at(e), r = this.ref, {r0, p0} = refDrag, dx = p[0] - p0[0], dy = p[1] - p0[1];
      if (refDrag.mode === "move") { const s = snapP([r0.x + dx, r0.y + dy]); r.x = s[0]; r.y = s[1]; }
      else { const top = r0.y + r0.h; r.w = Math.max(5, r0.w + dx); r.h = r.w * r0.h / r0.w; r.y = top - r.h; }
      this.dirty = true;
    }, true);
    const refStop = e => { if (!refDrag) return; e.stopImmediatePropagation(); refDrag = null; if (this.onRefChange) this.onRefChange(); };
    canvas.addEventListener("pointerup", refStop, true);
    canvas.addEventListener("pointercancel", refStop, true);
    canvas.addEventListener("pointerdown", e => {
      if (refDrag) return;      // the picture took this press
      const p = at(e);
      if (this.pick && this.picker && !this.tapMode && (!this.sketch || (!this.ownSketch() && onHandle(p, e)))) {
        if (this.picker.down(p[0], p[1], (e.pointerType === "touch" ? 14 : 7) / this.k, grabPx(e) / this.k, e.ctrlKey || e.metaKey || e.shiftKey)) {
          downRaw = p; downSnap = snapP(p);
          e.preventDefault();
          canvas.setPointerCapture(e.pointerId);
          picking = true;
        }
        return;
      }
      if (this.sketch) {
        if (!inside(p)) return;
        e.preventDefault();
        canvas.setPointerCapture(e.pointerId);
        drawing = true;
        const s = clampTo(snapP(p));
        this.sketch.down(s[0], s[1]);
        return;
      }
      if (!this.tapMode || !this.onTap) return;
      if (inside(p)) { e.preventDefault(); const s = clampTo(snapP(p)); this.onTap(s[0], s[1]); }
    });
    let lastSnap = null;
    canvas.addEventListener("pointermove", e => {
      if (picking && this.picker) { const p = dragP(at(e)); this.picker.move(p[0], p[1]); return; }
      if (drawing && this.sketch) {
        const p = clampTo(snapP(at(e)));
        if (this.snap && lastSnap && lastSnap[0] === p[0] && lastSnap[1] === p[1]) return;      // still on the same grid point
        lastSnap = p;
        this.sketch.move(p[0], p[1]);
      }
    });
    const stop = () => {
      lastSnap = null; downRaw = downSnap = null;
      if (picking) { picking = false; if (this.picker) this.picker.up(); return; }
      if (!drawing) return;
      drawing = false;
      if (this.sketch) this.sketch.up();
    };
    canvas.addEventListener("pointerup", stop);
    canvas.addEventListener("pointercancel", stop);
    this.resize();
    const tick = () => { if (this.dirty) { this.dirty = false; this.draw(); } requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  }
  invalidate() { this.dirty = true; }
  // true while the selected layer is the sketch that is being drawn right now
  ownSketch() { return !!(this.sketch && this.selBox && this.sketchOwner && this.selBox.id === this.sketchOwner()); }
  set(props) { Object.assign(this, props); this.dirty = true; }
  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const w = this.wrap.clientWidth, hgt = this.wrap.clientHeight;
    if (!w || !hgt) return;
    this.cv.width = Math.round(w * dpr);
    this.cv.height = Math.round(hgt * dpr);
    this.dpr = dpr;
    this.w = w;
    this.h = hgt;
    this.dirty = true;
  }
  colors() {
    const cs = getComputedStyle(document.documentElement);
    const v = n => cs.getPropertyValue(n).trim();
    return {paper: v("--paper"), edge: v("--paper-edge"), mut: v("--mut"), acc: v("--acc"), ok: v("--ok"), warn: v("--warn"), faint: v("--faint")};
  }
  draw() {
    const c = this.ctx, {w, h, dpr, area} = this;
    if (!w) return;
    const col = this.colors();
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    const padL = 30, padB = 22, padT = 12, padR = 12;
    const k = Math.min((w - padL - padR) / area.w, (h - padT - padB) / area.h);
    const ox = padL + (w - padL - padR - area.w * k) / 2, oy = h - padB - (h - padT - padB - area.h * k) / 2;
    this.k = k; this.ox = ox; this.oy = oy;
    const X = x => ox + x * k, Y = y => oy - y * k;

    // sheet
    c.save();
    c.shadowColor = "#0009"; c.shadowBlur = 18; c.shadowOffsetY = 6;
    c.fillStyle = col.paper;
    c.fillRect(X(0), Y(area.h), area.w * k, area.h * k);
    c.restore();
    // grid
    // the chosen grid size. With snap on, every line is drawn: the lines shown are exactly the points that drawing snaps to.
    // With snap off, while the lines would be closer than 7 px, every 2nd, 5th, 10th... line only. Every 5th is darker.
    let minor = this.grid || 10;
    if (!this.snap) for (const m of [2, 2.5, 2, 2, 2.5, 2, 2]) { if (minor * k >= 7) break; minor *= m; }
    this.gridShown = minor;
    const near = (v, step) => Math.abs(v / step - Math.round(v / step)) < 1e-6;
    const dense = minor * k < 5;
    const lineCol = v => near(v, minor * 5) ? (this.snap ? "#1b2a4a55" : "#1b2a4a2e") : this.snap ? (dense ? "#1b2a4a26" : "#1b2a4a38") : "#1b2a4a14";
    c.lineWidth = 1;
    // snapped lines are not rounded to whole pixels, so a dense grid stays evenly spaced and true to where points land
    const px = v => this.snap ? v : Math.round(v) + .5;
    for (let i = 0, gx = 0; gx <= area.w + 0.01; gx = ++i * minor) {
      c.strokeStyle = lineCol(gx);
      c.beginPath(); c.moveTo(px(X(gx)), Y(0)); c.lineTo(px(X(gx)), Y(area.h)); c.stroke();
    }
    for (let i = 0, gy = 0; gy <= area.h + 0.01; gy = ++i * minor) {
      c.strokeStyle = lineCol(gy);
      c.beginPath(); c.moveTo(X(0), px(Y(gy))); c.lineTo(X(area.w), px(Y(gy))); c.stroke();
    }
    c.strokeStyle = col.edge; c.lineWidth = 1.5;
    c.strokeRect(X(0), Y(area.h), area.w * k, area.h * k);
    // rulers
    c.fillStyle = col.mut; c.font = "11px ui-monospace,Menlo,Consolas,monospace"; c.textBaseline = "top"; c.textAlign = "center";
    const lab = k * 10 >= 28 ? 10 : (k * 20 >= 28 ? 20 : (k * 50 >= 28 ? 50 : 100));
    for (let gx = 0; gx <= area.w + 0.01; gx += lab) c.fillText(String(gx), X(gx), Y(0) + 5);
    c.textAlign = "right"; c.textBaseline = "middle";
    for (let gy = lab; gy <= area.h + 0.01; gy += lab) c.fillText(String(gy), X(0) - 6, Y(gy));

    c.save();
    c.beginPath(); c.rect(X(0) - 1, Y(area.h) - 1, area.w * k + 2, area.h * k + 2); c.clip();
    // the picture to trace over (refimg.js): faded, under everything, never plotted; with its box and corner while adjusting
    const r = this.ref;
    if (r && r.show && r.img) {
      c.save(); c.globalAlpha = r.alpha; c.drawImage(r.img, X(r.x), Y(r.y + r.h), r.w * k, r.h * k); c.restore();
      if (this.refAdjust) {
        c.setLineDash([5, 4]); c.strokeStyle = col.acc; c.lineWidth = 1.5;
        c.strokeRect(X(r.x), Y(r.y + r.h), r.w * k, r.h * k); c.setLineDash([]);
        c.fillStyle = col.acc; c.fillRect(X(r.x + r.w) - 6, Y(r.y) - 6, 12, 12);
      }
    }
    if (this.ghost) {
      const g = this.ghost;
      c.setLineDash([6, 5]); c.strokeStyle = col.acc; c.lineWidth = 1.5;
      c.strokeRect(X(g.x0), Y(g.y1), (g.x1 - g.x0) * k, (g.y1 - g.y0) * k);
      c.setLineDash([]);
    }
    const plan = this.plan;
    if (this.live && this.live.pts.length > 1) {
      c.strokeStyle = this.live.color; c.lineWidth = Math.max(1.2, 0.45 * k); c.lineJoin = c.lineCap = "round";
      c.beginPath();
      this.live.pts.forEach((p, i) => (i ? c.lineTo(X(p[0]), Y(p[1])) : c.moveTo(X(p[0]), Y(p[1]))));
      c.stroke();
    }
    if (plan) {
      if (this.showTravel && plan.travel.length) {
        c.strokeStyle = "#5b6b8a"; c.lineWidth = 1; c.setLineDash([4, 4]);
        c.beginPath();
        for (const t of plan.travel) { c.moveTo(X(t[0]), Y(t[1])); c.lineTo(X(t[2]), Y(t[3])); }
        c.stroke(); c.setLineDash([]);
      }
      c.lineJoin = "round"; c.lineCap = "round";
      c.lineWidth = Math.max(1.3, Math.min(3, 0.45 * k));
      const prog = this.progress;
      const strokeSet = (from, to, alpha) => {
        // batch consecutive strokes of one colour into a single path
        let cur = null;
        c.globalAlpha = alpha;
        for (let i = from; i < to; i++) {
          const s = plan.strokes[i];
          if (s.color !== cur) { if (cur !== null) c.stroke(); c.beginPath(); c.strokeStyle = cur = s.color; }
          const p = s.pts;
          c.moveTo(X(p[0][0]), Y(p[0][1]));
          for (let j = 1; j < p.length; j++) c.lineTo(X(p[j][0]), Y(p[j][1]));
        }
        if (cur !== null) c.stroke();
        c.globalAlpha = 1;
      };
      if (prog === null) {
        strokeSet(0, plan.strokes.length, 1);
      } else {
        // strokes fully done, one partly done, the rest faint
        let i = 0;
        while (i < plan.strokes.length && plan.strokes[i].start + plan.strokes[i].len <= prog) i++;
        strokeSet(i, plan.strokes.length, 0.22);
        strokeSet(0, i, 1);
        if (i < plan.strokes.length && prog > plan.strokes[i].start) {
          const s = plan.strokes[i], p = s.pts;
          let left = prog - s.start;
          c.beginPath(); c.strokeStyle = s.color; c.moveTo(X(p[0][0]), Y(p[0][1]));
          for (let j = 1; j < p.length && left > 0; j++) {
            const d = Math.hypot(p[j][0] - p[j - 1][0], p[j][1] - p[j - 1][1]);
            if (d <= left) c.lineTo(X(p[j][0]), Y(p[j][1]));
            else { const t = left / d; c.lineTo(X(p[j - 1][0] + (p[j][0] - p[j - 1][0]) * t), Y(p[j - 1][1] + (p[j][1] - p[j - 1][1]) * t)); this.head = [p[j - 1][0] + (p[j][0] - p[j - 1][0]) * t, p[j - 1][1] + (p[j][1] - p[j - 1][1]) * t]; }
            left -= d;
          }
          c.stroke();
        }
      }
    }
    // the selected layer while it is being dragged or resized
    const dt = this.dragT;
    if (dt && plan) {
      c.strokeStyle = col.acc; c.lineWidth = 1.2; c.globalAlpha = 0.9;
      c.beginPath();
      const tx = x => dt.ax + (x - dt.ax) * dt.s + dt.dx, ty = y => dt.ay + (y - dt.ay) * dt.s + dt.dy;
      for (const s of plan.strokes) {
        if (dt.ids ? !dt.ids.includes(s.item) : s.item !== dt.id) continue;
        const p = s.pts, step = Math.max(1, Math.floor(p.length / 400));
        c.moveTo(X(tx(p[0][0])), Y(ty(p[0][1])));
        for (let j = step; j < p.length; j += step) c.lineTo(X(tx(p[j][0])), Y(ty(p[j][1])));
        c.lineTo(X(tx(p[p.length - 1][0])), Y(ty(p[p.length - 1][1])));
      }
      c.stroke();
      c.globalAlpha = 1;
    }
    c.restore();

    // box and corner handles round the selected layer
    // the other layers of a selection of several
    c.setLineDash([3, 4]); c.strokeStyle = col.acc; c.lineWidth = 1.2;
    for (const m of this.selMore || []) c.strokeRect(X(m.x0) - 4, Y(m.y1) - 4, (m.x1 - m.x0) * k + 8, (m.y1 - m.y0) * k + 8);
    c.setLineDash([]);
    const sb = this.selBox;
    if (sb) {
      const x0 = X(sb.x0) - 4, y0 = Y(sb.y1) - 4, bw = (sb.x1 - sb.x0) * k + 8, bh = (sb.y1 - sb.y0) * k + 8;
      c.setLineDash([5, 4]); c.strokeStyle = col.acc; c.lineWidth = 1.5;
      c.strokeRect(x0, y0, bw, bh);
      c.setLineDash([]);
      if (sb.resize && !this.ownSketch()) {
        c.fillStyle = col.paper; c.lineWidth = 2;
        for (const [hx, hy] of [[X(sb.x0), Y(sb.y0)], [X(sb.x1), Y(sb.y0)], [X(sb.x1), Y(sb.y1)], [X(sb.x0), Y(sb.y1)]]) {
          c.beginPath(); c.rect(hx - 5, hy - 5, 10, 10); c.fill(); c.stroke();
        }
      }
    }

    // home marker
    c.fillStyle = col.ok;
    const hm = this.home || [0, 0], hx = X(hm[0]), hy = Y(hm[1]), dx = hm[0] > 0 ? -12 : 12, dy = hm[1] > 0 ? 12 : -12;
    c.beginPath(); c.moveTo(hx, hy); c.lineTo(hx + dx, hy); c.lineTo(hx, hy + dy); c.closePath(); c.fill();
    // pen
    const pen = this.simPen || this.pen;
    if (pen) {
      const px = X(pen.x), py = Y(pen.y);
      c.lineWidth = 2;
      if (pen.down) {
        c.fillStyle = col.warn; c.beginPath(); c.arc(px, py, 6, 0, 7); c.fill();
        c.strokeStyle = "#fff"; c.beginPath(); c.arc(px, py, 6, 0, 7); c.stroke();
        c.strokeStyle = col.warn; c.globalAlpha = .45; c.beginPath(); c.arc(px, py, 12, 0, 7); c.stroke(); c.globalAlpha = 1;
      } else {
        c.strokeStyle = col.acc;
        c.beginPath(); c.arc(px, py, 8, 0, 7); c.stroke();
        c.beginPath(); c.moveTo(px - 13, py); c.lineTo(px - 4, py); c.moveTo(px + 4, py); c.lineTo(px + 13, py);
        c.moveTo(px, py - 13); c.lineTo(px, py - 4); c.moveTo(px, py + 4); c.lineTo(px, py + 13); c.stroke();
      }
    }
  }
}

// Draw a plan (or raw polylines) into a small canvas: thumbnails and tool icons.
export function thumbnail(canvas, strokes, size = 256, pad = 0.08) {
  canvas.width = canvas.height = size;
  const c = canvas.getContext("2d");
  c.fillStyle = "#f6f2e6";
  c.fillRect(0, 0, size, size);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of strokes) for (const p of s.pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  if (!isFinite(x0)) return;
  const k = size * (1 - 2 * pad) / Math.max(x1 - x0, y1 - y0, 1e-6);
  const ox = (size - (x1 - x0) * k) / 2, oy = (size - (y1 - y0) * k) / 2;
  c.lineWidth = Math.max(1, size / 180); c.lineJoin = c.lineCap = "round";
  let cur = null;
  for (const s of strokes) {
    if (s.color !== cur) { if (cur !== null) c.stroke(); c.beginPath(); c.strokeStyle = cur = s.color; }
    c.moveTo(ox + (s.pts[0][0] - x0) * k, size - oy - (s.pts[0][1] - y0) * k);
    for (let i = 1; i < s.pts.length; i++) c.lineTo(ox + (s.pts[i][0] - x0) * k, size - oy - (s.pts[i][1] - y0) * k);
  }
  if (cur !== null) c.stroke();
}
