#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";

const ROOT = realpathSync(join(import.meta.dirname, ".."));
const UPSTREAM = "refs/remotes/upstream/main";
const STAMP = ".github/pstack-upstream";
const GENERATOR = "scripts/generate-pstack-harness-trees.mjs";

function git(args, missing = false) {
  const result = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  if (result.error) throw result.error;
  if (missing && result.status === 1) return null;
  if (result.status !== 0) throw new Error(result.stderr.trim() || `git ${args[0]} failed`);
  return result.stdout.trimEnd();
}

function checkGit() {
  if (!existsSync(join(ROOT, ".git"))) {
    console.warn("WARNING: no Git checkout; upstream status unknown. Checking local sources only.");
    return;
  }
  if (realpathSync(git(["rev-parse", "--show-toplevel"])) !== ROOT) throw new Error("Unexpected Git worktree root");
  const conflicts = git(["diff", "--name-only", "--diff-filter=U", "-z"]).split("\0").filter(Boolean);
  if (conflicts.length) throw new Error(`Unresolved Git conflicts:\n${conflicts.join("\n")}`);
  const sha = git(["rev-parse", "--verify", "--quiet", `${UPSTREAM}^{commit}`], true);
  if (!sha) {
    console.warn("WARNING: no local upstream/main; upstream status unknown. Checking local sources only.");
    return;
  }
  console.log(`Local upstream/main: ${sha}`);
  const checkpoint = join(ROOT, STAMP);
  const base = existsSync(checkpoint) ? readFileSync(checkpoint, "utf8").trim() : "";
  if (base && !/^[0-9a-f]{40}$/.test(base)) throw new Error(`Invalid ${STAMP}`);
  if (!base || git(["merge-base", "--is-ancestor", base, sha], true) === null) {
    throw new Error(`Missing or divergent ${STAMP}; review the sync checkpoint before updating.`);
  }
  console.log(`Last imported cursor/plugins pstack revision: ${base}`);
  const pending = git(["diff", "--name-only", "--no-renames", "-z", base, sha, "--", "pstack/"]).split("\0").filter(Boolean);
  if (pending.length) {
    throw new Error(`Use the pstack sync workflow for pending upstream/main changes first:\n${pending.join("\n")}`);
  }
}

function run(...args) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, args, { cwd: ROOT, stdio: "inherit", env });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    throw new Error(`node ${args.join(" ")} failed`);
  }
}

try {
  if (process.argv.length !== 2) throw new Error("Usage: node scripts/update-pstack.mjs");
  checkGit();
  run(GENERATOR);
  run(GENERATOR, "--check");
  run("--test", "--test-reporter=dot", "scripts/test/generate-pstack-harness-trees.test.mjs", "scripts/test/update-pstack.test.mjs");
  console.log("Local generation, --check and harness tests passed. Live model invocation and delegation not tested.");
  console.log("After review, refresh with: codex plugin add pstack@cursor-plugins (then start a new session).");
} catch (error) {
  console.error(`FAIL ${error.message}`);
  process.exitCode ||= 1;
}
