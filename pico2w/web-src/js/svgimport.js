// SVG text -> shapes, using the browser's own SVG engine for the geometry.
//
// Returns {shapes, skipped}. A shape is one SVG element:
//   {stroke: "#rrggbb" | null, fill: "#rrggbb" | null, subs: [{pts: [[x, y]...], closed}]}
// Coordinates are screen pixels with y pointing down.
import {simplify} from "./geom.js";

const NS = "http://www.w3.org/2000/svg";
const GEOM = "path,line,polyline,polygon,rect,circle,ellipse";
const DROP = "script,foreignObject,iframe,object,embed,audio,video,animate,animateTransform,animateMotion,set,a>script";

function toHex(css) {
  if (!css || css === "none" || css === "transparent") return null;
  const m = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?/.exec(css);
  if (!m) return css.startsWith("url(") ? "#000000" : null;       // gradients and patterns: treat as black
  if (m[4] !== undefined && parseFloat(m[4]) === 0) return null;
  return "#" + [m[1], m[2], m[3]].map(v => Math.round(+v).toString(16).padStart(2, "0")).join("");
}

// Make the SVG safe and self-contained before it touches the page.
function prepare(doc) {
  const root = doc.documentElement;
  root.querySelectorAll(DROP).forEach(n => n.remove());
  // <use> -> a real copy, so its geometry can be measured
  for (let pass = 0; pass < 4; pass++) {
    const uses = [...root.querySelectorAll("use")];
    if (!uses.length) break;
    for (const u of uses) {
      const ref = (u.getAttribute("href") || u.getAttributeNS("http://www.w3.org/1999/xlink", "href") || "");
      const target = ref.startsWith("#") ? doc.getElementById(ref.slice(1)) : null;
      if (!target || target.contains(u)) { u.remove(); continue; }
      const g = doc.createElementNS(NS, "g");
      const tf = (u.getAttribute("transform") || "") + ` translate(${+u.getAttribute("x") || 0} ${+u.getAttribute("y") || 0})`;
      g.setAttribute("transform", tf.trim());
      for (const at of ["fill", "stroke", "data-pstyle", "class", "opacity"]) if (u.hasAttribute(at)) g.setAttribute(at, u.getAttribute(at));
      const copy = target.cloneNode(true);
      copy.removeAttribute("id");
      if (copy.tagName.toLowerCase() === "symbol") { while (copy.firstChild) g.append(copy.firstChild); }
      else g.append(copy);
      u.replaceWith(g);
    }
  }
  const styles = [...root.querySelectorAll("pstyle")].map(s => { const t = s.textContent; s.remove(); return t; }).join("\n");
  // inline style="" attributes are blocked by the page's security policy: re-apply them through the DOM instead
  const inline = [];
  for (const el of root.querySelectorAll("*")) {
    for (const at of [...el.attributes]) {
      if (/^on/i.test(at.name)) el.removeAttribute(at.name);
      else if (/href$/i.test(at.name) && /^\s*(javascript|data:text\/html)/i.test(at.value)) el.removeAttribute(at.name);
    }
    const st = el.getAttribute("data-pstyle");
    if (st) { inline.push([el, st]); el.removeAttribute("data-pstyle"); }
  }
  return {styles: styles.replace(/@import[^;]+;/g, ""), inline};
}

export function importSvg(text, host) {
  // The page's security policy forbids inline styles, and the parser would log a
  // refusal for each one. Rename them before parsing; prepare() re-applies them safely.
  text = text.replace(/<(\/?)style(?=[\s>])/gi, "<$1pstyle").replace(/(\s)style(\s*=)/gi, "$1data-pstyle$2");
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== "svg" || doc.querySelector("parsererror")) throw new Error("That is not a valid SVG file.");
  const skipped = root.querySelectorAll("text,image").length;
  const {styles, inline} = prepare(doc);

  // A shadow root keeps the file's own CSS from leaking into the app.
  const shadow = host.shadowRoot || host.attachShadow({mode: "open"});
  shadow.replaceChildren();
  const sheet = new CSSStyleSheet();
  try { sheet.replaceSync(styles); } catch (e) { /* bad CSS: ignore it */ }
  shadow.adoptedStyleSheets = [sheet];
  if (!root.getAttribute("viewBox") && !root.getAttribute("width")) { root.setAttribute("width", "1000"); root.setAttribute("height", "1000"); }
  const svg = document.importNode(root, true);
  // map original elements to imported ones to re-apply inline styles
  const orig = [root, ...root.querySelectorAll("*")], live = [svg, ...svg.querySelectorAll("*")];
  const liveOf = new Map(orig.map((o, i) => [o, live[i]]));
  for (const [el, st] of inline) {
    const target = liveOf.get(el);
    if (!target) continue;
    for (const decl of st.split(";")) {
      const i = decl.indexOf(":");
      if (i > 0) { try { target.style.setProperty(decl.slice(0, i).trim(), decl.slice(i + 1).replace(/!important/i, "").trim()); } catch (e) { /* ignore */ } }
    }
  }
  shadow.append(svg);
  const scratch = document.createElementNS(NS, "path");
  svg.append(scratch);

  const els = [...svg.querySelectorAll(GEOM)].filter(el => {
    if (el === scratch || el.closest("defs,clipPath,mask,symbol,pattern,marker")) return false;
    const cs = getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden" && cs.opacity !== "0";
  });
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const el of els) {
    const b = el.getBoundingClientRect();
    if (b.width || b.height) { x0 = Math.min(x0, b.left); y0 = Math.min(y0, b.top); x1 = Math.max(x1, b.right); y1 = Math.max(y1, b.bottom); }
  }
  const size = Math.max(x1 - x0, y1 - y0) || 1;
  const res = size / 4000, tol = size / 3000;
  const NUM = "([-+]?(?:\\d*\\.\\d+|\\d+\\.?)(?:[eE][-+]?\\d+)?)";
  const REL_MOVE = new RegExp("^m\\s*" + NUM + "[\\s,]*" + NUM + "[\\s,]*");

  const sample = (geom, m) => {
    let len = 0;
    try { len = geom.getTotalLength(); } catch (e) { return null; }
    if (!(len > 0)) return null;
    const ls = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1;
    const n = Math.min(12000, Math.max(1, Math.ceil(len * ls / res)));
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const p = geom.getPointAtLength(len * i / n);
      pts.push([m.a * p.x + m.c * p.y + m.e, m.b * p.x + m.d * p.y + m.f]);
    }
    const s = simplify(pts, tol);
    if (s.length < 2) return null;
    const closed = Math.hypot(s[0][0] - s.at(-1)[0], s[0][1] - s.at(-1)[1]) <= tol * 2;
    if (closed) s[s.length - 1] = [s[0][0], s[0][1]];
    return {pts: s, closed};
  };

  const shapes = [];
  for (const el of els) {
    const m = el.getScreenCTM();
    if (!m) continue;
    const cs = getComputedStyle(el), tag = el.tagName.toLowerCase();
    let stroke = toHex(cs.stroke), fill = tag === "line" ? null : toHex(cs.fill);
    if (parseFloat(cs.strokeWidth) === 0) stroke = null;
    if (parseFloat(cs.fillOpacity) === 0) fill = null;
    if (parseFloat(cs.strokeOpacity) === 0) stroke = null;
    if (!stroke && !fill) continue;                       // invisible
    const subs = [];
    if (tag !== "path") {
      const s = sample(el, m);
      if (s) { if (["rect", "circle", "ellipse", "polygon"].includes(tag)) s.closed = true; subs.push(s); }
    } else {
      const chunks = (el.getAttribute("d") || "").match(/[Mm][^Mm]*/g) || [];
      let cur = {x: 0, y: 0};
      for (let c of chunks) {
        const r = REL_MOVE.exec(c);                        // a relative "m" starts from the previous sub-path
        if (r) {
          const rest = c.slice(r[0].length);
          c = "M" + (cur.x + +r[1]) + "," + (cur.y + +r[2]) + (/^[-+.\d]/.test(rest) ? " l" : " ") + rest;
        }
        scratch.setAttribute("d", c);
        const s = sample(scratch, m);
        const z = /[zZ]\s*$/.test(c);
        if (s) { if (z) s.closed = true; subs.push(s); }
        try { cur = z ? scratch.getPointAtLength(0) : scratch.getPointAtLength(scratch.getTotalLength()); } catch (e) { /* keep */ }
      }
    }
    if (subs.length) shapes.push({stroke, fill, subs});
  }
  shadow.replaceChildren();
  return {shapes, skipped};
}
