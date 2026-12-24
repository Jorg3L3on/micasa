#!/usr/bin/env bash
# Prepares a new git worktree without a cold install and a cold build: clones
# node_modules and the Turbopack build cache from another worktree of this repo
# that has the same package-lock.json. Clones are copy-on-write (APFS, btrfs,
# xfs), so they take no extra disk until a file changes.
#
#   npm run worktree:seed               # picks a source by itself
#   npm run worktree:seed -- <path>     # uses that worktree
#
# Only fills in what is missing here; never deletes or overwrites anything.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
here="$PWD"

clone() {
  if [[ "$(uname)" == Darwin ]]; then cp -cR "$1" "$2"; else cp -R --reflink=auto "$1" "$2"; fi
}
same_lock() { cmp -s "$1/package-lock.json" "$here/package-lock.json"; }
# Next holds .next/lock while it builds; copying a cache mid-write could tear it.
has_cache() { [[ -d "$1/.next/cache/turbopack" && ! -e "$1/.next/lock" ]]; }

if [[ $# -gt 0 ]]; then
  candidates=("$(cd "$1" && pwd)")
else
  candidates=()
  while IFS= read -r dir; do candidates+=("$dir"); done \
    < <(git worktree list --porcelain | sed -n 's/^worktree //p')
fi

modules_from="" cache_from=""
for dir in "${candidates[@]}"; do
  [[ "$dir" != "$here" ]] && same_lock "$dir" || continue
  [[ -z "$modules_from" && -f "$dir/node_modules/.package-lock.json" ]] && modules_from="$dir"
  [[ -z "$cache_from" ]] && has_cache "$dir" && cache_from="$dir"
done

if [[ -e node_modules ]]; then
  echo "node_modules: already here"
elif [[ -n "$modules_from" ]]; then
  echo "node_modules: cloning from $modules_from"
  clone "$modules_from/node_modules" node_modules
  npx prisma generate
else
  echo "node_modules: no worktree with this package-lock.json, running npm ci"
  npm ci
fi

if [[ -e .next/cache ]]; then
  echo "build cache: already here"
elif [[ -n "$cache_from" ]]; then
  echo "build cache: cloning from $cache_from"
  mkdir -p .next/cache
  clone "$cache_from/.next/cache/turbopack" .next/cache/turbopack
  if [[ -f "$cache_from/.next/cache/.tsbuildinfo" ]]; then
    clone "$cache_from/.next/cache/.tsbuildinfo" .next/cache/.tsbuildinfo
  fi
else
  echo "build cache: none to reuse, the first build here is a full one"
fi
