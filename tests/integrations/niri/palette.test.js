import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { noctaliaColorsPath, readNoctaliaPalette } from '../../../integrations/niri/palette.js';
import { stateDir } from '../../../src/paths.js';

test('the palette reader rests on absence and fails on a broken file', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-palette-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'noctalia-palette.json');

  assert.equal(readNoctaliaPalette(file, ['primary']), null, 'a fresh machine has no palette');

  fs.writeFileSync(file, JSON.stringify({ primary: '#BAD065' }));
  assert.deepEqual(readNoctaliaPalette(file, ['primary']), { primary: '#BAD065' }, 'uppercase hex is a color');

  fs.writeFileSync(file, '{ not json');
  assert.throws(() => readNoctaliaPalette(file, ['primary']), /not valid JSON/);

  fs.writeFileSync(file, JSON.stringify({ primary: 'blue' }));
  assert.throws(() => readNoctaliaPalette(file, ['primary']), /primary missing or not a #rrggbb color/);

  fs.writeFileSync(file, JSON.stringify({ mPrimary: '#BAD065' }));
  assert.throws(() => readNoctaliaPalette(file, ['primary']), new RegExp(`${file}: primary missing`),
    'the Noctalia 4 colors.json shape is not a palette');
});

test('the palette defaults to prism state and honours the override', () => {
  const saved = process.env.PRISM_NOCTALIA_COLORS;
  delete process.env.PRISM_NOCTALIA_COLORS;
  try {
    assert.equal(noctaliaColorsPath(), path.join(stateDir(), 'noctalia-palette.json'));
    process.env.PRISM_NOCTALIA_COLORS = '/elsewhere.json';
    assert.equal(noctaliaColorsPath(), '/elsewhere.json');
  } finally {
    if (saved === undefined) delete process.env.PRISM_NOCTALIA_COLORS;
    else process.env.PRISM_NOCTALIA_COLORS = saved;
  }
});

test('palette validation only inspects required fields and names the consumer', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-palette-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'palette.json');
  fs.writeFileSync(file, JSON.stringify({ surface: '#ABCDEF', primary: 'unused' }));
  assert.deepEqual(readNoctaliaPalette(file, ['surface']), { surface: '#ABCDEF' });
  assert.throws(() => readNoctaliaPalette(file, ['surface', 'primary']), /primary missing/);
  fs.writeFileSync(file, JSON.stringify({ primary: '#A1B2C3', surface: 'unused' }));
  assert.deepEqual(readNoctaliaPalette(file, ['primary']), { primary: '#A1B2C3' });
  assert.throws(() => readNoctaliaPalette(path.dirname(file), ['surface']), /EISDIR/);
  for (const value of [undefined, null, 123, [], '#123', '#gggggg']) {
    fs.writeFileSync(file, JSON.stringify({ surface: value }));
    assert.throws(() => readNoctaliaPalette(file, ['surface'], 'tint'), /surface missing/);
  }
  fs.writeFileSync(file, '{ broken');
  assert.throws(() => readNoctaliaPalette(file, ['primary'], 'ring'), (error) => {
    assert.match(error.message, /ring's manual Color source/);
    assert.doesNotMatch(error.message, /manual tint/);
    return true;
  });
  assert.throws(() => readNoctaliaPalette(file, ['surface'], 'tint'), /select manual or familiar tint/);
});
