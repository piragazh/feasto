import re, sys
snip = open('scripts/loyalty-phone.snippet.js').read()
block = snip[snip.index('// loyalty-phone:start'):snip.index('// loyalty-phone:end') + len('// loyalty-phone:end')]

def replace_copy(path):
    s = open(path).read()
    if '// loyalty-phone:start' in s:
        a = s.index('// loyalty-phone:start'); b = s.index('// loyalty-phone:end') + len('// loyalty-phone:end')
        s = s[:a] + block + s[b:]
    else:
        a = s.index('function normalizeUkPhone(')
        # include a preceding comment line that says MIRROR, if directly above
        end_marker = "return n ? `phone:${n}` : null;\n}"
        b = s.index(end_marker, a) + len(end_marker)
        s = s[:a] + block + s[b:]
    open(path, 'w').write(s)
    print('patched', path)

for f in sys.argv[1:]:
    replace_copy(f)
