import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, fork, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { steady, TIMING } from '../../../integrations/niri/switch.js';
import { loadDefs } from '../../../src/defs.js';
import { listContexts, readLook, readRuntime } from '../../../src/contexts.js';
import { checkLayer } from '../../../src/resolve.js';
import { writePreviousDefs } from '../../support/previous-defs.js';

const file = (relative) => fileURLToPath(new URL(`../../../${relative}`, import.meta.url));
const WORKER = file('tests/support/switch-worker.js');
const PRISM = file('bin/prism');
const FAST = { poll: 5, limit: 150, settle: 5 };
const OLD = '26.04 (01d01d01)', NEW = '26.04 (2e32e32e)';
const CHAIN = { source: [], transmit: ['tint', 'saturation', 'noise'], film: [] };

const FAKES = {
  sudo: 'echo "$HOST sudo $1" >> "$LOG"; exec "$@"',
  // A package file holds `niri-material <niri version>`.
  pacman: `case "$1" in
  -Qp) cat "$2" ;;
  -Q) echo "niri-material $(cat "$ROOT/$HOST/installed")" ;;
  -U) [ ! -e "$ROOT/$HOST/pacman-fails" ] || { echo "pacman failed" >&2; exit 1; }
      printf %s "$(sed 's/^niri-material //' "$3")" > "$ROOT/$HOST/installed"
      echo "$HOST installs $(cat "$ROOT/$HOST/installed")" >> "$LOG" ;;
esac`,
  // The installed binary. A socket file holds the version of the compositor behind
  // it, and an empty one is the socket a dead compositor left.
  niri: `case "$1" in
  --version) echo "niri $(cat "$ROOT/$HOST/installed")" ;;
  msg) [ -s "$NIRI_SOCKET" ] || { echo "connection refused" >&2; exit 1; }
       printf '{"cli":"%s","compositor":"%s"}\\n' "$(cat "$ROOT/$HOST/installed")" "$(cat "$NIRI_SOCKET")" ;;
  *) echo "unexpected niri $*" >&2; exit 97 ;;
esac`,
  'new-niri': `case "$1" in
  --version) echo "niri ${NEW}" ;;
  validate) [ "$(head -c 2 "$3")" != '/*' ] || exit 0 # the include is commented out
            ! grep -q '^not-a-niri-node' "$(dirname "$3")/prism.kdl" || exit 1
            cat "$(dirname "$3")/prism.kdl" >> "$ROOT/$HOST/validated"
            [ ! -e "$ROOT/$HOST/refuses" ] || { echo "refused" >&2; exit 1; } ;;
esac`,
  tasks: '[ "$*" = "list --project prism --tag merge-hold --json" ] && cat "$ROOT/holds.json"',
};

// What main's own prism says when the closing apply runs it: which code it is,
// what it was asked, and whether either lock is still held.
const mainPrism = (label) => `#!/bin/sh
held=free; [ ! -e "$PRISM_STATE_DIR/store.lock" ] && [ ! -e "$PRISM_STATE_DIR/sinks/niri.lock" ] || held=held
echo "$HOST ${label} prism $* on $(cat "$NIRI_SOCKET") with locks $held" >> "$LOG"
[ ! -e "$ROOT/$HOST/apply-fails" ] || { echo "apply failed" >&2; exit 1; }
`;

const GIT_ENV = { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid' };

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prism-switch-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const at = (...parts) => path.join(root, ...parts);
  const write = (target, text, mode = 0o644) => {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
    fs.chmodSync(target, mode);
    return target;
  };
  const log = write(at('log'), '');
  for (const [name, body] of Object.entries(FAKES)) write(at('bin', name), `#!/bin/sh\n${body}\n`, 0o755);
  write(at('holds.json'), '{"tasks":[],"warnings":[]}');
  write(at('new.pkg'), `niri-material ${NEW}\n`);
  write(at('old.pkg'), `niri-material ${OLD}\n`);
  writePreviousDefs(at('previous-defs'));

  const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env: { ...GIT_ENV, HOME: root } }).trim();
  const commitPrism = (dir, label) => {
    write(path.join(dir, 'bin', 'prism'), mainPrism(label), 0o755);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', label);
    return git(dir, 'rev-parse', 'HEAD');
  };
  const main = at('lead', 'main');
  fs.mkdirSync(main, { recursive: true });
  git(main, 'init', '-q', '-b', 'main');
  assert.equal(git(main, 'rev-parse', '--show-toplevel'), main);
  assert.equal(git(main, 'rev-parse', '--absolute-git-dir'), path.join(main, '.git'));
  const base = commitPrism(main, 'old');
  git(main, 'checkout', '-qb', 'feature');
  const revision = commitPrism(main, 'new');
  git(main, 'checkout', '-q', 'main');
  // The merge itself says who was holding when it landed.
  write(path.join(main, '.git', 'hooks', 'post-merge'), `#!/bin/sh
for host in lead follower; do
  [ -e "$ROOT/$host/state/store.lock" ] && [ -e "$ROOT/$host/state/sinks/niri.lock" ] && held="$held $host"
done
echo "merge while$held held" >> "$LOG"
`, 0o755);
  fs.cpSync(main, at('follower', 'main'), { recursive: true });

  // What a sync brings the follower: the refs first, then the files.
  const syncRefs = (parts = ['refs', 'objects', 'index']) => {
    // Objects are read-only and never change, so only the missing ones are copied.
    for (const part of parts) {
      fs.cpSync(path.join(main, '.git', part), at('follower', 'main', '.git', part),
        { recursive: true, force: part !== 'objects' });
    }
  };
  const syncFiles = () => fs.cpSync(path.join(main, 'bin'), at('follower', 'main', 'bin'), { recursive: true });

  const host = (name) => {
    const dir = (...parts) => at(name, ...parts);
    git(dir('main'), 'worktree', 'add', '-q', '--detach', dir('tree'), revision);
    write(dir('installed'), OLD);
    write(dir('run', 'niri.wayland-1.100.sock'), OLD);
    write(dir('config', 'values.yaml'), 'glass.tintSource: manual\nglass.ring.colorSource: manual\nshell.remap: false\n');
    write(dir('state', 'generated', 'prism.kdl'), `// ${name}: the old include\n`);
    write(dir('state', 'effective', 'niri.json'), '{"old":true}\n');
    write(dir('xdg', 'niri', 'config.kdl'), 'include "./prism.kdl"\n');
    fs.symlinkSync(dir('state', 'generated', 'prism.kdl'), dir('xdg', 'niri', 'prism.kdl'));
    const env = { ...GIT_ENV, PATH: `${at('bin')}:${process.env.PATH}`, HOME: dir('home'), XDG_RUNTIME_DIR: dir('run'),
      XDG_CONFIG_HOME: dir('xdg'), PRISM_CONFIG_DIR: dir('config'), PRISM_STATE_DIR: dir('state'),
      LOG: log, ROOT: root, HOST: name };
    const settings = { role: name, package: at('new.pkg'), 'previous-package': at('old.pkg'), niri: at('bin', 'new-niri'),
      build: '2e32e32e', revision, base, 'previous-defs': at('previous-defs') };
    const read = (...parts) => fs.readFileSync(dir(...parts), 'utf8');

    const start = (command, { timing = FAST, ...overrides } = {}) => {
      const fresh = command === 'run' || command === 'check';
      const child = fork(WORKER, [JSON.stringify({ command, keep: dir('keep'), checkout: dir('tree'), timing,
        ...(fresh ? { settings: { ...settings, ...overrides } } : {}) })], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
      let noise = '';
      for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => { noise += data; });
      t.after(() => child.kill('SIGKILL'));
      const messages = [], waiting = [];
      const deliver = (message) => {
        const index = waiting.findIndex(({ wanted }) => wanted(message));
        if (index < 0) messages.push(message);
        else waiting.splice(index, 1)[0].resolve(message);
      };
      child.on('message', deliver);
      child.on('exit', (code, signal) => deliver({ ended: true, error: `exited ${code ?? signal}\n${noise}` }));
      // The next question or the end; what it printed on the way is in `said`.
      const said = [];
      const next = async (wanted = (message) => message.question !== undefined || message.ended) => {
        for (;;) {
          const message = messages.shift() ?? await new Promise((resolve) => { waiting.push({ wanted: () => true, resolve }); });
          if (message.print !== undefined) said.push(message.print);
          if (wanted(message)) return message;
        }
      };
      return {
        child, said,
        async asks(pattern) {
          const message = await next();
          assert.match(message.question ?? `ended: ${message.error ?? 'without asking'}`, pattern);
          return message;
        },
        async says(pattern) { return next((message) => {
          assert.ok(!message.ended, `ended before ${pattern}: ${message.error}`);
          assert.equal(message.question, undefined, `asked before ${pattern}`);
          return pattern.test(message.print ?? '');
        }); },
        answer: (text) => child.send(text),
        async ends(pattern) {
          const message = await next();
          assert.ok(message.ended, `still asking: ${message.question}`);
          if (pattern) assert.match(message.error ?? 'ended well', pattern);
          else assert.equal(message.error, undefined);
        },
      };
    };
    // A restart leaves the old socket behind and opens another.
    let display = 100;
    const restart = () => {
      for (const socket of fs.readdirSync(dir('run'))) fs.writeFileSync(dir('run', socket), '');
      display += 1;
      write(dir('run', `niri.wayland-1.${display}.sock`), read('installed'));
    };
    const held = () => fs.existsSync(dir('state', 'store.lock')) && fs.existsSync(dir('state', 'sinks', 'niri.lock'));
    const prism = (...args) => ({ args, options: { env: { ...env, PRISM_INTEGRATIONS_DIR: write(at('no-sinks', '.keep'), '') && at('no-sinks') } } });
    const set = (...args) => { const call = prism(...args); return spawnSync(PRISM, call.args, { ...call.options, encoding: 'utf8' }); };
    const store = () => [read('config', 'values.yaml'),
      fs.existsSync(dir('state', 'active.json')) ? read('state', 'active.json') : null];
    return { name, dir, env, settings, start, restart, held, set, prism, store, read,
      include: () => read('state', 'generated', 'prism.kdl'), report: () => read('state', 'effective', 'niri.json'),
      phase: () => JSON.parse(read('keep', 'switch.json')).phase };
  };
  const hosts = { lead: host('lead'), follower: host('follower') };
  const lines = () => fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean);
  return { at, write, git, main, base, revision, ...hosts, lines, syncRefs, syncFiles,
    sync: () => { syncRefs(); syncFiles(); } };
}

// Takes one host to "verified and held", which is where the two meet.
async function verify(host, command = 'run', options) {
  const run = host.start(command, options);
  await run.says(/Restart the compositor now/);
  host.restart();
  await run.says(/verified on 2e32e32e and held/);
  return run;
}

async function switchBoth({ lead, follower, sync }) {
  const [a, b] = await Promise.all([verify(lead), verify(follower)]);
  await a.asks(/once the follower also says/);
  a.answer('merge');
  await a.ends();
  sync();
  await b.asks(/once the lead says it merged/);
  b.answer('continue');
  await b.ends();
}

const unchanged = ({ git, main, base }, host) => {
  assert.equal(host.read('installed'), OLD);
  assert.equal(host.include(), `// ${host.name}: the old include\n`);
  assert.equal(host.report(), '{"old":true}\n');
  assert.equal(git(main, 'rev-parse', 'main'), base);
};

test('both hosts install and restart under the locks before main changes, and apply after', async (t) => {
  const context = fixture(t);
  const { lead, follower, lines, revision, git, main, base } = context;
  lead.set('set', 'glass.ior', '1.37');
  await switchBoth(context);

  const order = lines();
  const at = (text) => { const index = order.indexOf(text); assert.notEqual(index, -1, `${text}\n${order.join('\n')}`); return index; };
  const merge = at('merge while lead follower held');
  for (const { name } of [lead, follower]) {
    assert.ok(at(`${name} installs ${NEW}`) < merge);
    assert.ok(merge < at(`${name} new prism apply niri on ${NEW} with locks free`), 'main\'s own prism, once, for niri only');
  }
  assert.equal(order.filter((line) => / prism /.test(line)).length, 2);
  assert.deepEqual(git(main, 'rev-list', '--parents', '-1', 'main').split(' ').slice(1), [base, revision]);

  for (const host of [lead, follower]) {
    assert.ok(host.read('validated').startsWith(host.include()), 'the published bytes are the validated ones');
    assert.match(host.include(), /transmit \{/);
    assert.deepEqual(JSON.parse(host.report()), {});
    assert.equal(host.read('keep', 'backup', 'state', 'generated', 'prism.kdl'), `// ${host.name}: the old include\n`);
    assert.equal(host.read('keep', 'backup', 'config', 'values.yaml'), host.read('config', 'values.yaml'));
    assert.equal(host.held(), false);
    assert.equal(host.phase(), 'done');
  }
  assert.match(lead.include(), /ior 1\.37/);
  const validated = lead.read('validated');
  assert.equal(validated.split('// generated by prism').length - 1, 2, 'the live look, and one with a moved card');
  assert.match(validated.slice(lead.include().length), /source \{\n            noise/);
});

test('a check changes nothing, and a look changed after it is what gets published', async (t) => {
  const context = fixture(t);
  const { lead, lines } = context;
  const gone = context.write(lead.dir('config', 'contexts', 'profile', 'Gone.yaml'), 'glass.ior: 1.2\n');
  const before = lead.store();
  await lead.start('check').ends();
  unchanged(context, lead);
  assert.deepEqual(lead.store(), before);
  assert.deepEqual(lines(), []);
  assert.equal(lead.held(), false);

  lead.set('set', 'glass.ior', '1.42');
  fs.rmSync(gone);
  const run = await verify(lead);
  assert.match(lead.include(), /ior 1\.42/);
  assert.equal(JSON.parse(lead.read('keep', 'backup', 'state', 'active.json'))._scratch['glass.ior'], 1.42, 'the backup is fresh too');
  assert.deepEqual(fs.readdirSync(lead.dir('keep', 'backup', 'config', 'contexts', 'profile')), []);
  run.child.kill('SIGKILL');
});

test('whatever a preflight finds stops the run before anything is installed', async (t) => {
  const context = fixture(t);
  const { lead, at, write, git, main, base, lines } = context;
  const holds = (value) => write(at('holds.json'), value);
  for (const [arrange, restore, pattern] of [
    [() => git(main, 'commit', '-q', '--allow-empty', '-m', 'moved'), () => git(main, 'reset', '-q', '--hard', base), /main is at .* not at the reviewed base/],
    [() => write(path.join(main, 'stray'), ''), () => fs.rmSync(path.join(main, 'stray')), /not a clean checkout of main/],
    [() => holds('{"tasks":[{"id":"x"}],"warnings":[]}'), () => {}, /merge hold is open/],
    [() => holds('{"tasks":[],"warnings":["one project unread"]}'), () => {}, /query is incomplete/],
    [() => holds('{"tasks":[]}'), () => holds('{"tasks":[],"warnings":[]}'), /query is incomplete/],
    [() => write(lead.dir('refuses'), ''), () => fs.rmSync(lead.dir('refuses')), /refused/],
    [() => write(lead.dir('installed'), '26.04 (0ther000)'), () => write(lead.dir('installed'), OLD), /--previous-package is/],
  ]) {
    arrange();
    await lead.start('run').ends(pattern);
    restore();
    unchanged(context, lead);
    assert.equal(lead.held(), false);
    fs.rmSync(lead.dir('keep'), { recursive: true, force: true });
  }
  await lead.start('run', { revision: base }).ends(/is not a clean checkout of/);
  await lead.start('run', { build: 'feedbeef' }).ends(/is not build feedbeef/);
  await lead.start('run', { package: at('missing.pkg') }).ends(/--package: .*missing\.pkg does not exist/);
  await lead.start('run', { base: '' }).ends(/missing --base/);
  assert.deepEqual(lines(), []);
});

test('main moving under the hold, or a follower that never comes, rolls the host back with the store untouched', async (t) => {
  for (const reason of ['moved', 'hold', 'absent']) {
    const context = fixture(t);
    const { lead, at, write, git, main, lines } = context;
    const store = lead.store();
    const run = await verify(lead);
    await run.asks(/once the follower also says/);
    let head = context.base;
    if (reason === 'absent') run.answer('rollback');
    else {
      if (reason === 'moved') { git(main, 'commit', '-q', '--allow-empty', '-m', 'moved'); head = git(main, 'rev-parse', 'main'); }
      else write(at('holds.json'), '{"tasks":[{"id":"x"}],"warnings":[]}');
      run.answer('merge');
      await run.asks(reason === 'moved' ? /not at the reviewed base/ : /merge hold is open/);
      run.answer('rollback');
    }
    await run.says(/Restart the compositor now/);
    assert.equal(lead.held(), true, 'held until the old pair runs');
    lead.restart();
    await run.ends();
    unchanged({ ...context, base: head }, lead);
    assert.deepEqual(lead.store(), store);
    assert.equal(lines().at(-1), `lead old prism apply niri on ${OLD} with locks free`);
    await lead.start('rollback').ends(/is finished/);
  }
});

test('only one live compositor of the new build, client and server both, ends the wait', async (t) => {
  const { lead, write } = fixture(t);
  const run = lead.start('run');
  await run.says(/Restart the compositor now/);
  assert.equal(lead.read('installed'), NEW, 'the new client already answers for the old compositor');
  await run.asks(/No single running compositor answers/);
  assert.equal(lead.phase(), 'published');
  run.answer('wait');
  await run.asks(/No single running compositor answers/);
  // Two of them: neither can be told to be the session.
  lead.restart();
  write(lead.dir('run', 'niri.wayland-2.7.sock'), NEW);
  run.answer('wait');
  await run.asks(/No single running compositor answers/);
  fs.rmSync(lead.dir('run', 'niri.wayland-2.7.sock'));
  assert.equal(fs.existsSync(lead.dir('run', 'niri.wayland-1.100.sock')), true, 'the dead path is still there');
  run.answer('wait');
  await run.says(/verified on 2e32e32e and held/);
  run.child.kill('SIGKILL');
});

test('a compositor that never comes up on the new build is rolled back to the old one', async (t) => {
  const context = fixture(t);
  const { lead } = context;
  const run = lead.start('run');
  await run.asks(/No single running compositor answers/);
  fs.writeFileSync(lead.dir('run', 'niri.wayland-1.100.sock'), '');
  run.answer('rollback');
  await run.asks(/No single running compositor answers as 26\.04 \(01d01d01\)/);
  run.answer('stop');
  await run.ends(/run rollback --keep/);
  assert.equal(lead.held(), false);
  const again = lead.start('resume');
  await again.says(/Restart the compositor now/);
  lead.restart();
  await again.ends();
  unchanged(context, lead);
});

test('a follower whose refs arrive before its files keeps waiting', async (t) => {
  const context = fixture(t);
  const { lead, follower, syncRefs, syncFiles, git } = context;
  const [a, b] = await Promise.all([verify(lead), verify(follower)]);
  await a.asks(/once the follower also says/);
  a.answer('merge');
  await a.ends();
  syncRefs(['refs']);
  await b.asks(/has not reached this checkout[^]*fatal/);
  b.answer('wait');
  syncRefs();
  await b.asks(/has not reached this checkout/);
  assert.equal(git(follower.dir('main'), 'rev-parse', 'main'), git(context.main, 'rev-parse', 'main'));
  assert.equal(follower.held(), true);
  b.answer('wait');
  syncFiles();
  await b.asks(/once the lead says it merged/);
  b.answer('continue');
  await b.ends();
  assert.equal(context.lines().at(-1), `follower new prism apply niri on ${NEW} with locks free`);
});

test('a killed script is resumed from where it was, with the look as it is by then', async (t) => {
  const context = fixture(t);
  const { lead, lines } = context;
  const first = lead.start('run');
  await first.says(/Restart the compositor now/);
  first.child.kill('SIGKILL');
  await first.ends(/SIGKILL/);
  await lead.start('run').ends(/holds a switch at "published": use resume or rollback/);
  assert.equal(lead.set('set', 'glass.ior', '1.44').status, 0, 'the dead holder does not block a writer');

  const second = lead.start('resume');
  await second.says(/Restart the compositor now/);
  assert.match(lead.include(), /ior 1\.44/);
  lead.restart();
  await second.asks(/once the follower also says/);
  assert.equal(lines().filter((line) => /installs/.test(line)).length, 1, 'the package is not installed twice');
  // Killed again while it waits for the follower.
  second.child.kill('SIGKILL');
  await second.ends(/SIGKILL/);
  const third = lead.start('resume');
  await third.asks(/once the follower also says/);
  third.answer('merge');
  await third.ends();
  await lead.start('resume').ends(/is finished/);

  // Killed between the merge and the note of it: git says that it landed.
  const state = JSON.parse(lead.read('keep', 'switch.json'));
  context.write(lead.dir('keep', 'switch.json'), JSON.stringify({ ...state, phase: 'verified', finished: false }));
  const head = context.git(context.main, 'rev-parse', 'main');
  await lead.start('resume').ends();
  assert.equal(context.git(context.main, 'rev-parse', 'main'), head);
});

test('a host that was verified is verified again on resume, since nothing held it in between', async (t) => {
  const context = fixture(t);
  const { lead, lines, git, main, base } = context;
  const first = await verify(lead);
  await first.asks(/once the follower also says/);
  first.child.kill('SIGKILL');
  await first.ends(/SIGKILL/);
  // The old prism writes its include, the look changes and the compositor ends.
  context.write(lead.dir('state', 'generated', 'prism.kdl'), '// the old prism wrote this\n');
  assert.equal(lead.set('set', 'glass.ior', '1.44').status, 0);
  for (const socket of fs.readdirSync(lead.dir('run'))) context.write(lead.dir('run', socket), '');

  const second = lead.start('resume');
  await second.says(/Restart the compositor now/);
  assert.match(lead.include(), /ior 1\.44/);
  assert.equal(git(main, 'rev-parse', 'main'), base);
  // A run that dies here keeps what it had reached.
  second.child.kill('SIGKILL');
  await second.ends(/SIGKILL/);
  assert.equal(lead.phase(), 'verified');
  const third = lead.start('resume');
  await third.says(/Restart the compositor now/);
  lead.restart();
  await third.asks(/once the follower also says/);
  third.answer('merge');
  await third.ends();
  assert.equal(lines().filter((line) => /installs/.test(line)).length, 1);
  assert.equal(lead.read('keep', 'backup', 'state', 'generated', 'prism.kdl'), '// lead: the old include\n', 'the way back is the first one');
});

test('a host resumed after the merge still has to include what gets published', async (t) => {
  const context = fixture(t);
  await switchBoth(context);
  const { lead, write, git, main } = context;
  const head = git(main, 'rev-parse', 'main');
  const state = JSON.parse(lead.read('keep', 'switch.json'));
  write(lead.dir('keep', 'switch.json'), JSON.stringify({ ...state, phase: 'landed', finished: false }));
  const beside = lead.dir('xdg', 'niri', 'prism.kdl');
  fs.rmSync(beside);
  write(beside, '// something else\n');
  const run = lead.start('resume');
  await run.asks(/niri includes .*prism\.kdl, but prism publishes[^]*That step failed/);
  assert.equal(lead.held(), true);
  fs.rmSync(beside);
  fs.symlinkSync(lead.dir('state', 'generated', 'prism.kdl'), beside);
  run.answer('retry');
  await run.ends();
  assert.equal(git(main, 'rev-parse', 'main'), head);

  // The path is right, but the include is inside a comment, so niri never reads it.
  write(lead.dir('keep', 'switch.json'), JSON.stringify({ ...state, phase: 'landed', finished: false }));
  const config = lead.dir('xdg', 'niri', 'config.kdl'), include = lead.read('xdg', 'niri', 'config.kdl');
  write(config, `/*\n${include}*/\n`);
  const commented = lead.start('resume');
  await commented.asks(/niri does not read the include of prism\.kdl[^]*That step failed/);
  assert.equal(lead.held(), true);
  write(config, include);
  commented.answer('retry');
  await commented.ends();
});

test('the include niri reads has to be the file that gets published, however it is written', async (t) => {
  const context = fixture(t);
  const { lead, write } = context;
  const config = lead.dir('xdg', 'niri', 'config.kdl'), beside = lead.dir('xdg', 'niri', 'prism.kdl');
  const published = lead.dir('state', 'generated', 'prism.kdl');
  const refused = /niri includes .*prism\.kdl, but prism publishes .*generated\/prism\.kdl/;

  fs.rmSync(beside);
  write(beside, '// a copy of the old include\n');
  await lead.start('run').ends(refused);
  unchanged(context, lead);
  write(config, `include "${write(lead.dir('other-state', 'prism.kdl'), '// old\n')}"\n`);
  await lead.start('run').ends(refused);
  unchanged(context, lead);

  fs.rmSync(beside);
  fs.symlinkSync('./prism.kdl', beside);
  write(config, 'include "./prism.kdl"\n');
  await lead.start('run').ends(refused);

  fs.mkdirSync(lead.dir('home'));
  fs.symlinkSync(lead.dir('state'), lead.dir('home', 'linked-state'));
  for (const include of [published, '~/linked-state/generated/prism.kdl']) {
    write(config, `include "${include}"\n`);
    await lead.start('check').ends();
  }
  fs.rmSync(published);
  await lead.start('check').ends();
});

test('a follower the lead never joined goes back once the person rules out a merge on its way', async (t) => {
  const context = fixture(t);
  const { follower } = context;
  const run = await verify(follower);
  await run.asks(/has not reached this checkout/);
  run.answer('rollback');
  await run.asks(/main has no merge here/);
  assert.equal(follower.read('installed'), NEW);
  run.answer('continue');
  await run.says(/Restart the compositor now/);
  follower.restart();
  await run.ends();
  unchanged(context, follower);
});

test('a good reading counts only when the next one agrees', () => {
  const readings = [true, false, true, true];
  const check = steady(() => readings.shift());
  assert.deepEqual([check(), check(), check(), check()], [false, false, false, true]);
});

test('a failed install, merge or closing apply can be retried, with the locks held while it waits', async (t) => {
  const { lead, write, lines, main, git } = fixture(t);
  write(lead.dir('pacman-fails'), '');
  const run = lead.start('run');
  await run.asks(/Command failed[^]*That step failed/);
  assert.equal(lead.include(), '// lead: the old include\n');
  assert.equal(lead.held(), true);
  fs.rmSync(lead.dir('pacman-fails'));
  run.answer('retry');
  await run.says(/Restart the compositor now/);
  lead.restart();
  await run.asks(/once the follower also says/);
  const hook = write(path.join(main, '.git', 'hooks', 'pre-merge-commit'), '#!/bin/sh\nexit 1\n', 0o755);
  run.answer('merge');
  await run.asks(/That step failed/);
  assert.equal(git(main, 'status', '--porcelain'), '', 'main is left as it was');
  fs.rmSync(hook);
  write(lead.dir('apply-fails'), '');
  run.answer('retry');
  await run.asks(/apply failed[^]*closing apply failed/);
  assert.equal(lead.held(), true);
  fs.rmSync(lead.dir('apply-fails'));
  run.answer('retry');
  await run.ends();
  assert.deepEqual(lines().slice(-2), Array(2).fill(`lead new prism apply niri on ${NEW} with locks free`));
});

test('after both released, a saved profile and a rollback: both stores go back before the one revert', async (t) => {
  const context = fixture(t);
  const { lead, follower, git, main, base, at, sync, lines } = context;
  await switchBoth(context);
  for (const args of [['set', 'glass.chain', JSON.stringify(CHAIN)], ['commit', 'profile', 'Saved'], ['set', 'glass.noiseScale', '2']]) {
    const done = follower.set(...args);
    assert.equal(done.status, 0, done.stderr);
  }
  assert.match(follower.read('config', 'contexts', 'profile', 'Saved.yaml'), /glass\.chain/);

  const merged = git(main, 'rev-parse', 'main');
  const previous = loadDefs(at('previous-defs'));
  const readable = (host) => {
    const { PRISM_CONFIG_DIR, PRISM_STATE_DIR } = process.env;
    Object.assign(process.env, { PRISM_CONFIG_DIR: host.dir('config'), PRISM_STATE_DIR: host.dir('state') });
    try {
      for (const look of [null, ...listContexts().profile]) checkLayer(previous, readLook(look).values, look ?? 'base');
      for (const look of [null, ...listContexts().profile]) {
        for (const [id, { values }] of Object.entries(readLook(look).wallpapers)) checkLayer(previous, values, `${look} ${id}`);
      }
      checkLayer(previous, readRuntime().scratch, 'scratch');
    } finally {
      for (const [name, value] of Object.entries({ PRISM_CONFIG_DIR, PRISM_STATE_DIR })) {
        if (value === undefined) delete process.env[name]; else process.env[name] = value;
      }
    }
  };
  assert.throws(() => readable(follower), /glass\.chain|glass\.noiseScale/);

  const first = follower.start('rollback');
  const a = lead.start('rollback');
  await Promise.all([a.asks(/once the follower also says it is downgraded/), first.says(/downgraded and held/)]);
  // A rollback that dies is started again.
  first.child.kill('SIGKILL');
  await first.ends(/SIGKILL/);
  const b = follower.start('rollback');
  await b.says(/needed no downgrade/);
  await b.says(/downgraded and held/);
  for (const host of [lead, follower]) { readable(host); assert.equal(host.held(), true); }
  assert.equal(git(main, 'log', '--format=%s', `${merged}..main`), '', 'nothing is reverted yet');

  await b.asks(/The revert has not reached/);
  a.answer('revert');
  await a.says(/Restart the compositor now/);
  sync();
  b.answer('wait');
  await b.says(/Restart the compositor now/);
  lead.restart();
  follower.restart();
  await Promise.all([a.ends(), b.ends()]);
  // main's code changed again, so writers holding the newer one are waited out too.
  for (const run of [a, b]) assert.ok(run.said.some((line) => /Waiting for writers/.test(line)));
  assert.equal(git(main, 'rev-list', '--count', `${merged}..main`), '1', 'one revert, the lead\'s');
  assert.equal(git(main, 'diff', base, 'main'), '');
  for (const host of [lead, follower]) {
    readable(host);
    assert.equal(host.read('installed'), OLD);
    assert.equal(host.include(), `// ${host.name}: the old include\n`);
    assert.ok(lines().includes(`${host.name} old prism apply niri on ${OLD} with locks free`));
  }
  assert.match(follower.read('keep', 'switch.json'), /"rollingBack": true/);
});

test('a writer that started under the hold, or just before the merge, gives up and writes nothing', { timeout: 90_000 }, async (t) => {
  const { lead } = fixture(t);
  const run = await verify(lead, 'run', { timing: { poll: 5, limit: 60_000, settle: TIMING.settle } });
  await run.asks(/once the follower also says/);
  const before = lead.store();
  const call = lead.prism('set', 'glass.ior', '1.49');
  const writer = spawn(PRISM, call.args, call.options);
  let said = '';
  writer.stderr.on('data', (data) => { said += data; });
  const gone = new Promise((resolve) => { writer.on('exit', resolve); });
  // It is waiting, with the old code loaded, when main changes.
  await new Promise((resolve) => { setTimeout(resolve, 1_000); });
  run.answer('merge');
  let released = false;
  const ended = run.ends().then(() => { released = true; });
  assert.notEqual(await gone, 0);
  assert.match(said, /could not acquire lock/);
  assert.equal(released, false, 'the hold outlasted it');
  assert.deepEqual(lead.store(), before);
  await ended;
});

test('the script takes its settings once and refuses what it cannot use', (t) => {
  const { lead } = fixture(t);
  const script = (...args) => spawnSync(file('scripts/switch-renderer'), args, { encoding: 'utf8', env: lead.env, input: '' });
  for (const args of [[], ['run'], ['sideways', '--keep', lead.dir('keep')], ['run', 'twice', '--keep', lead.dir('keep')]]) {
    const refused = script(...args);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /usage: switch-renderer/);
  }
  assert.match(script('resume', '--keep', lead.dir('keep'), '--role', 'lead').stderr, /resume reads its settings from --keep/);
  assert.match(script('rollback', '--keep', lead.dir('keep')).stderr, /holds no switch to rollback/);
  assert.match(script('run', '--keep', lead.dir('keep')).stderr, /missing --role/);
  assert.equal(fs.existsSync(lead.dir('keep')), false);
});

test('at a console, the script asks until it is answered, and a closed console frees the locks', async (t) => {
  const context = fixture(t);
  const { lead, write } = context;
  const settings = Object.entries(lead.settings).flatMap(([name, value]) => [`--${name}`, value]);
  // The script's own checkout is the candidate here, so the settings name it.
  const run = (answers, ...args) => new Promise((resolve) => {
    const child = spawn(path.join(lead.dir('tree'), 'scripts', 'switch-renderer'), args, { env: lead.env });
    t.after(() => child.kill('SIGKILL'));
    let out = '', error = '';
    child.stderr.on('data', (data) => { error += data; });
    child.stdout.on('data', (data) => {
      out += data;
      if (!/\[retry \/ rollback\] $/.test(out)) return;
      out += '\n';
      if (answers.length) child.stdin.write(`${answers.shift()}\n`);
      else child.stdin.end();
    });
    child.on('exit', (status) => resolve({ status, out, error }));
  });
  fs.rmSync(path.join(lead.dir('tree')), { recursive: true });
  for (const part of ['scripts', 'src', 'integrations', 'defs', 'package.json']) {
    fs.cpSync(file(part), path.join(context.main, part), { recursive: true });
  }
  fs.symlinkSync(file('node_modules'), path.join(context.main, 'node_modules'));
  fs.writeFileSync(path.join(context.main, '.gitignore'), 'node_modules\n');
  context.git(context.main, 'worktree', 'prune');
  context.git(context.main, 'add', '-A');
  context.git(context.main, 'commit', '-qm', 'the script');
  const base = context.git(context.main, 'rev-parse', 'HEAD');
  context.git(context.main, 'checkout', '-qb', 'candidate');
  context.git(context.main, 'commit', '-q', '--allow-empty', '-m', 'candidate');
  const revision = context.git(context.main, 'rev-parse', 'HEAD');
  context.git(context.main, 'checkout', '-q', 'main');
  context.git(context.main, 'worktree', 'add', '-q', '--detach', lead.dir('tree'), revision);
  fs.symlinkSync(file('node_modules'), lead.dir('tree', 'node_modules'));
  settings[settings.indexOf('--base') + 1] = base;
  settings[settings.indexOf('--revision') + 1] = revision;

  write(lead.dir('pacman-fails'), '');
  const closed = await run([], 'run', '--keep', lead.dir('keep'), ...settings);
  assert.equal(closed.status, 1);
  assert.match(closed.error, /the console closed before an answer/);
  assert.equal(lead.held(), false);

  const back = await run(['what', 'rollback'], 'resume', '--keep', lead.dir('keep'));
  assert.equal(back.status, 0, back.error);
  assert.equal(back.out.match(/That step failed/g).length, 2, 'an answer it did not offer is asked again');
  assert.match(back.out, /Rolled back to 26\.04 \(01d01d01\)/);
  unchanged({ ...context, base }, lead);
});
