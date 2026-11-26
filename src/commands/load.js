// What a command reads before it runs: the definitions, the sink manifests, and a
// locked snapshot of the store.
import { loadDefs } from '../defs.js';
import { loadManifests } from '../manifest.js';
import { withLock } from '../lock.js';
import { loadStore } from '../layers.js';
import { defsDir, integrationsDir, lockPath } from '../paths.js';

export function load() {
  const defs = loadDefs(defsDir());
  return { defs, manifests: loadManifests(integrationsDir(), defs) };
}

// Every read of the store happens under the store lock: a slot and the file it
// names must come from the same write.
export const snapshot = (defs) => withLock(lockPath(), async () => loadStore(defs));
