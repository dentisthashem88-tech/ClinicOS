#!/usr/bin/env python3
"""Stamp every local JS/CSS reference with ?v=<version> so browsers load the new files after each publish.
Run from the repo root before committing a release:  python3 tools/stamp.py
All imports of the same module get the same URL, so each module still loads once."""
import re, pathlib, json, subprocess, time
root = pathlib.Path(__file__).resolve().parent.parent
try:
    ver = subprocess.check_output(['git', 'rev-parse', '--short', 'HEAD'], cwd=root, text=True).strip() + '-' + time.strftime('%y%m%d%H%M')
except Exception:
    ver = time.strftime('%y%m%d%H%M%S')
spec = re.compile(r"""((?:from\s+|import\s*\(\s*|import\s+)['"])(\.{1,2}/[^'"?]+?\.js)(?:\?v=[^'"]*)?(['"])""")
n = 0
for f in (root / 'js').rglob('*.js'):
    if 'vendor' in f.parts: continue
    s = f.read_text(encoding='utf-8')
    t = spec.sub(lambda m: f"{m.group(1)}{m.group(2)}?v={ver}{m.group(3)}", s)
    t = re.sub(r"export const APP_VERSION = '[^']*';", f"export const APP_VERSION = '{ver}';", t)
    if t != s: f.write_text(t, encoding='utf-8'); n += 1
html = re.compile(r"""((?:src|href)=["'])((?:js|assets)/[^"'?]+?\.(?:js|css))(?:\?v=[^"']*)?(["'])""")
for f in root.glob('*.html'):
    s = f.read_text(encoding='utf-8')
    t = html.sub(lambda m: f"{m.group(1)}{m.group(2)}?v={ver}{m.group(3)}", s)
    t = spec.sub(lambda m: f"{m.group(1)}{m.group(2)}?v={ver}{m.group(3)}", t)
    if t != s: f.write_text(t, encoding='utf-8'); n += 1
(root / 'version.json').write_text(json.dumps({'v': ver}) + '\n', encoding='utf-8')
print('stamped', ver, 'files changed:', n)
