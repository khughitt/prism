// Moves a host from one prism and niri-material pair to the next, or back. The
// old renderer refuses the new prism's config and the new one the old prism's, so
// the package, the include, the compositor and main change together, on two hosts
// that share one main checkout.
//
// The store lock and the niri sink's lock are held throughout: a prism writer
// gives up at its own bound without touching the store. Each step is recorded in
// <keep>/switch.json before it can be needed, so a run that died is resumed or
// rolled back from there.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { loadDefs } from '../../src/defs.js';
import { runDowngrade } from '../../src/downgrade.js';
import { loadStore } from '../../src/layers.js';
import { withLock } from '../../src/lock.js';
import { configDir, defsDir, effectivePath, generatedPath, lockPath, sinkLockPath, stateDir } from '../../src/paths.js';
import { diagnose, PROBE_CHILD_TIMEOUT } from '../../src/sink.js';
import { readJson, writeJsonAtomic } from '../../src/store.js';
import { composeFragment } from './compose.js';
import { checkIncluded, validateComposed } from './composed.js';

// settle outlasts a writer that loaded the old code just before main changed and
// is still waiting for the store lock, whose bound is 600 tries 20 ms apart: 12.8 s
// measured on an idle host.
export const TIMING = { poll: 2_000, limit: 15 * 60_000, settle: 20_000 };

export const SETTINGS = ['role', 'package', 'previous-package', 'niri', 'build', 'revision', 'base', 'previous-defs'];
const PATHS = ['package', 'previous-package', 'niri', 'previous-defs'];
const PHASES = ['checked', 'held', 'installing', 'published', 'verified', 'landed', 'done'];

// Two legal orders with tint transmitted after everything else, as the shell remap
// needs. The first the look does not already have stands for a moved card.
const MOVED = [
  { source: ['noise'], transmit: ['saturation', 'tint'], film: [] },
  { source: [], transmit: ['noise', 'saturation', 'tint'], film: [] },
];

class RollBack extends Error {}
class Stopped extends Error {}

// Git's own variables would aim every command below at whatever repository set them.
const { GIT_DIR, GIT_INDEX_FILE, GIT_WORK_TREE, ...ENV } = process.env;

const capture = (command, args, options = {}) => execFileSync(command, args,
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: ENV, ...options }).trim();
// For what talks to the person at the console: sudo's prompt, pacman's progress.
const perform = (command, args) => execFileSync(command, args, { stdio: 'inherit', env: ENV });

// main's checkout is synced between the hosts, so a read must not rewrite its index.
const git = (dir, ...args) => capture('git', ['--no-optional-locks', '-C', dir, ...args]);

const installedVersion = (niri = 'niri') => capture(niri, ['--version']).replace(/^niri /, '');

// A restart replaces the socket and a text console has no NIRI_SOCKET, so the
// sockets are listed afresh each time and a dead one simply does not answer.
function runningCompositors(version) {
  const dir = ENV.XDG_RUNTIME_DIR;
  return fs.readdirSync(dir).filter((name) => /^niri\..*\.sock$/.test(name)).map((name) => path.join(dir, name))
    .filter((socket) => {
      try {
        const { compositor, cli } = JSON.parse(capture('niri', ['msg', '--json', 'version'],
          { env: { ...ENV, NIRI_SOCKET: socket }, timeout: PROBE_CHILD_TIMEOUT, killSignal: 'SIGKILL' }));
        return compositor.includes(version) && cli.includes(version);
      } catch {
        return false;
      }
    });
}

function replaceFile(target, content) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, target);
}

function refuse(message) { throw new Error(message); }

const niriConfigDir = () => path.join(ENV.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config'), 'niri');
const checkDestination = () => checkIncluded({ configDir: niriConfigDir(), published: generatedPath('prism.kdl') });

// --- what main holds

const isClean = ({ root }) => git(root, 'symbolic-ref', 'HEAD') === 'refs/heads/main'
  && git(root, 'status', '--porcelain') === '';

// The merge is read from git, never from a note of it: the other host may have
// made it, or this one may have died right after making it.
function findMerge({ root, state }) {
  const merges = git(root, 'rev-list', '--merges', '--parents', `${state.base}..refs/heads/main`).split('\n');
  return merges.map((line) => line.split(' ')).find(([, , merged]) => merged === state.revision)?.[0] ?? null;
}

const isReverted = ({ root }, merge) => git(root, 'log', '--format=%H', '--fixed-strings',
  `--grep=This reverts commit ${merge}`, `${merge}..refs/heads/main`) !== '';

function checkLanding(run) {
  const { root, state } = run;
  const main = git(root, 'rev-parse', '--verify', 'refs/heads/main');
  if (main !== state.base) refuse(`main is at ${main}, not at the reviewed base ${state.base}`);
  if (!isClean(run)) refuse(`${root} is not a clean checkout of main`);
  const holds = JSON.parse(capture('tasks', ['list', '--project', 'prism', '--tag', 'merge-hold', '--json'], { cwd: root }));
  if (!isDeepStrictEqual([holds.tasks, holds.warnings], [[], []])) {
    refuse(`a merge hold is open or the query is incomplete: ${JSON.stringify(holds)}`);
  }
}

// --- the steps

function checkHost(run) {
  const { state, checkout } = run;
  for (const name of ['package', 'previous-package', 'niri', 'previous-defs']) {
    if (!fs.existsSync(state[name])) refuse(`--${name}: ${state[name]} does not exist`);
  }
  if (!ENV.XDG_RUNTIME_DIR) refuse('XDG_RUNTIME_DIR is not set, so no compositor can be found');
  if (!installedVersion(state.niri).includes(state.build)) refuse(`${state.niri} is not build ${state.build}`);
  if (git(checkout, 'rev-parse', 'HEAD') !== state.revision || git(checkout, 'status', '--porcelain') !== '') {
    refuse(`${checkout} is not a clean checkout of ${state.revision}`);
  }
  loadDefs(state['previous-defs']);
  checkDestination();
  // A verified host may find that the lead merged while its script was dead.
  if (!run.reached('verified') || findMerge(run) === null) checkLanding(run);
  if (run.reached('installing')) return;
  if (git(checkout, 'merge-base', state.base, state.revision) === state.revision) refuse('main already holds --revision');
  // The way back must lead to where this host is now.
  const previous = capture('pacman', ['-Qp', state['previous-package']]);
  const installed = capture('pacman', ['-Q', previous.split(' ')[0]]);
  if (installed !== previous) refuse(`${installed} is installed, but --previous-package is ${previous}`);
  if (installedVersion().includes(state.build)) refuse(`build ${state.build} is already installed`);
}

function backUp({ backup }) {
  fs.rmSync(backup, { recursive: true, force: true });
  const filter = (file) => !file.endsWith('.lock');
  for (const [from, name] of [[configDir(), 'config'], [stateDir(), 'state']]) {
    fs.cpSync(from, path.join(backup, name), { recursive: true, dereference: true, filter });
  }
}

function restoreFragment({ backup }) {
  for (const target of [generatedPath('prism.kdl'), effectivePath('niri')]) {
    const kept = path.join(backup, 'state', path.relative(stateDir(), target));
    if (fs.existsSync(kept)) replaceFile(target, fs.readFileSync(kept));
    else fs.rmSync(target, { force: true });
  }
}

// What the new pair will load for the look as it is now, and proof that it also
// takes a look with a moved card.
function composeCandidate({ state }) {
  const { params } = loadStore(loadDefs(defsDir()));
  const moved = MOVED.find((chain) => !isDeepStrictEqual(chain, params['glass.chain']));
  const candidate = composeFragment({ params });
  for (const { kdl } of [candidate, composeFragment({ params: { ...params, 'glass.chain': moved } })]) {
    validateComposed({ niri: state.niri, configDir: niriConfigDir(), fragment: kdl });
  }
  return candidate;
}

function prepare(run) {
  checkHost(run);
  if (!run.reached('installing')) {
    run.state.previousVersion = installedVersion();
    backUp(run);
    run.save('held');
  }
  return composeCandidate(run);
}

function install(file, version) {
  if (!installedVersion().includes(version)) perform('sudo', ['pacman', '-U', '--noconfirm', file]);
  const now = installedVersion();
  if (!now.includes(version)) refuse(`the installed niri is ${now}, not ${version}`);
}

async function awaitCompositor(run, version) {
  const found = () => runningCompositors(version).length === 1;
  if (found()) return;
  run.print(`Restart the compositor now: quit the niri session, start it again, then come back to this console. Waiting for ${version}.`);
  await run.waitFor(found, `No single running compositor answers as ${version}.`);
}

async function land(run) {
  const { root, state } = run;
  run.print(`This host is verified on ${state.build} and held.`);
  if (state.role === 'lead') {
    if (findMerge(run) !== null) return;
    await run.choose('Answer merge once the follower also says it is verified and held.', 'merge');
    await run.attempt(() => {
      checkLanding(run);
      try { perform('git', ['-C', root, 'merge', '--no-ff', '-m', `Merge ${state.revision.slice(0, 7)} with niri-material ${state.build}`, state.revision]); }
      catch (error) {
        try { capture('git', ['-C', root, 'merge', '--abort']); } catch { /* it stopped before it began */ }
        throw error;
      }
    });
    run.print('main holds the merge. Tell the follower.');
    return;
  }
  await run.waitFor(steady(() => findMerge(run) !== null && isClean(run)), 'The merge has not reached this checkout.');
  await run.choose('main holds the merge here too. Answer continue once the lead says it merged.', 'continue');
}

// Files and refs sync separately, so one good reading may be a moment between them.
export function steady(check) {
  let seen = 0;
  return () => { seen = check() ? seen + 1 : 0; return seen === 2; };
}

// Both directions end with the locks still held and main's own prism next to
// apply. They return the version that should be running, or null when nothing
// had been installed and there is nothing to apply.

async function forward(run) {
  const { state } = run;
  // A resumed run repeats steps, but never forgets how far the host had got.
  const reach = (phase) => run.save(run.reached(phase) ? state.phase : phase);
  if (!run.reached('landed')) {
    // Nothing held the host before this run took the locks, whatever an earlier one
    // had reached, so the include and the compositor are established again.
    // Until something is installed, a failure just ends the run.
    const candidate = run.reached('installing') ? await run.attempt(() => prepare(run)) : prepare(run);
    reach('installing');
    await run.attempt(() => {
      install(state.package, state.build);
      replaceFile(effectivePath('niri'), `${JSON.stringify(candidate.report, null, 2)}\n`);
      replaceFile(generatedPath('prism.kdl'), candidate.kdl);
    });
    reach('published');
    await awaitCompositor(run, state.build);
    reach('verified');
    await land(run);
    reach('landed');
  } else {
    // The earlier steps proved that niri reads the include; the config may have
    // changed since.
    await run.attempt(() => {
      checkDestination();
      validateComposed({ niri: state.niri, configDir: niriConfigDir(), fragment: fs.readFileSync(generatedPath('prism.kdl'), 'utf8') });
    });
  }
  await run.settle();
  return state.build;
}

async function backward(run) {
  const { root, state } = run;
  if (!run.reached('installing')) return null;
  state.rollingBack = true;
  state.finished = false;
  run.save();
  const merge = await run.attempt(() => findMerge(run));
  if (merge === null && state.role === 'follower' && run.reached('verified')) {
    await run.choose('main has no merge here. If the lead has merged, answer stop and run rollback again once it arrives.', 'continue');
  }
  await run.attempt(() => {
    if (merge !== null) {
      const { backup, removed } = runDowngrade(loadDefs(state['previous-defs']), { now: new Date() });
      run.print(backup === null ? 'The store needed no downgrade.' : `The store lost ${removed.length} newer entries, kept in ${backup}.`);
    }
    install(state['previous-package'], state.previousVersion);
    restoreFragment(run);
  });
  if (merge !== null) {
    run.print('This host is downgraded and held.');
    if (state.role === 'lead' && !isReverted(run, merge)) {
      await run.choose('Answer revert once the follower also says it is downgraded and held.', 'revert');
      await run.attempt(() => {
        try { perform('git', ['-C', root, 'revert', '--no-edit', '-m', '1', merge]); }
        catch (error) {
          try { capture('git', ['-C', root, 'revert', '--abort']); } catch { /* it stopped before it began */ }
          throw error;
        }
      });
    }
    await run.waitFor(steady(() => isReverted(run, merge) && isClean(run)), 'The revert has not reached this checkout.');
  }
  await awaitCompositor(run, state.previousVersion);
  if (merge !== null) await run.settle();
  return state.previousVersion;
}

// Only niri: the other sinks' inputs did not change, and a text console could not
// reach their windows.
function applyMain({ root }, version) {
  const sockets = runningCompositors(version);
  if (sockets.length !== 1) refuse(`expected one running compositor of ${version}, found ${sockets.length}`);
  capture(path.join(root, 'bin', 'prism'), ['apply', 'niri'], { env: { ...ENV, NIRI_SOCKET: sockets[0] } });
}

// --- the run

function openState(command, keep, settings, checkout) {
  const saved = readJson(path.join(keep, 'switch.json'), null);
  if (command === 'check' || command === 'run') {
    if (saved !== null && saved.phase !== 'checked') {
      refuse(`${keep} holds a switch at "${saved.phase}": use resume or rollback, or another --keep`);
    }
    const missing = SETTINGS.filter((name) => !settings[name]);
    if (missing.length) refuse(`missing ${missing.map((name) => `--${name}`).join(', ')}`);
    if (!['lead', 'follower'].includes(settings.role)) refuse('--role is lead or follower');
    const state = { ...settings, phase: 'checked' };
    for (const name of PATHS) state[name] = path.resolve(settings[name]);
    for (const name of ['revision', 'base']) state[name] = git(checkout, 'rev-parse', '--verify', `${settings[name]}^{commit}`);
    return state;
  }
  if (saved === null) refuse(`${keep} holds no switch to ${command}`);
  if (saved.phase === 'checked') refuse(`${keep} holds only a check: nothing to ${command}`);
  if (saved.finished && (saved.rollingBack || command === 'resume')) refuse(`the switch in ${keep} is finished`);
  return saved;
}

// io.ask(question, answers) resolves to one of the answers; io.print takes a line.
export async function switchRenderer({ command, keep, settings = {}, checkout, io, timing = TIMING,
  sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) }) {
  const state = openState(command, keep, settings, checkout);
  const run = {
    state,
    checkout,
    root: path.dirname(git(checkout, 'rev-parse', '--path-format=absolute', '--git-common-dir')),
    backup: path.join(keep, 'backup'),
    print: io.print,
    reached: (phase) => PHASES.indexOf(state.phase) >= PHASES.indexOf(phase),
    save(phase = state.phase) {
      state.phase = phase;
      writeJsonAtomic(path.join(keep, 'switch.json'), state);
    },
    // One way on and one way out, which is rolling back until that is under way.
    async choose(question, on) {
      const out = state.rollingBack ? 'stop' : 'rollback';
      if (await io.ask(question, [on, out]) === on) return;
      if (out === 'rollback') throw new RollBack();
      throw new Stopped(`stopped with the locks released; run rollback --keep ${keep} to go on`);
    },
    async attempt(step) {
      for (;;) {
        try { return await step(); }
        catch (error) { await run.choose(`${diagnose(error)}\nThat step failed.`, 'retry'); }
      }
    },
    async waitFor(check, question) {
      for (;;) {
        let unread = '';
        for (let tries = timing.limit / timing.poll; tries > 0; tries--) {
          // A half-synced repository can fail to answer at all.
          try { if (check()) return; unread = ''; }
          catch (error) { unread = `\n${diagnose(error)}`; }
          await sleep(timing.poll);
        }
        await run.choose(`${question}${unread}`, 'wait');
      }
    },
    async settle() {
      run.print('Waiting for writers that still hold the earlier code to give up.');
      await sleep(timing.settle);
    },
  };
  const hold = (step) => withLock(lockPath(), () => withLock(sinkLockPath('niri'), step));

  if (command === 'check') {
    await hold(async () => prepare(run));
    run.save('checked');
    io.print('The check passed. Nothing was installed or published.');
    return;
  }

  let version;
  let step = command === 'rollback' || state.rollingBack ? backward : forward;
  for (;;) {
    await hold(async () => {
      try { version = await step(run); }
      catch (error) {
        if (!(error instanceof RollBack)) throw error;
        version = await backward(run);
      }
    });
    if (version !== null) {
      try { applyMain(run, version); }
      catch (error) {
        const failure = diagnose(error);
        step = async () => { await run.choose(`${failure}\nThe closing apply failed.`, 'retry'); return version; };
        continue;
      }
    }
    break;
  }
  state.finished = true;
  run.save(state.rollingBack || version === null ? state.phase : 'done');
  if (version === null) io.print('Nothing had been installed. The locks are released.');
  else io.print(`${state.rollingBack ? 'Rolled back to' : 'Switched to'} ${version}. The locks are released.`);
}
