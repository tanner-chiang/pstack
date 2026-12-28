import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const ROOT = join(import.meta.dirname, "../..");
const UPDATE = "scripts/update-pstack.mjs";
const GENERATE = "scripts/generate-pstack-harness-trees.mjs";
const TEST = "scripts/test/generate-pstack-harness-trees.test.mjs";
const UPSTREAM = "refs/remotes/upstream/main";
const STAMP = ".github/pstack-upstream";
const hasGit = spawnSync("git", ["--version"]).status === 0;

function write(root, path, content) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

function git(root, ...args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}

function fixture(context, checkout = false) {
  const root = mkdtempSync(join(tmpdir(), "pstack-update-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  for (const path of [UPDATE, GENERATE, "scripts/pstack", "pstack", ".claude-plugin/marketplace.json", ".agents/plugins/marketplace.json"]) {
    cpSync(join(ROOT, path), join(root, path), { recursive: true, filter: (file) => !file.endsWith("/node_modules") });
  }
  write(root, TEST, 'import { writeFileSync } from "node:fs"; writeFileSync("regression-ran", "yes");');
  write(root, "scripts/test/update-pstack.test.mjs", 'import "node:test";');
  if (checkout) {
    git(root, "init", "-q", "-b", "main");
    git(root, "config", "user.name", "Fixture");
    git(root, "config", "user.email", "test@example.com");
    git(root, "config", "core.hooksPath", "/dev/null");
    git(root, "config", "commit.gpgsign", "false");
    git(root, "add", "pstack/plugin.json");
    git(root, "commit", "-qm", "fixture base");
  }
  return root;
}

function update(root, status = 0) {
  const result = spawnSync(process.execPath, [UPDATE], { cwd: root, encoding: "utf8" });
  const output = result.stdout + result.stderr;
  assert.equal(result.status, status, output);
  return output;
}

function incoming(root, path) {
  const base = git(root, "commit-tree", "HEAD^{tree}", "-m", "independent upstream base");
  write(root, STAMP, base + "\n");
  write(root, path, "pending\n");
  git(root, "add", path);
  const sha = git(root, "commit-tree", git(root, "write-tree"), "-p", base, "-m", "incoming fixture");
  git(root, "update-ref", UPSTREAM, sha);
  return sha;
}

for (const checkout of [false, true]) {
  test(`without ${checkout ? "upstream/main" : "a checkout"}, run every local step and report upstream unknown`, { skip: checkout && !hasGit }, (context) => {
    const root = fixture(context, checkout);
    write(root, STAMP, "not a valid checkpoint\n");
    const output = update(root);
    assert.match(output, /WARNING: .*upstream status unknown/);
    assert.doesNotMatch(output, /Last imported/);
    assert.doesNotMatch(output, /upstream.*(synced|up to date)/i);
    for (const target of ["claude-code", "codex"]) {
      assert.ok(existsSync(join(root, "harness/pstack", target, "skills/poteto-mode/SKILL.md")));
      assert.ok(output.includes(`${target}: `));
    }
    assert.match(output, /pstack [\d.]+: \d+ added, 0 updated, 0 removed/);
    assert.match(output, /\d+ skills, \d+ explicit-only, \d+ adapter pointers/);
    assert.match(output, /harness\/pstack is up to date/);
    assert.ok(existsSync(join(root, "regression-ran")));
    assert.match(output, /tests passed.*not tested/);
    assert.match(output, /codex plugin add pstack@cursor-plugins/);
    const license = "harness/pstack/codex/LICENSE";
    write(root, license, "manual");
    assert.match(update(root, 1), /modified or unowned .*codex\/LICENSE/);
    assert.equal(readFileSync(join(root, license), "utf8"), "manual");
  });
}

test("unmerged index entries stop generation even with no tracking ref", { skip: !hasGit }, (context) => {
  const root = fixture(context, true);
  write(root, STAMP, "invalid\n");
  const blob = git(root, "rev-parse", "HEAD:pstack/plugin.json");
  execFileSync("git", ["update-index", "--index-info"], {
    cwd: root, input: `100644 ${blob} 2\tconflict.txt\n100644 ${blob} 3\tconflict.txt\n`,
  });
  const before = git(root, "ls-files", "-u");
  assert.match(update(root, 1), /Unresolved Git conflicts:\nconflict.txt/);
  assert.equal(git(root, "ls-files", "-u"), before);
  assert.ok(!existsSync(join(root, "harness")));
});

test("only pending upstream pstack changes block generation across unrelated histories", { skip: !hasGit }, (context) => {
  const root = fixture(context, true);
  git(root, "add", ".agents/plugins/marketplace.json");
  const head = git(root, "rev-parse", "HEAD");
  const sha = incoming(root, "pstack/skills/new-tool/SKILL.md");
  const output = update(root, 1);
  assert.ok(output.includes(sha));
  assert.match(output, /pending upstream\/main/);
  assert.match(output, /pstack\/skills\/new-tool\/SKILL.md/);
  assert.doesNotMatch(output, /\.agents\/plugins\/marketplace\.json/);
  assert.ok(!existsSync(join(root, "harness")));
  assert.equal(git(root, "rev-parse", "HEAD"), head);
  assert.equal(git(root, "rev-parse", UPSTREAM), sha);
});

test("a tracking ref needs a valid upstream checkpoint, not a shared Git ancestor", { skip: !hasGit }, (context) => {
  const root = fixture(context, true);
  incoming(root, "other/README.md");
  write(root, STAMP, git(root, "rev-parse", "HEAD"));
  assert.match(update(root, 1), /divergent .github\/pstack-upstream/);
  write(root, STAMP, "bogus");
  assert.match(update(root, 1), /Invalid .github\/pstack-upstream/);
  rmSync(join(root, STAMP));
  assert.match(update(root, 1), /Missing or divergent/);
  assert.ok(!existsSync(join(root, "harness")));
});

test("unrelated upstream changes and local-only edits do not trigger the incoming guard", { skip: !hasGit }, (context) => {
  const root = fixture(context, true);
  git(root, "add", ".agents/plugins/marketplace.json", "scripts/pstack");
  const sha = incoming(root, "third_party/unrelated/README.md");
  write(root, "pstack/skills/poteto-mode/references/local.md", "local\n");
  const output = update(root);
  assert.ok(output.includes(`Local upstream/main: ${sha}`));
  assert.doesNotMatch(output, /unknown/);
  assert.equal(readFileSync(join(root, "harness/pstack/codex/skills/poteto-mode/references/local.md"), "utf8"), "local\n");
});

test("generation, check and regression failures propagate and stop subsequent steps", (context) => {
  for (const [stage, status] of [["generate", 7], ["--check", 8], ["test", 1]]) {
    const root = fixture(context);
    write(root, GENERATE, `import { appendFileSync } from "node:fs";
      const stage = process.argv[2] ?? "generate";
      appendFileSync("calls", stage + "\\n");
      if (stage === "${stage}") process.exit(${status});`);
    write(root, TEST, 'import { appendFileSync } from "node:fs"; appendFileSync("calls", "test\\n"); process.exit(9);');
    const output = update(root, status);
    assert.doesNotMatch(output, /tests passed|After review/);
    const calls = ["generate", "--check", "test"];
    assert.deepEqual(readFileSync(join(root, "calls"), "utf8").trim().split("\n"), calls.slice(0, calls.indexOf(stage) + 1));
  }
});
