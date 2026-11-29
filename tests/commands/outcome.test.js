import test from 'node:test';
import assert from 'node:assert/strict';
import { report } from '../../src/commands/outcome.js';

const io = (json) => {
  const out = [];
  const err = [];
  return { out, err, io: { json, print: (s) => out.push(s), eprint: (s) => err.push(s), fail: (m) => m } };
};

test('a successful change prints each sink notice in pretty mode and nothing else', () => {
  const { out, err, io: sink } = io(false);
  const code = report({ applied: ['niri'], failed: [], notes: [{ sink: 'niri', note: 'shell remap off: why' }] },
    sink, ['a.x']);
  assert.equal(code, 0);
  assert.deepEqual(out, ['prism: niri: shell remap off: why\n']);
  assert.deepEqual(err, []);

  const silent = io(false);
  assert.equal(report({ applied: ['niri'], failed: [] }, silent.io, ['a.x']), 0);
  assert.deepEqual(silent.out, [], 'no notices keeps pretty success silent');
});

test('json carries notes only when a sink gave one', () => {
  const noted = io(true);
  report({ applied: ['niri'], failed: [], notes: [{ sink: 'niri', note: 'n' }] }, noted.io, ['a.x']);
  assert.deepEqual(JSON.parse(noted.out[0]),
    { changed: ['a.x'], applied: ['niri'], notes: [{ sink: 'niri', note: 'n' }] });

  const plain = io(true);
  report({ applied: ['niri'], failed: [], notes: [] }, plain.io, ['a.x']);
  assert.deepEqual(JSON.parse(plain.out[0]), { changed: ['a.x'], applied: ['niri'] });
});
