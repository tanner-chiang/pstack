import { createHash, randomUUID } from "node:crypto";
import {
  closeSync, fchmodSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync,
  renameSync, rmdirSync, unlinkSync, writeFileSync,
} from "node:fs";
import { dirname, join, posix } from "node:path";

const INDEX = ".generated.json";
const OUT = "harness/pstack";
const LEGACY_README = "644:f68e37cf560e16d3da4d215860eba9161ef2e1d5c530bbff6b49c6329027f486";

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function mode(entry) {
  return entry.executable ? 0o755 : 0o644;
}

function validPath(path) {
  return path === "README.md" || (/^[a-z0-9]+(?:-[a-z0-9]+)*\//.test(path) && !/[\\:\x00-\x1f]/.test(path) &&
    path.split("/").every((part) => part && part !== "." && part !== ".." && part.toLowerCase() !== ".git"));
}

function encodeIndex(records) {
  const files = Object.fromEntries([...records.keys()].sort().map((path) => [path, records.get(path)]));
  const checksum = sha256(JSON.stringify(files));
  return Buffer.from(JSON.stringify({ version: 1, checksum, files }, null, 2) + "\n");
}

function readIndex(path) {
  const bytes = readFileSync(path);
  try {
    const records = new Map(Object.entries(JSON.parse(bytes).files));
    for (const [key, value] of records) {
      if (!validPath(key) || typeof value !== "string" || !/^(644|755):[0-9a-f]{64}$/.test(value)) throw new Error();
    }
    if (!records.has("README.md") || !encodeIndex(records).equals(bytes)) throw new Error();
    return records;
  } catch {
    throw new Error(`Invalid ${path}; restore the trusted index before regenerating.`);
  }
}

function inspect(repo, targets) {
  const root = join(repo, OUT);
  const files = new Map();
  const dirs = new Set();
  function visit(dir) {
    dirs.add(dir);
    for (const name of readdirSync(join(root, dir))) {
      const path = posix.join(dir, name);
      const full = join(root, path);
      const stat = lstatSync(full);
      if (stat.isDirectory()) {
        if (dir || targets.has(name)) visit(path);
        else dirs.add(path);
      } else if (!stat.isFile() || stat.nlink !== 1) {
        throw new Error(`Unsafe symlink, hard link or special file: ${OUT}/${path}`);
      } else {
        files.set(path, `${(stat.mode & 0o7777).toString(8)}:${sha256(readFileSync(full))}`);
      }
    }
  }
  for (const dir of [join(repo, "harness"), root]) {
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (!stat) return { files, dirs };
    if (!stat.isDirectory()) throw new Error(`Unsafe symlink or directory conflict: ${dir}`);
  }
  visit("");
  return { files, dirs };
}

function replace(path, entry) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = join(dirname(path), `.pstack-${randomUUID()}`);
  const fd = openSync(temporary, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, entry.bytes);
      fchmodSync(fd, mode(entry));
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, path);
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  }
}

function remove(root, path) {
  unlinkSync(join(root, path));
  for (let dir = posix.dirname(path); dir.includes("/"); dir = posix.dirname(dir)) {
    try {
      rmdirSync(join(root, dir));
    } catch (error) {
      if (error.code === "ENOTEMPTY" || error.code === "EEXIST") break;
      throw error;
    }
  }
}

export function syncTrees(repo, trees, readme, { check = false } = {}) {
  const root = join(repo, OUT);
  const wanted = new Map([["README.md", { bytes: Buffer.from(readme), executable: false }]]);
  for (const [target, tree] of trees) {
    for (const [path, entry] of tree.files) {
      const key = `${target}/${path}`;
      if (!validPath(key) || target.includes("/")) throw new Error(`Unsafe output path: ${key}`);
      wanted.set(key, entry);
    }
  }
  const { files, dirs } = inspect(repo, trees);
  const previous = files.has(INDEX) ? readIndex(join(root, INDEX)) : new Map([["README.md", LEGACY_README]]);
  const next = new Map();
  for (const [path, digest] of previous) {
    if (path !== "README.md" && !trees.has(path.split("/")[0])) next.set(path, digest);
  }
  for (const [path, entry] of wanted) next.set(path, `${mode(entry).toString(8)}:${sha256(entry.bytes)}`);
  const index = encodeIndex(next);
  wanted.set(INDEX, { bytes: index, executable: false });
  next.set(INDEX, `644:${sha256(index)}`);

  const writes = [];
  const removals = [];
  const conflicts = [];
  const warnings = [];
  const drift = [];
  for (const path of previous.keys()) {
    if (!wanted.has(path) && dirs.has(path)) conflicts.push(`directory replaced stale file ${OUT}/${path}`);
  }
  for (const path of wanted.keys()) {
    if (dirs.has(path)) conflicts.push(`directory at ${OUT}/${path}`);
    for (let parent = posix.dirname(path); parent !== "."; parent = posix.dirname(parent)) {
      if (files.has(parent) || wanted.has(parent)) conflicts.push(`file at ${OUT}/${parent} blocks ${path}`);
    }
    const current = files.get(path);
    if (current === next.get(path)) continue;
    drift.push(`${current ? "changed" : "missing"} ${OUT}/${path}`);
    if (current && (path === INDEX ? !current.startsWith("644:") : current !== previous.get(path))) {
      conflicts.push(`modified or unowned ${OUT}/${path}`);
    }
    writes.push(path);
  }
  for (const [path, current] of files) {
    if (wanted.has(path)) continue;
    drift.push(`extra ${OUT}/${path}`);
    if (!previous.has(path)) warnings.push(`preserved unknown file ${OUT}/${path}`);
    else if (current !== previous.get(path)) conflicts.push(`modified stale file ${OUT}/${path}`);
    else removals.push(path);
  }
  if (check && drift.length) throw new Error(`${OUT} is out of date:\n${drift.join("\n")}`);
  if (conflicts.length) throw new Error(`Generation conflicts; nothing written:\n${conflicts.join("\n")}`);
  if (!check) {
    for (const path of writes) if (path !== INDEX) replace(join(root, path), wanted.get(path));
    for (const path of removals) remove(root, path);
    if (writes.includes(INDEX)) replace(join(root, INDEX), wanted.get(INDEX));
  }
  const added = writes.filter((path) => !files.has(path)).length;
  return { added, updated: writes.length - added, removed: removals.length, warnings };
}
