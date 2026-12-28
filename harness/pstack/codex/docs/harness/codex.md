# pstack in Codex

Use the upstream skill and playbook as the workflow. This guide replaces Cursor-specific mechanics, not the task. A skill's autonomy language grants **no additional permission**. Respect the user's scope, repository rules, sandbox and approval boundaries, including for delegation, commits, publishing, external services and persistent changes. Stop a dependent step if its prerequisite is unavailable; report the gap, never invent a result.

## Load only what the task needs

- Start at the absolute path of the **installed** `skills/<name>/SKILL.md` selected by Codex. Its directory is the base for that skill's scripts, references and relative links; two directories up is the plugin root. Resolve each further link from its referring file. Do not use the working project, an upstream checkout, a guessed cache, `.cursor/skills/`, `~/.cursor/plugins/` or a global instruction file to locate resources.
- `poteto-mode` remains the orchestrator. Read its Playbooks index, select the matching title and open only the needed file, e.g. [Bug fix](../../skills/poteto-mode/playbooks/bug-fix.md). Keep planning, assignment, evidence checks and integration with the lead. Use [the guide](../guide/README.md) and [README](../../README.md) locally, not GitHub copies.
- **Run another pstack skill**: for `/name` or a named skill, read the installed `skills/<name>/SKILL.md` when the requested workflow calls for it. Read each applicable `skills/principle-<title>/SKILL.md` in full before citing it. These are supporting instructions, not permission to implicitly launch an explicit-only workflow. Never assume a separate plugin or a Cursor command is installed.

## Tools and delegation

| Cursor wording | Codex action |
| --- | --- |
| `AskQuestion`, todolist | Ask in chat; use the available planning facility or a short checklist. |
| `Task`, `generalPurpose` | Delegate only when allowed and available. Use independent specialists in parallel for disjoint work; give each a goal, role, scope, constraints, evidence to return and installed resource paths. |
| `poteto-agent`, `comment-sicko` | Treat [poteto-agent](../../agents/poteto-agent.md) and [comment-sicko](../../agents/comment-sicko.md) as role briefs, not registered agent types. Supply the installed [worker instructions](../../skills/poteto-mode/worker.md), mode and adapter paths. Ignore Cursor discovery and model fields. |
| `readonly: true` or false | Use supported restrictions and explicit scope. Check changes. Do not delegate if necessary isolation cannot be enforced. |
| `environment: "cloud"`, local, `cloud_base_branch` | No cloud or branch switch implied. Use an authorized local context at the required revision or report why unavailable. |
| `run_in_background: true`, `resume`, `file_attachments` | Use available completion or continuation facilities only. Otherwise run sequentially, pass prior evidence and accessible paths; do not invent handles or attach private data. |
| `claude-`, `gemini-`, `grok-`, `gpt-`, other model slugs, `auto`, `inherit-parent` | Keep the user's chosen model and reasoning effort. Do not translate Cursor identifiers, force escalation or silently lower effort. Use only verified choices explicitly requested by the user. |

If delegation is unavailable or not authorized, perform each brief in sequence, separate implementation from review and **disclose that there was no independent review**. Do not claim parallelism or multiple models. Reproduce findings, inspect diffs, rerun the relevant verification, resolve disagreements and integrate only supported results.

## setup-pstack and Cursor-only features

`setup-pstack` is **session-only by default**. Discuss roles and budget, confirm choices and summarize them in chat. Do not read or write `.cursor/rules/`, `pstack-models.mdc`, global instructions or configuration as a substitute. Persist only if the current runtime's supported mechanism has been verified and the user approves the exact destination, scope and changes. Otherwise keep the mapping in this session.

Cursor Automations, Bugbot control, cloud workers, built-in PR tooling, `/loop` and `agent-transcripts` are not assumed available. Prefer an authorized equivalent (e.g. visible review threads, a bounded local check, or user-supplied context). Otherwise say what was skipped and why, then continue independent steps. Never fabricate a PR, secret, transcript, test pass or review.
