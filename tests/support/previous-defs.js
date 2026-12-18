import fs from 'node:fs';
import path from 'node:path';
import { defsDir } from '../../src/paths.js';

// The definitions of a revision before the chains: two keys fewer and a narrower
// noise range.
export function writePreviousDefs(dir) {
  fs.cpSync(defsDir(), dir, { recursive: true });
  const glass = path.join(dir, 'glass.yaml');
  const entries = fs.readFileSync(glass, 'utf8').split(/^(?=- key: )/m);
  fs.writeFileSync(glass, entries
    .filter((entry) => !/^- key: glass\.(chain|noiseScale)$/m.test(entry))
    .map((entry) => (/^- key: glass\.noise$/m.test(entry) ? entry.replace('range: [0, 1]', 'range: [0, 0.5]') : entry))
    .join(''));
  return dir;
}
