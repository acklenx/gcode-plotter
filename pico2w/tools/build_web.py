#!/usr/bin/env python3
"""Build the web app.

  web-src/                      what you edit
  ../site/                      the finished site (bundled, minified, hashed names):
                                serve this folder from any static host
  lib/plotcore/assets.cpp       the same files gzip-compressed for the firmware

app.js, app.css, fonts and icons get a content hash in their name (app.h-1a2b3c4d.js)
so they can be cached forever; index.html, the manifest, sw.js, robots.txt and the
demo drawings keep their names and are revalidated with an ETag instead.
"""
import gzip
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(HERE, "web-src")
SITE = os.path.join(os.path.dirname(HERE), "site")
OUT = os.path.join(HERE, "lib", "plotcore", "assets.cpp")
ESBUILD = os.path.join(HERE, "node_modules", ".bin", "esbuild")
MIME = {".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
        ".js": "text/javascript; charset=utf-8", ".json": "application/json",
        ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".png": "image/png",
        ".txt": "text/plain; charset=utf-8", ".gcode": "text/plain; charset=utf-8", ".woff2": "font/woff2",
        ".gz": "application/gzip"}
SOURCE_NAME = "penplotter-source.tar.gz"
KEEP = {"index.html", "manifest.webmanifest", "sw.js", "robots.txt", SOURCE_NAME}
STAGES = [lambda r: os.path.splitext(r)[1] in (".woff2", ".png", ".svg", ".json", ".gcode", ".txt"),
          lambda r: os.path.splitext(r)[1] in (".css", ".js") and r != "sw.js",
          lambda r: True]


def esbuild(*args):
    r = subprocess.run([ESBUILD, *args], capture_output=True, text=True, cwd=SRC)
    if r.returncode:
        sys.exit(r.stderr)
    return r.stdout


def source_archive():
    """The project's own source as one .tar.gz, to carry on the plotter as a backup.

    Everything tracked by git except pictures, built files and the firmware images:
    enough to rebuild the web app and the firmware. Returns None outside a git checkout.
    """
    import io
    import tarfile
    root = os.path.dirname(HERE)
    try:
        names = subprocess.run(["git", "ls-files"], capture_output=True, text=True, cwd=root, check=True).stdout.split("\n")
    except Exception:
        return None
    skip = re.compile(r"(^|/)\.env|\.env$|^(docs/shots/|docs/lighthouse/|docs/gallery/|site/|upstream/)|\.uf2$|\.pdf$|\.webp$|^pico2w/lib/plotcore/assets\.cpp$|package-lock\.json$")
    pics = re.compile(r"\.(png|jpg)$")
    buf = io.BytesIO()
    with gzip.GzipFile(fileobj=buf, mode="wb", compresslevel=9, mtime=0) as gz:
        with tarfile.open(fileobj=gz, mode="w") as tar:
            for n in sorted(x for x in names if x):
                if skip.search(n) or (pics.search(n) and not n.startswith("pico2w/web-src/")):
                    continue
                path = os.path.join(root, n)
                if not os.path.isfile(path):
                    continue
                info = tarfile.TarInfo("penplotter/" + n)
                data = open(path, "rb").read()
                info.size = len(data)
                info.mtime = 0
                info.mode = 0o755 if os.access(path, os.X_OK) else 0o644
                tar.addfile(info, io.BytesIO(data))
    return buf.getvalue()


def main():
    dev = "--dev" in sys.argv
    files = {}
    for root, _, names in os.walk(SRC):
        for n in sorted(names):
            rel = os.path.relpath(os.path.join(root, n), SRC).replace(os.sep, "/")
            if rel.startswith("js/") or n.startswith("."):
                continue
            files[rel] = open(os.path.join(root, n), "rb").read()
    src = source_archive()
    if src:
        files[SOURCE_NAME] = src
    else:
        print("web: no git checkout here, so the source backup is left out")
    mini = [] if dev else ["--minify"]
    files["app.js"] = esbuild("js/main.js", "--bundle", "--format=esm", "--target=es2020", "--log-level=warning", *mini).encode()
    files["app.css"] = esbuild("app.css", "--bundle", "--external:*.woff2", "--log-level=warning", *mini).encode()

    mapping, final = {}, {}
    done = set()
    for stage in STAGES:
        for rel in sorted(files):
            if rel in done or not stage(rel):
                continue
            done.add(rel)
            data = files[rel]
            ext = os.path.splitext(rel)[1]
            if ext in (".css", ".js", ".html", ".webmanifest"):
                text = data.decode("utf-8")
                for old, new in sorted(mapping.items(), key=lambda kv: -len(kv[0])):
                    if old != new:
                        text = re.sub(r'(?<![\w./-])' + re.escape(old) + r'(?![\w-])', new, text)
                data = text.encode("utf-8")
            if rel in KEEP or rel.startswith("demos/"):
                new = rel
            else:
                stem, e = os.path.splitext(rel)
                new = f"{stem}.h-{hashlib.sha256(data).hexdigest()[:8]}{e}"
            mapping[rel] = new
            final[new] = data

    # the service worker precaches everything except itself and the lettering styles
    # (those are kept the first time each one is used)
    version = hashlib.sha256(b"".join(final[k] for k in sorted(final) if k != "sw.js")).hexdigest()[:10]
    listing = ["./"] + sorted(k for k in final if k not in ("sw.js", "index.html", "robots.txt", SOURCE_NAME) and not k.startswith("letters/"))
    final["sw.js"] = final["sw.js"].replace(b"__VERSION__", version.encode()).replace(b"__FILES__", json.dumps(listing).encode())

    shutil.rmtree(SITE, ignore_errors=True)
    for rel, data in final.items():
        path = os.path.join(SITE, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        open(path, "wb").write(data)
    open(os.path.join(SITE, ".nojekyll"), "w").close()
    # Response headers for static hosts that read a _headers file (Cloudflare Pages, Netlify).
    # GitHub Pages cannot set headers; there the <meta> policy in index.html still applies.
    with open(os.path.join(SITE, "_headers"), "w") as hf:
        hf.write("/*\n"
                 "  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; "
                 "connect-src 'self' http:; font-src 'self'; worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; "
                 "base-uri 'none'; form-action 'none'; frame-ancestors 'none'\n"
                 "  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n  Referrer-Policy: no-referrer\n"
                 "  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), serial=(self)\n"
                 "  Cross-Origin-Opener-Policy: same-origin\n  Strict-Transport-Security: max-age=31536000\n"
                 "/*.h-*\n  Cache-Control: public, max-age=31536000, immutable\n")

    total = 0
    with open(OUT, "w") as f:
        f.write("// Generated by tools/build_web.py from web-src/. Do not edit.\n#include \"controller.h\"\n\n")
        rows = []
        for i, (rel, data) in enumerate(sorted(final.items())):
            ext = os.path.splitext(rel)[1]
            gz = ext not in (".png", ".woff2", ".gz")
            blob = gzip.compress(data, 9, mtime=0) if gz else data
            total += len(blob)
            etag = '\\"' + hashlib.sha256(data).hexdigest()[:16] + '\\"'
            f.write(f"static const uint8_t A{i}[] = {{" + ",".join(map(str, blob)) + "};\n")
            rows.append(f'    {{"/{rel}", "{MIME.get(ext, "application/octet-stream")}", A{i}, {len(blob)}, '
                        f'{"true" if gz else "false"}, "{etag}"}},')
        f.write("\nconst Asset ASSETS[] = {\n" + "\n".join(rows) + "\n};\n")
        f.write("const int ASSET_COUNT = sizeof(ASSETS) / sizeof(ASSETS[0]);\n")
    raw = sum(len(d) for d in final.values())
    js = len(final[mapping["app.js"]])
    print(f"web: {len(final)} files, {raw/1024:.0f} KB (app.js {js/1024:.0f} KB), {total/1024:.0f} KB in flash")


if __name__ == "__main__":
    main()
