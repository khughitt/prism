import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadPipeline, validatePipeline } from '../src/pipeline.js';
import { defsDir } from '../src/paths.js';

const shipped = () => JSON.parse(fs.readFileSync(path.join(defsDir(), 'rack', 'pipeline.json'), 'utf8'));

test('the shipped schema loads with indexes', () => {
  const schema = loadPipeline(defsDir());
  assert.deepEqual(schema.sites.map((s) => s.id), [
    'source', 'normal', 'taps', 'transmit', 'within', 'specular', 'emissive', 'encode', 'film', 'background-effect',
  ]);
  assert.equal(schema.siteIndex.get('transmit'), 3);
  assert.equal(schema.stageById.get('noise').site, 'transmit');
  assert.ok(schema.stageIndex.get('directional-blur') < schema.stageIndex.get('tint'));
});

test('version 2 names the orderable sites and where each colour device may sit', () => {
  const schema = loadPipeline(defsDir());
  assert.equal(schema.version, 2);
  assert.deepEqual(schema.sites.filter((s) => s.orderable).map((s) => s.id), ['source', 'transmit', 'film']);
  const colour = schema.stages.filter((s) => s.placements);
  assert.deepEqual(colour.map((s) => [s.id, s.site, s.placements, s.instances]), [
    ['saturation', 'transmit', ['transmit'], 1],
    ['noise', 'transmit', ['source', 'transmit', 'film'], 4],
    ['tint', 'transmit', ['transmit'], 1],
  ]);
  assert.deepEqual(schema.chains, { source: [], transmit: ['saturation', 'noise', 'tint'], film: [] });
});

test('rejects an unknown version', () => {
  const s = shipped();
  s.version = 1;
  assert.throws(() => validatePipeline(s), /pipeline schema version 1 is not supported; this prism reads version 2/);
});

test('placements, instances and chains are checked against the orderable sites', () => {
  const broken = (edit) => {
    const s = shipped();
    edit(s, (id) => s.stages.find((stage) => stage.id === id));
    return () => validatePipeline(s);
  };
  assert.throws(broken((s, at) => { at('noise').selector = { param: 'noise site=', variant: 'glass' }; }),
    /stage noise: selector is gone; a colour device names its placements/);
  assert.throws(broken((s, at) => { at('noise').placements = ['transmit', 'taps']; }),
    /stage noise: placement taps is not orderable/);
  assert.throws(broken((s, at) => { at('noise').placements = ['transmit', 'nowhere']; }),
    /stage noise: unknown placement nowhere/);
  assert.throws(broken((s, at) => { at('noise').placements = ['transmit', 'transmit']; }),
    /stage noise: placement transmit is listed twice/);
  assert.throws(broken((s, at) => { at('noise').placements = []; }), /stage noise: placements must be a non-empty list/);
  assert.throws(broken((s, at) => { at('noise').placements = ['source', 'film']; }),
    /stage noise: placements must include its own site transmit/);
  for (const instances of [0, 1.5, undefined]) {
    assert.throws(broken((s, at) => { at('noise').instances = instances; }),
      /stage noise: instances must be a positive integer/);
  }
  assert.throws(broken((s, at) => { delete at('noise').placements; }), /stage noise: instances needs placements/);
  assert.throws(broken((s, at) => { at('noise').optic.name = 'grain'; }),
    /stage noise: a placed stage's optic must carry its id/);
  assert.throws(broken((s, at) => { delete at('tint').optic; }), /stage tint: a placed stage's optic must carry its id/);
  assert.throws(broken((s) => { delete s.chains; }), /chains must map each orderable site to a list/);
  assert.throws(broken((s) => { delete s.chains.film; }), /chains must name exactly the orderable sites source, transmit, film/);
  assert.throws(broken((s) => { s.chains.taps = []; }), /chains must name exactly the orderable sites source, transmit, film/);
  assert.throws(broken((s) => { s.chains.film = ['tint']; }), /chain film: tint may not sit there/);
  assert.throws(broken((s) => { s.chains.film = ['refraction']; }), /chain film: refraction may not sit there/);
});

test('rejects a malformed shape and names the field', () => {
  const missing = shipped();
  delete missing.sites[0].law;
  assert.throws(() => validatePipeline(missing), /site source: law must be one of sequence\|sum\|product\|coupled/);

  const badScope = shipped();
  badScope.stages.find((st) => st.id === 'blur').scope = 'global';
  assert.throws(() => validatePipeline(badScope), /stage blur: scope must be one of output\|material\|window/);

  const orphan = shipped();
  orphan.stages.find((st) => st.id === 'blur').site = 'nowhere';
  assert.throws(() => validatePipeline(orphan), /stage blur: unknown site nowhere/);

  const badOptic = shipped();
  badOptic.stages.find((st) => st.id === 'noise').optic = { name: 'noise', hook: 'colour' };
  assert.throws(() => validatePipeline(badOptic), /stage noise: optic\.program must be one of material\|effect\|postprocess/);

  const badEdge = shipped();
  badEdge.interactions.push({ kind: 'requires', from: 'noise', on: 'ghost', why: 'x' });
  assert.throws(() => validatePipeline(badEdge), /interaction requires noise -> ghost: unknown stage ghost/);

  const notObject = shipped();
  notObject.stages = {};
  assert.throws(() => validatePipeline(notObject), /stages must be a non-empty list/);
});

test('owns is a partition and reads covers owns', () => {
  const schema = loadPipeline(defsDir());
  const owned = schema.stages.flatMap((st) => st.owns);
  assert.equal(new Set(owned).size, owned.length, 'a parameter is owned once');
  for (const st of schema.stages) {
    for (const p of st.owns) assert.ok(st.reads.includes(p), `${st.id} reads what it owns (${p})`);
  }
});
