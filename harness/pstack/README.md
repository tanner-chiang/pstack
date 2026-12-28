# pstack harness trees

Generated from `pstack/`. Do not edit this directory by hand. Cursor uses the source directly;
[Claude Code](./claude-code/) and [Codex](./codex/) are independent builds of the same skills,
roles, scripts, references, guide and license with their own adapter. Links to omitted
Cursor-only resources point to upstream GitHub instead.

Run `node scripts/update-pstack.mjs` from the repository root after integrating upstream.
For generation alone use `node scripts/generate-pstack-harness-trees.mjs`; add `--check` for read-only verification.
Review and version the outputs together with `.generated.json`, the ownership and digest index.
See [installation, maintenance and recovery](../../pstack/docs/harness/codex-install.md).
