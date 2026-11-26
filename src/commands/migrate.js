// The migrate command: rewrites the store to the current definitions, or its pairs to
// the current layout.
import { withLock } from '../lock.js';
import { planMigration, writeBackup, writeMigrated, runPairMigration } from '../migrate.js';
import { configDir, lockPath } from '../paths.js';
import { load } from './load.js';

export async function migrate({ positionals }, { print, json, emit }) {
  const { defs } = load();
  if (positionals[0] === 'pairs') {
    await withLock(lockPath(), async () => runPairMigration(defs, { print: (text) => { if (!json) print(text); } }));
    return 0;
  }
  // Pretty mode streams: the backup line lands before any write, then each file as
  // it is rewritten, so a failure part-way leaves what landed on the screen. Under
  // --json the one object is emitted after the lock, and a failure names the
  // migrated files in its detail instead.
  const line = (text) => { if (!json) print(text); };
  const changeLine = (where, change) => (change.kept
    ? `migrate: ${change.where ?? where}: ${change.from} ${JSON.stringify(change.old)} removed; ${change.to} ${JSON.stringify(change.value)} kept\n`
    : `migrate: ${change.where ?? where}: ${change.from} ${JSON.stringify(change.old)} -> ${change.to} ${JSON.stringify(change.value)}\n`);
  const migrated = await withLock(lockPath(), async () => {
    const files = planMigration(defs);
    if (files.length === 0) return { backup: null, files: [] };
    const backup = writeBackup(files, new Date());
    const restore = 'copy ' + [
      files.some((file) => file.kind === 'look') && `config files back over ${configDir()}`,
      files.some((file) => file.kind === 'runtime') && 'state/active.json back to the runtime document',
    ].filter(Boolean).join(' and ') + ' to undo';
    line(`migrate: backup ${backup}\n`);
    const done = [];
    for (const file of files) {
      try {
        writeMigrated(file);
      } catch (error) {
        const landed = json
          ? (done.length === 0 ? 'no file is migrated;' : `migrated: ${done.map((f) => f.where).join(', ')};`)
          : 'the files reported above are migrated,';
        throw new Error(`migrate: ${file.where}: ${error.message}; ${landed} this one and those after it are not; `
          + `the originals are in ${backup} — ${restore}`);
      }
      done.push({ where: file.where, changes: file.changes });
      for (const change of file.changes) line(changeLine(file.where, change));
    }
    return { backup, files: done };
  });
  if (migrated.files.length === 0) {
    emit(migrated, 'migrate: nothing to migrate\n');
    return 0;
  }
  emit(migrated, "migrate: done — run 'prism apply' to hand the new keys to the sinks\n");
  return 0;
}
