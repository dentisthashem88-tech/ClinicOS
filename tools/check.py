#!/usr/bin/env python3
"""Pre-publish check against the real database shape (tools/schema_snapshot.json, refreshed from production):
 1) every rpc('name') the app calls exists,
 2) every .from('table') exists,
 3) no embedded join is ambiguous (two foreign keys between the same tables need an explicit !fkey hint)
    — the bug that stopped the reception page.
Exit code 1 when something is wrong.  Run:  python3 tools/check.py"""
import re, json, pathlib, sys
root = pathlib.Path(__file__).resolve().parent.parent
snap = json.loads((root / 'tools' / 'schema_snapshot.json').read_text(encoding='utf-8'))
fns, tables = set(snap['functions']), set(snap['tables'])
amb = {tuple(x) for x in snap['ambiguous']} | {(b, a) for a, b in snap['ambiguous']}
bad = []
files = [f for f in (root / 'js').rglob('*.js') if 'vendor' not in f.parts and 'i18n' not in f.parts] + list(root.glob('*.html'))
for f in files:
    s = f.read_text(encoding='utf-8')
    for m in re.finditer(r"rpc\(\s*'([a-z_0-9]+)'", s):
        if m.group(1) not in fns: bad.append(f"{f.name}: rpc '{m.group(1)}' not in database")
    for m in re.finditer(r"\.from\(\s*'([a-z_0-9]+)'\s*\)\s*\.select\(\s*'([^']*)'", s):
        t, sel = m.group(1), m.group(2)
        if t not in tables: bad.append(f"{f.name}: table '{t}' not in database")
        # embedded resources at any depth: name(  without a !hint
        stack = [t]
        for tok in re.finditer(r"([a-z_0-9]+)(![a-z_0-9]+)?(?::[a-z_0-9]+)?\(|\)", sel):
            if tok.group(0) == ')':
                if len(stack) > 1: stack.pop()
                continue
            name, hint = tok.group(1), tok.group(2)
            parent = stack[-1]
            if not hint and (parent, name) in amb:
                bad.append(f"{f.name}: '{parent}' → '{name}' has two foreign keys; write {name}!<fkey>(...)")
            stack.append(name)
    for m in re.finditer(r"\.from\(\s*'([a-z_0-9]+)'", s):
        if m.group(1) not in tables: bad.append(f"{f.name}: table '{m.group(1)}' not in database")
bad = sorted(set(bad))
for b in bad: print('✗', b)
print('OK — no problems found' if not bad else f'{len(bad)} problem(s)')
sys.exit(1 if bad else 0)
