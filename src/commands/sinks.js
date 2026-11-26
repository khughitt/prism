// Sink commands: apply renders the resolved state into the sinks; requirements reports
// what each sink needs installed.
import { writeResolved } from '../resolve.js';
import { fanOut, unmetRequirement } from '../fanout.js';
import { withLock } from '../lock.js';
import { loadStore } from '../layers.js';
import { lockPath } from '../paths.js';
import { load, snapshot } from './load.js';
import { report } from './outcome.js';

export async function apply({ positionals }, io) {
  const { defs, manifests } = load();
  const knownSinks = new Set(manifests.map((manifest) => manifest.sink));
  const unknown = positionals.find((sink) => !knownSinks.has(sink));
  if (unknown) throw new Error(`unknown sink ${unknown}`);
  const targets = positionals.length === 0
    ? manifests
    : manifests.filter((manifest) => positionals.includes(manifest.sink));

  let resolved;
  await withLock(lockPath(), async () => {
    resolved = writeResolved(loadStore(defs).params);
  });
  const changedKeys = [...new Set(targets.flatMap((manifest) =>
    manifest.binds.map((binding) => binding.param)))];
  return report(await fanOut({
    manifests: targets,
    resolved,
    changedKeys,
    runner: io.runner,
  }), io, changedKeys);
}

// doctor's requirement pass alone, for a machine that has not applied
// anything yet: dotfiles' setup preflight runs it before doctor could get
// past the generated files setup is about to create. A missing store
// resolves to the defaults, so `when` evaluates on a fresh machine.
export async function requirements(_inv, { emit }) {
  const { defs, manifests } = load();
  const { params } = await snapshot(defs);
  const unmet = manifests
    .map((manifest) => ({ sink: manifest.sink, requirement: unmetRequirement(manifest, { params }) }))
    .filter((entry) => entry.requirement);
  emit({ ok: unmet.length === 0, unmet }, unmet.length === 0
    ? 'requirements: ok\n'
    : unmet.map((entry) => `requirements: ${entry.sink}: ${entry.requirement}\n`).join(''));
  return unmet.length === 0 ? 0 : 1;
}
