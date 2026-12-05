#!/usr/bin/env python3
"""Download Poly Haven assets listed in tools/assets_*.txt into assets/ph/<slug>/ (idempotent)."""
import json, os, sys, glob, urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
OUT = os.path.join(ROOT, "assets", "ph")
UA = {"User-Agent": "hq-desktop-asset-fetch/1.0"}

def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
        return r.read()

def dl(url, dest):
    if os.path.exists(dest) and os.path.getsize(dest) > 0:
        return
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    tmp = dest + ".part"
    with open(tmp, "wb") as f:
        f.write(get(url))
    os.replace(tmp, dest)
    print("  +", os.path.relpath(dest, ROOT))

def pick(d, res):
    if res in d: return d[res]
    for r in ("2k", "4k", "1k", "8k"):
        if r in d: return d[r]
    return None

MAPS = {"Diffuse": "diff", "nor_gl": "nor_gl", "Rough": "rough", "arm": "arm", "AO": "ao"}

def do(kind, slug, res):
    d = os.path.join(OUT, slug)
    files = json.loads(get("https://api.polyhaven.com/files/" + slug))
    if kind == "hdri":
        h = pick(files["hdri"], res)
        e = h.get("hdr") or h.get("exr")
        ext = "hdr" if "hdr" in h else "exr"
        dl(e["url"], os.path.join(d, f"{slug}_{res}.{ext}"))
    elif kind == "texture":
        for key, short in MAPS.items():
            if key in files:
                v = pick(files[key], res)
                if v and "jpg" in v:
                    dl(v["jpg"]["url"], os.path.join(d, f"{slug}_{short}_{res}.jpg"))
    elif kind == "model":
        g = pick(files["gltf"], res)["gltf"]
        dl(g["url"], os.path.join(d, os.path.basename(g["url"])))
        for rel, inc in g.get("include", {}).items():
            if ".." in rel: continue
            dl(inc["url"], os.path.join(d, rel))

def main():
    seen = set(); fails = 0
    for lst in sorted(glob.glob(os.path.join(ROOT, "tools", "assets_*.txt"))):
        for line in open(lst, encoding="utf-8"):
            p = line.split("#")[0].split()
            if len(p) < 2 or p[0] not in ("texture", "hdri", "model"): continue
            key = (p[0], p[1])
            if key in seen: continue
            seen.add(key)
            print(f"[{p[0]}] {p[1]}")
            try: do(p[0], p[1], p[2] if len(p) > 2 else ("4k" if p[0] == "hdri" else "2k"))
            except Exception as ex:
                fails += 1; print("  ! failed:", ex, file=sys.stderr)
    print(f"done: {len(seen)} assets, {fails} failed")

main()
