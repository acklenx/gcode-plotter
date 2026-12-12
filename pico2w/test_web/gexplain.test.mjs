// Checks of the G-code explainer (no browser needed):  node test_web/gexplain.test.mjs
import { explain, parse, newState, makeTimeline } from "../web-src/js/gexplain.js";
let fails = 0, count = 0;
const check = (ok, what) => { count++; if (!ok) { fails++; console.log("FAIL " + what); } };
const has = (s, ...bits) => bits.every(b => s.includes(b));

// parsing follows the firmware: notes out, line numbers off, codes normalised
let p = parse("N10 g01 x10.5 Y-2 f300 ; go");
check(p.n === "N10" && p.cmd === "G1" && p.words.length === 3 && p.words[0].v === 10.5 && p.words[1].v === -2 && p.notes[0] === "; go", "parse: line number, lower case, leading zero, note");
p = parse("(outline) G1 X20");
check(p.cmd === "G1" && p.notes[0] === "(outline)" && p.words[0].v === 20, "parse: bracket note");
check(parse("M117 Hello ; there").text === "Hello ; there", "parse: M117 keeps its text as typed");
check(parse("M0 Fit the red pen.").text === "Fit the red pen." && parse("M0 Fit the red pen.").words.length === 0, "parse: pause text is not read as words");
check(parse("").cmd === "" && parse("; only a note").cmd === "" && parse("hello").cmd === "bad" && parse("?").cmd === "?", "parse: empty, note-only, nonsense, status");

// a small program, explained with the state carried from line to line
const lines = ["M5", "G90", "G0 X10 Y10", "M3 S85", "G1 X30 F300", "G1 X30 Y30", "G2 X30 Y30 I10 J0", "G3 X10 Y30 R10", "G91", "G1 X-5 Y2.5", "M220 S50", "G1 X5", "G4 P400", "M0 Fit the red pen.", "G28", "G1 X200", "G20", "G1 X1"];
const tl = makeTimeline(lines, { penUp: 60, penDown: 80, maxSpeed: 8, drawSpeed: 8, areaW: 80, areaH: 80 });
const ex = i => tl.explain(i);
check(has(ex(2).summary, "X 10, Y 10", "14.14 mm", "pen is up"), "G0: where, how far, pen up");
check(has(ex(3).summary, "85°") && has(ex(3).parts[1].detail, "80°"), "M3 S: the angle, and the saved angle it replaces");
check(has(ex(4).summary, "Draw a straight line", "20 mm", "5 mm per second", "about 4 s", "Y is not given, so it stays at 10"), "G1: draws, distance, speed from F, time, missing axis");
check(has(ex(4).parts[1].detail, "at X 10 now", "20 mm to the right") && has(ex(4).parts[2].detail, "300 mm per minute is 5 mm per second"), "G1 words: X worked out from the pen position, F converted");
check(has(ex(5).parts[1].detail, "no movement on this axis") && has(ex(5).parts[2].detail, "20 mm up the paper"), "G1 words: an axis that does not move, and one that does");
check(has(ex(6).summary, "full clockwise circle", "radius 10 mm", "X 40, Y 30", "62.83 mm"), "G2 with I J: full circle, centre, length");
check(has(ex(7).summary, "an anticlockwise arc", "X 20, Y 30", "180°", "31.42 mm"), "G3 with R: centre found, half circle");
check(has(ex(9).parts[1].detail, "Relative mode", "5 mm to the left", "from X 10 to X 5") && has(ex(9).summary, "X 5, Y 32.5"), "G91: words are distances, end point worked out");
check(has(ex(11).summary, "2.5 mm per second", "50% speed override"), "M220 changes the speeds explained after it");
check(has(ex(12).summary, "0.4 s") && has(ex(13).summary, "Fit the red pen", "Continue"), "G4 and M0");
check(tl.stateAt(15).x === 0 && tl.stateAt(15).y === 0 && has(ex(15).summary, "outside the 80 × 80 mm drawing area"), "G28 zeroes the position; a move off the paper is pointed out");
check(has(ex(17).parts[1].detail, "1 in (25.4 mm)"), "G20: inches are converted");
check(tl.stateAt(lines.length).inch === true && tl.stateAt(0).pen === false && tl.stateAt(5).pen === true, "timeline state at any line");
// every part of every line has a name and an explanation
let bare = 0;
for (let i = 0; i < lines.length; i++) for (const q of ex(i).parts) if (!q.name || q.detail.length < 12) bare++;
check(bare === 0, "every word has a name and a note");
// without a state the notes are general, with no made-up positions
const g = explain("G1 X40 Y10 F300");
check(!/pen is at/.test(g.parts[1].detail) && has(g.parts[3].detail, "5 mm per second"), "no state: general notes only");
// every command on the cheat sheet is understood
for (const c of ["G0 X1", "G1 X1", "G2 X1 I1", "G3 X1 R1", "G4 S1", "G20", "G21", "G28", "G90", "G91", "G92", "M0", "M1", "M3", "M4", "M5", "M17", "M18", "M84", "M92 X100", "M112", "M114", "M115", "M117 hi", "M119",
  "M203 S8", "M204 S15", "M205 S2", "M211 S1", "M220 S50", "M280 S70", "M281 U60 D80", "M400", "M500", "M501", "M502", "M503", "M552", "M600", "M999", "?"]) {
  const e = explain(c, newState());
  check(e.name !== "Unknown" && e.summary.length > 15 && e.parts[0].kind === "cmd", "understood: " + c);
}
check(explain("G5 X1", newState()).parts[0].kind === "bad" && explain("M3 X5", newState()).parts[1].name === "Not used", "unknown command and unused word are flagged");
// long files stay quick to scrub
const big = Array.from({ length: 20000 }, (_, i) => `G1 X${i % 80} Y${(i * 7) % 80}`);
const t0 = Date.now(), tb = makeTimeline(big, {});
tb.stateAt(19999); tb.stateAt(10); tb.stateAt(15000);
check(tb.stateAt(19999).x === 19998 % 80 && Date.now() - t0 < 1500, "20,000 lines: any line reached quickly");
console.log(fails ? `${fails} of ${count} FAILED` : `all ${count} explainer checks passed`);
process.exit(fails ? 1 : 0);
