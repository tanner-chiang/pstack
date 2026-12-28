# Install pstack for Codex

Use a Codex CLI with `plugin marketplace add` and `plugin add`. Check `codex plugin marketplace list` first. This repository keeps the name `cursor-plugins` for compatibility. If it already points to another checkout, review which plugins depend on that source before switching. Do not register two sources under the same name.

For a Git marketplace, run `codex plugin marketplace add tanner-chiang/pstack` followed by `codex plugin add pstack@cursor-plugins`. Alternatively, from a local clone of this repository:

```sh
node scripts/generate-pstack-harness-trees.mjs --check
codex plugin marketplace add .
codex plugin add pstack@cursor-plugins
codex plugin list --marketplace cursor-plugins
```

Start a fresh session in your working project. Type `$` to select a skill or enter a namespaced mention, for example:

```text
$pstack:poteto-mode Reproduce the failing test, fix the cause, and verify. Do not commit or open a PR.
$pstack:setup-pstack Discuss roles for this session only. Do not write settings.
```

Use the [Codex adapter](./codex.md) rather than the upstream Cursor setup, model or autonomy defaults. Installed skills resolve the adapter, playbooks and other resources relative to the selected `SKILL.md`. Keep a local marketplace checkout for future refreshes, not as a runtime dependency.

## Compatibility

| Layer | Behavior |
| --- | --- |
| Native | Root `plugin.json`, `skills/<name>/SKILL.md`, local marketplace and `$pstack:<name>`. The [portable plugin format](https://developers.openai.com/plugins/build/plugins) requires no second Codex manifest. |
| Build time | Both packages copy the upstream files, license and attribution. Pointers after the first heading identify the adapter. Links to omitted Cursor resources go to GitHub. Codex maps `disable-model-invocation: true` to [skill policy](https://developers.openai.com/codex/skills/) in `agents/openai.yaml`; the original frontmatter stays intact. |
| Adapted | `poteto-mode` selects a playbook; read the relevant principles and peer skills on demand. Roles are briefs. Keep the user's model and reasoning effort. Verify and integrate evidence in the lead session. |
| Conditional | Use authorized parallel delegation when available; otherwise run the briefs sequentially and disclose the missing independent review. Scripts still need their own interpreters and tools. |
| Not portable | Cursor automation, cloud workers, transcripts and model rules do not transfer. Use available, authorized equivalents or report skipped steps. Setup stays in-session unless a supported mechanism and the exact scope are confirmed. |

**Verification boundary.** Codex CLI 0.180.0 installed the local package in a temporary `CODEX_HOME`. With the source hidden, `skills/list` discovered the complete namespaced inventory and the installed logging helper ran. The initial model-visible list excluded explicit-only skills. With a local test response in place of a model, `codex exec` injected each example's skill and adapter pointer for the explicit mention, not the mode for a plain-text mention. These checks establish packaging and selection, not live model behavior, persistence safety or independent review.

## Maintain this repository

Cursor consumes `pstack/` directly. It is the **only source** for both generated packages. The source is Lauren Tan's pstack (see [LICENSE](../../LICENSE)). Never copy one release into the other. Edit skills, scripts, playbooks, roles, references, guides and adapter documents in `pstack/`. This repository owns the Codex adapter, platform registrations and build tooling. Version both release trees together with their shared generated README and index.

### Scheduled GitHub sync

The sync workflow is restricted to the default branch of `tanner-chiang/pstack`. Under **Settings → Actions → General → Workflow permissions**, allow GitHub Actions to create and approve pull requests. The workflow only creates PRs; it never approves or merges them. No personal access token is needed.

- **Actions → Sync pstack from upstream → Run workflow** on the default branch starts a dry run by default. Inspect the proposed diff summary and validation logs. Uncheck `dry_run` to propose a PR immediately. The daily run at **03:17 UTC** proposes changes automatically.
- A temporary, blob-filtered bare clone supplies the upstream history. The job compares the `pstack/` trees at `.github/pstack-upstream` and `cursor/plugins:main`. It applies only the source delta with a three-way merge, using the original file contents where local edits differ. Other plugins, upstream harnesses and upstream build tooling are not imported.
- The checkpoint records the last imported upstream commit that changed `pstack/`. Merge it with the source and generated changes, even if squashing. No shared ancestor or local upstream remote is needed. Never merge the monorepo into this repository.
- Both packages are regenerated and tested without write access. A separate job can propose the verified tree without executing imported code. A dry run also tests the current tree if there is no change. No source change means no PR. Review any open `automation/pstack-` PR before expecting another.

### Manual sync and refresh

Normally, review and merge the sync PR, then refresh the marketplace. For a Git marketplace run `codex plugin marketplace upgrade cursor-plugins`; for a local marketplace run `git pull --ff-only` in the clean checkout. In either case, rerun `codex plugin add pstack@cursor-plugins` and start a new session.

To reproduce the import manually, use Node.js 22 and a clean, disposable clone of **this** repository on a review branch. The helper stages changes; it does not commit or push. The separate bare clone can be discarded after the review.

```sh
git status --short --branch
scratch=$(mktemp -d)
git clone --bare --single-branch --branch main --no-tags --filter=blob:none \
  https://github.com/cursor/plugins.git "$scratch/cursor-plugins.git"
bash .github/scripts/prepare-pstack-sync.sh "$scratch/cursor-plugins.git"
node scripts/update-pstack.mjs
git diff --cached --stat
```

Stop on conflicts, invalid history or failed checks. Inspect `git status` and the upstream delta. Reconcile conflicts in the source, not the generated trees. If necessary, fix local adaptations in a separate reviewed change and repeat the import in a fresh clone. Never advance the checkpoint to hide a failure. Restore an invalid checkpoint from the matching trusted source revision. If upstream history was rewritten, verify the mapping to the original source tree before choosing a replacement.

The updater checks for unresolved conflicts and, if a **local** `upstream/main` ref exists, compares only `pstack/` against the checkpoint. With no checkout or tracking ref it reports upstream status unknown and still generates, checks drift and runs harness regression tests offline. It never fetches or updates installations. An ordinary new `skills/<name>/SKILL.md` with matching name and description, relative links, helpers and references needs no generator edit. Check the executable bit and review `git status --short` and the full staged diff. Before proposing changes, run the remaining CI checks:

```sh
npm install --no-save ajv ajv-formats fast-check@4.5.3
node scripts/validate-plugins.mjs
node scripts/check-pstack-docs.mjs
node --test scripts/test/*.test.mjs
node --disable-warning=ExperimentalWarning --test pstack/skills/*/scripts/test/*.test.ts
```

### Where to make changes

| Repository path | Edit when |
| --- | --- |
| `scripts/generate-pstack-harness-trees.mjs` | Register a target, adjust CLI reporting or change shared generated maintenance text. No arguments builds both targets; `--check` only compares. |
| `scripts/pstack/shared.mjs` | Change common discovery, frontmatter checks, metadata, links or Cursor terminology detection. It renders independent in-memory trees. |
| `pstack/docs/harness/<target>.md` | A new Cursor tool, field, path, model convention or workflow assumption needs a mapping or fallback. Add new shared detection terms when necessary and check both adapters. Do not duplicate prompts. |
| `scripts/pstack/codex.mjs` | A verified Codex policy, metadata, packaging or README difference requires code. Keep `.agents/plugins/marketplace.json` pointing to `./harness/pstack/codex`. |
| `scripts/pstack/sync.mjs` | Change ownership, conflict preflight, atomic file replacement or drift handling. |
| `scripts/update-pstack.mjs` | Change Git guardrails or local validation steps. Run `node --test scripts/test/*.test.mjs` and `node scripts/check-pstack-docs.mjs` for broader coverage. |
| `.github/scripts/prepare-pstack-sync.sh`, `.github/workflows/sync-pstack.yml` | Change the scoped upstream import, schedule or PR checks. Exercise independent histories in `scripts/test/sync-pstack-upstream.test.mjs`. |

### Conflicts and recovery

- `harness/pstack/.generated.json` records sorted paths, SHA-256 digests and file modes plus an integrity checksum. It detects accidental corruption, not malicious changes: review it like code. Do not edit it or recalculate checksums to silence drift.
- Generation preflights both packages before writing. Only an unchanged, previously owned stale file may be removed. Unexpected files survive with a warning; `--check` lists them as drift. Unmanaged sibling target directories are out of scope. Move local work outside the generated targets, port intended edits to the source and review the diff. Resolve symlinks, hard links or file/directory collisions manually.
- Back up local work first. Restore a damaged index **and matching outputs** from the same trusted revision or backup. With no index, matching files can be adopted, but unknown stale files cannot be deleted automatically. If no trusted baseline exists, move the affected outputs and index to a safe backup, regenerate from reviewed sources, then compare with the backup. Never clear the shared output directory.
- Ambiguous or conflicting activation policy blocks generation. Keep existing metadata in ordinary YAML block mappings and use a single boolean `policy.allow_implicit_invocation: false` for explicit-only skills. Fix the source, not the copy. Re-run the updater and inspect the results.
