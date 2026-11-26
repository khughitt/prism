// The doctor command: checks the store, the derived bus and every sink, one finding
// per problem.
import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { validateValue } from '../values.js';
import { boundParams, unmetRequirement } from '../fanout.js';
import { readJson } from '../store.js';
import { withLock } from '../lock.js';
import { loadStore } from '../layers.js';
import { listContexts, readLook, readActive, lookPath } from '../contexts.js';
import { readScratch } from '../scratch.js';
import { replacements, pairLayoutSources } from '../migrate.js';
import { generatedPath, lockPath, resolvedPath, sinkStatusPath } from '../paths.js';
import { load } from './load.js';

// resolved.json is derived: an interrupted writer can leave it behind its inputs,
// and no sink snapshot shows that. Names what is wrong with the saved bus against
// the fresh params, or null when it matches. Read errors other than bad JSON escape.
const MISSING = Symbol('missing');
const isMapping = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
function busProblem(fresh) {
  let bus;
  try { bus = readJson(resolvedPath(), MISSING); }
  catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return `unreadable (${error.message})`;
  }
  if (bus === MISSING) return 'missing';
  if (!isMapping(bus) || !isMapping(bus.params)) return 'no params mapping';
  return isDeepStrictEqual(bus.params, fresh) ? null : 'stale (bus differs from current values)';
}

export async function doctor(_inv, { emit }) {
  const { defs, manifests } = load();
  // Every finding is one text line or one entry of the JSON object. Store problems
  // (orphans, broken contexts, invalid values) block the sink pass, so they are
  // counted on their own as well.
  const problems = [];
  const finish = () => {
    emit({ ok: problems.length === 0, problems }, problems.length === 0
      ? 'doctor: ok\n'
      : problems.map((problem) => `doctor: ${problem}\n`).join(''));
    return problems.length === 0 ? 0 : 1;
  };

  for (const manifest of manifests) {
    for (const name of manifest.generates) {
      if (!fs.existsSync(generatedPath(name))) {
        problems.push(`${manifest.sink}: generated file missing: ${name} — run 'prism apply ${manifest.sink}'`);
      }
    }
  }

  const { params, blocked } = await withLock(lockPath(), async () => {
    let contextProblems = 0;
    const replaced = replacements(defs);
    for (const source of pairLayoutSources()) {
      problems.push(`old pair layout: ${source} — run 'prism migrate pairs'`);
      contextProblems++;
    }
    let active = {};
    let scratch = {};
    try { active = readActive(); scratch = readScratch(); }
    catch (error) { problems.push(error.message); contextProblems++; }
    const diagnose = (values, where, remedy) => {
      let invalid = false;
      for (const [key, value] of Object.entries(values)) {
        const def = defs.get(key);
        let message;
        if (!def) {
          message = replaced.has(key)
            ? `pending migration: ${key} in ${where} is replaced by ${replaced.get(key).key} — run 'prism migrate'`
            : `orphan value ${key}${where === 'base' ? '' : ` in ${where}`}: no definition — ${remedy.replace('<key>', key)}`;
        } else {
          try { validateValue(def, value); }
          catch (error) { message = `${where}: ${error.message}`; }
        }
        if (message) { problems.push(message); contextProblems++; invalid = true; }
      }
      return invalid;
    };
    const names = listContexts().profile;
    if (active.profile !== undefined && !names.includes(active.profile)) {
      problems.push(`profile ${active.profile}: active context is missing — run 'prism context deactivate profile'`);
      contextProblems++;
    }
    for (const name of [null, ...names]) {
      const where = name === null ? 'base' : `profile ${name}`;
      let broken = false;
      try {
        const look = readLook(name);
        broken = diagnose(look.values, where, name === null ? "run 'prism unset --base <key>'" : `edit ${lookPath(name)}`);
        for (const [id, pair] of Object.entries(look.wallpapers)) {
          const invalid = diagnose(pair.values, `${where} / wallpaper ${id}`, `edit ${lookPath(name)}`);
          if (id === active.wallpaper?.id) broken ||= invalid;
        }
      } catch (error) { problems.push(`${where}: ${error.message}`); contextProblems++; broken = true; }
      if (broken && name !== null && name === active.profile) {
        problems.push(`profile ${name}: active look is broken — run 'prism context deactivate profile'`);
      }
    }
    diagnose(scratch, 'scratch', "run 'prism unset <key>'");
    if (contextProblems > 0) return { params: null, blocked: true };
    const fresh = loadStore(defs).params;
    const bus = busProblem(fresh);
    if (bus) problems.push(`resolved.json: ${bus} — run 'prism apply'`);
    return { params: fresh, blocked: false };
  });

  if (blocked) return finish();
  const status = readJson(sinkStatusPath(), {});
  for (const manifest of manifests) {
    const unmet = unmetRequirement(manifest, { params });
    if (unmet) {
      problems.push(`${manifest.sink}: ${unmet}`);
      continue;
    }
    const entry = status[manifest.sink];
    const expected = boundParams(manifest, { params });
    if (!entry) {
      problems.push(`${manifest.sink}: never applied`);
    } else if (!entry.ok) {
      problems.push(`${manifest.sink}: failed: ${entry.error}`);
    } else if (!isDeepStrictEqual(entry.params, expected)) {
      problems.push(`${manifest.sink}: stale (applied values differ from current)`);
    }
  }

  return finish();
}
