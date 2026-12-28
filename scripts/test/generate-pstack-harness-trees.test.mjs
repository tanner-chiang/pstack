import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync, cpSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync,
  readFileSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";

import { claudeCode, targets } from "../generate-pstack-harness-trees.mjs";
import { codex } from "../pstack/codex.mjs";
import { renderTargets } from "../pstack/shared.mjs";
import { syncTrees } from "../pstack/sync.mjs";

const ROOT = join(import.meta.dirname, "../..");
const OUT = "harness/pstack";
const CLI = "scripts/generate-pstack-harness-trees.mjs";
const MARKETPLACE = ".agents/plugins/marketplace.json";
const SOURCE = join(ROOT, "pstack");
const text = (root, path) => readFileSync(join(root, path), "utf8");
const executable = (path) => Boolean(statSync(path).mode & 0o111);

function temporary(context) {
  const dir = mkdtempSync(join(tmpdir(), "pstack-test-"));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fixture(context) {
  const root = temporary(context);
  for (const path of ["pstack", "scripts/pstack", CLI, MARKETPLACE, ".claude-plugin/marketplace.json"]) {
    cpSync(join(ROOT, path), join(root, path), { recursive: true, filter: (file) => !file.endsWith("/node_modules") });
  }
  return root;
}

function write(root, path, content) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

function run(root, ...args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  return result.stdout + result.stderr;
}

function fail(root, ...args) {
  const result = spawnSync(process.execPath, [CLI, ...args], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  return result.stdout + result.stderr;
}

function paths(root) {
  return readdirSync(root, { recursive: true }).filter((path) => !path.split("/").some((part) => part === "node_modules" || part === ".DS_Store") &&
    lstatSync(join(root, path)).isFile()).sort();
}

function snapshot(root) {
  return paths(root).map((path) => {
    const full = join(root, path);
    const { ino, mtimeNs, mode } = statSync(full, { bigint: true });
    return [path, ino, mtimeNs, mode, createHash("sha256").update(readFileSync(full)).digest("hex")];
  });
}

test("each target renders independently with all skills, roles, principles, playbooks and dependencies", (context) => {
  const root = fixture(context);
  const inventory = paths(SOURCE).filter((path) => /^(skills|agents|docs\/guide)\//.test(path) || ["LICENSE", "plugin.json"].includes(path));
  const skills = inventory.filter((path) => /^skills\/[^/]+\/SKILL\.md$/.test(path));
  for (const name of ["poteto-mode", "setup-pstack", "arena", "swarm", "interrogate", "tdd", "statechart"]) {
    assert.ok(skills.includes(`skills/${name}/SKILL.md`));
  }
  assert.ok(skills.some((path) => path.startsWith("skills/principle-")));
  const both = renderTargets(root, targets);
  assert.equal(both.version, JSON.parse(text(SOURCE, "plugin.json")).version);
  for (const target of targets) {
    const single = renderTargets(root, [target]).trees;
    assert.deepEqual([...single.keys()], [target.id]);
    const tree = single.get(target.id);
    assert.deepEqual(tree, both.trees.get(target.id));
    assert.equal(tree.skills, skills.length);
    let pointers = 0;
    let explicitOnly = 0;
    for (const path of inventory) {
      const entry = tree.files.get(path);
      assert.ok(entry, path);
      assert.equal(entry.executable, executable(join(SOURCE, path)), path);
      const canonical = readFileSync(join(SOURCE, path));
      if (target === codex && path.endsWith("/agents/openai.yaml")) {
        for (const line of canonical.toString().split("\n")) assert.ok(entry.bytes.toString().includes(line), path);
        continue;
      }
      if (!path.endsWith(".md")) {
        assert.ok(entry.bytes.equals(canonical), path);
        continue;
      }
      const body = entry.bytes.toString();
      const pointer = `\n\nIn ${target.label}, read [the ${target.label} adapter](../../docs/harness/${target.id}.md) once per session before you follow this skill. It maps the Cursor names in pstack skills to ${target.label}.`;
      if (body.includes(pointer)) pointers++;
      const restored = body.replace(pointer, "").replace(/https:\/\/github.com\/cursor\/plugins\/(?:blob|tree)\/main\/pstack\/([^\s)]+)/g,
        (link, dest) => canonical.includes(link) ? link : relative(dirname(path), dest));
      assert.equal(restored, canonical.toString(), path);
      if (skills.includes(path) && /^disable-model-invocation:\s+true\s*(?:#.*)?$/m.test(canonical.toString().split("---")[1])) {
        explicitOnly++;
        const policy = tree.files.get(`${dirname(path)}/agents/openai.yaml`);
        if (target === codex) assert.match(policy.bytes.toString(), /^ +allow_implicit_invocation: false/m, path);
      }
    }
    assert.equal(tree.pointers, pointers);
    assert.equal(tree.explicitOnly, explicitOnly);
  }
  assert.ok(!existsSync(join(root, OUT)));
  const claude = both.trees.get(claudeCode.id).files;
  const openai = both.trees.get(codex.id).files;
  assert.deepEqual(claude.get(".claude-plugin/plugin.json"), claude.get("plugin.json"));
  assert.ok(!openai.has(".codex-plugin/plugin.json"));
  assert.match(openai.get("README.md").bytes.toString(), /codex plugin add pstack@cursor-plugins/);
  assert.ok(openai.has("docs/harness/codex-install.md"));
  openai.get("LICENSE").bytes.fill(0);
  assert.ok(claude.get("LICENSE").bytes.equals(readFileSync(join(SOURCE, "LICENSE"))));
});

test("installed poteto-mode resolves its adapter, bug-fix playbook, briefs, principles, peers and executable", (context) => {
  const root = fixture(context);
  const original = snapshot(join(root, "pstack"));
  run(root);
  assert.deepEqual(snapshot(join(root, "pstack")), original);
  const install = join(temporary(context), "installed");
  cpSync(join(root, OUT, "codex"), install, { recursive: true });
  renameSync(join(root, "pstack"), join(root, "hidden"));
  const mode = "skills/poteto-mode/SKILL.md";
  const body = text(install, mode);
  const adapter = join(dirname(mode), body.match(/\[the Codex adapter\]\(([^)]+)\)/)[1]);
  assert.equal(adapter, "docs/harness/codex.md");
  const guide = text(install, adapter);
  const playbook = join(dirname(adapter), guide.match(/\[Bug fix\]\(([^)]+)\)/)[1]);
  assert.equal(playbook, "skills/poteto-mode/playbooks/bug-fix.md");
  assert.match(text(install, playbook), /\*\*tdd\*\* skill/);
  for (const path of ["agents/poteto-agent.md", "skills/poteto-mode/worker.md", "skills/tdd/SKILL.md", "skills/principle-sequence-verifiable-units/SKILL.md"]) {
    assert.equal(text(install, path), text(SOURCE, path));
  }
  assert.match(guide, /session-only by default/);
  assert.match(guide, /no independent review/);
  assert.match(text(install, "skills/setup-pstack/SKILL.md"), /the Codex adapter/);
  execFileSync(join(install, "skills/show-me-your-work/scripts/log.sh"), ["decisions.tsv", "check", "install", "test", "isolated", "ok"], { cwd: root });
  assert.match(text(root, "decisions.tsv"), /\tcheck\tinstall\ttest\tisolated\tok/);
});

test("a new upstream skill is installed, updated and retired without a generator change", (context) => {
  const root = fixture(context);
  run(root);
  const dir = "skills/new-tool";
  const skill = "---\nname: new-tool\ndescription: A test tool\ndisable-model-invocation: true\n---\n\n# Tool\n\n[Details](references/use.md#usage)\n";
  const helper = `${dir}/scripts/hello`;
  write(root, `pstack/${dir}/SKILL.md`, skill);
  write(root, `pstack/${dir}/references/use.md`, "# Usage\n\nUse `AskQuestion` and [tdd](../../tdd/SKILL.md).\n");
  write(root, `pstack/${helper}`, "#!/bin/sh\necho hello\n");
  chmodSync(join(root, "pstack", helper), 0o755);
  run(root);
  const output = join(root, OUT);
  for (const { id, label } of targets) {
    const tree = join(output, id);
    assert.ok(text(tree, `${dir}/SKILL.md`).includes(`the ${label} adapter`));
    assert.equal(text(tree, `${dir}/references/use.md`), text(join(root, "pstack"), `${dir}/references/use.md`));
    assert.equal(execFileSync(join(tree, helper), { cwd: root, encoding: "utf8" }), "hello\n");
    assert.equal(existsSync(join(tree, dir, "agents/openai.yaml")), id === codex.id);
  }
  const generated = snapshot(output);
  assert.match(run(root), /0 added, 0 updated, 0 removed/);
  run(root, "--check");
  assert.deepEqual(snapshot(output), generated);
  write(root, `pstack/${dir}/SKILL.md`, skill.replace("# Tool", "# Updated"));
  chmodSync(join(root, "pstack", helper), 0o644);
  run(root);
  for (const { id } of targets) {
    assert.match(text(join(output, id), `${dir}/SKILL.md`), /# Updated/);
    assert.equal(executable(join(output, id, helper)), false);
  }
  rmSync(join(root, "pstack", dir), { recursive: true });
  assert.match(run(root), /[1-9]\d* removed/);
  for (const { id } of targets) assert.ok(!existsSync(join(output, id, dir)));
  run(root, "--check");
});

test("only Codex merges explicit activation; ambiguous YAML and contradictory policies fail closed", (context) => {
  const root = fixture(context);
  const path = "skills/poteto-mode/agents/openai.yaml";
  const display = 'interface:\n  display_name: "Poteto"\n';
  const policy = "policy:\n  allow_implicit_invocation: false\n";
  for (const [original, expected] of [
    [display, display + policy],
    [display + policy, display + policy],
    ["policy:\n  extra: true\n" + display, policy + "  extra: true\n" + display],
  ]) {
    write(root, `pstack/${path}`, original);
    const { trees } = renderTargets(root, [codex, claudeCode]);
    assert.equal(trees.get(codex.id).files.get(path).bytes.toString(), expected);
    assert.equal(trees.get(claudeCode.id).files.get(path).bytes.toString(), original);
  }
  for (const invalid of [
    "policy: {allow_implicit_invocation: true}", "policy:\n  allow_implicit_invocation: true", policy + policy,
    "policy: *defaults", "---\n" + policy + "...", "policy:\n  <<: *defaults", 'interface:\n  display_name: "incomplete',
    "policy:\n  allow_implicit_invocation: false\n  allow_implicit_invocation: true",
  ]) {
    write(root, `pstack/${path}`, invalid);
    assert.throws(() => renderTargets(root, [codex]), /openai\.yaml/);
  }
  assert.doesNotThrow(() => renderTargets(root, [claudeCode]));
});

test("frontmatter comments, multiline descriptions and CRLF survive pointer insertion", (context) => {
  const root = fixture(context);
  const path = "skills/demo/SKILL.md";
  const header = ["---", "# Comment", 'name: "demo"', "description: >-", "  Demo", "  skill.", "disable-model-invocation: true # explicit", "---", ""].join("\r\n");
  write(root, `pstack/${path}`, header + "# Demo\r\nUse `Task`.\r\n");
  for (const { files } of renderTargets(root, targets).trees.values()) {
    const generated = files.get(path).bytes.toString();
    assert.ok(generated.startsWith(header + "# Demo\r\n\r\nIn "));
    assert.ok(generated.endsWith("\r\nUse `Task`.\r\n"));
  }
});

test("marketplace validation is per target; CI also runs for marketplace-only changes", (context) => {
  const root = fixture(context);
  const workflow = text(ROOT, ".github/workflows/validate-plugins.yml");
  assert.match(workflow.split("jobs:")[0], /^      - "\.agents\/plugins\/marketplace\.json"$/m);
  assert.match(workflow, /node scripts\/generate-pstack-harness-trees\.mjs --check/);
  const catalog = JSON.parse(text(root, MARKETPLACE));
  catalog.plugins.unshift({ name: "other", source: { source: "local", path: "./other" } });
  const original = JSON.stringify(catalog);
  write(root, MARKETPLACE, original);
  run(root);
  assert.equal(text(root, MARKETPLACE), original);
  const plugin = catalog.plugins.find((entry) => entry.name === "pstack");
  for (const invalid of [
    { ...catalog, name: "other" }, { ...catalog, plugins: [] }, { ...catalog, plugins: [plugin, plugin] },
    { ...catalog, plugins: [{ ...plugin, source: { ...plugin.source, path: "./harness/pstack/claude-code" } }] },
    { ...catalog, plugins: [{ ...plugin, source: { ...plugin.source, source: "git" } }] },
  ]) {
    write(root, MARKETPLACE, JSON.stringify(invalid));
    assert.throws(() => renderTargets(root, [codex]), /marketplace\.json/);
  }
  assert.match(fail(root, "--check"), /marketplace\.json/);
  assert.doesNotThrow(() => renderTargets(root, [claudeCode]));
  write(root, MARKETPLACE, original);
  write(root, ".claude-plugin/marketplace.json", '{"plugins":[]}');
  assert.throws(() => renderTargets(root, [claudeCode]), /marketplace\.json/);
  assert.doesNotThrow(() => renderTargets(root, [codex]));
});

test("rejects malformed skills, missing adapter coverage, broken links and divergent metadata before writes", (context) => {
  const root = fixture(context);
  const path = "pstack/skills/example/SKILL.md";
  const valid = "---\nname: example\ndescription: Example\n---\n\n# Example\n";
  for (const [body, error] of [
    ["# Example", /frontmatter/], [valid.replace("example", "different"), /skill name/],
    [valid.replace("name:", "name: example\nname:"), /duplicate/],
    [valid.replace("description: Example", "description: ''"), /description/],
    [valid.replace("description: Example", "description: [bad"), /description/],
    [valid.replace("description: Example", "description:\n  disable-model-invocation: true"), /description/],
    [valid.replace("description:", "disable-model-invocation: maybe\ndescription:"), /disable-model-invocation/],
    [valid.replace("# Example", "Use `Task`"), /no H1/],
    [valid + "[missing](no-file.md)", /broken relative link/],
    [valid + "[outside](../../../README.md)", /leaves pstack/],
    [valid + '[missing](<missing file.md> "title")', /broken relative link/],
  ]) {
    write(root, path, body);
    assert.throws(() => renderTargets(root, targets), error);
  }
  write(root, path, valid + "Use the **tdd** skill.");
  const adapter = "pstack/docs/harness/codex.md";
  const guide = text(root, adapter);
  write(root, adapter, guide.replace("Run another pstack skill", "Unmapped"));
  assert.match(fail(root), /no coverage for Run another pstack skill/);
  write(root, adapter, guide);
  const manifest = "pstack/.cursor-plugin/plugin.json";
  write(root, manifest, JSON.stringify({ ...JSON.parse(text(root, manifest)), version: "0.0.1" }));
  assert.match(fail(root), /disagree on version/);
  assert.ok(!existsSync(join(root, OUT)));
});

test("--check lists content, mode, missing and extra files without writing; ordinary runs preserve unknowns", (context) => {
  const root = fixture(context);
  assert.match(fail(root, "--chek"), /Usage/);
  assert.match(fail(root, "--check", "--force"), /Usage/);
  assert.ok(!existsSync(join(root, OUT)));
  run(root);
  const out = join(root, OUT);
  write(out, "other-target/keep", "independent");
  run(root, "--check");
  write(out, "codex/notes.local", "keep");
  assert.match(run(root), /WARNING: preserved unknown file .*notes\.local/);
  assert.equal(text(out, "codex/notes.local"), "keep");
  write(out, "claude-code/LICENSE", "edited");
  chmodSync(join(out, "codex/plugin.json"), 0o755);
  unlinkSync(join(out, "codex/README.md"));
  const before = snapshot(out);
  const drift = fail(root, "--check");
  for (const path of ["claude-code/LICENSE", "codex/notes.local", "codex/plugin.json", "codex/README.md"]) {
    assert.ok(drift.includes(path), path);
  }
  assert.ok(!drift.includes("other-target"));
  assert.match(fail(root), /modified or unowned/);
  assert.deepEqual(snapshot(out), before);
});

function syncFixture(context) {
  const root = temporary(context);
  const out = join(root, OUT);
  const entry = (content) => ({ bytes: Buffer.from(content), executable: false });
  const files = new Map([["first", entry("old")], ["nested/last", entry("existing")]]);
  const sync = (check = false) => syncTrees(root, new Map([["test", { files }]]), "index", { check });
  sync();
  files.set("first", entry("new"));
  return { root, out, files, sync, entry };
}

test("single-target sync leaves sibling ownership and files intact", (context) => {
  const { root, out, sync, entry } = syncFixture(context);
  const sibling = new Map([["other", { files: new Map([["asset", entry("other")]]) }]]);
  syncTrees(root, sibling, "index");
  const before = snapshot(join(out, "other"));
  sync();
  sync(true);
  assert.deepEqual(snapshot(join(out, "other")), before);
  const ledger = JSON.parse(text(out, ".generated.json"));
  assert.ok(ledger.files["other/asset"] && ledger.files["test/first"]);
});

test("a changed stale file blocks both updates and removals; missing files are restored", (context) => {
  const { out, files, sync } = syncFixture(context);
  files.delete("nested/last");
  write(out, "test/nested/last", "manual");
  const before = snapshot(out);
  assert.throws(sync, /modified stale file.*nested\/last/);
  assert.deepEqual(snapshot(out), before);
  write(out, "test/nested/last", "existing");
  unlinkSync(join(out, "test/first"));
  sync();
  assert.equal(text(out, "test/first"), "new");
  assert.ok(!existsSync(join(out, "test/nested/last")));
});

test("corrupt, forged or absent index never authorizes removal or replacement", (context) => {
  const { out, files, sync } = syncFixture(context);
  files.delete("nested/last");
  const index = text(out, ".generated.json");
  write(out, "test/local", "existing");
  for (const damaged of ["{", "{}", index.replace("test/nested/last", "test/local"), index.replace("test/first", "test/../outside"), index.replace("644:", "755:")]) {
    write(out, ".generated.json", damaged);
    const before = snapshot(out);
    assert.throws(sync, /Invalid .*generated.json/);
    assert.throws(() => sync(true), /Invalid .*generated.json/);
    assert.deepEqual(snapshot(out), before);
  }
  unlinkSync(join(out, ".generated.json"));
  assert.throws(sync, /unowned/);
  assert.equal(text(out, "test/nested/last"), "existing");
  assert.equal(text(out, "test/local"), "existing");
});

test("preflight rejects symlinks, hard links and path conflicts before editing any file", (context) => {
  for (const scenario of ["ancestor", "directory", "symlink", "hardlink", "index", "directory-over-file", "file-over-directory", "duplicate", "unowned", "escape"]) {
    const { root, out, files, sync, entry } = syncFixture(context);
    const outside = join(root, "outside");
    write(root, "outside", "protected");
    const last = join(out, "test/nested/last");
    if (scenario === "ancestor" || scenario === "directory") {
      const dir = scenario === "ancestor" ? join(root, "harness") : dirname(last);
      renameSync(dir, dir + "-moved");
      symlinkSync(dir + "-moved", dir);
    } else if (scenario === "index") {
      unlinkSync(join(out, ".generated.json"));
      symlinkSync(outside, join(out, ".generated.json"));
    } else if (scenario === "duplicate") files.set("first/child", entry("blocked"));
    else if (scenario === "escape") files.set("../../outside", entry("blocked"));
    else if (scenario === "unowned") {
      write(out, "test/unowned", "local");
      files.set("unowned", entry("blocked"));
    } else if (scenario === "file-over-directory") {
      rmSync(dirname(last), { recursive: true });
      write(out, "test/nested", "local");
    } else {
      unlinkSync(last);
      if (scenario === "directory-over-file") mkdirSync(last);
      else if (scenario === "symlink") symlinkSync(outside, last);
      else linkSync(outside, last);
    }
    assert.throws(sync, /Unsafe|conflict/, scenario);
    assert.equal(text(out, "test/first"), "old", scenario);
    assert.equal(text(root, "outside"), "protected", scenario);
  }
});
