import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { parse, stringify } from 'yaml';
import { activePath, contextsDir, valuesPath } from './paths.js';
import { readJson, writeJsonAtomic } from './store.js';

/** @typedef {{profile?: string, wallpaper?: {id: string, path: string}}} ActiveSlots */
/** @typedef {{profile: string | null, wallpaper: string | null}} ExpectedSlots */

// Resolution order of the context kinds, lowest first. Base sits below all of
// them and scratch above; the look is base then profile, and the deltas ride
// on top of the look; see docs/store.md for records and transitions.
export const LAYER_ORDER = ['profile', 'wallpaper', 'state'];
// The kinds that are sparse, hook-activated deltas over the look.
export const DELTA_KINDS = ['wallpaper', 'state'];
// Kinds a verb may name. `state` is reserved until its activation sources are designed.
export const VERB_KINDS = ['profile', 'wallpaper'];

const NAME_RE = /^[A-Za-z0-9._-]+$/;

export function assertKind(kind) {
  if (kind === 'state') throw new Error('kind state is reserved');
  if (!VERB_KINDS.includes(kind)) throw new Error(`unknown kind ${kind}`);
}

export function assertName(name) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) {
    throw new Error(`invalid context name ${JSON.stringify(name)}`);
  }
}

export function parseLookToken(token) {
  if (token === 'default') return null;
  if (!token?.startsWith('profile:')) throw new Error(`invalid expected look token ${JSON.stringify(token)}`);
  const name = token.slice(8);
  assertName(name);
  return name;
}

export function parseExpectedSlots(args) {
  const first = args.findIndex((arg) => arg === '--expect-look' || arg === '--expect-wallpaper');
  if (first < 0) return { args, expected: null };
  const suffix = args.slice(first);
  if (suffix.length !== 4) throw new Error('expected slots require both --expect-look and --expect-wallpaper');
  const flags = {};
  for (let index = 0; index < suffix.length; index += 2) {
    const flag = suffix[index];
    if (!['--expect-look', '--expect-wallpaper'].includes(flag) || Object.hasOwn(flags, flag)) {
      throw new Error('expected slots require one --expect-look and one --expect-wallpaper');
    }
    flags[flag] = suffix[index + 1];
  }
  if (!Object.hasOwn(flags, '--expect-look') || !Object.hasOwn(flags, '--expect-wallpaper')) {
    throw new Error('expected slots require both --expect-look and --expect-wallpaper');
  }
  const wallpaper = flags['--expect-wallpaper'];
  const profile = parseLookToken(flags['--expect-look']);
  let id = null;
  if (wallpaper !== 'none') {
    if (!wallpaper?.startsWith('id:')) throw new Error(`invalid expected wallpaper token ${JSON.stringify(wallpaper)}`);
    id = wallpaper.slice(3);
    assertName(id);
  }
  return { args: args.slice(0, first), expected: { profile, wallpaper: id } };
}

/**
 * @param {ActiveSlots} active
 * @param {ExpectedSlots | null} expected
 */
export function assertExpectedSlots(active, expected) {
  if (expected === null) return;
  if ((active.profile ?? null) !== expected.profile) throw new Error('expected look slot is stale');
  if ((active.wallpaper?.id ?? null) !== expected.wallpaper) throw new Error('expected wallpaper slot is stale');
}

export function wallpaperId(wallpaper) {
  if (typeof wallpaper !== 'string' || wallpaper.trim() === '') {
    throw new Error('wallpaper path must not be empty');
  }
  return createHash('sha256').update(wallpaper).digest('hex').slice(0, 8);
}

// The id hashes the canonical path, so the same image reached through a
// symlinked directory (a home-relative and a mount-absolute spelling, say)
// is one wallpaper. A path that does not exist is an error, not a context.
export function canonicalWallpaperPath(wallpaper) {
  if (typeof wallpaper !== 'string' || wallpaper.trim() === '') {
    throw new Error('wallpaper path must not be empty');
  }
  try {
    return fs.realpathSync(wallpaper);
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error(`wallpaper path does not exist: ${wallpaper}`);
    throw err;
  }
}

export function contextPath(kind, name) {
  return path.join(contextsDir(), kind, `${name}.yaml`);
}

export function readActive() {
  return readRuntime().active;
}

/** @param {ActiveSlots} active */
export function writeActive(active) {
  writeRuntime({ active, scratch: readRuntime().scratch });
}

const isMapping = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

function validateValues(values, location) {
  if (!isMapping(values)) throw new Error(`${location} must be a mapping`);
  for (const key of Object.keys(values)) {
    if (key.startsWith('_')) throw new Error(`${location}: unknown metadata ${key}`);
  }
}

export function lookPath(look) {
  if (look === null) return valuesPath();
  assertName(look);
  return contextPath('profile', look);
}

function validateWallpapers(wallpapers, location) {
  if (!isMapping(wallpapers)) throw new Error(`${location} _wallpapers must be a mapping`);
  for (const [id, pair] of Object.entries(wallpapers)) {
    assertName(id);
    if (!isMapping(pair)) throw new Error(`${location} wallpaper ${id} must be a mapping`);
    if (typeof pair._source !== 'string') throw new Error(`${location} wallpaper ${id}: missing _source`);
    const { _source, ...values } = pair;
    validateValues(values, `${location} wallpaper ${id}`);
  }
}

export function readLook(look) {
  const file = lookPath(look);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return look === null ? { values: {}, wallpapers: {} } : null;
    throw err;
  }
  let doc;
  try {
    doc = parse(text);
  } catch (err) {
    throw new Error(`${file}: invalid YAML: ${err.message.split('\n')[0]}`);
  }
  if (!isMapping(doc)) throw new Error(`${file}: look must be a mapping`);
  const { _wallpapers, ...values } = doc;
  validateValues(values, file);
  const pairs = Object.hasOwn(doc, '_wallpapers') ? _wallpapers : {};
  validateWallpapers(pairs, file);
  const wallpapers = Object.fromEntries(Object.entries(pairs).map(([id, pair]) => {
    const { _source, ...pairValues } = pair;
    return [id, { source: _source, values: pairValues }];
  }));
  return { values, wallpapers };
}

export function writeLook(look, document) {
  const file = lookPath(look);
  if (!isMapping(document) || Object.keys(document).some((key) => !['values', 'wallpapers'].includes(key))) {
    throw new Error('look document must contain only values and wallpapers');
  }
  validateValues(document.values, file);
  if (!isMapping(document.wallpapers)) throw new Error(`${file} _wallpapers must be a mapping`);
  const pairs = Object.fromEntries(Object.entries(document.wallpapers).map(([id, pair]) => {
    assertName(id);
    if (!isMapping(pair)) throw new Error(`${file} wallpaper ${id} must be a mapping`);
    if (typeof pair.source !== 'string') throw new Error(`${file} wallpaper ${id}: missing source`);
    if (Object.keys(pair).some((key) => !['source', 'values'].includes(key))) {
      throw new Error(`${file} wallpaper ${id}: unknown field`);
    }
    validateValues(pair.values, `${file} wallpaper ${id}`);
    return [id, { _source: pair.source, ...pair.values }];
  }));
  const doc = { ...document.values, ...(Object.keys(pairs).length ? { _wallpapers: pairs } : {}) };
  const yaml = stringify(doc);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, yaml);
  fs.renameSync(tmp, file);
}

export function readPair(look, id) {
  assertName(id);
  const document = readLook(look);
  if (document === null) throw new Error(`profile ${look}: no such look`);
  return Object.hasOwn(document.wallpapers, id) ? document.wallpapers[id] : null;
}

export function listPairs() {
  const out = [];
  for (const look of [null, ...listContexts().profile]) {
    const document = readLook(look);
    for (const [id, pair] of Object.entries(document.wallpapers)) {
      out.push({ look, id, source: pair.source, values: pair.values });
    }
  }
  return out;
}

export function validateRuntimeRecord(record) {
  if (!isMapping(record)) throw new Error('active.json must be an object');
  for (const field of Object.keys(record)) {
    if (!['profile', 'wallpaper', '_scratch'].includes(field)) throw new Error(`unknown active field ${field}`);
  }
  if (record.profile !== undefined) assertName(record.profile);
  if (record.wallpaper !== undefined) {
    const entry = record.wallpaper;
    if (!isMapping(entry) || typeof entry.id !== 'string' || typeof entry.path !== 'string') {
      throw new Error('active wallpaper must carry id and path');
    }
    assertName(entry.id);
    for (const field of Object.keys(entry)) {
      if (!['id', 'path'].includes(field)) throw new Error(`active wallpaper carries unknown field ${field}`);
    }
  }
  const scratch = Object.hasOwn(record, '_scratch') ? record._scratch : {};
  validateValues(scratch, '_scratch');
  /** @type {ActiveSlots} */
  const active = { ...(record.profile === undefined ? {} : { profile: record.profile }),
    ...(record.wallpaper === undefined ? {} : { wallpaper: record.wallpaper }) };
  return { active, scratch };
}

export function readRuntime() {
  return validateRuntimeRecord(readJson(activePath(), {}));
}

export function writeRuntime(state) {
  if (!isMapping(state) || Object.keys(state).some((key) => !['active', 'scratch'].includes(key))) {
    throw new Error('runtime must contain only active and scratch');
  }
  const { active, scratch } = state;
  if (!isMapping(active)) throw new Error('active must be an object');
  for (const field of Object.keys(active)) {
    if (!['profile', 'wallpaper'].includes(field)) throw new Error(`unknown active field ${field}`);
  }
  validateValues(scratch, '_scratch');
  const record = { ...active, ...(Object.keys(scratch).length ? { _scratch: scratch } : {}) };
  validateRuntimeRecord(record);
  writeJsonAtomic(activePath(), record);
}

// Raw profile documents are retained for diagnostics and whole-file lifecycle operations.
export function readContextText(kind, name, look) {
  assertKind(kind);
  assertName(name);
  if (kind === 'wallpaper') {
    const pair = readPair(look === undefined ? readActive().profile ?? null : look, name);
    return pair === null ? null : stringify({ _source: pair.source, ...pair.values });
  }
  try { return fs.readFileSync(contextPath(kind, name), 'utf8'); }
  catch (err) { if (err.code === 'ENOENT') return null; throw err; }
}

export function readContext(kind, name, look) {
  assertKind(kind);
  if (kind === 'wallpaper') return readPair(look === undefined ? readActive().profile ?? null : look, name);
  const document = readLook(name);
  return document === null ? null : { source: null, values: document.values };
}

export function inspectContext(kind, name, look) {
  const text = readContextText(kind, name, look);
  if (text === null) return null;
  try { return { context: readContext(kind, name, look), text, error: null }; }
  catch (err) { return { context: null, text, error: err.message }; }
}

export function writeContext(kind, name, { source, values }) {
  assertKind(kind);
  if (kind === 'profile') {
    const look = readLook(name) ?? { values: {}, wallpapers: {} };
    writeLook(name, { ...look, values });
  } else {
    const selected = readActive().profile ?? null;
    const look = readLook(selected);
    if (look === null) throw new Error(`profile ${selected}: no such look`);
    writeLook(selected, { ...look, wallpapers: { ...look.wallpapers, [name]: { source, values } } });
  }
}

export function deleteContext(kind, name) {
  assertKind(kind);
  assertName(name);
  if (kind === 'wallpaper') {
    const selected = readActive().profile ?? null;
    const look = readLook(selected);
    if (!look || !Object.hasOwn(look.wallpapers, name)) throw new Error(`wallpaper ${name}: no such context`);
    delete look.wallpapers[name];
    writeLook(selected, look);
    return;
  }
  try { fs.unlinkSync(contextPath(kind, name)); }
  catch (err) { if (err.code === 'ENOENT') throw new Error(`${kind} ${name}: no such context`); throw err; }
}

// A file move only. The caller holds the store lock and has decided what the
// slots do; renaming never changes an effective value.
export function renameContext(kind, from, to) {
  if (readContextText(kind, from) === null) throw new Error(`${kind} ${from}: no such context`);
  if (readContextText(kind, to) !== null) throw new Error(`${kind} ${to} already exists`);
  fs.renameSync(contextPath(kind, from), contextPath(kind, to));
}

export function listContexts() {
  let files = [];
  try { files = fs.readdirSync(path.join(contextsDir(), 'profile')); }
  catch (err) { if (err.code !== 'ENOENT') throw err; }
  return { profile: files.filter((f) => f.endsWith('.yaml')).map((f) => f.slice(0, -5)).sort(), wallpaper: [] };
}
