#!/usr/bin/env node

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { codex } from "./pstack/codex.mjs";
import { renderTargets } from "./pstack/shared.mjs";
import { syncTrees } from "./pstack/sync.mjs";

const ROOT = join(import.meta.dirname, "..");
const COMMAND = "node scripts/generate-pstack-harness-trees.mjs";

export const claudeCode = {
  id: "claude-code",
  label: "Claude Code",
  prepare({ repo, files }) {
    const catalog = JSON.parse(readFileSync(join(repo, ".claude-plugin/marketplace.json"), "utf8"));
    const matches = catalog.plugins.filter((entry) => entry.name === "pstack");
    if (matches.length !== 1 || matches[0].source !== "./harness/pstack/claude-code") {
      throw new Error(".claude-plugin/marketplace.json: expected pstack at ./harness/pstack/claude-code");
    }
    files.set(".claude-plugin/plugin.json", files.get("plugin.json"));
  },
};

export const targets = [claudeCode, codex];

const README = `# pstack harness trees

Generated from \`pstack/\`. Do not edit this directory by hand. Cursor uses the source directly;
${targets.map(({ label, id }) => `[${label}](./${id}/)`).join(" and ")} are independent builds of the same skills,
roles, scripts, references, guide and license with their own adapter. Links to omitted
Cursor-only resources point to upstream GitHub instead.

Run \`node scripts/update-pstack.mjs\` from the repository root after integrating upstream.
For generation alone use \`${COMMAND}\`; add \`--check\` for read-only verification.
Review and version the outputs together with \`.generated.json\`, the ownership and digest index.
See [installation, maintenance and recovery](../../pstack/docs/harness/codex-install.md).
`;

function main(args) {
  if (args.length > 1 || (args.length && args[0] !== "--check")) throw new Error(`Usage: ${COMMAND} [--check]`);
  const check = args[0] === "--check";
  const { version, trees } = renderTargets(ROOT, targets);
  const { added, updated, removed, warnings } = syncTrees(ROOT, trees, README, { check });
  for (const warning of warnings) console.warn(`WARNING: ${warning}`);
  if (check) return console.log("harness/pstack is up to date.");
  console.log(`pstack ${version}: ${added} added, ${updated} updated, ${removed} removed`);
  for (const [id, stats] of trees) {
    console.log(`${id}: ${stats.skills} skills, ${stats.explicitOnly} explicit-only, ${stats.pointers} adapter pointers`);
  }
}

if (resolve(process.argv[1] ?? "") === import.meta.filename) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`FAIL ${error.message}`);
    process.exitCode = 1;
  }
}
