#!/usr/bin/env bash
# Runs several commands at once and fails if any of them fails.
#
#   bash scripts/together.sh "pnpm lint" "pnpm test"
#
# CI uses it to run checks that do not depend on each other side by side. Each command's
# output is held back and printed whole when all are done, in the order given, so two logs
# never interleave; a command that failed is printed last and outside a fold, where the
# GitHub log opens on it. Bash and coreutils only, like ready.sh.
set -u

dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT

i=0
for cmd in "$@"; do
  (
    bash -c "$cmd" >"$dir/$i.log" 2>&1
    echo $? >"$dir/$i.code"
  ) &
  i=$((i + 1))
done
wait

failed=0
i=0
for cmd in "$@"; do
  code=$(cat "$dir/$i.code" 2>/dev/null || echo 1)
  if [ "$code" = 0 ]; then
    echo "::group::ok: $cmd"
    cat "$dir/$i.log"
    echo "::endgroup::"
  else
    failed=1
  fi
  i=$((i + 1))
done

i=0
for cmd in "$@"; do
  code=$(cat "$dir/$i.code" 2>/dev/null || echo 1)
  if [ "$code" != 0 ]; then
    echo
    echo "FAILED (exit $code): $cmd"
    cat "$dir/$i.log"
  fi
  i=$((i + 1))
done

exit $failed
