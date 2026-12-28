# pstack

A standalone distribution of [Lauren Tan’s pstack](https://github.com/cursor/plugins/tree/main/pstack)
for Cursor, Claude Code and Codex. Only the upstream `pstack/` directory is synchronized.
This repository has its own Git history and does not bundle the other Cursor plugins.

Start with the [workflow guide](pstack/docs/guide/README.md) or the
[skill and playbook index](pstack/README.md#usage). For this distribution, use the installation
instructions here rather than the original marketplace in the upstream README.

## Install

**Codex**

```sh
codex plugin marketplace add tanner-chiang/pstack
codex plugin add pstack@cursor-plugins
```

Start a new session and try `$pstack:poteto-mode Reproduce the failing test, fix it and verify.`
For a local clone, use `codex plugin marketplace add .` instead of the first command.
If `cursor-plugins` is already registered, check `codex plugin marketplace list` before
switching sources. See [installation and updates](pstack/docs/harness/codex-install.md).

**Claude Code**

```text
/plugin marketplace add tanner-chiang/pstack
/plugin install pstack@cursor-plugins
```

Invoke `/pstack:poteto-mode`. The [Claude Code adapter](pstack/docs/harness/claude-code.md)
maps Cursor tools and roles. The marketplace name is shared with upstream; add only one source.

**Cursor** uses [pstack/](pstack/) directly, registered in
[the Cursor marketplace manifest](.cursor-plugin/marketplace.json).
The original Cursor install command is `/add-plugin pstack`.

## Updates

[Daily sync](../../actions/workflows/sync-pstack.yml) checks `cursor/plugins:main` at **03:17 UTC**.
When `pstack/` changes, it regenerates both packages, runs the Node.js 22 checks and opens
a pull request for human review. No full upstream merge, automatic approval or installation.

After a sync PR is merged, refresh a Git-based Codex installation:

```sh
codex plugin marketplace upgrade cursor-plugins
codex plugin add pstack@cursor-plugins
```

For a local marketplace, pull this repository with `git pull --ff-only` instead of the
marketplace upgrade. Start a new session after refreshing.

## Development

Edit [pstack/](pstack/), never [harness/pstack/](harness/pstack/). From the repository root:

```sh
node scripts/update-pstack.mjs
npm install --no-save ajv ajv-formats fast-check@4.5.3
node scripts/validate-plugins.mjs
node scripts/check-pstack-docs.mjs
node --test scripts/test/*.test.mjs
node --disable-warning=ExperimentalWarning --test pstack/skills/*/scripts/test/*.test.ts
```

The updater works offline. See the [maintenance guide](pstack/docs/harness/codex-install.md#maintain-this-repository)
for checkpoint handling, manual sync, adapter changes and generated-file recovery.

Upstream pstack: Copyright © 2026 Lauren Tan, [MIT license](pstack/LICENSE).
