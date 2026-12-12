// Follow along: the line of G-code that is running, the lines around it, a
// scrubber like the one under a video, and each line explained piece by piece.
// While nothing is running the same view steps through the loaded drawing.
import {$, h, on, prefs, clamp, icon} from "./util.js";
import {S} from "./app.js";
import {explain, newState, makeTimeline} from "./gexplain.js";
import {gline} from "./gview.js";

// How many lines to list: seven normally; as many as fit once the view has been resized or moved to the side.
let ROWS = 7, BEFORE = 2;
function fitRows() {
  const fol = $("follow"), list = $("followList"), app = document.querySelector(".app");
  const tall = matchMedia("(min-width:980px)").matches && (fol.classList.contains("sized") || app.dataset.g === "right") && !$("followBody").hidden;
  const n = tall ? clamp(Math.floor((list.clientHeight - 12) / 24), 5, 80) : 7;
  if (n === ROWS) return false;
  ROWS = n;
  BEFORE = Math.max(2, Math.floor(n / 3));
  return true;
}
let tl = null, src = "", cur = 0, live = true, shown = "", open = false;
let jobLines = prefs.get("jobLines", null);        // {name, lines}: what this device last sent to draw
let solo = null;                                   // {line, state, label}: a single command outside any drawing
let scrubbed = false, playTimer = null, lastNow = "", lastTotal = -1;

const isPause = l => /^M(0|1|600)\b/i.test(l || "");

function stop() {
  if (playTimer) clearInterval(playTimer);
  playTimer = null;
  $("followPlay").replaceChildren(icon("play"));
  $("followPlay").setAttribute("aria-label", "Play through the lines");
}

function setLines(lines, name) {
  if (tl && tl.lines === lines) { src = name; return; }
  tl = lines ? makeTimeline(lines, S.settings) : null;
  src = name;
  shown = "";
}

// Which line the plotter is on. "done" counts finished lines; the line being
// carried out right now is reported too, which settles any doubt.
// For the live animation: the lines of the job that is running and the one the plotter is on.
export function liveLine(st) {
  if (!tl || !st || !st.job || !st.job.active || tl.lines.length !== st.job.total) return null;
  return {lines: tl.lines, i: liveIndex(st)};
}
function liveIndex(st) {
  const j = st.job, lines = tl.lines;
  if (st.state === "paused" && isPause(lines[j.done - 1])) return j.done - 1;
  // a pause is counted as soon as it is read, a few lines before the plotter reaches it
  const i = clamp(j.done - (st.state === "pausing" ? 1 : 0), 0, lines.length - 1);
  if (st.nowJob && st.now && lines[i] !== st.now) {
    for (let d = 1; d <= 8; d++) {
      if (lines[i - d] === st.now) return i - d;
      if (lines[i + d] === st.now) return i + d;
    }
  }
  return i;
}

function stateLine(st) {
  return `Before this line: pen ${st.pen ? "down" : "up"} at X ${+st.x.toFixed(2)}, Y ${+st.y.toFixed(2)} · ${st.abs ? "absolute" : "relative"} positions · ${st.inch ? "inches" : "millimetres"}`
    + (st.feed ? ` · drawing at ${+(Math.min(st.maxSpeed, st.feed / 60) * st.override / 100).toFixed(2)} mm/s` : "");
}

function why(e, st) {
  return [
    ...e.parts.map(p => h("div", {class: "whyrow"}, h("span", {class: "tok k-" + p.kind, text: p.text}), h("div", {}, h("b", {text: p.name}), h("p", {text: p.detail})))),
    st ? h("p", {class: "whystate", text: stateLine(st)}) : null,
  ];
}

function render() {
  const st = S.status, job = !!(S.online && st && st.job.active), box = $("follow");
  // 1. what are we looking at?
  if (job) {
    if (jobLines && jobLines.lines.length === st.job.total) setLines(jobLines.lines, "job");
    else if (S.plan && S.plan.jobLines === st.job.total) setLines(S.plan.lines, "job");
    else setLines(null, "");
    solo = tl ? null : (st.now ? {line: st.now, state: null, label: "Running"} : solo);
    if (lastTotal !== st.job.total) { live = true; stop(); }
    lastTotal = st.job.total;
  } else {
    if (lastTotal >= 0) { lastTotal = -1; live = true; scrubbed = false; cur = 0; shown = ""; if (tl) S.paper.set({simPen: null}); }
    if (S.plan && S.plan.lines.length) setLines(S.plan.lines, "plan"); else setLines(null, "");
    // a command sent by hand: show it while it runs, and keep it as "last command" when there is no drawing
    const now = S.online && st ? st.now : "";
    if (now && now !== lastNow) solo = {line: now, state: Object.assign(newState(S.settings), {x: st.x, y: st.y, pen: !!st.pen, abs: !st.rel}), label: "Running"};
    else if (!now && solo) solo = tl ? null : Object.assign(solo, {label: "Last command"});
    lastNow = now;
  }
  const single = solo && (!tl || !job) ? solo : null;
  box.classList.toggle("idle", !tl && !single);
  box.classList.toggle("single", !!single || !tl);
  $("followLive").hidden = !(job && tl && !live);
  $("followPlay").hidden = job || !tl || !!single;

  // 2. one command on its own
  if (single || !tl) {
    stop();
    const key = single ? "solo:" + single.label + ":" + single.line : "none";
    if (key === shown) return;
    shown = key;
    $("followState").textContent = single ? single.label : "Idle";
    $("followCount").textContent = job && st ? `Line ${Math.min(st.job.done + 1, st.job.total)} of ${st.job.total}` : "";
    if (!single) {
      $("followLine").replaceChildren(h("span", {class: "followempty", text: "Nothing is running."}));
      $("followSum").textContent = "Load a drawing, or send a command, and every line is explained here as it runs.";
      $("followList").replaceChildren();
      $("followWhy").replaceChildren();
      return;
    }
    const e = explain(single.line, single.state || undefined);
    $("followLine").replaceChildren(gline(single.line, null, e));
    $("followSum").textContent = e.summary;
    $("followList").replaceChildren();
    $("followWhy").replaceChildren(...why(e, single.state));
    return;
  }

  // 3. a drawing: running, or being stepped through
  const lines = tl.lines, n = lines.length;
  if (job && live) cur = liveIndex(st);
  cur = clamp(cur, 0, n - 1);
  const state = job ? (st.state === "paused" ? "Paused" : live ? "Running" : "Looking back") : (playTimer ? "Playing" : "Preview");
  const key = [src, n, cur, state].join(":");
  if (key === shown) return;
  shown = key;
  $("followState").textContent = state;
  $("followCount").textContent = `Line ${cur + 1} of ${n}`;
  const scrub = $("followScrub");
  scrub.max = n;
  scrub.value = cur + 1;
  scrub.style.setProperty("--f", (n > 1 ? cur / (n - 1) * 100 : 100).toFixed(2) + "%");
  scrub.setAttribute("aria-valuetext", `Line ${cur + 1} of ${n}: ${lines[cur]}`);
  const before = tl.stateAt(cur), e = explain(lines[cur], before);
  $("followLine").replaceChildren(gline(lines[cur], null, e));
  $("followSum").textContent = e.summary;
  $("followPrev").disabled = cur <= 0;
  $("followNext").disabled = cur >= n - 1;
  if (open) {
    const rows = [];
    let stx = tl.stateAt(Math.max(0, cur - BEFORE));
    for (let i = cur - BEFORE; i < cur - BEFORE + ROWS; i++) {
      if (i < 0 || i >= n) { rows.push(h("li", {class: "pad", "aria-hidden": "true"}, " ")); continue; }
      const ex = i === cur ? e : explain(lines[i], stx);
      stx = ex.next;
      rows.push(h("li", {class: i < cur ? "done" : i === cur ? "cur" : "", "aria-current": i === cur ? "step" : null, "data-i": i},
        h("span", {class: "ln", text: String(i + 1)}), gline(lines[i], null, ex)));
    }
    $("followList").replaceChildren(...rows);
    $("followWhy").replaceChildren(...why(e, before));
    $("followWhy").scrollTop = 0;
  }
  // stepping through a drawing that is not running: show the paper as it would be after this line
  if (!job && scrubbed && S.plan && S.plan.lineDist) {
    const a = e.next;
    S.paper.set({progress: S.plan.lineDist[Math.min(cur + 1, S.plan.lineDist.length - 1)], simPen: {x: a.x, y: a.y, down: a.pen}});
  }
}

function go(i) {
  if (!tl) return;
  const job = !!(S.status && S.status.job.active);
  cur = clamp(i, 0, tl.lines.length - 1);
  if (job) live = false; else scrubbed = true;
  render();
}

// Bring the paper and the lines into view together. On a phone that means scrolling the
// paper to the top of the screen, with the lines straight after it.
function reveal() {
  setOpen(true);
  if (!matchMedia("(max-width:979px)").matches) return;
  requestAnimationFrame(() => {
    // the paper is pinned under the header on most screens, so aim by the lines: put them straight after the paper
    const stage = document.querySelector(".stage"), top = document.querySelector(".top"), fol = $("follow");
    if (!stage || !stage.offsetParent || !fol.offsetParent) return;
    const y = fol.getBoundingClientRect().top + window.scrollY - (top ? top.getBoundingClientRect().height : 0) - stage.getBoundingClientRect().height - 10;
    window.scrollTo({top: Math.max(0, y), behavior: "smooth"});
  });
}
function setOpen(v) {
  open = v;
  $("follow").classList.toggle("open", v);
  $("followBody").hidden = !v;
  $("followToggle").setAttribute("aria-expanded", v ? "true" : "false");
  $("followToggle").setAttribute("aria-label", v ? "Hide the line-by-line view" : "Show the line-by-line view");
  $("follow").classList.toggle("open", v);
  shown = "";
  render();
  if (S.paper) requestAnimationFrame(() => S.paper.resize());
}

export function initFollow() {
  $("followToggle").onclick = () => setOpen(!open);
  $("followPrev").onclick = () => { stop(); go(cur - 1); };
  $("followNext").onclick = () => { stop(); go(cur + 1); };
  $("followLive").onclick = () => { live = true; shown = ""; render(); };
  $("followScrub").addEventListener("input", e => { stop(); go(+e.target.value - 1); });
  $("followPlay").onclick = () => {
    if (playTimer) { stop(); shown = ""; return render(); }
    if (!tl) return;
    reveal();
    if (cur >= tl.lines.length - 1) cur = 0;
    scrubbed = true;
    $("followPlay").replaceChildren(icon("pause"));
    $("followPlay").setAttribute("aria-label", "Pause the play-through");
    const per = clamp(Math.round(tl.lines.length / 240), 1, 50);     // long drawings skip ahead so a play-through stays under half a minute
    playTimer = setInterval(() => {
      if (tl) cur = Math.min(tl.lines.length - 1, cur + per);
      if (!tl || cur >= tl.lines.length - 1) { stop(); shown = ""; }
      render();
    }, 110);
    render();
  };
  $("followList").addEventListener("click", e => {
    if (window.getSelection && String(window.getSelection())) return;
    const li = e.target.closest("li[data-i]");
    if (li) { stop(); go(+li.dataset.i); }
  });
  $("followList").addEventListener("wheel", e => { e.preventDefault(); stop(); go(cur + Math.sign(e.deltaY)); }, {passive: false});
  // the list grows and shrinks with its window
  new ResizeObserver(() => { if (fitRows()) { shown = ""; render(); } }).observe($("followList"));
  on("dock", () => requestAnimationFrame(() => { if (fitRows()) { shown = ""; render(); } }));
  on("status", render);
  on("doc-changed", () => { stop(); cur = 0; scrubbed = false; live = true; shown = ""; render(); });
  on("settings", () => { if (tl) { const l = tl.lines; tl = null; setLines(l, src); render(); } });
  on("follow-play", () => { if (!playTimer) $("followPlay").click(); });
  on("job-started", d => {
    reveal();
    jobLines = d;
    live = true;
    if (d.lines.join("\n").length < 600000) prefs.set("jobLines", d); else prefs.set("jobLines", null);
  });
  setOpen(false);          // starts folded away; previewing or drawing opens it
}
