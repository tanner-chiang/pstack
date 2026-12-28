#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 || -z $1 ]]; then
  echo 'Usage: bash .github/scripts/prepare-pstack-sync.sh <upstream-git-directory>' >&2
  exit 1
fi
source_repo=$1
stamp=.github/pstack-upstream
upstream=$(git -C "$source_repo" rev-parse --verify 'refs/heads/main^{commit}')

status=$(git status --porcelain)
if [[ -n $status ]]; then
  echo 'A clean checkout is required for the pstack sync.' >&2
  exit 1
fi

base=$(<"$stamp")
if ! [[ $base =~ ^[0-9a-f]{40}$ ]] || ! git -C "$source_repo" merge-base --is-ancestor "$base" "$upstream"; then
  echo "Invalid $stamp or upstream history changed; review the sync base manually." >&2
  exit 1
fi

echo "Checking cursor/plugins $base..$upstream (pstack/ only)"
before=$(git -C "$source_repo" rev-parse --verify "$base:pstack")
after=$(git -C "$source_repo" rev-parse --verify "$upstream:pstack")
if [[ $before == "$after" ]]; then
  echo 'No upstream pstack changes.'
  exit 0
fi

upstream=$(git -C "$source_repo" rev-list -1 --first-parent "$upstream" -- pstack/)
[[ $upstream =~ ^[0-9a-f]{40}$ ]]
if git -C "$source_repo" ls-tree -r "$upstream" -- pstack/ | grep -Ev '^100(644|755) '; then
  echo 'Only regular files are supported in pstack/.' >&2
  exit 1
fi
git -C "$source_repo" diff --raw --no-abbrev --no-renames "$base" "$upstream" -- pstack/ |
  while read -r old_mode _ blob _; do
    if [[ $old_mode != :000000 ]] && ! git cat-file -e "$blob"; then
      imported=$(git -C "$source_repo" cat-file blob "$blob" | git hash-object -w --stdin)
      [[ $imported == "$blob" ]]
    fi
  done
git -C "$source_repo" diff --binary --full-index --no-renames --no-ext-diff --no-textconv \
  --src-prefix=a/ --dst-prefix=b/ "$base" "$upstream" -- pstack/ |
  git apply --3way --index --whitespace=nowarn --include='pstack/*'

node scripts/generate-pstack-harness-trees.mjs
node scripts/generate-pstack-harness-trees.mjs --check
printf '%s\n' "$upstream" > "$stamp"
git add -- "$stamp" harness/pstack/.generated.json harness/pstack/README.md
git add --all --force -- harness/pstack/claude-code/ harness/pstack/codex/
git diff --cached --stat
tree=$(git write-tree)
if [[ -n ${GITHUB_OUTPUT:-} ]]; then
  echo "upstream=$upstream" >> "$GITHUB_OUTPUT"
  echo "tree=$tree" >> "$GITHUB_OUTPUT"
fi
