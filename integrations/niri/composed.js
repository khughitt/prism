import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// A host includes the fragment beside its config or by its state path; both end
// in prism.kdl.
const INCLUDE = /^(\s*include\b[^"\n]*")(?:[^"\n]*\/)?prism\.kdl(?=")/gm;

// Asks a niri binary whether it would load a fragment within the host's own
// config, without touching that config: niri only validates a file in place, so
// it is given a copy whose one prism include names the candidate. Throws niri's
// own failure, its words on `stderr`.
export function validateComposed({ niri, configDir, fragment }) {
  const source = path.join(configDir, 'config.kdl');
  const text = fs.readFileSync(source, 'utf8');
  const found = text.match(INCLUDE)?.length ?? 0;
  if (found !== 1) throw new Error(`${source}: expected one include of prism.kdl, found ${found}`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-composed-'));
  try {
    const live = path.join(configDir, 'prism.kdl');
    // The live fragment is left out: it is what the candidate replaces, and a
    // link to it dangles on a host that has not applied yet. Links are followed, so
    // rewriting a linked config.kdl lands in the copy and not in the host's file.
    fs.cpSync(path.dirname(live), dir, { recursive: true, dereference: true, filter: (file) => file !== live });
    const config = path.join(dir, 'config.kdl');
    fs.writeFileSync(config, text.replace(INCLUDE, '$1./prism.kdl'));
    fs.writeFileSync(path.join(dir, 'prism.kdl'), fragment);
    execFileSync(niri, ['validate', '-c', config], { stdio: 'pipe' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
