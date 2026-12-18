// The way back to a previous revision: drops from the store what that revision's
// definitions refuse, since it fails any resolve that meets such an entry. Driven
// by the previous definitions themselves, so it needs no list of what was added.
import fs from 'node:fs';
import path from 'node:path';
import { activePath } from './paths.js';
import { listContexts, lookPath, readLook, readRuntime } from './contexts.js';
import { assertPairLayout, writeBackup, writeMigrated } from './migrate.js';
import { validateValue } from './values.js';

function accepts(defs, key, value) {
  const def = defs.get(key);
  if (def === undefined) return false;
  try { validateValue(def, value); }
  catch { return false; }
  return true;
}

// files: what to write, as planMigration describes them. removed: every dropped
// entry with the layer it was in, enough to put each one back by hand.
export function planDowngrade(previousDefs) {
  assertPairLayout();
  const files = [];
  const removed = [];
  const keep = (values, where) => Object.fromEntries(Object.entries(values).filter(([key, value]) => {
    const accepted = accepts(previousDefs, key, value);
    if (!accepted) removed.push({ where, key, value });
    return accepted;
  }));
  for (const name of [null, ...listContexts().profile]) {
    const document = readLook(name);
    const where = name === null ? 'base' : `profile ${name}`;
    const before = removed.length;
    document.values = keep(document.values, where);
    for (const [id, pair] of Object.entries(document.wallpapers)) {
      pair.values = keep(pair.values, `${where} / wallpaper ${id}`);
    }
    if (removed.length > before) files.push({ where, kind: 'look', name, path: lookPath(name), document });
  }
  const runtime = readRuntime();
  const before = removed.length;
  const scratch = keep(runtime.scratch, 'scratch');
  if (removed.length > before) {
    files.push({ where: 'scratch', kind: 'runtime', path: activePath(), document: { ...runtime, scratch } });
  }
  return { files, removed };
}

// The caller holds the store lock. The originals and the removed entries are on
// disk before the first write; a run that failed part-way is simply run again.
export function runDowngrade(previousDefs, { now }) {
  const { files, removed } = planDowngrade(previousDefs);
  if (files.length === 0) return { backup: null, removed };
  const backup = writeBackup(files, now, { unique: true });
  fs.writeFileSync(path.join(backup, 'removed.json'), `${JSON.stringify(removed, null, 2)}\n`, { flag: 'wx' });
  for (const file of files) {
    try { writeMigrated(file); }
    catch (error) {
      throw new Error(`downgrade: ${file.where}: ${error.message}; the originals and removed.json are in ${backup}`);
    }
  }
  return { backup, removed };
}
