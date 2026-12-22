import fs from 'node:fs';
import path from 'node:path';
import { activePath, configDir, stateDir } from './paths.js';
import { listContexts, lookPath, readLook, readRuntime, writeLook, writeRuntime } from './contexts.js';

// Keys retired without a replacement: prism migrate removes them from every
// look, wallpaper pair and runtime scratch, and doctor reports them as pending
// migrations rather than unexplained orphans.
export const REMOVED = [
  'glass.aurora',
  'glass.inactive.aurora',
  'glass.auroraDriftHz',
  'glass.inactive.auroraDriftHz',
  'glass.auroraColorA',
  'glass.inactive.auroraColorA',
  'glass.auroraColorB',
  'glass.inactive.auroraColorB',
  'glass.bypass.aurora',
];

export function replacements(defs) {
  const map = new Map();
  for (const def of defs.values()) {
    if (def.replaces !== undefined) map.set(def.replaces, def);
  }
  return map;
}

export function removals(defs) {
  const replaced = replacements(defs);
  const set = new Set();
  for (const key of REMOVED) {
    if (defs.has(key)) throw new Error(`retired key ${key} is still defined`);
    if (replaced.has(key)) throw new Error(`retired key ${key} is also replaced by ${replaced.get(key).key}`);
    set.add(key);
  }
  return set;
}

export function convertValue(value, def) {
  const admitsZero = def.range !== undefined && def.range[0] <= 0 && def.range[1] >= 0;
  return value === 0 && admitsZero ? 0 : def.default;
}

export function migrateValues(values, defs) {
  const out = { ...values };
  const changes = [];
  for (const [from, def] of replacements(defs)) {
    if (!Object.hasOwn(out, from)) continue;
    const old = out[from];
    delete out[from];
    const kept = Object.hasOwn(out, def.key);
    if (!kept) out[def.key] = convertValue(old, def);
    changes.push({ from, to: def.key, old, value: out[def.key], kept });
  }
  for (const from of removals(defs)) {
    if (!Object.hasOwn(out, from)) continue;
    const old = out[from];
    delete out[from];
    changes.push({ from, to: null, old });
  }
  return { values: out, changes };
}

export function planMigration(defs) {
  const files = [];
  for (const name of [null, ...listContexts().profile]) {
    const document = readLook(name);
    const where = name === null ? 'base' : `profile ${name}`;
    const changes = [];
    const migrate = (values, location) => {
      const result = migrateValues(values, defs);
      changes.push(...result.changes.map((change) => ({ ...change, where: location })));
      return result.values;
    };
    document.values = migrate(document.values, where);
    for (const [id, pair] of Object.entries(document.wallpapers)) {
      pair.values = migrate(pair.values, `${where} / wallpaper ${id}`);
    }
    if (changes.length) files.push({ where, kind: 'look', name, path: lookPath(name), document, changes });
  }
  const runtime = readRuntime();
  const scratch = migrateValues(runtime.scratch, defs);
  if (scratch.changes.length) files.push({ where: 'scratch', kind: 'runtime', path: activePath(),
    document: { ...runtime, scratch: scratch.values }, changes: scratch.changes });
  return files;
}

export function backupDir(now) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return path.join(stateDir(), 'migrations', stamp);
}

function backupRelative(file) {
  if (file === activePath()) return path.join('state', path.basename(file));
  const relative = path.relative(configDir(), file);
  if (path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`)) {
    throw new Error(`backup source outside config directory: ${file}`);
  }
  return relative;
}

export function writeBackup(files, now, { unique = false } = {}) {
  fs.mkdirSync(path.dirname(backupDir(now)), { recursive: true });
  let backup;
  if (unique) backup = fs.mkdtempSync(backupDir(now) + '-');
  else {
    backup = backupDir(now);
    try { fs.mkdirSync(backup); }
    catch (error) {
      if (error.code === 'EEXIST') throw new Error(`backup ${backup} already exists`);
      throw error;
    }
  }
  for (const file of files) {
    const copy = path.join(backup, backupRelative(file.path));
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.copyFileSync(file.path, copy, fs.constants.COPYFILE_EXCL);
  }
  return backup;
}

export function writeMigrated(file) {
  if (file.kind === 'runtime') writeRuntime(file.document);
  else writeLook(file.name, file.document);
}
