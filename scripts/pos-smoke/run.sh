#!/usr/bin/env bash
# POS screen smoke test - drives the real POS components in jsdom against a
# fake Base44 client and realistic data. A developer tool: not part of the app
# build, not run by `npm test`. Usage:  bash scripts/pos-smoke/run.sh
# Results: /tmp/pos-smoke-out.json (every check + any console error).
set -e
APP=$(cd "$(dirname "$0")/../.." && pwd)
DEPS=/tmp/pos-smoke-deps
if [ ! -f "$APP/node_modules/jsdom/package.json" ]; then
  echo "Installing jsdom + testing-library (sandbox only, not saved to package.json)..."
  mkdir -p "$DEPS"; cd "$DEPS"; [ -f package.json ] || npm init -y >/dev/null 2>&1
  npm install --no-audit --no-fund jsdom@24 @testing-library/react@16 @testing-library/dom@10 fake-indexeddb@6 >/dev/null 2>&1
  R="$DEPS/node_modules"; cd "$APP/node_modules"
  for d in "$R"/* "$R"/@*/*; do b=${d#$R/}
    case "$b" in @*/*) [ -d "$b" ] || { mkdir -p "$(dirname "$b")"; cp -r "$d" "$b"; } ;; @*) ;; *) [ -e "$b" ] || cp -r "$d" "$b" ;; esac
  done
  # Packages whose newer versions jsdom/testing-library need, nested so the app's own copies stay untouched.
  mkdir -p @asamuzakjp/css-color/node_modules jsdom/node_modules/https-proxy-agent/node_modules http-proxy-agent/node_modules pretty-format/node_modules @testing-library/dom/node_modules
  cp -r "$R/lru-cache" @asamuzakjp/css-color/node_modules/
  cp -r "$R/agent-base" "$R/https-proxy-agent" jsdom/node_modules/; cp -r "$R/agent-base" jsdom/node_modules/https-proxy-agent/node_modules/
  cp -r "$R/agent-base" http-proxy-agent/node_modules/
  for p in ansi-regex ansi-styles react-is; do cp -r "$R/$p" pretty-format/node_modules/; done
  cp -r "$R/ansi-regex" @testing-library/dom/node_modules/
fi
cd "$APP"
npx vitest run --config scripts/pos-smoke/vitest.config.mjs "$@" 2>&1 | tail -5
node -e "
const o=require('/tmp/pos-smoke-out.json'); const bad=o.results.filter(r=>!r.ok);
console.log('checks', o.results.length, 'failed', bad.length, 'console errors', o.problems.length);
for (const r of bad) console.log('FAIL', r.name, '::', r.extra);
const k={}; for (const p of o.problems){ const key=p.kind+' | '+p.msg.slice(0,140).replace(/\n/g,' '); (k[key]=k[key]||new Set()).add(p.case);} for (const [a,b] of Object.entries(k)) console.log('-',a,'| in',[...b].slice(0,5).join('; '));
"
