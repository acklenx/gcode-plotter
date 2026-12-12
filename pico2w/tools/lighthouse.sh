#!/bin/sh
# Lighthouse audit of the app as served by the simulator:  tools/lighthouse.sh [url]
# Prints the four category scores for mobile and desktop, then anything not passing.
cd "$(dirname "$0")/.." || exit 1
URL=${1:-http://localhost:8176/}
OUT=${LH_OUT:-/tmp/plotter-lighthouse}
mkdir -p "$OUT"
for MODE in mobile desktop; do
  PRESET=""
  [ "$MODE" = desktop ] && PRESET="--preset=desktop"
  CHROME_PATH=/usr/bin/google-chrome ./node_modules/.bin/lighthouse "$URL" $PRESET --quiet \
    --chrome-flags="--headless=new --no-sandbox --disable-gpu" \
    --only-categories=performance,accessibility,best-practices,seo \
    --output=json --output=html --output-path="$OUT/$MODE" >/dev/null 2>&1
  node -e '
    const r = require(process.argv[1]);
    const c = r.categories;
    console.log(process.argv[2].padEnd(8), Object.values(c).map(x => x.title + " " + Math.round(x.score * 100)).join("   "));
    for (const cat of Object.values(c)) for (const ref of cat.auditRefs) {
      const a = r.audits[ref.id];
      if (a.score !== null && a.score < 1 && ref.weight > 0) console.log("    -", cat.title + ":", a.title, "(" + (a.displayValue || a.score) + ")");
    }
    for (const id of ["errors-in-console", "csp-xss", "is-on-https"]) { const a = r.audits[id]; if (a && a.score !== null && a.score < 1) console.log("    !", a.title, JSON.stringify((a.details && a.details.items || []).slice(0, 3)).slice(0, 300)); }
  ' "$OUT/$MODE.report.json" "$MODE"
done
