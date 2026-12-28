import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { isDeepStrictEqual } from "node:util";

const LINK = /\]\((?:<([^>\n]+)>|([^)\s]+))(?:\s+["'][^\n]*?["'])?\)/g;
const TERMS = [
  { key: "`Task`", re: /`Task`|\bTask (tool|subagent|call)/ },
  { key: "`AskQuestion`", re: /AskQuestion/ },
  { key: "todolist", re: /\btodo ?list\b/i },
  { key: "generalPurpose", re: /generalPurpose/ },
  { key: "poteto-agent", re: /poteto-agent/ },
  { key: "comment-sicko", re: /comment-sicko/ },
  { key: "`readonly: true`", re: /readonly: (true|false)|readonly\/Ask/ },
  { key: "`environment: \"cloud\"`", re: /environment: "(cloud|local)"/ },
  { key: "cloud_base_branch", re: /cloud_base_branch/ },
  { key: "`run_in_background: true`", re: /run_in_background/ },
  { key: "`resume`", re: /`resume`/ },
  { key: "`file_attachments`", re: /file_attachments/ },
  { key: "claude-", re: /\bclaude-[a-z]+-\d/ },
  { key: "gemini-", re: /\bgemini-\d/ },
  { key: "grok-", re: /\bgrok-\d/ },
  { key: "gpt-", re: /\bgpt-\d/ },
  { key: "inherit-parent", re: /inherit-parent/ },
  { key: "pstack-models.mdc", re: /pstack-models\.mdc/ },
  { key: ".cursor/skills/", re: /\.cursor\/skills/ },
  { key: "~/.cursor/plugins/", re: /\.cursor\/plugins|\.cursor-plugin/ },
  { key: ".cursor/rules/", re: /\.cursor\/rules|always-applied rule/ },
  { key: "agent-transcripts", re: /agent-transcripts|\.cursor\/projects/ },
  { key: "Cursor-only features", re: /Bugbot|Cursor [Aa]utomation|cursor\.(sh|com)\/automations|[Cc]loud [Aa]gent|built-in PR tool/ },
];
const ROUTE_KEY = "Run another pstack skill";
const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function readFile(root, path) {
  const full = join(root, path);
  const stat = lstatSync(full);
  if (!stat.isFile()) throw new Error(`Expected regular file: ${full}`);
  return { bytes: readFileSync(full), executable: Boolean(stat.mode & 0o111) };
}

function collect(root, dir, files) {
  if (!lstatSync(join(root, dir)).isDirectory()) throw new Error(`Expected directory: ${dir}`);
  for (const child of readdirSync(join(root, dir), { withFileTypes: true })) {
    if (child.name === ".DS_Store" || child.name === "node_modules") continue;
    const path = posix.join(dir, child.name);
    if (child.isDirectory()) collect(root, path, files);
    else files.set(path, readFile(root, path));
  }
}

function metadata(root, manifest) {
  const plugin = JSON.parse(manifest.bytes);
  const cursor = JSON.parse(readFile(root, ".cursor-plugin/plugin.json").bytes);
  for (const key of ["name", "version", "description", "author", "homepage", "repository", "license", "keywords"]) {
    if (!isDeepStrictEqual(plugin[key], cursor[key])) {
      throw new Error(`plugin.json and .cursor-plugin/plugin.json disagree on ${key}`);
    }
  }
  const required = [plugin.version, plugin.author?.name, plugin.license, plugin.description];
  if (plugin.name !== "pstack" || required.some((field) => typeof field !== "string" || !field.trim())) {
    throw new Error("Missing or invalid pstack metadata in plugin.json");
  }
  return plugin;
}

function frontmatter(path, text, skill) {
  const header = text.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!header) throw new Error(`${path}: missing or unterminated frontmatter`);
  const fields = new Map();
  let key;
  for (const line of header[1].split(/\r?\n/)) {
    if (/^\s*(#|$)/.test(line)) continue;
    if (key && /^ +/.test(line) && !["name", "disable-model-invocation"].includes(key)) {
      if (key === "description" && !/^[>|]/.test(fields.get(key)) && /^ +[\w-]+:/.test(line)) {
        throw new Error(`${path}: unexpected mapping in frontmatter description`);
      }
      fields.set(key, fields.get(key) + " " + line.trim());
      continue;
    }
    const match = line.match(/^([\w-]+):(?:[ \t]+(.*))?$/);
    if (!match || fields.has(match[1])) throw new Error(`${path}: invalid or duplicate frontmatter field: ${line}`);
    key = match[1];
    fields.set(key, (match[2] ?? "").trim());
  }
  const name = fields.get("name")?.replace(/\s+#.*$/, "").replace(/^(["'])(.*)\1$/, "$2");
  if (!SKILL_NAME.test(skill) || skill.length > 64 || name !== skill) {
    throw new Error(`${path}: invalid skill name ${JSON.stringify(name)}; expected folder name ${skill} (kebab-case, max 64)`);
  }
  const description = fields.get("description") ?? "";
  if (!description || /^(?:[>|][+-]?|["']\s*["']|null|~|true|false|#.*)$/i.test(description) ||
      /^[\[{*&!]/.test(description) || (/^["']/.test(description) && !/^(["']).+\1(?:\s+#.*)?$/.test(description))) {
    throw new Error(`${path}: invalid frontmatter description`);
  }
  const activation = fields.get("disable-model-invocation")?.replace(/\s+#.*$/, "");
  if (activation !== undefined && !/^(true|false)$/.test(activation)) {
    throw new Error(`${path}: disable-model-invocation must be true or false`);
  }
  return { explicitOnly: activation === "true", bodyStart: header[0].length };
}

function classify(files) {
  const skills = new Map();
  for (const [path, entry] of files) {
    const name = path.match(/^skills\/([^/]+)\/SKILL\.md$/)?.[1];
    if (!name) continue;
    skills.set(name, { path, ...frontmatter(path, entry.bytes.toString(), name), terms: new Set() });
  }
  if (!skills.size) throw new Error("No skills found in pstack/skills");
  for (const [path, entry] of files) {
    if (!path.startsWith("skills/") || !path.endsWith(".md")) continue;
    const name = path.split("/")[1];
    const skill = skills.get(name);
    if (!skill) throw new Error(`Missing skills/${name}/SKILL.md for ${path}`);
    const text = entry.bytes.toString();
    for (const { key, re } of TERMS) if (re.test(text)) skill.terms.add(key);
    for (const line of text.split("\n")) {
      for (const [, bold, command] of line.matchAll(/the \*\*([\w-]+)\*\* skill|`\/([\w-]+)`/g)) {
        const other = bold ?? command;
        if (other !== name && skills.has(other) && !line.includes(`(../${other}/`)) skill.terms.add(ROUTE_KEY);
      }
    }
  }
  return skills;
}

function rewriteLinks(root, files) {
  const included = new Set(["."]);
  for (const path of files.keys()) {
    for (let part = path; !included.has(part); part = posix.dirname(part)) included.add(part);
  }
  for (const [path, entry] of files) {
    if (!path.endsWith(".md")) continue;
    const text = entry.bytes.toString().replace(LINK, (link, angle, bare) => {
      const href = angle ?? bare;
      const raw = href.split(/[#?]/, 1)[0];
      if (!raw || /^[a-z][a-z0-9+.-]*:/i.test(raw)) return link;
      const dest = decodeURIComponent(raw);
      const target = posix.join(posix.dirname(path), dest).replace(/\/$/, "");
      if (dest.startsWith("/") || dest.includes("\\") || target === ".." || target.startsWith("../")) {
        throw new Error(`${path}: link leaves pstack: ${href}`);
      }
      if (included.has(target)) return link;
      const stat = lstatSync(join(root, target), { throwIfNoEntry: false });
      if (!stat || stat.isSymbolicLink()) throw new Error(`${path}: broken relative link to ${href}`);
      const kind = stat.isDirectory() ? "tree" : "blob";
      const url = `https://github.com/cursor/plugins/${kind}/main/pstack/${target.split("/").map(encodeURIComponent).join("/")}`;
      return link.replace(raw, url);
    });
    entry.bytes = Buffer.from(text);
  }
}

function render(repo, source, skills, target) {
  const root = join(repo, "pstack");
  const files = new Map();
  for (const [path, entry] of source) files.set(path, { ...entry, bytes: Buffer.from(entry.bytes) });
  const adapter = `docs/harness/${target.id}.md`;
  for (const path of [adapter, ...(target.docs ?? [])]) files.set(path, readFile(root, path));
  const guide = files.get(adapter).bytes.toString();
  const pointer = `In ${target.label}, read [the ${target.label} adapter](../../${adapter}) once per session before you follow this skill. ` +
    `It maps the Cursor names in pstack skills to ${target.label}.`;
  let pointers = 0;
  const explicitOnly = [];
  for (const [name, { path, terms, explicitOnly: explicit, bodyStart }] of skills) {
    if (explicit) explicitOnly.push(name);
    if (!terms.size) continue;
    for (const key of terms) {
      if (!guide.includes(key)) throw new Error(`${adapter}: no coverage for ${key}, used by ${name}`);
    }
    const entry = files.get(path);
    const original = entry.bytes.toString();
    const body = original.slice(bodyStart);
    if (!/^# /m.test(body)) throw new Error(`${path} uses Cursor names but has no H1`);
    const newline = body.includes("\r\n") ? "\r\n" : "\n";
    const wrapped = body.replace(/^# [^\r\n]*/m, (title) => title + newline + newline + pointer);
    entry.bytes = Buffer.from(original.slice(0, bodyStart) + wrapped);
    pointers++;
  }
  target.prepare?.({ repo, files, explicitOnly });
  rewriteLinks(root, files);
  return { files, skills: skills.size, explicitOnly: explicitOnly.length, pointers };
}

export function renderTargets(repo, targets) {
  const root = join(repo, "pstack");
  const source = new Map();
  for (const path of ["plugin.json", "LICENSE", "README.md"]) source.set(path, readFile(root, path));
  const { version } = metadata(root, source.get("plugin.json"));
  for (const dir of ["skills", "agents", "docs/guide"]) collect(root, dir, source);
  const skills = classify(source);
  const trees = new Map();
  for (const target of targets) {
    if (!SKILL_NAME.test(target.id) || trees.has(target.id)) throw new Error(`Invalid or duplicate target: ${target.id}`);
    trees.set(target.id, render(repo, source, skills, target));
  }
  return { version, trees };
}
