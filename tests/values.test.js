import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseCliValue, validateValue } from '../src/values.js';

const def = (over) => ({ key: 'k.k', type: 'float', range: [0, 1], default: 0.5,
  ui: { group: 'g', control: 'slider' }, description: 'd', ...over });

test('parseCliValue by declared type', () => {
  assert.equal(parseCliValue(def(), '0.65'), 0.65);
  assert.equal(parseCliValue(def({ type: 'int', range: [0, 9] }), '3'), 3);
  assert.equal(parseCliValue(def({ type: 'bool' }), 'true'), true);
  assert.equal(parseCliValue(def({ type: 'color' }), '#aabbcc'), '#aabbcc');
  assert.equal(parseCliValue(def({ type: 'enum', values: ['a', 'b'] }), 'b'), 'b');
  assert.deepEqual(parseCliValue(def({ type: 'list' }), '["x","y"]'), ['x', 'y']);
  assert.equal(parseCliValue(def({ type: 'string' }), 'as is'), 'as is');
});

test('parseCliValue rejects garbage loudly', () => {
  assert.throws(() => parseCliValue(def(), 'abc'), /k\.k/);
  assert.throws(() => parseCliValue(def({ type: 'int', range: [0, 9] }), '1.5'));
  assert.throws(() => parseCliValue(def({ type: 'bool' }), 'yes'));
  assert.throws(() => parseCliValue(def({ type: 'color' }), 'red'));
  assert.throws(() => parseCliValue(def({ type: 'enum', values: ['a'] }), 'z'));
  assert.throws(() => parseCliValue(def({ type: 'list' }), '{"a":1}'));
});

test('a chain parses as JSON and validates against its grammar, naming the key', () => {
  const chain = def({ key: 'glass.chain', type: 'chain', chain: {
    sites: ['film'], slots: new Map([['noise', { optic: 'noise', placements: ['film'] }]]),
  } });
  assert.deepEqual(parseCliValue(chain, '{"film":["noise"]}'), { film: ['noise'] });
  assert.throws(() => parseCliValue(chain, '{nope'), /glass\.chain: cannot parse "\{nope" as chain/);
  assert.doesNotThrow(() => validateValue(chain, { film: [] }));
  assert.throws(() => validateValue(chain, { film: ['tint'] }), /glass\.chain: film: unknown device tint/);
});

test('validateValue enforces range, type, and list element type', () => {
  assert.throws(() => validateValue(def(), 1.5), /k\.k/);
  assert.throws(() => validateValue(def({ type: 'bool' }), 'true'));
  assert.throws(() => validateValue(def({ type: 'list' }), [1, 'x']), /elements/);
  validateValue(def({ type: 'list' }), ['kitty']);
  validateValue(def(), 0.65);
});

test('readValues/writeValues round-trip via PRISM_CONFIG_DIR', async () => {
  process.env.PRISM_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-cfg-'));
  const { readValues, writeValues } = await import('../src/values.js');
  assert.deepEqual(readValues(), {});
  writeValues({ 'a.b': 1 });
  assert.deepEqual(readValues(), { 'a.b': 1 });
});

test('readValues and writeValues reject scalar and array documents', async () => {
  process.env.PRISM_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-cfg-'));
  const { readValues, writeValues } = await import('../src/values.js');
  const file = path.join(process.env.PRISM_CONFIG_DIR, 'values.yaml');
  fs.writeFileSync(file, 'scalar\n');
  assert.throws(() => readValues(), /mapping/);
  fs.writeFileSync(file, '- item\n');
  assert.throws(() => readValues(), /mapping/);
  assert.throws(() => writeValues('scalar'), /mapping/);
  assert.throws(() => writeValues(['item']), /mapping/);
});
