import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const ROOT = join(import.meta.dirname, "../..");
const PREPARE = ".github/scripts/prepare-pstack-sync.sh";
const STAMP = ".github/pstack-upstream";
const SKILL = "pstack/skills/sync-example";
const GENERATOR = "scripts/generate-pstack-harness-trees.mjs";

function repository(cwd) {
  mkdirSync(cwd);
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const read = (path) => readFileSync(join(cwd, path), "utf8");
  const write = (path, value) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), value);
  };
  const commit = (message) => {
    git("add", "-A");
    git("commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "test@example.com");
  git("config", "core.hooksPath", "/dev/null");
  git("config", "commit.gpgsign", "false");
  return { cwd, git, read, write, commit };
}

function fixture(context) {
  const temp = mkdtempSync(join(tmpdir(), "pstack-actions-"));
  context.after(() => rmSync(temp, { recursive: true, force: true }));
  const local = repository(join(temp, "repo"));
  const upstream = repository(join(temp, "upstream"));
  const output = join(temp, "outputs");
  const copy = (path, destination = local.cwd) => cpSync(join(ROOT, path), join(destination, path), {
    recursive: true, filter: (file) => !file.endsWith("/node_modules"),
  });
  copy("pstack", upstream.cwd);
  local.write(STAMP, upstream.commit("upstream source") + "\n");
  for (const path of ["pstack", PREPARE, GENERATOR, "scripts/pstack", ".claude-plugin/marketplace.json", ".agents/plugins/marketplace.json"]) copy(path);
  local.write("pstack/docs/harness/local.md", "standalone only\n");
  execFileSync(process.execPath, [GENERATOR], { cwd: local.cwd });
  local.commit("independent harness");
  const prepare = (success = true) => {
    writeFileSync(output, "");
    const result = spawnSync("bash", [PREPARE, join(upstream.cwd, ".git")], {
      cwd: local.cwd, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: output },
    });
    assert.equal(result.status === 0, success, result.stdout + result.stderr);
    const outputs = readFileSync(output, "utf8");
    if (!success) assert.equal(outputs, "");
    return outputs;
  };
  return { ...local, temp, prepare, upstream };
}

test("sync stages only pstack and its regenerated packages, then advances from the merged checkpoint", (context) => {
  const { cwd, temp, git, read, commit, prepare, upstream } = fixture(context);
  upstream.write("unrelated/plugin.json", "unrelated");
  upstream.write(GENERATOR, "throw new Error('do not import tools');");
  upstream.write("harness/pstack/codex/LICENSE", "upstream output");
  upstream.write(`${SKILL}/SKILL.md`, "---\nname: sync-example\ndescription: Example\ndisable-model-invocation: true\n---\n# Example\n");
  upstream.write(`${SKILL}/scripts/helper`, "#!/bin/sh\necho first\n");
  chmodSync(join(upstream.cwd, SKILL, "scripts/helper"), 0o755);
  const source = upstream.commit("add skill");
  upstream.write("unrelated/plugin.json", "updated unrelated plugin");
  upstream.commit("unrelated plugin");
  const outputs = prepare();
  const tree = git("write-tree");
  assert.equal(outputs, `upstream=${source}\ntree=${tree}\n`);
  assert.equal(read(STAMP).trim(), source);
  assert.notEqual(spawnSync("git", ["cat-file", "-e", source], { cwd }).status, 0);
  assert.equal(read("pstack/docs/harness/local.md"), "standalone only\n");
  assert.ok(!existsSync(join(cwd, "unrelated")));
  assert.equal(read("harness/pstack/codex/LICENSE"), read("pstack/LICENSE"));
  for (const target of ["claude-code", "codex"]) {
    const helper = `harness/pstack/${target}/skills/sync-example/scripts/helper`;
    assert.equal(execFileSync(join(cwd, helper), { encoding: "utf8" }), "first\n");
  }
  const patch = execFileSync("git", ["diff", "--cached", "--binary", "--full-index", "--no-renames"], { cwd });
  const env = { ...process.env, GIT_INDEX_FILE: join(temp, "publish-index") };
  execFileSync("git", ["read-tree", "HEAD"], { cwd, env });
  execFileSync("git", ["apply", "--cached", "--include=pstack/*", "--include=harness/pstack/*", `--include=${STAMP}`], { cwd, env, input: patch });
  assert.equal(execFileSync("git", ["write-tree"], { cwd, env, encoding: "utf8" }).trim(), tree);
  commit("accept first PR");
  assert.equal(prepare(), "");
  upstream.write("other-plugin/file", "ignored");
  upstream.commit("another unrelated change");
  assert.equal(prepare(), "");
  assert.equal(git("status", "--porcelain"), "");
  upstream.write(`${SKILL}/scripts/helper`, "#!/bin/sh\necho second\n");
  chmodSync(join(upstream.cwd, SKILL, "scripts/helper"), 0o644);
  const next = upstream.commit("update helper and drop executable bit");
  assert.ok(prepare().includes(next));
  for (const target of ["claude-code", "codex"]) {
    const helper = `harness/pstack/${target}/skills/sync-example/scripts/helper`;
    assert.match(read(helper), /second/);
    assert.equal(statSync(join(cwd, helper)).mode & 0o111, 0);
  }
  commit("accept second PR");
  rmSync(join(upstream.cwd, SKILL), { recursive: true });
  upstream.commit("retire skill");
  prepare();
  for (const target of ["claude-code", "codex"]) {
    assert.ok(!existsSync(join(cwd, "harness/pstack", target, "skills/sync-example/SKILL.md")));
  }
});

test("dirty trees and invalid checkpoints stop before importing files", (context) => {
  const { git, read, write, commit, prepare, upstream } = fixture(context);
  const license = read("pstack/LICENSE");
  upstream.write("pstack/LICENSE", "incoming\n");
  upstream.commit("update license");
  write("local", "do not touch");
  prepare(false);
  assert.equal(read("local"), "do not touch");
  write(STAMP, "not a commit\n");
  commit("invalid checkpoint");
  prepare(false);
  const unrelated = upstream.git("commit-tree", "HEAD^{tree}", "-m", "unrelated history");
  write(STAMP, unrelated + "\n");
  commit("checkpoint outside main history");
  prepare(false);
  assert.equal(read("pstack/LICENSE"), license);
  assert.equal(git("status", "--porcelain"), "");
});

test("three-way merge preserves independent edits even when the base blob is absent locally", (context) => {
  const { cwd, read, write, commit, prepare, upstream } = fixture(context);
  const path = "docs/guide/sync-example.md";
  const guide = `pstack/${path}`;
  upstream.write(guide, "# Guide\n\nOriginal\n");
  const base = upstream.commit("add guide");
  write(STAMP, base + "\n");
  write(guide, "# Local title\n\nOriginal\n");
  commit("customize title in standalone snapshot");
  const blob = upstream.git("rev-parse", `${base}:${guide}`);
  assert.notEqual(spawnSync("git", ["cat-file", "-e", blob], { cwd }).status, 0);
  upstream.write(guide, "# Guide\n\nUpdated\n");
  const next = upstream.commit("revise body");
  assert.ok(prepare().includes(next));
  for (const root of ["pstack", "harness/pstack/claude-code", "harness/pstack/codex"]) {
    assert.equal(read(join(root, path)), "# Local title\n\nUpdated\n");
  }
});

test("upstream symlinks cannot produce a candidate or advance the checkpoint", (context) => {
  const { read, prepare, upstream } = fixture(context);
  const before = read(STAMP);
  symlinkSync("LICENSE", join(upstream.cwd, "pstack/unsafe"));
  upstream.commit("non-regular source");
  prepare(false);
  assert.equal(read(STAMP), before);
});

test("a three-way source conflict yields no publishable tree", (context) => {
  const { git, read, write, commit, prepare, upstream } = fixture(context);
  const before = read("harness/pstack/codex/LICENSE");
  write("pstack/LICENSE", "local\n");
  commit("local change");
  upstream.write("pstack/LICENSE", "incoming\n");
  upstream.commit("conflicting license");
  prepare(false);
  assert.match(git("ls-files", "-u"), /pstack\/LICENSE/);
  assert.equal(read("harness/pstack/codex/LICENSE"), before);
});
