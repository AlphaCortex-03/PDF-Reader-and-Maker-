#!/bin/sh
# Runs every browser suite, a few at a time, and prints each result in turn.
cd "$(dirname "$0")/../.." || exit 1
: "${E2E_OUT:=$PWD/node_modules/.cache/e2e}"; export E2E_OUT; mkdir -p "$E2E_OUT"
[ -f "$E2E_OUT/letter.docx" ] || node tests/e2e/fixtures.mjs || exit 1
code=0
group() { # each argument is one suite, "file part"
  pids=""
  for s in "$@"; do set -- $s; node "tests/e2e/$1.mjs" $2 > "$E2E_OUT/$1${2:+-$2}.log" 2>&1 & pids="$pids $!"; done
  for p in $pids; do wait "$p" || code=1; done
}
rm -f "$E2E_OUT"/scan.log "$E2E_OUT"/tools-*.log "$E2E_OUT"/library.log "$E2E_OUT"/formats.log "$E2E_OUT"/extras.log "$E2E_OUT"/phonefit*.log
group scan "tools a" "tools b" library extras
group formats "phonefit tabs" "phonefit tools1" "phonefit tools2" "phonefit flows"
cat "$E2E_OUT"/scan.log "$E2E_OUT"/tools-*.log "$E2E_OUT"/library.log "$E2E_OUT"/formats.log "$E2E_OUT"/extras.log "$E2E_OUT"/phonefit-*.log
exit $code
