import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-downgrade-'));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
process.env.PRISM_CONFIG_DIR = path.join(root, 'config');
process.env.PRISM_STATE_DIR = path.join(root, 'state');

const { loadDefs } = await import('../src/defs.js');
const { activePath, configDir, defsDir, stateDir, valuesPath } = await import('../src/paths.js');
const { lookPath, readLook, readRuntime, writeLook, writeRuntime } = await import('../src/contexts.js');
const { planDowngrade, runDowngrade } = await import('../src/downgrade.js');
const { loadStore } = await import('../src/layers.js');

const script = fileURLToPath(new URL('../scripts/downgrade', import.meta.url));

// The revision before the chains: two keys fewer and a narrower noise range.
const previousDir = path.join(root, 'previous-defs');
fs.cpSync(defsDir(), previousDir, { recursive: true });
const glass = path.join(previousDir, 'glass.yaml');
const entries = fs.readFileSync(glass, 'utf8').split(/^(?=- key: )/m);
fs.writeFileSync(glass, entries
  .filter((entry) => !/^- key: glass\.(chain|noiseScale)$/m.test(entry))
  .map((entry) => (/^- key: glass\.noise$/m.test(entry) ? entry.replace('range: [0, 1]', 'range: [0, 0.5]') : entry))
  .join(''));
const previous = loadDefs(previousDir);

const CHAIN = { source: [], transmit: ['tint', 'saturation', 'noise'], film: [] };

beforeEach(() => {
  for (const dir of [configDir(), stateDir()]) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
  }
});

function seed() {
  writeLook(null, { values: { 'glass.ior': 1.3, 'glass.noise': 0.8 },
    wallpapers: { base1: { source: '/w/base', values: { 'glass.noise': 0.4 } } } });
  writeLook('Plain', { values: { 'glass.ior': 1.4 }, wallpapers: {} });
  writeLook('Saved', { values: { 'glass.noise': 0.1, 'glass.chain': CHAIN, 'glass.noiseScale': 2 },
    wallpapers: { abc: { source: '/w/abc', values: { 'glass.chain': CHAIN, 'glass.ior': 1.6 } } } });
  writeRuntime({ active: { profile: 'Saved', wallpaper: { id: 'abc', path: '/w/abc' } },
    scratch: { 'glass.chain': CHAIN, 'glass.thickness': 30 } });
}
const storeBytes = () => [valuesPath(), lookPath('Plain'), lookPath('Saved'), activePath()]
  .map((file) => fs.readFileSync(file, 'utf8'));
const backups = () => {
  try { return fs.readdirSync(path.join(stateDir(), 'migrations')); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
};

test('the plan removes exactly the entries the previous definitions refuse, layer by layer', () => {
  seed();
  const before = storeBytes();
  const { files, removed } = planDowngrade(previous);
  assert.deepEqual(removed.map((r) => [r.where, r.key]), [
    ['base', 'glass.noise'],
    ['profile Saved', 'glass.chain'], ['profile Saved', 'glass.noiseScale'],
    ['profile Saved / wallpaper abc', 'glass.chain'],
    ['scratch', 'glass.chain'],
  ]);
  assert.deepEqual(removed[0].value, 0.8);
  assert.deepEqual(removed[1].value, CHAIN);
  assert.deepEqual(files.map((file) => file.where), ['base', 'profile Saved', 'scratch'], 'an accepted file is not rewritten');
  assert.deepEqual(storeBytes(), before, 'planning writes nothing');
});

test('every accepted entry stays and the previous definitions resolve the result', () => {
  seed();
  assert.throws(() => loadStore(previous), /unknown param|outside range/);
  const { backup, removed } = runDowngrade(previous, { now: new Date() });

  assert.deepEqual(readLook(null), { values: { 'glass.ior': 1.3 },
    wallpapers: { base1: { source: '/w/base', values: { 'glass.noise': 0.4 } } } });
  assert.deepEqual(readLook('Plain'), { values: { 'glass.ior': 1.4 }, wallpapers: {} });
  assert.deepEqual(readLook('Saved'), { values: { 'glass.noise': 0.1 },
    wallpapers: { abc: { source: '/w/abc', values: { 'glass.ior': 1.6 } } } });
  assert.deepEqual(readRuntime(), { active: { profile: 'Saved', wallpaper: { id: 'abc', path: '/w/abc' } },
    scratch: { 'glass.thickness': 30 } });
  const { params } = loadStore(previous);
  assert.equal(params['glass.thickness'], 30);
  assert.equal(Object.hasOwn(params, 'glass.chain'), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(backup, 'removed.json'), 'utf8')), removed);
});

test('the archive is complete before the first store write', (t) => {
  seed();
  const before = storeBytes();
  fs.chmodSync(configDir(), 0o555);
  t.after(() => fs.chmodSync(configDir(), 0o755));
  assert.throws(() => runDowngrade(previous, { now: new Date() }), (error) => {
    const [name] = backups();
    assert.ok(error.message.includes(path.join(stateDir(), 'migrations', name)), 'the failure names the archive');
    return /EACCES/.test(error.message);
  });
  assert.deepEqual(storeBytes(), before);
  const backup = path.join(stateDir(), 'migrations', backups()[0]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(backup, 'removed.json'), 'utf8')).length, 5);
  assert.deepEqual(['values.yaml', 'contexts/profile/Saved.yaml', 'state/active.json']
    .map((file) => fs.readFileSync(path.join(backup, file), 'utf8')), [before[0], before[2], before[3]]);
});

test('a second run removes nothing and writes nothing', () => {
  seed();
  runDowngrade(previous, { now: new Date() });
  const [after, archives] = [storeBytes(), backups()];
  assert.deepEqual(runDowngrade(previous, { now: new Date() }), { backup: null, removed: [] });
  assert.deepEqual(storeBytes(), after);
  assert.deepEqual(backups(), archives);
});

test('two runs in one second keep two archives', () => {
  const now = new Date('2026-12-18T10:00:00Z');
  seed();
  runDowngrade(previous, { now });
  seed();
  runDowngrade(previous, { now });
  assert.equal(backups().length, 2);
});

test('the script archives, downgrades and prints where the archive is', () => {
  seed();
  const run = (...args) => spawnSync(script, args, { encoding: 'utf8', env: {
    PATH: process.env.PATH, HOME: root, PRISM_CONFIG_DIR: configDir(), PRISM_STATE_DIR: stateDir(),
  } });
  const usage = run();
  assert.equal(usage.status, 1);
  assert.match(usage.stderr, /usage: downgrade <previous-defs-dir>/);
  assert.deepEqual(backups(), []);

  const done = run(previousDir);
  assert.equal(done.status, 0, done.stderr);
  const backup = path.join(stateDir(), 'migrations', backups()[0]);
  assert.ok(done.stdout.includes(path.join(backup, 'removed.json')), done.stdout);
  assert.match(done.stdout, /profile Saved \/ wallpaper abc: glass\.chain removed/);
  assert.equal(fs.existsSync(path.join(stateDir(), 'store.lock')), false);
  assert.match(run(previousDir).stdout, /nothing to remove/);

  const wrong = run(path.join(root, 'nowhere'));
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /nowhere/);
});
