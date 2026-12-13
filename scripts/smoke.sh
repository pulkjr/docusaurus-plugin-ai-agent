#!/bin/sh
# Post-deploy smoke check (plan B6). Usage:
#   scripts/smoke.sh [--air-gapped] [--env-path <path>] URL
# URL is the site base URL including any subpath, e.g. https://host/kb/
# --env-path overrides the environment file location (default <URL>_env/ai-agent.env.json;
# a path starting with / is taken from the site origin, otherwise relative to URL).
# Optional AI_AGENT_SMOKE_KEY is sent as a Bearer token to GET <endpoint>/models (never printed).
# Prints one PASS/FAIL/SKIP line per check; exit status 1 if any check FAILs.
set -eu

AIR=0
ENVPATH=
URL=
while [ $# -gt 0 ]; do
  case "$1" in
    --air-gapped) AIR=1 ;;
    --env-path) shift; ENVPATH=${1:?--env-path needs a value} ;;
    -h|--help) sed -n 2,8p "$0"; exit 0 ;;
    -*) echo "Unknown option: $1" >&2; exit 2 ;;
    *) URL=$1 ;;
  esac
  shift
done
[ -n "$URL" ] || { echo "Usage: $0 [--air-gapped] [--env-path <path>] URL" >&2; exit 2; }
command -v curl >/dev/null 2>&1 || { echo "curl is required" >&2; exit 2; }
case "$URL" in */) ;; *) URL="$URL/" ;; esac
ORIGIN=$(printf '%s' "$URL" | sed -E 's#^([a-zA-Z]+://[^/]+).*#\1#')

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
FAILS=0
pass() { echo "PASS  $1"; }
skip() { echo "SKIP  $1"; }
fail() { echo "FAIL  $1"; FAILS=$((FAILS + 1)); }

# fetch <name> <curl args...>: writes $TMP/<name>.body and .head, sets CODE.
fetch() {
  name=$1; shift
  CODE=$(curl -sS -o "$TMP/$name.body" -D "$TMP/$name.head" -w '%{http_code}' --max-time 20 "$@" 2>"$TMP/$name.err") || CODE=000
}
header() { # header <name> <Header-Name>: last value, trimmed
  grep -i "^$2:" "$TMP/$1.head" 2>/dev/null | tail -n 1 | sed -E 's/^[^:]*:[[:space:]]*//; s/[[:space:]]*$//' || true
}
json_get() { # json_get <file> <js expression on j>
  node -e 'try{const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const v=eval(process.argv[2]);process.stdout.write(v==null?"":String(v))}catch{}' "$1" "$2"
}

# 1. index.json
IDX="${URL}ai-agent/index.json"
fetch index "$IDX"
CC=$(header index Cache-Control)
if [ "$CODE" != 200 ]; then fail "index.json: HTTP $CODE ($IDX)"
elif ! printf '%s' "$CC" | grep -qi 'no-cache'; then fail "index.json: Cache-Control is '${CC:-<none>}', expected no-cache"
else pass "index.json: 200, Cache-Control: $CC"; fi

# 2. hashed files named by the pointer
if [ "$CODE" = 200 ]; then
  NAMES=$(grep -oE '"(manifest|chunks)"[[:space:]]*:[[:space:]]*"[^"]+"' "$TMP/index.body" | sed -E 's/.*:[[:space:]]*"([^"]+)"/\1/' || true)
  if [ -z "$NAMES" ]; then fail "hashed files: index.json names no manifest/chunks file"
  else
    for n in $NAMES; do
      fetch hashed "${URL}ai-agent/$n"
      if [ "$CODE" = 200 ]; then pass "hashed file $n: 200"; else fail "hashed file $n: HTTP $CODE"; fi
    done
  fi
else
  skip "hashed files: index.json unavailable"
fi

# 3. environment file
case "$ENVPATH" in
  '') ENVURL="${URL}_env/ai-agent.env.json" ;;
  /*) ENVURL="$ORIGIN$ENVPATH" ;;
  *) ENVURL="$URL$ENVPATH" ;;
esac
fetch env "$ENVURL"
ENVOK=0
CC=$(header env Cache-Control)
if [ "$CODE" != 200 ]; then fail "environment file: HTTP $CODE ($ENVURL)"
elif ! printf '%s' "$CC" | grep -qi 'no-cache'; then fail "environment file: Cache-Control is '${CC:-<none>}', expected no-cache"
else
  pass "environment file: 200, Cache-Control: $CC"
  CLI=
  # AI_AGENT_SMOKE_VALIDATOR=<cli.js> forces that validator; =none forces the JSON fallback.
  if [ "${AI_AGENT_SMOKE_VALIDATOR:-}" = none ]; then
    :
  elif [ -n "${AI_AGENT_SMOKE_VALIDATOR:-}" ]; then
    CLI=$AI_AGENT_SMOKE_VALIDATOR
  elif command -v node >/dev/null 2>&1; then
    D=$(cd "$(dirname "$0")" && pwd)
    for c in "$D/../packages/docusaurus-plugin-ai-agent/lib/cli.js" "$D/../node_modules/docusaurus-plugin-ai-agent/lib/cli.js"; do
      [ -f "$c" ] && { CLI=$c; break; }
    done
    [ -n "$CLI" ] || { command -v docusaurus-plugin-ai-agent >/dev/null 2>&1 && CLI=bin; }
  fi
  if [ -n "$CLI" ]; then
    cp "$TMP/env.body" "$TMP/ai-agent.env.json"
    if [ "$CLI" = bin ]; then OUT=$(docusaurus-plugin-ai-agent validate-env "$TMP/ai-agent.env.json" 2>&1) && R=0 || R=$?
    else OUT=$(node "$CLI" validate-env "$TMP/ai-agent.env.json" 2>&1) && R=0 || R=$?; fi
    if [ "$R" = 0 ]; then pass "environment file validates (validate-env)"; ENVOK=1
    else fail "environment file does not validate: $(printf '%s' "$OUT" | head -n 5 | tr '\n' ' ')"; fi
  else
    SCHEMA=
    if command -v node >/dev/null 2>&1; then SCHEMA=$(json_get "$TMP/env.body" 'j.schema')
    else SCHEMA=$(sed -nE 's/.*"schema"[[:space:]]*:[[:space:]]*"([^"]*)".*/\1/p' "$TMP/env.body" | head -n 1); fi
    if [ "$SCHEMA" = "ai-agent.env/v1" ]; then
      pass "environment file: schema is ai-agent.env/v1 (full validation skipped: validate-env CLI not available)"; ENVOK=1
    else fail "environment file: schema is '${SCHEMA:-<missing or invalid JSON>}', expected ai-agent.env/v1"; fi
  fi
fi

# 4. proxy checks
ENABLED=; ENDPOINT=
if [ "$ENVOK" = 1 ]; then
  if command -v node >/dev/null 2>&1; then
    ENABLED=$(json_get "$TMP/env.body" 'j.ai && j.ai.enabled')
    ENDPOINT=$(json_get "$TMP/env.body" 'j.ai && j.ai.endpoint')
  else
    ENDPOINT=$(sed -nE 's/.*"endpoint"[[:space:]]*:[[:space:]]*"([^"]*)".*/\1/p' "$TMP/env.body" | head -n 1)
    if grep -Eq '"enabled"[[:space:]]*:[[:space:]]*false' "$TMP/env.body"; then ENABLED=false; else ENABLED=true; fi
  fi
fi
ENDPOINT=${ENDPOINT%/}
if [ "$AIR" = 1 ]; then skip "proxy checks: --air-gapped"
elif [ "$ENVOK" != 1 ]; then skip "proxy checks: environment file unavailable"
elif [ "$ENABLED" != true ]; then skip "proxy checks: ai.enabled is not true (air-gapped)"
elif [ -z "$ENDPOINT" ]; then skip "proxy checks: no ai.endpoint set"
else
  fetch pre -X OPTIONS "$ENDPOINT/chat/completions" -H "Origin: $ORIGIN" \
    -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: authorization,content-type'
  ACAO=$(header pre Access-Control-Allow-Origin)
  case "$CODE" in 2??) OKC=1 ;; *) OKC=0 ;; esac
  if [ "$OKC" != 1 ]; then fail "CORS preflight: HTTP $CODE from $ENDPOINT/chat/completions"
  elif [ "$ACAO" != "*" ] && [ "$ACAO" != "$ORIGIN" ]; then fail "CORS preflight: Access-Control-Allow-Origin is '${ACAO:-<none>}', expected $ORIGIN or *"
  else pass "CORS preflight: $CODE, Access-Control-Allow-Origin: $ACAO"; fi

  if [ -n "${AI_AGENT_SMOKE_KEY:-}" ]; then
    # Header via a temp config file (curl -K) so the key never appears in the process list.
    # Escape \ and " for curl's config syntax; the key goes through stdin, not argv.
    KEY_ESC=$(printf '%s' "$AI_AGENT_SMOKE_KEY" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')
    printf 'header = "Authorization: Bearer %s"\n' "$KEY_ESC" > "$TMP/auth.conf"
    fetch models -K "$TMP/auth.conf" -H "Origin: $ORIGIN" "$ENDPOINT/models"
  else
    fetch models -H "Origin: $ORIGIN" "$ENDPOINT/models"
  fi
  if [ "$CODE" = 200 ]; then pass "GET /models: 200"
  elif [ -n "${AI_AGENT_SMOKE_KEY:-}" ]; then fail "GET /models: HTTP $CODE (key sent)"
  else fail "GET /models: HTTP $CODE (no AI_AGENT_SMOKE_KEY set)"; fi
fi

if [ "$FAILS" -gt 0 ]; then echo "Smoke check FAILED ($FAILS failing)"; exit 1; fi
echo "Smoke check passed"
