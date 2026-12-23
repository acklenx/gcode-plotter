// Phones: nothing but the drawing stays put. The header and the paper's toolbar scroll away with the page; as soon as the
// header starts to leave, a slim strip takes the top of the screen with Stop, Help and what the plotter is doing, and once
// the paper itself has scrolled off it shrinks into the strip's left side (the strip is then a quarter of the screen at most).
// RULE (owner, 2026-12-23): Stop is always visible while the machine moves; this strip is what keeps it so on a phone.
import {$, on} from "./util.js";

const phone = () => matchMedia("(max-width:979px)").matches;

export function initStrip() {
  const strip = $("strip"), top = document.querySelector(".top"), wrap = $("paperWrap"), row = wrap.parentElement, root = document.documentElement;
  let shown = false, mini = false;
  const setMini = want => {
    if (want === mini) return;
    mini = want;
    row.style.minHeight = want ? Math.round(row.getBoundingClientRect().height) + "px" : "";      // the page keeps its length while the paper is away
    wrap.classList.toggle("mini", want);
    strip.classList.toggle("haspaper", want);
  };
  const update = () => {
    const r = top.getBoundingClientRect();
    const want = phone() && r.bottom < r.height - 6;
    if (want !== shown) { shown = want; strip.classList.toggle("on", want); strip.setAttribute("aria-hidden", String(!want)); strip.inert = !want; }
    // the paper joins the strip when what is left of it on the page would sit under the strip anyway
    const rr = row.getBoundingClientRect(), there = row.getClientRects().length > 0;
    setMini(shown && there && rr.bottom < 110);
    root.style.setProperty("--strip", (shown ? Math.round(strip.getBoundingClientRect().height) : 0) + "px");
  };
  const text = () => {
    $("stripState").textContent = $("pillText").textContent;
    $("stripPos").textContent = `X ${$("posX").textContent}  Y ${$("posY").textContent}`;
    const job = !$("jobBar").hidden;
    $("stripJob").hidden = !job;
    if (job) $("stripJob").textContent = $("jobPct").textContent;
  };
  addEventListener("scroll", update, {passive: true});
  addEventListener("resize", update);
  on("tab", () => requestAnimationFrame(update));
  on("status", () => { text(); update(); });
  $("stopBtnStrip").onclick = () => $("stopBtn").click();
  $("stripHelp").onclick = () => $("helpBtn").click();
  $("stripTop").onclick = () => scrollTo({top: 0, behavior: "smooth"});
  strip.inert = true;
  text();
  update();
}
