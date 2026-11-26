// Parameter commands: set, unset and reset edit scratch (or base with --base); get and
// list read the resolved values.
import { isDeepStrictEqual } from 'node:util';
import { readValues, writeValues, parseCliValue, validateValue } from '../values.js';
import { resolveLayered, writeResolved } from '../resolve.js';
import { fanOut } from '../fanout.js';
import { withLock } from '../lock.js';
import { loadStore, loadLayers, withScratch } from '../layers.js';
import { readActive } from '../contexts.js';
import { readScratch, writeScratch } from '../scratch.js';
import { planReset, visibleGroups } from '../reset.js';
import { assertPairLayout } from '../migrate.js';
import { lockPath } from '../paths.js';
import { load, snapshot } from './load.js';
import { report, UNCHANGED } from './outcome.js';

export async function set({ positionals, options }, io) {
  const [key, text] = positionals;
  const toBase = options.base === true;
  const { defs, manifests } = load();
  const def = defs.get(key);
  if (!def) throw new Error(`unknown param ${key}`);
  const value = parseCliValue(def, text);
  validateValue(def, value);

  let resolved;
  await withLock(lockPath(), async () => {
    const store = loadStore(defs);
    if (toBase) {
      const values = { ...store.base };
      if (isDeepStrictEqual(value, def.default)) delete values[key];
      else values[key] = value;
      writeValues(values);
    } else {
      // Normalized: a value the fold beneath already shows is no edit,
      // so dragging back to where a slider started leaves nothing behind.
      const scratch = { ...store.scratch };
      if (isDeepStrictEqual(value, store.beneath[key])) delete scratch[key];
      else scratch[key] = value;
      writeScratch(scratch);
    }
    resolved = writeResolved(loadStore(defs).params);
  });

  return report(await fanOut({ manifests, resolved, changedKeys: [key], runner: io.runner }), io, [key]);
}

export async function unset({ positionals, options }, io) {
  const [key] = positionals;
  const toBase = options.base === true;
  const { defs, manifests } = load();
  let resolved;

  await withLock(lockPath(), async () => {
    assertPairLayout();
    const active = readActive();
    const layers = loadLayers(active);
    const base = readValues();
    const scratch = readScratch();
    const held = toBase ? base : scratch;
    const orphan = !defs.has(key) && Object.hasOwn(held, key);
    if (!defs.has(key) && !orphan) throw new Error(`unknown param ${key}`);
    if (!Object.hasOwn(held, key)) {
      throw new Error(toBase ? `${key}: not set in base` : `${key}: not edited`);
    }
    const values = { ...held };
    delete values[key];
    resolveLayered(defs, toBase ? values : base, withScratch(layers, toBase ? scratch : values));
    if (toBase) writeValues(values);
    else writeScratch(values);
    resolved = writeResolved(loadStore(defs).params);
  });

  return report(await fanOut({ manifests, resolved, changedKeys: [key], runner: io.runner }), io, [key]);
}

export async function reset({ positionals, options }, io) {
  const [mode] = positionals;
  const toBase = options.base === true;
  const group = options.group ?? null;
  const { defs, manifests } = load();
  const groups = visibleGroups(defs);
  if (group !== null && !groups.has(group)) {
    throw new Error(`unknown group ${group}; groups with visible parameters: ${[...groups].sort().join(', ')}`);
  }

  let resolved = null;
  let changedKeys = [];
  await withLock(lockPath(), async () => {
    const store = loadStore(defs);
    // --base targets base and compares against base alone: an overlay
    // that happens to sit at the neutral must not block a base change
    // the user asked for by name. Otherwise the target is scratch.
    const held = toBase ? store.base : store.scratch;
    const effective = toBase ? resolveLayered(defs, store.base, []).params : store.params;
    const beneath = toBase ? resolveLayered(defs, {}, []).params : store.beneath;
    const plan = planReset({ defs, mode, group, held, effective, beneath });
    changedKeys = plan.changedKeys;
    if (changedKeys.length === 0) return;
    if (toBase) writeValues(plan.values);
    else writeScratch(plan.values);
    resolved = writeResolved(loadStore(defs).params);
  });

  if (changedKeys.length === 0) return report(UNCHANGED, io, []);
  return report(await fanOut({ manifests, resolved, changedKeys, runner: io.runner }), io, changedKeys);
}

export async function get({ positionals }, { print, json }) {
  const [key] = positionals;
  const { defs } = load();
  if (!defs.has(key)) throw new Error(`unknown param ${key}`);
  const value = (await snapshot(defs)).params[key];
  print(`${JSON.stringify(json ? { key, value } : value)}\n`);
  return 0;
}

export async function list(_inv, { print, json }) {
  const { defs } = load();
  const { params } = await snapshot(defs);
  if (json) {
    print(`${JSON.stringify({ params })}\n`);
    return 0;
  }
  for (const key of Object.keys(params)) {
    print(`${key} = ${JSON.stringify(params[key])}\n`);
  }
  return 0;
}
