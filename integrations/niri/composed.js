import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// A host includes the fragment beside its config or by its state path; both end
// in prism.kdl.
const INCLUDE = /^(\s*include\b[^"\n]*")((?:[^"\n]*\/)?prism\.kdl)(?=")/gm;

// A fragment no niri accepts.
const NONSENSE = 'not-a-niri-node\n';

function readInclude(configDir) {
  const source = path.join(configDir, 'config.kdl');
  const text = fs.readFileSync(source, 'utf8');
  const found = [...text.matchAll(INCLUDE)];
  if (found.length !== 1) throw new Error(`${source}: expected one include of prism.kdl, found ${found.length}`);
  return { source, text, include: found[0][2] };
}

// Throws unless what niri reads for that include is the file at `published`. A
// publish renames over `published`, so a link there ends the search: what it points
// to now is not what niri will read. Neither file has to exist yet. Paths are joined
// as text and resolved by the system, as niri does it: path.join and path.resolve
// would drop a `link/..` before the link is followed.
export function checkIncluded({ configDir, published }) {
  const { include } = readInclude(configDir);
  const entry = (file) => path.join(fs.realpathSync.native(path.dirname(file)), path.basename(file));
  const within = (dir, file) => (path.isAbsolute(file) ? file : `${dir}/${file}`);
  const included = include.startsWith('~/') ? `${os.homedir()}/${include.slice(2)}` : within(configDir, include);
  const target = entry(published);
  const seen = new Set();
  let at = entry(included);
  while (at !== target) {
    const link = fs.lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink();
    if (!link || seen.has(at)) throw new Error(`niri includes ${included}, but prism publishes ${published}`);
    seen.add(at);
    at = entry(within(path.dirname(at), fs.readlinkSync(at)));
  }
}

// Asks a niri binary whether it would load a fragment within the host's own
// config, without touching that config: niri only validates a file in place, so
// it is given a copy whose one prism include names the candidate. Throws niri's
// own failure, its words on `stderr`. A candidate niri accepts proves nothing if niri
// never read it, as when the include found is inside a comment, so nonsense in its
// place has to be refused.
export function validateComposed({ niri, configDir, fragment }) {
  const { source, text } = readInclude(configDir);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-composed-'));
  try {
    const live = path.join(configDir, 'prism.kdl');
    // The live fragment is left out: it is what the candidate replaces, and a
    // link to it dangles on a host that has not applied yet. Links are followed, so
    // rewriting a linked config.kdl lands in the copy and not in the host's file.
    fs.cpSync(path.dirname(live), dir, { recursive: true, dereference: true, filter: (file) => file !== live });
    const config = path.join(dir, 'config.kdl');
    fs.writeFileSync(config, text.replace(INCLUDE, '$1./prism.kdl'));
    const validate = (kdl) => {
      fs.writeFileSync(path.join(dir, 'prism.kdl'), kdl);
      execFileSync(niri, ['validate', '-c', config], { stdio: 'pipe' });
    };
    validate(fragment);
    let read = false;
    try { validate(NONSENSE); } catch { read = true; }
    if (!read) throw new Error(`niri does not read the include of prism.kdl in ${source}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
