import test from 'node:test';
import assert from 'node:assert/strict';
import { chainGrammar, validateChain } from '../src/chain.js';
import { loadPipeline } from '../src/pipeline.js';
import { defsDir } from '../src/paths.js';

const grammar = {
  sites: ['source', 'transmit', 'film'],
  slots: new Map([
    ['saturation', { optic: 'saturation', placements: ['transmit'] }],
    ['noise', { optic: 'noise', placements: ['source', 'transmit', 'film'] }],
    ['tint', { optic: 'tint', placements: ['transmit'] }],
  ]),
};

test('a chain names every site and places each device at most once, where it may sit', () => {
  const ok = { source: ['noise'], transmit: ['tint', 'saturation'], film: [] };
  assert.doesNotThrow(() => validateChain(grammar, ok));
  assert.doesNotThrow(() => validateChain(grammar, { source: [], transmit: [], film: [] }));
  for (const [value, message] of [
    [[], /must be an object with source, transmit, film/],
    [null, /must be an object with source, transmit, film/],
    ['noise', /must be an object with source, transmit, film/],
    [{ source: [], transmit: [] }, /film: missing/],
    [{ ...ok, behind: [] }, /behind: not a chain/],
    [{ ...ok, film: {} }, /film: must be a list/],
    [{ ...ok, film: ['grain'] }, /film: unknown device grain/],
    [{ ...ok, film: [7] }, /film: unknown device 7/],
    [{ ...ok, film: ['noise'] }, /film: noise is already in source/],
    [{ ...ok, source: ['noise', 'noise'] }, /source: noise is already in source/],
    [{ ...ok, film: ['saturation'], transmit: ['tint'] }, /film: saturation may not sit here; it may sit in transmit/],
  ]) assert.throws(() => validateChain(grammar, value), message);
});

test('the grammar is the orderable sites and the rack devices that name an optic', () => {
  const schema = loadPipeline(defsDir());
  const built = chainGrammar([
    { device: 'refraction', stage: 'refraction' },
    { device: 'noise', optic: 'noise' },
    { device: 'noise2', optic: 'noise' },
    { device: 'tint', optic: 'tint' },
  ], schema);
  assert.deepEqual(built.sites, ['source', 'transmit', 'film']);
  assert.deepEqual([...built.slots], [
    ['noise', { optic: 'noise', placements: ['source', 'transmit', 'film'] }],
    ['noise2', { optic: 'noise', placements: ['source', 'transmit', 'film'] }],
    ['tint', { optic: 'tint', placements: ['transmit'] }],
  ]);
  assert.throws(() => chainGrammar([{ device: 'grain', optic: 'grain' }], schema), /device grain: unknown optic grain/);
  assert.throws(() => chainGrammar([{ device: 'bend', optic: 'refraction' }], schema), /device bend: unknown optic refraction/);
  assert.throws(() => chainGrammar([{ device: 'a', optic: 'tint' }, { device: 'b', optic: 'tint' }], schema),
    /device b: one glass holds at most 1 tint/);
  assert.throws(() => chainGrammar([{ device: 'a', optic: 'noise' }, { device: 'a', optic: 'noise' }], schema),
    /device a: duplicate id/);
});
