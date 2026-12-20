import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadDefs } from '../../../src/defs.js';
import { defsDir } from '../../../src/paths.js';
import { resolveParams } from '../../../src/resolve.js';

const prismBin = fileURLToPath(new URL('../../../bin/prism', import.meta.url));
const integrations = fileURLToPath(new URL('../../../integrations/', import.meta.url));

const applyBin = fileURLToPath(new URL('../../../integrations/niri/apply', import.meta.url));

// The reason niri gives for rejecting a config is the only thing that tells an
// operator which value to correct, so it has to survive the whole path from the
// validator's stderr to the recorded sink status.
const OFFENDING = 'attenuation-distance';
const DIAGNOSTIC = `error: material "terminal-glass": ${OFFENDING}: value must be greater than 0 and at most 65535`;

// The shipped values, with manual colors so no palette is read, and one material.
const PARAMS = resolveParams(loadDefs(defsDir()), {
  'compositor.gaps': 54,
  'terminal.apps': ['kitty'],
  'glass.focusSplit': false,
  'shell.remap': false,
  'glass.tintSource': 'manual',
  'glass.attenuationColor': '#bbc7db',
  'glass.inactive.attenuationColor': '#2a2f3a',
  'glass.accentTint': 0.8,
  'glass.inactive.accentTint': 0.4,
  'glass.roughness': 0.08,
  'glass.ring.colorSource': 'manual',
  'glass.ring.color': '#f2c14e',
});

// A fake niri whose two subcommands fail independently, and which records the
// order it was called in so a test can prove the reload was never requested.
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-apply-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const bin = path.join(dir, 'bin');
  const state = path.join(dir, 'state');
  const log = path.join(dir, 'niri.log');
  fs.mkdirSync(bin);
  fs.mkdirSync(state);

  fs.writeFileSync(path.join(bin, 'niri'), `#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "niri 26.04 (fake)"
  exit 0
fi
if [ "$1" = validate ]; then
  echo validate >> "$NIRI_FAKE_LOG"
  if [ -n "$NIRI_FAKE_VALIDATE_FAILS" ]; then
    printf '%s\\n' "$NIRI_FAKE_DIAGNOSTIC" >&2
    exit 1
  fi
  # The probe's own config passes and the composed one does not.
  if [ -n "$NIRI_FAKE_COMPOSED_FAILS" ] && [ "$2" != -c ]; then
    printf '%s\\n' "$NIRI_FAKE_DIAGNOSTIC" >&2
    exit 1
  fi
  # A build that knows the material node but not one property: it refuses only
  # the configs that carry the pattern, exactly as an outdated package does.
  if [ -n "$NIRI_FAKE_REJECT_PATTERN" ] && grep -q "$NIRI_FAKE_REJECT_PATTERN" "$3"; then
    printf "error: unknown property '%s'\\n" "$NIRI_FAKE_REJECT_PATTERN" >&2
    exit 1
  fi
  exit 0
fi
echo "$*" >> "$NIRI_FAKE_LOG"
[ -z "$NIRI_FAKE_RELOAD_FAILS" ] || exit 1
exit 0
`, { mode: 0o755 });

  const resolvedFile = path.join(dir, 'resolved.json');
  fs.writeFileSync(resolvedFile, JSON.stringify({ params: PARAMS }));
  const writeParams = (overrides) =>
    fs.writeFileSync(resolvedFile, JSON.stringify({ params: { ...PARAMS, ...overrides } }));

  const target = path.join(state, 'generated', 'prism.kdl');
  const report = path.join(state, 'effective', 'niri.json');
  const invoke = (binary, args, extra) => {
    // No NIRI_SOCKET: the deferred-reload path must look like a cold start.
    const env = {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: dir,
      PRISM_STATE_DIR: state,
      PRISM_CONFIG_DIR: path.join(dir, 'config'),
      PRISM_INTEGRATIONS_DIR: integrations,
      NIRI_FAKE_LOG: log,
      NIRI_FAKE_DIAGNOSTIC: DIAGNOSTIC,
      ...extra,
    };
    return spawnSync(binary, args, { encoding: 'utf8', env });
  };

  const run = (extra = {}) => invoke(applyBin, [resolvedFile], extra);
  const runCli = (extra = {}, args = ['apply', 'niri']) => invoke(prismBin, args, extra);

  const calls = () => (fs.existsSync(log)
    ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean)
    : []);
  const inode = () => fs.statSync(target).ino;

  return { dir, state, target, report, run, runCli, calls, inode, writeParams };
}

test('an invalid composed config restores the previous target exactly', (t) => {
  const { target, run, calls } = fixture(t);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const previous = '// previous accepted generation\nlayout {\n    gaps 24\n}\n';
  fs.writeFileSync(target, previous);

  const result = run({ NIRI_FAKE_VALIDATE_FAILS: '1' });

  assert.notEqual(result.status, 0, 'a rejected config must fail the sink');
  assert.equal(fs.readFileSync(target, 'utf8'), previous);
  assert.deepEqual(calls(), ['validate'], 'a rejected config must not be loaded');
  assert.match(result.stderr, new RegExp(OFFENDING));
  assert.doesNotMatch(result.stderr, /Buffer\(|Uint8Array/,
    'the error object must never be inspected onto stderr');
});

test('an invalid composed config with no previous target leaves none behind', (t) => {
  const { state, target, run, calls } = fixture(t);

  const result = run({ NIRI_FAKE_VALIDATE_FAILS: '1' });

  assert.notEqual(result.status, 0);
  assert.equal(fs.existsSync(target), false, 'the rejected candidate must not survive');
  assert.deepEqual(
    fs.readdirSync(path.join(state, 'generated')), [],
    'no temporary file may be left behind either',
  );
  assert.deepEqual(calls(), ['validate']);
});

test('a valid config survives a failed reload request so cold start can load it', (t) => {
  const { target, run, calls, inode } = fixture(t);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, '// previous accepted generation\n');
  const before = inode();

  const result = run({ NIRI_FAKE_RELOAD_FAILS: '1' });

  // The three facts dotfiles setup consumes to accept a deferred reload.
  assert.notEqual(result.status, 0, 'a failed transport must still fail the sink');
  assert.ok(fs.statSync(target).size > 0, 'the generated file must be nonempty');
  assert.notEqual(inode(), before, 'the generated file must have been replaced');

  assert.match(fs.readFileSync(target, 'utf8'), /material "terminal-glass" \{/);
  assert.match(fs.readFileSync(target, 'utf8'), /roughness 0\.08/);
  assert.deepEqual(calls(), ['validate', 'msg action load-config-file']);
});

test('a valid config that loads keeps the target and succeeds', (t) => {
  const { target, run, calls } = fixture(t);

  const result = run();

  assert.equal(result.status, 0, result.stderr);
  assert.match(fs.readFileSync(target, 'utf8'), /material "terminal-glass" \{/);
  assert.deepEqual(calls(), ['validate', 'msg action load-config-file']);
});

test('the recorded sink failure names the value niri rejected', async (t) => {
  const { dir, state } = fixture(t);
  const restoreState = process.env.PRISM_STATE_DIR;
  process.env.PRISM_STATE_DIR = state;
  t.after(() => { process.env.PRISM_STATE_DIR = restoreState; });
  const { fanOut, runApply } = await import('../../../src/fanout.js');
  const { sinkStatusPath, resolvedPath } = await import('../../../src/paths.js');
  // fan-out hands the sink resolvedPath(), not an arbitrary file.
  fs.copyFileSync(path.join(dir, 'resolved.json'), resolvedPath());

  const manifest = {
    sink: 'niri',
    dir: fileURLToPath(new URL('../../../integrations/niri', import.meta.url)),
    binds: [{ param: 'glass.attenuationDistance', liveness: 'reload' }],
    generates: ['prism.kdl'],
  };

  // runApply itself, not a stub: the diagnostic has to cross both process
  // boundaries — the validator's stderr into apply, and apply's into fan-out.
  const { failed } = await fanOut({
    manifests: [manifest],
    resolved: { params: PARAMS },
    changedKeys: ['glass.attenuationDistance'],
    runner: (m, f, keys) => {
      const restore = process.env.PATH;
      process.env.PATH = `${path.join(dir, 'bin')}:${restore}`;
      process.env.NIRI_FAKE_LOG = path.join(dir, 'niri.log');
      process.env.NIRI_FAKE_DIAGNOSTIC = DIAGNOSTIC;
      process.env.NIRI_FAKE_VALIDATE_FAILS = '1';
      try {
        runApply(m, f, keys);
      } finally {
        process.env.PATH = restore;
        delete process.env.NIRI_FAKE_VALIDATE_FAILS;
      }
    },
  });

  assert.equal(failed.length, 1);
  const status = JSON.parse(fs.readFileSync(sinkStatusPath(), 'utf8'));
  assert.equal(status.niri.ok, false);
  assert.match(status.niri.error, new RegExp(OFFENDING),
    'doctor must be able to report which value niri rejected');
  assert.doesNotMatch(status.niri.error, /Buffer\(|Uint8Array/);
  assert.doesNotMatch(status.niri.error, /Command failed:/,
    'the recorded status is the diagnostic, not prism restating its own invocation');
});

// The probe's whole job is to replace a screenful of KDL parse errors with a
// statement of the cause.
test('probe-material names niri-material and what is installed', (t) => {
  const { dir } = fixture(t);
  const probe = fileURLToPath(new URL('../../../integrations/niri/probe-material', import.meta.url));

  const result = spawnSync(probe, [], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
           NIRI_FAKE_LOG: path.join(dir, 'niri.log'),
           NIRI_FAKE_DIAGNOSTIC: 'unexpected node `material`',
           NIRI_FAKE_VALIDATE_FAILS: '1' },
  });

  assert.equal(result.status, 1);
  assert.deepEqual(result.stderr.trim().split('\n'), [
    'this niri does not accept the config prism emits (installed: niri 26.04 (fake))',
    'niri: unexpected node `material`',
  ]);
  assert.doesNotMatch(result.stderr, /Buffer\(|Uint8Array/);
});

// The case three shipped packages were in: they knew `material`, and predated the
// type= prism emits on noise. A probe of a minimal block says yes and apply then
// fails, so the probe is the fragment the sink writes, rendered from the same code.
for (const property of ['type=', 'iridescence', 'aurora', 'bevel-profile', 'reflection', 'edge-highlight', 'accent-tint',
  'key-light-accent', 'key-light-intensity', 'transmit']) test(`probe-material rejects a build too old for ${property}`, (t) => {
  const { dir } = fixture(t);
  const probe = fileURLToPath(new URL('../../../integrations/niri/probe-material', import.meta.url));

  const result = spawnSync(probe, [], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
           NIRI_FAKE_LOG: path.join(dir, 'niri.log'),
           NIRI_FAKE_REJECT_PATTERN: property },
  });

  assert.equal(result.status, 1);
  assert.deepEqual(result.stderr.trim().split('\n'), [
    'this niri does not accept the config prism emits (installed: niri 26.04 (fake))',
    `niri: error: unknown property '${property}'`,
  ]);
});

test('an old niri is reported with the build that fixes it', (t) => {
  const { dir, runCli } = fixture(t);
  const config = path.join(dir, 'config');
  fs.mkdirSync(config, { recursive: true });
  fs.writeFileSync(path.join(config, 'values.yaml'),
    'glass.tintSource: manual\nglass.ring.colorSource: manual\nshell.remap: false\n');
  const result = runCli({ NIRI_FAKE_REJECT_PATTERN: 'transmit' }, ['doctor']);
  assert.match(result.stdout + result.stderr,
    /install or update niri-material to a build with glass chain blocks; this niri does not accept the config prism emits/);
});

test('probe-material succeeds against a niri that accepts the node', (t) => {
  const { dir } = fixture(t);
  const probe = fileURLToPath(new URL('../../../integrations/niri/probe-material', import.meta.url));

  const result = spawnSync(probe, [], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
           NIRI_FAKE_LOG: path.join(dir, 'niri.log') },
  });

  assert.equal(result.status, 0, result.stderr);
});

// The outer bound kills the probe, not the probe's children. If validate were
// unbounded, a hanging niri would outlive the probe and its temp config would
// never be removed.
test('a hanging niri is killed by the probe and leaves nothing behind', (t) => {
  const { dir } = fixture(t);
  const probe = fileURLToPath(new URL('../../../integrations/niri/probe-material', import.meta.url));
  const pidFile = path.join(dir, 'niri.pid');
  const tmp = path.join(dir, 'probe-tmp');
  fs.mkdirSync(tmp);

  // A niri that answers --version at once but never returns from validate.
  fs.writeFileSync(path.join(dir, 'bin', 'niri'), `#!/bin/sh
if [ "$1" = "--version" ]; then
  echo "niri 26.04 (fake)"
  exit 0
fi
echo $$ > "$NIRI_FAKE_PIDFILE"
exec sleep 60
`, { mode: 0o755 });

  const started = Date.now();
  const result = spawnSync(probe, [], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`,
           NIRI_FAKE_PIDFILE: pidFile, TMPDIR: tmp },
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /does not accept the config prism emits \(installed: niri 26\.04 \(fake\)\)/);
  assert.ok(Date.now() - started < 5_000, 'the probe must return inside the outer bound');

  const hung = Number(fs.readFileSync(pidFile, 'utf8').trim());
  assert.throws(() => process.kill(hung, 0), /ESRCH/,
    'the probe must not leave the command it was waiting on running');
  assert.deepEqual(fs.readdirSync(tmp), [],
    'the probe must remove the config it wrote');
});

test('a noctalia-driven ring lights in the palette accent the apply reads', (t) => {
  const { dir, target, run, calls, writeParams } = fixture(t);
  writeParams({ 'glass.ring.colorSource': 'noctalia' });
  const colors = path.join(dir, 'colors.json');
  fs.writeFileSync(colors, JSON.stringify({ primary: '#a1b2c3' }));

  const result = run({ PRISM_NOCTALIA_COLORS: colors });

  assert.equal(result.status, 0, result.stderr);
  const kdl = fs.readFileSync(target, 'utf8');
  assert.match(kdl, /ring-color "#a1b2c3"/);
  assert.match(kdl, /accent "none"/, 'no second driver may tint the ring');
  assert.deepEqual(calls(), ['validate', 'msg action load-config-file']);
});

test('a noctalia-driven ring rests on the manual color while no palette exists', (t) => {
  const { dir, target, run, writeParams } = fixture(t);
  writeParams({ 'glass.ring.colorSource': 'noctalia' });

  const result = run({ PRISM_NOCTALIA_COLORS: path.join(dir, 'absent.json') });

  assert.equal(result.status, 0, result.stderr);
  assert.match(fs.readFileSync(target, 'utf8'), /ring-color "#f2c14e"/);
});

test('a palette that does not parse fails the apply before anything is written', (t) => {
  const { dir, target, run, calls, writeParams } = fixture(t);
  writeParams({ 'glass.ring.colorSource': 'noctalia' });
  const colors = path.join(dir, 'colors.json');
  fs.writeFileSync(colors, '{ not json');

  const result = run({ PRISM_NOCTALIA_COLORS: colors });

  assert.notEqual(result.status, 0, 'a broken palette must fail the sink');
  assert.match(result.stderr, /colors\.json: not valid JSON/);
  assert.equal(fs.existsSync(target), false, 'the failed render must leave no target');
  assert.deepEqual(calls(), [], 'niri is never asked to validate');
  assert.equal(fs.existsSync(path.join(path.dirname(path.dirname(target)), 'effective')), false,
    'a render that throws leaves no report and no temp file');
});

test('a palette without a primary fails the apply', (t) => {
  const { dir, run, writeParams } = fixture(t);
  writeParams({ 'glass.ring.colorSource': 'noctalia' });
  const colors = path.join(dir, 'colors.json');
  fs.writeFileSync(colors, JSON.stringify({ mSurface: '#13140f' }));

  const result = run({ PRISM_NOCTALIA_COLORS: colors });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /primary missing or not a #rrggbb color/);
});

test('a familiar-driven ring never reads the palette file', (t) => {
  const { dir, target, run, writeParams } = fixture(t);
  writeParams({ 'glass.ring.colorSource': 'familiar' });
  const colors = path.join(dir, 'colors.json');
  fs.writeFileSync(colors, '{ not json');

  const result = run({ PRISM_NOCTALIA_COLORS: colors });

  assert.equal(result.status, 0, result.stderr);
  const kdl = fs.readFileSync(target, 'utf8');
  assert.match(kdl, /accent "ring"/);
  assert.match(kdl, /ring-color "#f2c14e"/);
});

test('a broken palette does not block an apply with the glass off', (t) => {
  const { dir, target, run, calls, writeParams } = fixture(t);
  writeParams({ 'glass.enabled': false, 'glass.ring.colorSource': 'noctalia' });
  const colors = path.join(dir, 'colors.json');
  fs.writeFileSync(colors, '{ not json');

  const result = run({ PRISM_NOCTALIA_COLORS: colors });

  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(fs.readFileSync(target, 'utf8'), /material/,
    'no ring is emitted for the palette to drive');
  assert.deepEqual(calls(), ['validate', 'msg action load-config-file']);
});

test('palette changes reach both materials without changing the store', (t) => {
  const { dir, state, target, runCli, calls } = fixture(t);
  const palette = path.join(dir, 'palette.json');
  const config = path.join(dir, 'config');
  fs.mkdirSync(path.join(config, 'contexts', 'profile'), { recursive: true });
  const base = path.join(config, 'values.yaml');
  const saved = path.join(config, 'contexts', 'profile', 'Saved.yaml');
  const runtime = path.join(state, 'active.json');
  fs.writeFileSync(base, 'glass.ring.colorSource: familiar\n');
  fs.writeFileSync(saved, 'glass.roughness: 0.2\n');
  fs.writeFileSync(runtime, JSON.stringify({ profile: 'Saved',
    _scratch: { 'glass.roughness': 0.3 } }));
  const before = new Map([base, saved, runtime]
    .map((file) => [file, fs.readFileSync(file, 'utf8')]));
  let previousParams;
  for (const [surface, primary, expected] of [
    ['#101010', '#202020', '#121212'],
    ['#202020', '#303030', '#222222'],
  ]) {
    fs.writeFileSync(palette, JSON.stringify({ surface, primary,
      surface_container: '#2a2a2a', outline_variant: '#555555' }));
    const result = runCli({ PRISM_NOCTALIA_COLORS: palette });
    assert.equal(result.status, 0, result.stderr);
    const resolved = JSON.parse(fs.readFileSync(path.join(state, 'resolved.json'), 'utf8'));
    assert.equal(resolved.params['glass.roughness'], 0.3);
    assert.equal(resolved.params['glass.tintSource'], 'noctalia');
    if (previousParams) assert.deepEqual(resolved.params, previousParams);
    previousParams = resolved.params;
    const kdl = fs.readFileSync(target, 'utf8');
    assert.equal((kdl.match(new RegExp(`attenuation-color "${expected}"`, 'g')) ?? []).length, 2);
    assert.match(kdl, /attenuation-distance 30\n/);
    assert.match(kdl, /attenuation-distance 35\n/);
    for (const [file, contents] of before) assert.equal(fs.readFileSync(file, 'utf8'), contents);
  }
  assert.deepEqual(calls(), ['validate', 'validate', 'msg action load-config-file',
    'validate', 'validate', 'msg action load-config-file']);
});

test('apply reads only the palette fields its enabled consumers need', (t) => {
  const primaryOnly = JSON.stringify({ primary: '#202020', surface: 'unused' });
  const surfaceOnly = JSON.stringify({ surface: '#101010', primary: 'unused' });
  const cases = [
    ['off', { 'glass.enabled': false, 'glass.ring.colorSource': 'noctalia' }, '{ broken', null],
    ['manual/familiar', { 'glass.tintSource': 'manual' }, '{ broken', null],
    ['manual/manual', { 'glass.tintSource': 'manual', 'glass.ring.colorSource': 'manual' }, '{ broken', null],
    ['bypass/familiar', { 'glass.bypass.tint': true }, '{ broken', null],
    ['bypass/manual', { 'glass.bypass.tint': true, 'glass.ring.colorSource': 'manual' }, '{ broken', null],
    ['bypass/noctalia', { 'glass.bypass.tint': true, 'glass.ring.colorSource': 'noctalia' }, primaryOnly, null],
    ['manual/noctalia', { 'glass.tintSource': 'manual', 'glass.ring.colorSource': 'noctalia' }, primaryOnly, null],
    ['familiar/familiar', { 'glass.tintSource': 'familiar' }, '{ broken', null],
    ['familiar/manual', { 'glass.tintSource': 'familiar', 'glass.ring.colorSource': 'manual' }, null, null],
    ['familiar/noctalia', { 'glass.tintSource': 'familiar', 'glass.ring.colorSource': 'noctalia' }, primaryOnly, null],
    ['familiar tint, noctalia ring still needs primary', { 'glass.tintSource': 'familiar',
      'glass.ring.colorSource': 'noctalia' }, surfaceOnly, /primary missing/],
    ['surface only', { 'glass.tintAccentMix': 0 }, surfaceOnly, null],
    ['ring still needs primary', { 'glass.tintAccentMix': 0, 'glass.ring.colorSource': 'noctalia' }, surfaceOnly, /primary missing/],
    ['missing surface', {}, primaryOnly, /surface missing/],
    ['missing primary', {}, surfaceOnly, /primary missing/],
    ['mix one still needs surface', { 'glass.tintAccentMix': 1 }, primaryOnly, /surface missing/],
    ['absent tint palette', {}, null, /palette missing.*select manual or familiar tint/],
    ['malformed tint palette', {}, '{ broken', /not valid JSON/],
    ['invalid surface type', {}, '{"surface":[],"primary":"#202020"}', /surface missing/],
  ];
  for (const [label, overrides, contents, failure] of cases) {
    const { dir, target, run, calls, writeParams } = fixture(t);
    writeParams({ 'glass.tintSource': 'noctalia', 'glass.tintAccentMix': 0.1,
      'glass.ring.colorSource': 'familiar', ...overrides });
    const palette = path.join(dir, 'palette.json');
    if (contents !== null) fs.writeFileSync(palette, contents);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, '// previous accepted generation\n');
    const result = run({ PRISM_NOCTALIA_COLORS: palette });
    if (failure) {
      assert.notEqual(result.status, 0, label);
      assert.match(result.stderr, failure, label);
      assert.match(result.stderr, /noctalia msg templates-apply/, label);
      assert.equal(fs.readFileSync(target, 'utf8'), '// previous accepted generation\n', label);
      assert.deepEqual(calls(), [], label);
    } else {
      assert.equal(result.status, 0, `${label}: ${result.stderr}`);
      assert.deepEqual(calls(), ['validate', 'msg action load-config-file'], label);
    }
  }
});

const readReport = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

test('the report names the colors the installed config carries', (t) => {
  const { dir, target, report, run, writeParams } = fixture(t);
  writeParams({ 'glass.ring.colorSource': 'noctalia' });
  const colors = path.join(dir, 'colors.json');
  fs.writeFileSync(colors, JSON.stringify({ primary: '#a1b2c3' }));

  const result = run({ PRISM_NOCTALIA_COLORS: colors });

  assert.equal(result.status, 0, result.stderr);
  assert.match(fs.readFileSync(target, 'utf8'), /ring-color "#a1b2c3"/);
  assert.deepEqual(readReport(report), { 'glass.ring.color': { value: '#a1b2c3', from: 'the Noctalia palette' } });
});

test('manual sources and glass off report nothing for their keys', (t) => {
  for (const overrides of [{}, { 'glass.enabled': false, 'glass.ring.colorSource': 'noctalia', 'glass.tintSource': 'noctalia' }]) {
    const { report, run, writeParams } = fixture(t);
    writeParams(overrides);
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readReport(report), {}, JSON.stringify(overrides));
  }
});

test('the familiar ring reports its stored resting Color', (t) => {
  const { report, run, writeParams } = fixture(t);
  writeParams({ 'glass.ring.colorSource': 'familiar' });
  assert.equal(run().status, 0);
  assert.deepEqual(readReport(report), { 'glass.ring.color':
    { value: '#f2c14e', from: "the resting color; each agent session's hue replaces it on its window" } });
});

test('the familiar tint reports each stored resting tint and installs the session-hue weight', (t) => {
  const { target, report, run, writeParams } = fixture(t);
  writeParams({ 'glass.tintSource': 'familiar', 'glass.ring.colorSource': 'manual' });
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  const kdl = fs.readFileSync(target, 'utf8');
  assert.match(kdl, /attenuation-color "#bbc7db"/);
  assert.match(kdl, /accent "none"\n        accent-tint 0\.8\n/);
  const resting = "the resting tint; each agent session's hue tints it on its window";
  assert.deepEqual(readReport(report), {
    'glass.attenuationColor': { value: '#bbc7db', from: resting },
    'glass.inactive.attenuationColor': { value: '#2a2f3a', from: resting },
  });
});

test('a bypassed noctalia tint applies over a missing or malformed palette and reports no tint', (t) => {
  for (const contents of [null, '{ broken']) {
    const { dir, report, run, writeParams } = fixture(t);
    writeParams({ 'glass.tintSource': 'noctalia', 'glass.bypass.tint': true });
    const palette = path.join(dir, 'palette.json');
    if (contents !== null) fs.writeFileSync(palette, contents);
    const result = run({ PRISM_NOCTALIA_COLORS: palette });
    assert.equal(result.status, 0, `${contents}: ${result.stderr}`);
    assert.deepEqual(readReport(report), {}, String(contents));
  }
});

test('a rejected config keeps the previous report and leaves no temp file', (t) => {
  const { state, report, run } = fixture(t);
  fs.mkdirSync(path.dirname(report), { recursive: true });
  fs.writeFileSync(report, '{"glass.ring.color":{"value":"#000000","from":"the Noctalia palette"}}\n');
  const before = fs.readFileSync(report, 'utf8');

  const result = run({ NIRI_FAKE_VALIDATE_FAILS: '1' });

  assert.notEqual(result.status, 0);
  assert.equal(fs.readFileSync(report, 'utf8'), before);
  assert.deepEqual(fs.readdirSync(path.join(state, 'effective')), ['niri.json']);
});

test('a failed reload request keeps the new config and the new report together', (t) => {
  const { report, run, calls, writeParams } = fixture(t);
  writeParams({ 'glass.ring.colorSource': 'familiar' });
  const result = run({ NIRI_FAKE_RELOAD_FAILS: '1' });
  assert.notEqual(result.status, 0);
  assert.equal(readReport(report)['glass.ring.color'].value, '#f2c14e');
  assert.deepEqual(calls(), ['validate', 'msg action load-config-file']);
});

// A directory where the report goes makes the publishing rename fail after a
// passing validate, with no hook in the sink.
test('a report that cannot be published rolls the config back and skips the reload', (t) => {
  for (const previous of ['// previous accepted generation\n', null]) {
    const { state, target, report, run, calls } = fixture(t);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (previous !== null) fs.writeFileSync(target, previous);
    fs.mkdirSync(report, { recursive: true });
    fs.writeFileSync(path.join(report, 'keep'), 'old report stand-in');

    const result = run();

    assert.notEqual(result.status, 0, 'an unpublished report fails the sink');
    if (previous === null) assert.equal(fs.existsSync(target), false, 'a first apply leaves no config');
    else assert.equal(fs.readFileSync(target, 'utf8'), previous);
    assert.deepEqual(fs.readdirSync(path.join(report)), ['keep'], 'the old report is untouched');
    assert.deepEqual(fs.readdirSync(path.join(state, 'effective')), ['niri.json'], 'no temp file is left');
    assert.deepEqual(fs.readdirSync(path.join(state, 'generated')).filter((name) => name.endsWith('.tmp')), []);
    assert.deepEqual(calls(), ['validate'], 'no reload is requested');
  }
});

// The shell remap rule (niri-material's surface-remap) and the palette fields it
// reads: Noctalia's surface, surface_container and outline_variant.
const DARK_FAMILY = { surface: '#151310', surface_container: '#221f1c', outline_variant: '#4d453c' };
const LIGHT_FAMILY = { surface: '#fdf8f3', surface_container: '#f1ece7', outline_variant: '#d0c5b8' };
const REMAP = { 'shell.remap': true, 'shell.hueChroma': 0.03 };

test('glass and shell remap on install one complete node from the palette family', (t) => {
  for (const tint of ['manual', 'familiar', 'noctalia']) {
    const { dir, target, run, calls, writeParams } = fixture(t);
    writeParams({ ...REMAP, 'glass.tintSource': tint });
    const colors = path.join(dir, 'colors.json');
    fs.writeFileSync(colors, JSON.stringify({ primary: '#a1b2c3', ...DARK_FAMILY }));

    const result = run({ PRISM_NOCTALIA_COLORS: colors });

    assert.equal(result.status, 0, `${tint}: ${result.stderr}`);
    assert.equal(result.stdout, '', `${tint}: an emitted rule gives no notice`);
    const kdl = fs.readFileSync(target, 'utf8');
    assert.equal(kdl.match(/surface-remap \{/g)?.length, 1, tint);
    assert.match(kdl, /surface "#151310"\n        container "#221f1c"\n        outline "#4d453c"\n        material "terminal-glass"\n        hue-chroma 0\.03\n/, tint);
    assert.deepEqual(calls(), ['validate', 'msg action load-config-file'], tint);
  }
});

test('glass off needs no remap palette and emits no rule', (t) => {
  const { dir, target, run, writeParams } = fixture(t);
  writeParams({ ...REMAP, 'glass.enabled': false });

  const result = run({ PRISM_NOCTALIA_COLORS: path.join(dir, 'absent.json') });

  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(fs.readFileSync(target, 'utf8'), /layer-rule|surface-remap/);
});

test('shell remap off needs no palette and emits no rule', (t) => {
  const { dir, target, run, writeParams } = fixture(t);
  writeParams({ ...REMAP, 'shell.remap': false });
  const colors = path.join(dir, 'colors.json');
  fs.writeFileSync(colors, '{ broken');

  const result = run({ PRISM_NOCTALIA_COLORS: colors });

  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(fs.readFileSync(target, 'utf8'), /layer-rule|surface-remap/);
});

test('a remap without its palette fails before anything is written, with the fix', (t) => {
  for (const [label, contents, failure] of [
    ['absent', null, /palette missing — .*verify surface, surface_container and outline_variant/],
    ['an old template', JSON.stringify({ primary: '#a1b2c3', surface: '#151310' }),
      /surface_container missing or not a #rrggbb color/],
  ]) {
    const { dir, target, run, calls, writeParams } = fixture(t);
    writeParams(REMAP);
    const colors = path.join(dir, 'colors.json');
    if (contents !== null) fs.writeFileSync(colors, contents);

    const result = run({ PRISM_NOCTALIA_COLORS: colors });

    assert.notEqual(result.status, 0, label);
    assert.match(result.stderr, failure, label);
    assert.match(result.stderr, /prism set shell\.remap false/, label);
    assert.equal(fs.existsSync(target), false, label);
    assert.deepEqual(calls(), [], label);
  }
});

test('light mode omits the rule, prints the notice, and prism records it', (t) => {
  const { dir, state, target, run, runCli, writeParams } = fixture(t);
  writeParams(REMAP);
  const colors = path.join(dir, 'colors.json');
  fs.writeFileSync(colors, JSON.stringify({ primary: '#445566', ...LIGHT_FAMILY }));

  const result = run({ PRISM_NOCTALIA_COLORS: colors });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'shell remap off: Noctalia is in light mode\n');
  assert.doesNotMatch(fs.readFileSync(target, 'utf8'), /layer-rule|surface-remap/);

  // Through prism, from the shipped defaults: the remap is on by default.
  const config = path.join(dir, 'config');
  fs.mkdirSync(config, { recursive: true });
  fs.writeFileSync(path.join(config, 'values.yaml'), 'glass.tintSource: manual\nglass.ring.colorSource: manual\n');
  const cli = runCli({ PRISM_NOCTALIA_COLORS: colors });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(cli.stdout, 'prism: niri: shell remap off: Noctalia is in light mode\n');
  const status = JSON.parse(fs.readFileSync(path.join(state, 'sink-status.json'), 'utf8'));
  assert.deepEqual(status.niri.notes, ['shell remap off: Noctalia is in light mode']);
});

// What niri's face check says of each glass the remap cannot follow, and the way
// out prism adds. The reasons are the renderer's; niri-render.test.js drives a
// real build through each one.
const OFF = "or turn the shell remap off with 'prism set shell.remap false'";
const DARKEN = 'darken the glass (a darker attenuation color, more thickness or less attenuation distance), '
  + `set aurora and iridescence to 0, ${OFF}`;
const refusal = (reason) => `Error: surface-remap: material "terminal-glass" ${reason}`;
const REFUSALS = [
  ['transmits 0.128 in its most open channel; the shell match supports dark glass up to 0.01', DARKEN],
  ['sets aurora 0.5, which the shell match does not follow', DARKEN],
  ['sets iridescence 0.5, which the shell match does not follow', DARKEN],
  ['leaves tint out of transmit', `put tint back in the transmit chain, ${OFF}`],
  ['has saturation after tint', `move saturation ahead of tint, ${OFF}`],
  ['has noise after tint', `move the noise layer ahead of tint or set it to 0, ${OFF}`],
  ['has a reason prism does not know yet', OFF.replace(/^or /, '')],
];

test("each shell remap refusal carries prism's way out of it; other rejections carry none", (t) => {
  for (const [reason, remedy] of REFUSALS) {
    const { run } = fixture(t);
    const result = run({ NIRI_FAKE_VALIDATE_FAILS: '1', NIRI_FAKE_DIAGNOSTIC: refusal(reason) });
    assert.notEqual(result.status, 0);
    assert.ok(result.stderr.includes(refusal(reason)), 'niri\'s own words stay');
    assert.ok(result.stderr.trim().endsWith(`prism: niri rejected the shell remap for this glass — ${remedy}`), result.stderr);
  }
  const { run } = fixture(t);
  const other = run({ NIRI_FAKE_VALIDATE_FAILS: '1' });
  assert.ok(other.stderr.includes(DIAGNOSTIC));
  assert.doesNotMatch(other.stderr, /shell remap/);
});

test('a refusal niri wrapped over several lines still finds its remedy', (t) => {
  const { run } = fixture(t);
  const wrapped = '  × surface-remap: material "terminal-glass" leaves tint\n  │ out of\n  │ transmit';
  const result = run({ NIRI_FAKE_VALIDATE_FAILS: '1', NIRI_FAKE_DIAGNOSTIC: wrapped });
  assert.match(result.stderr, /put tint back in the transmit chain/);
});

test('a chain the remap refuses is recorded with its remedy, and the next accepted one installs', (t) => {
  const { dir, state, target, runCli, calls } = fixture(t);
  const colors = path.join(dir, 'colors.json');
  fs.writeFileSync(colors, JSON.stringify({ primary: '#a1b2c3', ...DARK_FAMILY }));
  const set = (chain, extra = {}) => runCli({ PRISM_NOCTALIA_COLORS: colors, ...extra },
    ['set', 'glass.chain', JSON.stringify(chain)]);
  assert.equal(set({ source: [], transmit: ['saturation', 'noise', 'tint'], film: [] }).status, 0);
  const accepted = fs.readFileSync(target, 'utf8');
  const before = calls().length;

  const refused = set({ source: [], transmit: ['saturation'], film: [] },
    { NIRI_FAKE_COMPOSED_FAILS: '1', NIRI_FAKE_DIAGNOSTIC: refusal('leaves tint out of transmit') });
  assert.notEqual(refused.status, 0);
  assert.equal(fs.readFileSync(target, 'utf8'), accepted, 'the installed config is untouched');
  assert.deepEqual(calls().slice(before), ['validate', 'validate'], 'the probe and the config, and no reload');
  const status = () => JSON.parse(fs.readFileSync(path.join(state, 'sink-status.json'), 'utf8')).niri;
  assert.equal(status().ok, false);
  assert.match(status().error, /put tint back in the transmit chain/);

  assert.equal(set({ source: [], transmit: ['tint', 'saturation'], film: [] }).status, 0);
  assert.equal(status().ok, true);
  assert.match(fs.readFileSync(target, 'utf8'), /transmit \{\n            tint\n            saturation /);
});

test('with palette tint and the remap both on, a missing family field names both ways out', (t) => {
  const { dir, run, calls, writeParams } = fixture(t);
  writeParams({ ...REMAP, 'glass.tintSource': 'noctalia' });
  const colors = path.join(dir, 'colors.json');
  fs.writeFileSync(colors, JSON.stringify({ primary: '#a1b2c3', surface: '#151310' }));

  const result = run({ PRISM_NOCTALIA_COLORS: colors });

  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /surface_container missing/);
  assert.match(result.stderr, /verify primary, surface, surface_container and outline_variant/);
  assert.match(result.stderr, /prism set shell\.remap false' and select manual or familiar tint/);
  assert.deepEqual(calls(), []);
});
