"""Resolve every relative import; if it points at a file that no longer exists, follow a move map."""
import os, re, sys, json

EXTS = ['.ts', '.tsx', '/index.ts']

def resolve(root, src_file, spec):
    """Resolve a relative import specifier to an absolute path (no extension)."""
    if not spec.startswith('.'):
        return None
    base = os.path.normpath(os.path.join(os.path.dirname(src_file), spec))
    for e in EXTS:
        cand = base + e if not e.startswith('/') else base + e
        if os.path.isfile(cand):
            return os.path.normpath(cand)
    return base + '.ts'

def rewrite(moves):
    """moves: {old_abs_noext: new_abs_noext}. Rewrites relative imports across src/."""
    changed = []
    pat = re.compile(r"(from\s+')(\.[^']+)(')")
    for root, _, files in os.walk('src'):
        for f in files:
            if not f.endswith(('.ts', '.tsx')):
                continue
            p = os.path.join(root, f)
            s = open(p).read()
            def sub(m):
                spec = m.group(2)
                old = resolve('.', p, spec)
                if old is None:
                    return m.group(0)
                key = old[:-3] if old.endswith('.ts') else old
                new = moves.get(key) or moves.get(old)
                if not new:
                    return m.group(0)
                rel = os.path.relpath(new, os.path.dirname(p)).replace(os.sep, '/')
                if not rel.startswith('.'):
                    rel = './' + rel
                return m.group(1) + rel + m.group(3)
            ns = pat.sub(sub, s)
            if ns != s:
                open(p, 'w').write(ns)
                changed.append(p)
    print(f"{len(changed)} files rewritten")
    for c in changed[:3]:
        print("  ", c)

if __name__ == '__main__':
    rewrite(json.load(open(sys.argv[1])))
