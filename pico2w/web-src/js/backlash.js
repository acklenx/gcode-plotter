// Backlash calibration: a drawn test, read by a person, in two or three rounds.
//
// Backlash is the slack in a drive: when an axis turns round, the motor turns a little before the pen follows. The firmware can take it up
// (settings backlashX and backlashY, in mm) once it knows how much there is. This finds out.
//
// The test is a vernier. For each axis it draws PAIRS of short lines, end to end. The first line of a pair is drawn after the pen arrived from
// one side; the second after it arrived from the other side, and is asked for a little short of the first, by an amount that grows from pair
// to pair. Where the slack equals that amount the two lines make one straight line. The person says which pair that is.
//   round 1: compensation off, 0 to 1.0 mm in steps of 0.1
//   round 2 and 3: compensation on, -0.2 to +0.2 mm round what is set, in steps of 0.04
import {$, h, toast, dialog} from "./util.js";
import {api} from "./api.js";
import {S, jobActive, loadSettings} from "./app.js";
import {freshIdle} from "./speedcal.js";

export const BL = {pairs: 11, pitch: 3, tick: 3.5, gap: 0.6, over: 3, row: 11, mark: 1.6, left: 6, bottom: 6, rounds: 3, coarse: 0.1, fine: 0.04};      // row: from one round to the next. It must be more than 2 * tick + gap + mark
// how far short of the first line the second line of pair i is asked for, in mm
export const blOffset = (round, i) => round === 1 ? i * BL.coarse : (i - (BL.pairs - 1) / 2) * BL.fine;
// the drawing area the test needs, in mm
export const blNeeds = () => [BL.left + (BL.pairs - 1) * BL.pitch + 6 + BL.rounds * BL.row, BL.bottom + (BL.pairs - 1) * BL.pitch + 6];
const f = v => +v.toFixed(3);

// The G-code of one round. Round n is drawn beside round n - 1, so three rounds fit on one sheet.
export function backlashLines(st, round) {
  const p = (round - 1) % BL.rounds, F = Math.round(Math.min(st.drawSpeed, 6) * 60), out = ["M5", "G90", "G21"];
  const mark = i => i === 0 ? BL.mark : i === (BL.pairs - 1) / 2 ? BL.mark / 2 : 0;      // pair 0 has the longest first line, the middle pair a medium one
  // X: the pairs lie side by side along X, each pair's two lines one above the other
  const y0 = BL.bottom + p * BL.row, x00 = BL.left + 3;
  for (let i = 0; i < BL.pairs; i++) {
    const x = x00 + i * BL.pitch, c = blOffset(round, i);
    out.push(`G0 X${f(x - BL.over)} Y${f(y0 - mark(i))}`, `G0 X${f(x)}`, "M3", `G1 Y${f(y0 + BL.tick)} F${F}`, "M5",        // arriving from the low side
      `G0 X${f(x + BL.over)} Y${f(y0 + BL.tick + BL.gap)}`, `G0 X${f(x - c)}`, "M3", `G1 Y${f(y0 + 2 * BL.tick + BL.gap)} F${F}`, "M5");   // and from the high side
  }
  // Y: the pairs lie one above the other along Y, each pair's two lines side by side
  const x0 = BL.left + (BL.pairs - 1) * BL.pitch + 9 + p * BL.row, y00 = BL.bottom + 3;
  for (let i = 0; i < BL.pairs; i++) {
    const y = y00 + i * BL.pitch, c = blOffset(round, i);
    out.push(`G0 X${f(x0 - mark(i))} Y${f(y - BL.over)}`, `G0 Y${f(y)}`, "M3", `G1 X${f(x0 + BL.tick)} F${F}`, "M5",
      `G0 X${f(x0 + BL.tick + BL.gap)} Y${f(y + BL.over)}`, `G0 Y${f(y - c)}`, "M3", `G1 X${f(x0 + 2 * BL.tick + BL.gap)} F${F}`, "M5");
  }
  return out;
}

// What the slack is, from the pair that was chosen: what was set during the round plus that pair's offset.
export const backlashFrom = (round, was, i) => Math.max(0, Math.min(3, +((round === 1 ? 0 : was) + blOffset(round, i)).toFixed(2)));

// A picture of one row of the test, with the pairs numbered, for the reading dialog. `at` is the pair drawn as lined up.
function picture(at) {
  const n = BL.pairs, w = 22, parts = [];
  for (let i = 0; i < n; i++) {
    const x = 14 + i * w, off = (i - at) * 1.6, long = i === 0 ? 14 : i === (n - 1) / 2 ? 7 : 0;
    parts.push(`<line x1="${x}" y1="${46 + long}" x2="${x}" y2="26"/><line x1="${x - off}" y1="23" x2="${x - off}" y2="4"/><text x="${x}" y="${72}" text-anchor="middle">${i}</text>`);
  }
  return `<svg viewBox="0 0 ${28 + (n - 1) * w} 78" role="img" aria-label="Eleven pairs of lines, numbered 0 to 10. In this example pair ${at} lines up."><g>${parts.join("")}</g></svg>`;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function drawRound(st, round) {
  S.uploading = true;
  try { await api.runJob("Backlash test " + round, backlashLines(st, round)); } finally { S.uploading = false; }
  for (let i = 0; i < 40 && !jobActive(); i++) await sleep(250);      // it has started when the plotter says so
  while (jobActive()) await sleep(400);
  for (let i = 0; i < 40 && !(S.status && S.status.state === "idle"); i++) await sleep(250);      // settings can only be saved once it is at rest
}
const pick = (id, label, round) => {
  const sel = h("select", {id, "aria-label": label});
  for (let i = 0; i < BL.pairs; i++) sel.append(h("option", {value: i, text: `${i}${i === 0 ? " (longest line)" : ""}`, selected: i === (round === 1 ? 0 : (BL.pairs - 1) / 2)}));
  return {sel, el: h("label", {class: "blpick"}, h("span", {text: label}), sel)};
};

// The whole routine. Leaves backlashX and backlashY saved in the plotter, or as they were if it is given up.
export async function backlashWizard() {
  let st = S.settings;
  if (!S.online || !S.status || S.status.state !== "idle" || jobActive()) return toast("Wait until the plotter is idle.", "err");
  const [nw, nh] = blNeeds();
  if (st.areaW < nw || st.areaH < nh) return toast(`The test needs a drawing area of at least ${Math.ceil(nw)} x ${Math.ceil(nh)} mm.`, "err");
  const before = {backlashX: st.backlashX || 0, backlashY: st.backlashY || 0};
  const ok = await dialog({title: "Measure backlash", body: [
    h("p", {text: "Backlash is the slack in a drive: when an axis turns round, the motor turns a little before the pen follows. This test measures it so the plotter can take it up."}),
    h("p", {text: `It draws rows of short line pairs, about ${Math.ceil(nw)} x ${Math.ceil(nh)} mm, in the bottom-left of the drawing area. After each round you say which pair lines up. Two or three rounds on the same sheet.`}),
    h("p", {text: "Before you start: fresh paper, a fine pen, and home set."})],
    buttons: [{label: "Cancel", value: false, kind: "ghost"}, {label: "Draw round 1", value: true, kind: "primary"}]});
  if (!ok) return;
  if (!(await freshIdle())) return toast("The plotter is still busy. Try again when it has stopped.", "err");
  const restore = async () => { try { S.settings = await api.saveSettings(before); } catch (e) { /* leave it */ } };
  try {
    let cur = {backlashX: 0, backlashY: 0};
    for (let round = 1; ; round++) {
      st = S.settings = await api.saveSettings(cur);      // round 1 is drawn with no compensation; later rounds with what has been found
      toast(`Drawing round ${round}. Stop is at the top right.`);
      await drawRound(st, round);
      const box = h("div", {class: "blpic"});
      box.innerHTML = picture(round === 1 ? 3 : (BL.pairs - 1) / 2);
      const sx = pick("blX", "Row lying across (X): the pair that lines up", round), sy = pick("blY", "Row standing up (Y): the pair that lines up", round);
      const got = await dialog({title: `Round ${round}: which pairs line up?`, body: [
        h("p", {text: "Each pair is two short lines, end to end. Find the pair whose two lines make one straight line. Count from the pair with the longest line, which is 0; the pair with the medium line is 5."}),
        box, h("p", {class: "note", text: round === 1 ? "The picture is an example in which pair 3 lines up." : "The picture shows pair 5 lined up, which is what a finished calibration looks like."}),
        sx.el, sy.el],
        buttons: [{label: "Give up", value: null, kind: "ghost"}, {label: "Use these", value: "use", kind: "primary"}]});
      if (!got) { await restore(); return toast("Backlash left as it was."); }
      const ix = +sx.sel.value, iy = +sy.sel.value;
      cur = {backlashX: backlashFrom(round, cur.backlashX, ix), backlashY: backlashFrom(round, cur.backlashY, iy)};
      st = S.settings = await api.saveSettings(cur);
      if (st.rejected) throw new Error("The plotter did not accept: " + st.rejected);
      const edge = round === 1 && (ix === BL.pairs - 1 || iy === BL.pairs - 1);
      const more = await dialog({title: "Backlash set", body: [
        h("p", {text: `X ${cur.backlashX.toFixed(2)} mm, Y ${cur.backlashY.toFixed(2)} mm. Saved.`}),
        edge ? h("p", {text: "You chose the last pair, so the slack may be more than this test can show (1 mm). That much is worth fixing in the mechanics: a loose gear or a rack that sits too far from its gear."}) : null,
        h("p", {text: round >= BL.rounds ? "That was the third round. To test again, put in fresh paper." : round === 1 ? "Round 2 tests again with this taken up, in finer steps. It is drawn beside round 1." : "A third round checks it: pair 5 should line up on both rows."})],
        buttons: [{label: "Finish", value: false, kind: round === 1 ? "ghost" : "primary"}, {label: round >= BL.rounds ? "Test again" : `Draw round ${round + 1}`, value: true, kind: round === 1 ? "primary" : "ghost"}]});
      if (!more) break;
    }
    await loadSettings();
    toast("Backlash saved.", "ok");
  } catch (e) {
    await restore();
    toast(e.message, "err");
  }
}
