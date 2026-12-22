import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadDefs } from '../src/defs.js';
import { defsDir } from '../src/paths.js';
import { contextPath, writeActive } from '../src/contexts.js';
import { loadStore } from '../src/layers.js';
import { writeValues } from '../src/values.js';
import { renderNiriFragment } from '../integrations/niri/render.js';

test('starter profiles load as complete snapshots and render the native preset optics without aurora', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-starter-profiles-'));
  const previous = [process.env.PRISM_CONFIG_DIR, process.env.PRISM_STATE_DIR];
  process.env.PRISM_CONFIG_DIR = path.join(root, 'config');
  process.env.PRISM_STATE_DIR = path.join(root, 'state');
  t.after(() => {
    for (const [i, key] of ['PRISM_CONFIG_DIR', 'PRISM_STATE_DIR'].entries()) {
      if (previous[i] === undefined) delete process.env[key];
      else process.env[key] = previous[i];
    }
    fs.rmSync(root, { recursive: true, force: true });
  });
  const shipped = fs.readdirSync(new URL('../resources/profiles/', import.meta.url)).sort();
  assert.deepEqual(shipped, ['Rainbow.yaml']);

  const defs = loadDefs(defsDir());
  writeValues({ 'glass.bypass.iridescence': true,
    'glass.roughness': 0.9, 'glass.inactive.ior': 1.9 });
  fs.mkdirSync(path.dirname(contextPath('profile', 'Rainbow')), { recursive: true });
  fs.copyFileSync(new URL('../resources/profiles/Rainbow.yaml', import.meta.url),
    contextPath('profile', 'Rainbow'));

  writeActive({ profile: 'Rainbow' });
  const { params, layerOf, profiles } = loadStore(defs);
  assert.deepEqual(profiles, ['Rainbow']);
  assert.ok(Object.values(layerOf).every((source) => source === 'profile'), 'full snapshot');
  assert.equal(params['glass.enabled'], true);
  assert.equal(params['glass.tintSource'], 'manual');
  assert.equal(params['glass.tintAccentMix'], 0.1);
  assert.equal(params['glass.accentTint'], 1);
  assert.equal(params['glass.inactive.accentTint'], 1);
  assert.equal(params['glass.focusSplit'], true);
  assert.deepEqual(params['glass.chain'], { source: [], transmit: ['saturation', 'noise', 'tint'], film: [] });
  assert.equal(params['glass.noiseScale'], 1);
  assert.equal(params['shell.remap'], false, 'niri rejects the remap over iridescence');
  for (const prefix of ['glass.', 'glass.inactive.']) {
    assert.equal(params[`${prefix}ior`], 1.7);
    assert.equal(params[`${prefix}chromaticAberration`], 0.5);
    assert.equal(params[`${prefix}iridescence`], 0.8);
    assert.equal(params[`${prefix}attenuationColor`], '#dfe8ff');
    assert.equal(params[`${prefix}roughness`], 0);
    assert.equal(params[`${prefix}noise`], 0);
    assert.equal(params[`${prefix}saturation`], 1);
  }
  assert.equal(params['glass.bypass.iridescence'], false);
  const kdl = renderNiriFragment({ params });
  assert.equal(kdl.match(/^material /gm).length, 2);
  assert.equal(kdl.match(/attenuation-color "#dfe8ff"/g).length, 2);
  assert.equal(kdl.match(/iridescence 0.8\n/g).length, 2);
  assert.doesNotMatch(kdl, /\baurora\b/);
});
