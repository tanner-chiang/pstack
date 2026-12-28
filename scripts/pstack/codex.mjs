import { readFileSync } from "node:fs";
import { join } from "node:path";

const MARKETPLACE = ".agents/plugins/marketplace.json";
const INSTALL = "docs/harness/codex-install.md";

function checkMarketplace(repo, plugin) {
  const catalog = JSON.parse(readFileSync(join(repo, MARKETPLACE), "utf8"));
  const matches = catalog.plugins?.filter((entry) => entry.name === plugin.name) ?? [];
  const expected = "./harness/pstack/codex";
  const source = matches[0]?.source;
  if (catalog.name !== "cursor-plugins" || matches.length !== 1 || source?.source !== "local" || source.path !== expected) {
    throw new Error(`${MARKETPLACE}: expected exactly one pstack@cursor-plugins local entry pointing to ${expected}`);
  }
}

function explicitPolicy(path, text) {
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(newline);
  const roots = new Set();
  const fields = new Set();
  let parent;
  let policy;
  let indent;
  for (const [index, line] of lines.entries()) {
    if (/^ *(?:#|$)/.test(line)) continue;
    const match = line.match(/^( *)([\w-]+):(?: +(.*))?$/);
    if (!match) {
      if (parent && parent !== "policy" && /^ +- +[\w-]+: /.test(line)) continue;
      throw new Error(`${path}: cannot safely merge openai.yaml at line ${index + 1}`);
    }
    const [, spaces, key, raw = ""] = match;
    if (/^[&*!|>\[{]/.test(raw) || (/^["']/.test(raw) && !/^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*') *(?:#.*)?$/.test(raw))) {
      throw new Error(`${path}: unsupported YAML value for ${key} at line ${index + 1}`);
    }
    const value = raw.replace(/(?:^| +)#.*$/, "").trim();
    if (!spaces) {
      if (roots.has(key) || value) throw new Error(`${path}: duplicate or unsupported YAML block ${key}`);
      roots.add(key);
      parent = key;
      if (key === "policy") policy = index;
    } else if (!parent) {
      throw new Error(`${path}: expected a top-level YAML mapping`);
    } else if (parent === "policy") {
      indent ??= spaces;
      if (spaces !== indent || fields.has(key) || !value) throw new Error(`${path}: ambiguous policy field ${key}`);
      fields.add(key);
      if (key === "allow_implicit_invocation" && value !== "false") {
        throw new Error(`${path}: allow_implicit_invocation conflicts with disable-model-invocation: true`);
      }
    }
  }
  if (fields.has("allow_implicit_invocation")) return text;
  const field = `${indent ?? "  "}allow_implicit_invocation: false`;
  if (policy === undefined) {
    const prefix = text && !text.endsWith(newline) ? text + newline : text;
    return prefix + ["policy:", field, ""].join(newline);
  }
  lines.splice(policy + 1, 0, field);
  return lines.join(newline);
}

export const codex = {
  id: "codex",
  label: "Codex",
  docs: [INSTALL],
  prepare({ repo, files, explicitOnly }) {
    checkMarketplace(repo, JSON.parse(files.get("plugin.json").bytes));
    const readme = files.get("README.md");
    const intro = "**Codex:** Run `codex plugin marketplace add .` from the repository root, then " +
      "`codex plugin add pstack@cursor-plugins`. See [installation and updates](./docs/harness/codex-install.md) " +
      "and the [Codex adapter](./docs/harness/codex.md) before using the upstream Cursor instructions below.";
    readme.bytes = Buffer.from(readme.bytes.toString().replace(/^(# .*)$/m, `$1\n\n${intro}`));
    for (const name of explicitOnly) {
      const path = `skills/${name}/agents/openai.yaml`;
      const existing = files.get(path);
      const text = explicitPolicy(path, existing?.bytes.toString() ?? "");
      files.set(path, { bytes: Buffer.from(text), executable: existing?.executable ?? false });
    }
  },
};
