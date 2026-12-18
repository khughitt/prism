import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';
import { renderNiriFragment, DRY, loadDry, sourceColors, shellRemap, LIGHT_MODE, oklabL }
  from '../../../integrations/niri/render.js';
import { remapRemedy } from '../../../integrations/niri/remedies.js';
import { execFileSync } from 'node:child_process';
import { loadDefs } from '../../../src/defs.js';
import { defsDir, integrationsDir } from '../../../src/paths.js';
import { resolveParams } from '../../../src/resolve.js';
import { loadManifests } from '../../../src/manifest.js';
import { nodeMap } from '../../../src/nodes.js';
import { loadPipeline } from '../../../src/pipeline.js';

// A dark Noctalia surface family, as the palette template renders it.
const FAMILY = { surface: '#151310', surface_container: '#221F1C', outline_variant: '#4d453c' };

const resolved = { params: {
  'compositor.gaps': 54,
  'terminal.apps': ['kitty', 'com.mitchellh.ghostty'],
  'glass.enabled': true,
  'glass.paneLip': 5,
  'glass.paneShiftX': 4,
  'glass.paneShiftY': 4,
  'glass.ior': 1.38,
  'glass.lightIor': 9,
  'glass.thickness': 32,
  'glass.tintSource': 'manual',
  'glass.tintAccentMix': 0.1,
  'glass.accentTint': 1,
  'glass.inactive.accentTint': 1,
  'glass.attenuationColor': '#bbc7db',
  'glass.attenuationDistance': 178,
  'glass.chromaticAberration': 0.68,
  'glass.distortion': 0.32,
  'glass.distortionScale': 0.05,
  'glass.anisotropicBlur': 0,
  'glass.roughness': 0.08,
  'glass.backdropBlur': true,
  'glass.jellyFlex': 0.0038,
  'glass.jellyRipple': 0.15,
  'glass.keyLight.enabled': true,
  'glass.keyLight.color': 'lantern',
  'glass.keyLight.intensity': 0.8,
  'glass.keyLight.azimuth': 200,
  'glass.focusSplit': true,
  'glass.inactive.roughness': 0.5,
  'glass.inactive.ior': 1.52,
  'glass.inactive.thickness': 44,
  'glass.inactive.attenuationColor': '#2a2f3a',
  'glass.inactive.distortionScale': 0.4,
  'glass.inactive.backdropBlur': false,
  'glass.inactive.attenuationDistance': 70,
  'glass.inactive.chromaticAberration': 0.08,
  'glass.inactive.distortion': 0.1,
  'glass.inactive.anisotropicBlur': 0.02,
  'glass.noise': 0,
  'glass.noiseType': 'fine',
  'glass.noiseScale': 1,
  'glass.chain': { source: [], transmit: ['saturation', 'noise', 'tint'], film: [] },
  'glass.saturation': 1,
  'glass.inactive.noise': 0.02,
  'glass.inactive.saturation': 0.85,
  'glass.iridescence': 0,
  'glass.aurora': 0,
  'glass.auroraDriftHz': 4,
  'glass.auroraColorA': "#3dffb0",
  'glass.auroraColorB': "#7a5cff",
  'glass.inactive.iridescence': 0,
  'glass.inactive.aurora': 0,
  'glass.inactive.auroraDriftHz': 4,
  'glass.inactive.auroraColorA': "#3dffb0",
  'glass.inactive.auroraColorB': "#7a5cff",
  'glass.bypass.iridescence': false, 'glass.bypass.aurora': false,
  'glass.bevelProfile': 2.5,
  'glass.inactive.bevelProfile': 1.5,
  'glass.reflection': 0.6,
  'glass.inactive.reflection': 0.3,
  'glass.edgeHighlight': 0.2,
  'glass.inactive.edgeHighlight': 0,
  'glass.bypass.reflection': false, 'glass.bypass.edgeHighlight': false,
  'glass.bypass.backdrop': false,
  'glass.bypass.distortion': false,
  'glass.bypass.refraction': false,
  'glass.bypass.fringing': false,
  'glass.bypass.directionalBlur': false,
  'glass.bypass.tint': false,
  'glass.bypass.saturation': false,
  'glass.bypass.noise': false,
  'glass.ring.focus': true,
  'glass.ring.colorSource': 'manual',
  'glass.ring.color': '#f2c14e',
  'glass.ring.beamSpeed': 450,
  'glass.ring.beamNoise': 0.4,
  'glass.ring.beamNoiseHz': 2.5,
  'glass.ring.decay': 1800,
  'glass.ring.gap': 10,
  'glass.ring.width': 4,
  'glass.ring.glow': 1.2,
  'glass.ring.rest': 0.5,
  'glass.ring.accent': 0.25,
  'glass.ring.edgeTint': false,
  'glass.attention.intensity': 1.5,
  'glass.attention.softness': 64,
  'glass.attention.width': 3,
  'glass.attention.travel': 0.4,
  'glass.attention.rate': 0.5,
} };

const with_ = (overrides) => ({ params: { ...resolved.params, ...overrides } });

const MATCHER = 'r#"^(kitty|com\\.mitchellh\\.ghostty)$"#';

// What every material carries, and the focused material both layouts define.
const RESPONSE_BLOCK = `    response "default" {
        accent "none"
        focus "ring-light"
        attention "none"
        attention-intensity 1.5
        attention-softness 64
        attention-width 3
        attention-travel 0.4
        attention-rate 0.5
        ring-color "#f2c14e"
        ring-beam-speed 450
        ring-beam-noise 0.4
        ring-beam-noise-hz 2.5
        ring-beam-decay 1800
        ring-gap 10
        ring-width 4
        ring-glow 1.2
        ring-rest 0.5
        ring-accent 0.25
    }`;
const ACTIVE_MATERIAL = `material "terminal-glass" {
    glass {
        ior 1.38
        light-ior 9
        thickness 32
        attenuation-color "#bbc7db"
        attenuation-distance 178
        chromatic-aberration 0.68
        distortion 0.32 scale=0.05
        anisotropic-blur 0
        roughness 0.08
        reflection 0.6
        edge-highlight 0.2
        iridescence 0
        aurora 0 {
            drift-hz 4
            color "#3dffb0"
            color "#7a5cff"
        }
        source {}
        transmit {
            saturation 1
            noise 0 type="fine" scale=1 slot=0
            tint
        }
        film {}
        backdrop-blur true
        jelly-flex 0.0038
        jelly-ripple 0.15
        bevel 9
        bevel-profile 2.5
        offset-x 4
        offset-y 4
        key-light-color "#ff9a3c"
        key-light-intensity 0.8
        key-light-azimuth 200
    }
${RESPONSE_BLOCK}
}`;

const EXPECTED = `// generated by prism — do not edit
layout {
    gaps 54
    focus-ring { off; }
}
${ACTIVE_MATERIAL}
material "terminal-glass-inactive" {
    glass {
        ior 1.52
        light-ior 9
        thickness 44
        attenuation-color "#2a2f3a"
        attenuation-distance 70
        chromatic-aberration 0.08
        distortion 0.1 scale=0.4
        anisotropic-blur 0.02
        roughness 0.5
        reflection 0.3
        edge-highlight 0
        iridescence 0
        aurora 0 {
            drift-hz 4
            color "#3dffb0"
            color "#7a5cff"
        }
        source {}
        transmit {
            saturation 0.85
            noise 0.02 type="fine" scale=1 slot=0
            tint
        }
        film {}
        backdrop-blur false
        jelly-flex 0.0038
        jelly-ripple 0.15
        bevel 9
        bevel-profile 1.5
        offset-x 4
        offset-y 4
        key-light-color "#ff9a3c"
        key-light-intensity 0.8
        key-light-azimuth 200
    }
${RESPONSE_BLOCK}
}
window-rule {
    match app-id=${MATCHER} is-active=true
    material "terminal-glass"
    background-effect {
        blur false
        noise 0
        saturation 1
    }
}
window-rule {
    match app-id=${MATCHER} is-active=false
    material "terminal-glass-inactive"
    background-effect {
        blur false
        noise 0
        saturation 1
    }
}
`;

// Without the focus split there is one material and one assignment rule.
const UNSPLIT = `// generated by prism — do not edit
layout {
    gaps 54
    focus-ring { off; }
}
${ACTIVE_MATERIAL}
window-rule {
    match app-id=${MATCHER}
    material "terminal-glass"
    background-effect {
        blur false
        noise 0
        saturation 1
    }
}
`;

// Glass off: no material definition, no assignment, no focus-ring override.
// Everything left is upstream niri vocabulary, so a stock niri parses it.
const GLASS_OFF = `// generated by prism — do not edit
layout {
    gaps 54
}
window-rule {
    match app-id=${MATCHER}
    background-effect {
        blur false
        noise 0
        saturation 1
    }
}
`;

test('the focus split inherits only the slab geometry, the pane motion, and the grain type', () => {
  const kdl = renderNiriFragment(resolved);
  const inactive = kdl.match(/material "terminal-glass-inactive" \{[^]*?\n\}\n/)[0];

  for (const line of [
    'jelly-flex 0.0038', 'jelly-ripple 0.15', 'bevel 9', 'offset-x 4', 'offset-y 4',
    'light-ior 9',
  ]) assert.ok(inactive.includes(`        ${line}\n`), `inherited line missing: ${line}`);
  for (const line of [
    'attenuation-distance 70', 'chromatic-aberration 0.08', 'distortion 0.1 scale=0.4',
    'anisotropic-blur 0.02', 'roughness 0.5', '    noise 0.02 type="fine" scale=1 slot=0', '    saturation 0.85',
    'ior 1.52', 'thickness 44', 'attenuation-color "#2a2f3a"', 'backdrop-blur false',
  ]) assert.ok(inactive.includes(`        ${line}\n`), `override missing: ${line}`);
});

test('the unfocused slab keeps the focused frame so focus never resizes the glass', () => {
  const kdl = renderNiriFragment(with_({
    'glass.paneLip': 9, 'glass.paneShiftX': -7, 'glass.paneShiftY': 3,
  }));
  const [active, inactive] = kdl.match(/material "terminal-glass(?:-inactive)?" \{[^]*?\n\}\n/g);
  const frame = (block) => block.match(/bevel \S+\n|offset-[xy] \S+\n/g);

  assert.deepEqual(frame(inactive), frame(active));
  assert.deepEqual(frame(active), ['bevel 16\n', 'offset-x -7\n', 'offset-y 3\n']);
});

test('the focus split assigns materials by is-active', () => {
  const kdl = renderNiriFragment(resolved);

  assert.equal(kdl.match(/window-rule \{/g)?.length, 2);
  assert.equal(kdl.match(/match app-id=/g)?.length, 2);
  assert.match(kdl, /is-active=true\n    material "terminal-glass"\n/);
  assert.match(kdl, /is-active=false\n    material "terminal-glass-inactive"\n/);
  assert.equal(kdl.match(/background-effect \{/g)?.length, 2);
  assert.doesNotMatch(kdl, /\bopacity\b/);
});

test('turning the focus split off renders one material and one assignment', () => {
  const kdl = renderNiriFragment(with_({ 'glass.focusSplit': false }));

  assert.equal(kdl, UNSPLIT);
  assert.doesNotMatch(kdl, /terminal-glass-inactive/);
  assert.equal(kdl.match(/window-rule \{/g)?.length, 1);
});

test('the accepted material renders as exact native KDL', () => {
  assert.equal(renderNiriFragment(resolved), EXPECTED);
});

test('the material definition carries every supported native parameter', () => {
  const kdl = renderNiriFragment(resolved);

  assert.match(kdl, /material "terminal-glass" \{\n    glass \{\n/);
  for (const line of [
    'ior 1.38', 'light-ior 9', 'thickness 32', 'attenuation-color "#bbc7db"',
    'attenuation-distance 178', 'chromatic-aberration 0.68',
    'distortion 0.32 scale=0.05', 'anisotropic-blur 0', 'roughness 0.08', '    noise 0 type="fine" scale=1 slot=0', '    saturation 1', '    tint',
    'backdrop-blur true',
    'jelly-flex 0.0038',
    'jelly-ripple 0.15', 'bevel 9', 'bevel-profile 2.5', 'offset-x 4', 'offset-y 4',
    'reflection 0.6', 'edge-highlight 0.2',
    'key-light-color "#ff9a3c"', 'key-light-intensity 0.8', 'key-light-azimuth 200',
  ]) {
    assert.ok(kdl.includes(`        ${line}\n`), `missing glass line: ${line}`);
  }
});

test('bevel derives from the pane lip and the widest offset', () => {
  const bevel = (over) => renderNiriFragment(with_(over)).match(/bevel (\S+)\n/)[1];

  assert.equal(bevel({ 'glass.paneShiftX': 4, 'glass.paneShiftY': 12 }), '17');
  assert.equal(bevel({ 'glass.paneShiftX': -20, 'glass.paneShiftY': 4 }), '25');
  assert.equal(bevel({ 'glass.paneLip': 0, 'glass.paneShiftX': 0, 'glass.paneShiftY': 0 }), '0');
});

test('the extreme supported geometry stays inside the native bevel maximum', () => {
  const kdl = renderNiriFragment(with_({
    'glass.paneLip': 64, 'glass.paneShiftX': -64, 'glass.paneShiftY': 64,
  }));

  assert.match(kdl, /bevel 128\n/);
  assert.match(kdl, /offset-x -64\n/);
  assert.match(kdl, /offset-y 64\n/);
});

// The geometry rules the native parser still has, after the ring beam moved
// the band under the face (niri-material docs/materials/material-config.md):
// bevel is 0..128 and no offset may be wider than its own bevel. The retired
// rule was ring-inset + ring-width <= bevel; the band now sits ring-gap px
// inside the face edge and the bevel shrinks to make room, so no minimum
// bevel exists and prism must not reinstate one as a clamp or a floor.
const NATIVE_BEVEL = [0, 128];

const geometryOf = (kdl) => ({
  bevels: [...kdl.matchAll(/bevel (\S+)\n/g)].map((match) => Number(match[1])),
  offsets: [...kdl.matchAll(/offset-[xy] (\S+)\n/g)].map((match) => Number(match[1])),
});

const assertNativeGeometry = (kdl, label) => {
  const { bevels, offsets } = geometryOf(kdl);
  for (const bevel of bevels) {
    assert.ok(bevel >= NATIVE_BEVEL[0] && bevel <= NATIVE_BEVEL[1], `${label}: bevel ${bevel}`);
  }
  for (const offset of offsets) {
    assert.ok(Math.abs(offset) <= bevels[0],
      `${label}: offset ${offset} exceeds bevel ${bevels[0]}`);
  }
  return bevels;
};

test('the neutral geometry meets every geometry rule the native parser keeps', () => {
  const params = Object.fromEntries([...loadDefs(defsDir())].map(([key, def]) =>
    [key, Object.hasOwn(def, 'neutral') ? def.neutral : def.default]));
  const kdl = renderNiriFragment({ params: { ...params, 'glass.focusSplit': true, 'shell.remap': false } });

  assert.deepEqual(assertNativeGeometry(kdl, 'neutral'), [8, 8]);
});

// Every case is reachable from the panel's own ranges, and each one was
// validated by the installed niri-material build before it was pinned here.
// The last is the case the retired rule would have rejected: a ring gap wider
// than the bevel is now ordinary, because the band is under the face.
const GEOMETRY = [
  { label: 'zero lip and zero offsets leave a flat slab',
    over: { 'glass.paneLip': 0, 'glass.paneShiftX': 0, 'glass.paneShiftY': 0 }, bevel: 0 },
  { label: 'zero lip with the widest supported offsets',
    over: { 'glass.paneLip': 0, 'glass.paneShiftX': -64, 'glass.paneShiftY': 64 }, bevel: 64 },
  { label: 'the shipped ring placement under a small bevel',
    over: { 'glass.paneLip': 1, 'glass.paneShiftX': 1, 'glass.paneShiftY': 0 }, bevel: 2 },
  { label: 'an explicit face placement: ring gap 20 under bevel 12',
    over: { 'glass.paneLip': 6, 'glass.paneShiftX': 6, 'glass.paneShiftY': -6, 'glass.ring.gap': 20 },
    bevel: 12 },
];

test('every small-pane geometry the panel can reach is one niri accepts', () => {
  for (const { label, over, bevel } of GEOMETRY) {
    const kdl = renderNiriFragment(with_(over));

    assert.deepEqual(assertNativeGeometry(kdl, label), [bevel, bevel], label);
    const gap = Object.hasOwn(over, 'glass.ring.gap')
      ? over['glass.ring.gap'] : resolved.params['glass.ring.gap'];
    assert.equal(count(kdl, `ring-gap ${gap}\n`), 2, label);
  }
});

test('a bevel of zero keeps the ring: only the chamfer spill needs a chamfer', () => {
  const kdl = renderNiriFragment(with_(GEOMETRY[0].over));

  // main.frag: "The ring needs a face to run under, not a chamfer: a flat slab
  // with bevel 0 carries the beam." So a flat slab is not a reason to withhold
  // the focus light, and the response block is written unchanged.
  assert.equal(count(kdl, 'bevel 0\n'), 2);
  assert.equal(count(kdl, 'focus "ring-light"'), 2);
  assert.equal(count(kdl, 'ring-gap 10\n'), 2);
});

test('the ring gap is the small-pane limit, and prism reports it instead of clamping', () => {
  const gap = loadDefs(defsDir()).get('glass.ring.gap');

  // The parser takes any gap in 0..128, but the ring is drawn only where the
  // face half-extent exceeds the gap (main.frag: hasLine), so the widest gap
  // the panel offers needs a face over 256 px on both axes. Prism cannot see
  // the window, so the range stays native and the description carries the
  // limit; narrowing it here would silently rewrite stored profiles.
  assert.deepEqual(gap.range, [0, 128]);
  assert.equal(gap.default, 6);
  assert.match(gap.description, /twice/);
});

test('every ring width the panel can emit is one niri accepts, and no retired key is', () => {
  const width = loadDefs(defsDir()).get('glass.ring.width');

  // niri rejects a zero or negative width ("ring-width must be positive"), so
  // the range's own floor is what keeps that error out of reach: there is no
  // slider position, stored value or reset that can emit a width of zero.
  assert.ok(width.range[0] > 0, `ring width may reach ${width.range[0]}`);
  assert.ok(width.range[1] <= 128, `ring width may reach ${width.range[1]}`);
  assert.equal(width.neutral > 0, true, 'the neutral look emits a width too');

  for (const value of [width.range[0], width.default, width.range[1]]) {
    const kdl = renderNiriFragment(with_({ 'glass.ring.width': value }));
    assert.equal(count(kdl, `ring-width ${value}\n`), 2, `width ${value}`);
  }
  const kdl = renderNiriFragment(resolved);
  for (const retired of ['ring-inset', 'ring-sweep-ms', 'ring-drift-hz']) {
    assert.equal(count(kdl, retired), 0, retired);
  }
});

test('terminals match by exact anchored app id, not by substring', () => {
  const kdl = renderNiriFragment(resolved);

  assert.equal(kdl.match(/match app-id=/g)?.length, 2);
  assert.equal(kdl.split(MATCHER).length - 1, 2);
  assert.doesNotMatch(kdl, /app-id="kitty"/);
  assert.doesNotMatch(kdl, /app-id="com\.mitchellh\.ghostty"/);
});

test('the assignment rule pins the legacy pass off without touching window opacity', () => {
  const kdl = renderNiriFragment(with_({ 'glass.focusSplit': false }));

  assert.equal(kdl.match(/window-rule \{/g)?.length, 1);
  assert.match(kdl, /background-effect \{\n        blur false\n        noise 0\n        saturation 1\n    \}/);
  assert.doesNotMatch(kdl, /\bxray\b/);
  assert.doesNotMatch(kdl, /\bopacity\b/);
});

// A niri without niri-material rejects the whole config over a material node
// it does not know, so glass off must leave none behind: the sink still owns
// gaps, the terminal window rules and the inert background effect.
test('disabling glass omits the material definition, its field and the focus split', () => {
  const kdl = renderNiriFragment(with_({ 'glass.enabled': false }));

  assert.doesNotMatch(kdl, /material/, 'no material node may survive for a stock niri to reject');
  assert.doesNotMatch(kdl, /terminal-glass/);
  assert.equal(kdl.match(/window-rule \{/g)?.length, 1);
  assert.equal(kdl, GLASS_OFF);
});

test('glass turns the gradient focus-ring off; disabling glass leaves it to the host', () => {
  // niri-material lights every focused material window with its own ring of light, so the
  // static gradient ring is switched off in the same layout block niri merges with the host.
  const on = renderNiriFragment(resolved);
  assert.match(on, /^layout \{\n    gaps 54\n    focus-ring \{ off; \}\n\}$/m);

  const off = renderNiriFragment(with_({ 'glass.enabled': false }));
  assert.match(off, /^layout \{\n    gaps 54\n\}$/m);
  assert.doesNotMatch(off, /focus-ring/);
});

test('an empty terminal list emits no window rules and no empty regex', () => {
  const kdl = renderNiriFragment(with_({ 'terminal.apps': [] }));

  assert.doesNotMatch(kdl, /window-rule/);
  assert.doesNotMatch(kdl, /app-id/);
  assert.match(kdl, /layout \{\n    gaps 54\n    focus-ring \{ off; \}\n\}/);
  assert.match(kdl, /material "terminal-glass" \{/);
});

test('regex metacharacters in an app id are escaped, not interpreted', () => {
  const kdl = renderNiriFragment(with_({ 'terminal.apps': ['a.b+c(d)|e', 'f*g'] }));

  assert.ok(kdl.includes('r#"^(a\\.b\\+c\\(d\\)\\|e|f\\*g)$"#'), kdl);
});

const count = (text, needle) => text.split(needle).length - 1;

test('a bypassed device writes its dry value into both materials and nothing else moves', () => {
  const noise = renderNiriFragment(with_({ 'glass.bypass.noise': true }));
  assert.equal(count(noise, 'noise 0 type="fine"'), 2);
  assert.equal(count(noise, 'noise 0.02'), 0);
  assert.equal(count(noise, 'saturation 0.85'), 1, 'the unfocused saturation is untouched');

  const backdrop = renderNiriFragment(with_({ 'glass.bypass.backdrop': true }));
  assert.equal(count(backdrop, 'roughness 0\n'), 2);
  assert.equal(count(backdrop, 'backdrop-blur false'), 2);

  const tint = renderNiriFragment(with_({ 'glass.bypass.tint': true }));
  assert.equal(count(tint, 'attenuation-color "#ffffff"'), 2);
  assert.equal(count(tint, 'attenuation-distance 178'), 1, 'tint distance keeps its focused value');
  assert.equal(count(tint, 'attenuation-distance 70'), 1, 'tint distance keeps its unfocused value');

  const distortion = renderNiriFragment(with_({ 'glass.bypass.distortion': true }));
  assert.equal(count(distortion, 'distortion 0 scale=0.05'), 1);
  assert.equal(count(distortion, 'distortion 0 scale=0.4'), 1);

  // Both window rules carry an inert `saturation 1` of their own, so the two
  // materials make four in total; the unfocused 0.85 is what must be gone.
  const saturation = renderNiriFragment(with_({ 'glass.bypass.saturation': true }));
  assert.equal(count(saturation, 'saturation 1\n'), 4);
  assert.equal(count(saturation, 'saturation 0.85'), 0);

  assert.equal(count(renderNiriFragment(with_({ 'glass.bypass.fringing': true })), 'chromatic-aberration 0\n'), 2);
  assert.equal(count(renderNiriFragment(with_({ 'glass.bypass.directionalBlur': true })), 'anisotropic-blur 0\n'), 2);
});

test('bypassing refraction also silences fringing and directional blur', () => {
  const withDependents = renderNiriFragment(with_({ 'glass.bypass.refraction': true }));
  assert.equal(count(withDependents, 'ior 1\n'), 2);
  assert.equal(count(withDependents, 'chromatic-aberration 0\n'), 2);
  assert.equal(count(withDependents, 'anisotropic-blur 0\n'), 2);
  assert.equal(count(withDependents, 'thickness 32'), 1, 'depth keeps its focused value');
  assert.equal(count(withDependents, 'thickness 44'), 1, 'depth keeps its unfocused value');

  const withoutDependents = renderNiriFragment(with_({
    'glass.bypass.refraction': true,
    'glass.chromaticAberration': 0,
    'glass.inactive.chromaticAberration': 0,
    'glass.anisotropicBlur': 0,
    'glass.inactive.anisotropicBlur': 0,
  }));
  assert.equal(withoutDependents, withDependents);
});

test('every rack device has a dry entry and every dry entry is a rack device', () => {
  const rack = parse(fs.readFileSync(path.join(defsDir(), 'rack', 'devices.yaml'), 'utf8'));
  assert.deepEqual(Object.keys(DRY).sort(), rack.devices.map((device) => device.bypass).sort());
});

test('the dry table is the yaml file, verbatim', () => {
  const file = parse(fs.readFileSync(path.join(integrationsDir(), 'niri', 'dry.yaml'), 'utf8'));
  assert.deepEqual(DRY, file);
  assert.deepEqual(loadDry(), file);
  assert.deepEqual(DRY['glass.bypass.refraction'], { ior: 1, chromaticAberration: 0, anisotropicBlur: 0 });
});

test('a literal containing a raw-string terminator selects a longer delimiter', () => {
  const kdl = renderNiriFragment(with_({ 'terminal.apps': ['we"#ird'] }));

  assert.ok(kdl.includes('r##"^(we"#ird)$"##'), kdl);

  const deeper = renderNiriFragment(with_({ 'terminal.apps': ['we"##ird'] }));
  assert.ok(deeper.includes('r###"^(we"##ird)$"###'), deeper);
});

test('noise and saturation are written even when they are neutral', () => {
  const kdl = renderNiriFragment(with_({ 'glass.noise': 0, 'glass.saturation': 1, 'glass.focusSplit': false }));

  // Prism owns both values; it never relies on niri's inheritance from the
  // global blur block, so the neutral pair is written, not omitted.
  assert.match(kdl, /        roughness 0.08\n[^]*        source \{\}\n        transmit \{\n            saturation 1\n            noise 0 type="fine" scale=1 slot=0\n            tint\n        \}\n        film \{\}\n        backdrop-blur true\n/);
});

// The lines inside each `glass` block, and the chain blocks among them.
const glassBlocks = (kdl) => [...kdl.matchAll(/^    glass \{\n([^]*?)^    \}/gm)].map((match) => match[1]);
const chainsOf = (glass) => Object.fromEntries(['source', 'transmit', 'film'].map((site) => {
  const block = new RegExp(`^        ${site} \\{(?:\\}|\\n([^]*?)^        \\})$`, 'm').exec(glass);
  assert.ok(block, `no ${site} block`);
  return [site, (block[1] ?? '').split('\n').map((line) => line.trim()).filter(Boolean)];
}));
const chained = (chain, overrides = {}) => renderNiriFragment(with_({ 'glass.chain': chain, ...overrides }));

test('each chain is written in its own block, in the chain\'s order, in both materials', () => {
  const [active, inactive] = glassBlocks(chained({ source: [], transmit: ['tint', 'saturation'], film: ['noise'] },
    { 'glass.noiseScale': 2.5 })).map(chainsOf);
  assert.deepEqual(active, { source: [], transmit: ['tint', 'saturation 1'], film: ['noise 0 type="fine" scale=2.5 slot=0'] });
  assert.deepEqual(inactive, { source: [], transmit: ['tint', 'saturation 0.85'],
    film: ['noise 0.02 type="fine" scale=2.5 slot=0'] });
});

test('a bypassed device keeps its place in the chain with its dry value', () => {
  const kdl = chained({ source: [], transmit: ['tint', 'saturation', 'noise'], film: [] },
    { 'glass.saturation': 2, 'glass.noise': 0.3, 'glass.bypass.saturation': true, 'glass.bypass.noise': true });
  for (const glass of glassBlocks(kdl)) {
    assert.deepEqual(chainsOf(glass).transmit, ['tint', 'saturation 1', 'noise 0 type="fine" scale=1 slot=0']);
  }
});

test('tint in no chain leaves the transmitted colour alone and keeps the colour the light uses', () => {
  for (const glass of glassBlocks(chained({ source: [], transmit: ['saturation'], film: [] }))) {
    assert.deepEqual(chainsOf(glass).transmit.filter((line) => line === 'tint'), []);
    assert.match(glass, /^        attenuation-color "#/m);
    assert.match(glass, /^        attenuation-distance \d/m);
  }
  assert.deepEqual(glassBlocks(chained({ source: [], transmit: [], film: [] })).map(chainsOf),
    [0, 1].map(() => ({ source: [], transmit: [], film: [] })));
});

test('grain in the source is the focused amount in both materials: one pass per output', () => {
  const source = { source: ['noise'], transmit: ['tint'], film: [] };
  const amounts = { 'glass.noise': 0.2, 'glass.inactive.noise': 0.4 };
  for (const [overrides, amount] of [[amounts, 0.2], [{ ...amounts, 'glass.bypass.noise': true }, 0]]) {
    const blocks = glassBlocks(chained(source, overrides));
    assert.equal(blocks.length, 2);
    for (const glass of blocks) assert.deepEqual(chainsOf(glass).source, [`noise ${amount} type="fine" scale=1 slot=0`]);
  }
});

test('no glass block carries a flat noise or saturation, and the window rules keep their inert ones', () => {
  for (const [overrides, rules] of [[{}, 2], [{ 'glass.focusSplit': false }, 1], [{ 'glass.enabled': false }, 1]]) {
    const kdl = renderNiriFragment(with_(overrides));
    for (const glass of glassBlocks(kdl)) assert.doesNotMatch(glass, /^        (noise|saturation)\b/m);
    assert.equal(count(kdl, '        noise 0\n        saturation 1\n'), rules, JSON.stringify(overrides));
  }
});

test('every noise type is quoted and shared across glass materials', () => {
  for (const type of ['white', 'fine']) {
    for (const split of [true, false]) {
      const kdl = renderNiriFragment(with_({
        'glass.noiseType': type, 'glass.focusSplit': split,
        'glass.noise': 0.1, 'glass.inactive.noise': 0.02,
      }));
      const materials = kdl.match(/^material [^]*?^\}/gm);
      assert.equal(materials.length, split ? 2 : 1);
      assert.ok(materials[0].includes(`            noise 0.1 type="${type}" scale=1 slot=0\n`));
      if (split) assert.ok(materials[1].includes(`            noise 0.02 type="${type}" scale=1 slot=0\n`));
    }
  }
});

test('fragment is stable', () => {
  assert.equal(renderNiriFragment(resolved), renderNiriFragment(resolved));
});

test('the sink dry values agree with the defs neutrals', () => {
  const defs = loadDefs(defsDir());
  for (const overrides of Object.values(DRY)) {
    for (const [optic, value] of Object.entries(overrides)) {
      for (const key of [`glass.${optic}`, `glass.inactive.${optic}`]) {
        assert.deepEqual(defs.get(key).neutral, value, key);
      }
    }
  }
  const named = new Set(Object.values(DRY).flatMap((o) => Object.keys(o)));
  for (const optic of ['thickness', 'attenuationDistance', 'distortionScale']) {
    assert.equal(named.has(optic), false, optic);
  }
});

test('iridescence and aurora values are independent across focus states', () => {
  const kdl = renderNiriFragment(with_({
    'glass.iridescence': 0.8, 'glass.inactive.iridescence': 0.2,
    'glass.aurora': 0.5, 'glass.inactive.aurora': 0.1,
    'glass.auroraDriftHz': 4, 'glass.inactive.auroraDriftHz': 0,
    'glass.auroraColorA': '#112233', 'glass.auroraColorB': '#445566',
    'glass.inactive.auroraColorA': '#778899', 'glass.inactive.auroraColorB': '#aabbcc',
  }));
  const [active, inactive] = kdl.match(/^material [^]*?^\}/gm);
  assert.match(active, /iridescence 0.8/);
  assert.match(active, /aurora 0.5 \{\n            drift-hz 4\n            color "#112233"\n            color "#445566"/);
  assert.match(inactive, /iridescence 0.2/);
  assert.match(inactive, /aurora 0.1 \{\n            drift-hz 0\n            color "#778899"\n            color "#aabbcc"/);
});

test('optic bypasses silence both states while retaining their settings', () => {
  const params = with_({
    'glass.iridescence': 0.8, 'glass.inactive.iridescence': 0.3,
    'glass.aurora': 0.5, 'glass.inactive.aurora': 0.2,
    'glass.bypass.iridescence': true, 'glass.bypass.aurora': true,
  });
  const before = structuredClone(params);
  const dry = renderNiriFragment(params);
  assert.equal((dry.match(/iridescence 0\n/g) ?? []).length, 2);
  assert.equal((dry.match(/aurora 0 \{/g) ?? []).length, 2);
  assert.deepEqual(params, before);
  const wet = renderNiriFragment({ params: { ...params.params,
    'glass.bypass.iridescence': false, 'glass.bypass.aurora': false } });
  assert.match(wet, /iridescence 0.8/);
  assert.match(wet, /aurora 0.5 \{/);
});

test('edge profile, reflection and edge highlight are independent across focus states', () => {
  const [active, inactive] = renderNiriFragment(resolved).match(/^material [^]*?^\}/gm);
  for (const line of ['bevel-profile 2.5', 'reflection 0.6', 'edge-highlight 0.2']) {
    assert.ok(active.includes(`        ${line}\n`), `focused: ${line}`);
  }
  for (const line of ['bevel-profile 1.5', 'reflection 0.3', 'edge-highlight 0']) {
    assert.ok(inactive.includes(`        ${line}\n`), `unfocused: ${line}`);
  }
});

test('reflection and edge highlight bypasses silence both states and keep the edge profile', () => {
  const params = with_({ 'glass.bypass.reflection': true, 'glass.bypass.edgeHighlight': true });
  const before = structuredClone(params);
  const dry = renderNiriFragment(params);
  assert.equal(count(dry, 'reflection 0\n'), 2);
  assert.equal(count(dry, 'edge-highlight 0\n'), 2);
  assert.equal(count(dry, 'bevel-profile 2.5\n'), 1);
  assert.equal(count(dry, 'bevel-profile 1.5\n'), 1);
  assert.deepEqual(params, before);
});

test('the shipped edge optics are the owner-picked starting values in both materials', () => {
  const kdl = renderNiriFragment({ params: resolveParams(loadDefs(defsDir()), {}) },
    { noctaliaSurface: '#101010', noctaliaAccent: '#202020', noctaliaFamily: FAMILY });
  assert.equal(count(kdl, 'bevel-profile 2\n'), 2, kdl);
  assert.equal(count(kdl, 'reflection 0.6\n'), 2, kdl);
  assert.equal(count(kdl, 'edge-highlight 0\n'), 2, kdl);
});

// The ring response is one block, emitted identically into every material the
// split defines: the filament lights only where the window is focused, and a
// signal accent lights any of them.
test('both materials carry the same response block', () => {
  const kdl = renderNiriFragment(resolved);
  assert.equal(count(kdl, RESPONSE_BLOCK), 2, kdl);
  const [active, inactive] = kdl.match(/^material [^]*?^\}/gm);
  assert.ok(active.includes(RESPONSE_BLOCK));
  assert.ok(inactive.includes(RESPONSE_BLOCK));
});

test('the resolved shipped defaults reach both material response blocks', () => {
  const kdl = renderNiriFragment({ params: resolveParams(loadDefs(defsDir()), {}) },
    { noctaliaSurface: '#101010', noctaliaAccent: '#202020', noctaliaFamily: FAMILY });

  assert.equal(count(kdl, 'accent "ring"'), 2, kdl);
  assert.equal(count(kdl, 'ring-color "#ccccff"'), 2, kdl);
  assert.equal(count(kdl, 'ring-beam-speed 4350\n'), 2, kdl);
  assert.equal(count(kdl, 'ring-beam-noise 0.55\n'), 2, kdl);
  assert.equal(count(kdl, 'ring-beam-noise-hz 12\n'), 2, kdl);
  assert.equal(count(kdl, 'ring-beam-decay 4150\n'), 2, kdl);
  assert.equal(count(kdl, 'light-ior 4.5\n'), 2, kdl);
  assert.equal(count(kdl, 'ring-gap 6'), 2, kdl);
  assert.equal(count(kdl, 'ring-width 1.1'), 2, kdl);
  assert.equal(count(kdl, 'ring-glow 1.2'), 2, kdl);
  assert.equal(count(kdl, 'ring-rest 1'), 2, kdl);
  assert.equal(count(kdl, 'ring-accent 1'), 2, kdl);
  assert.equal(count(kdl, 'attention "rim-orbit"'), 2, kdl);
  assert.equal(count(kdl, 'attention-intensity 1\n'), 2, kdl);
  assert.equal(count(kdl, 'attention-softness 24\n'), 2, kdl);
  assert.equal(count(kdl, 'attention-width 3\n'), 2, kdl);
  assert.equal(count(kdl, 'attention-travel 0.25\n'), 2, kdl);
  assert.equal(count(kdl, 'attention-rate 1\n'), 2, kdl);
  assert.equal(count(kdl, 'key-light-color "#ffd9a0"\n'), 2, 'the warm sun');
  assert.equal(count(kdl, 'key-light-intensity 1\n'), 2, 'at the strength niri calls neutral');
  assert.equal(count(kdl, 'key-light-azimuth 135\n'), 2, 'from the bottom right');
  assert.equal(count(kdl, 'key-light-accent'), 0, 'the session hue only under familiar');
});

test('a rate niri would refuse is written as the slowest one it accepts', () => {
  // niri-material refuses a positive attention-rate below 0.01 and, with it, the whole config.
  const rate = (v) => renderNiriFragment(with_({ 'glass.attention.rate': v }));
  assert.equal(count(rate(0.004), 'attention-rate 0.01\n'), 2);
  assert.equal(count(rate(0), 'attention-rate 0\n'), 2);
  assert.equal(count(rate(0.01), 'attention-rate 0.01\n'), 2);
  assert.equal(count(rate(0.5), 'attention-rate 0.5\n'), 2);
});

test('the focus light switches off without touching the rest of the response', () => {
  const kdl = renderNiriFragment(with_({ 'glass.ring.focus': false }));

  assert.equal(count(kdl, 'focus "none"'), 2);
  assert.equal(count(kdl, 'ring-color "#f2c14e"'), 2);
  assert.match(kdl, /focus-ring \{ off; \}/, 'the gradient ring stays off for material windows');
});

test('the familiar source leaves the accent channel on and rests on the manual color', () => {
  const kdl = renderNiriFragment(with_({ 'glass.ring.colorSource': 'familiar' }));

  assert.equal(count(kdl, 'accent "ring"'), 2);
  assert.equal(count(kdl, 'ring-color "#f2c14e"'), 2);
});

test('the noctalia source lights the ring in the palette accent the apply read', () => {
  const kdl = renderNiriFragment(with_({ 'glass.ring.colorSource': 'noctalia' }),
    { noctaliaAccent: '#bad065' });

  assert.equal(count(kdl, 'ring-color "#bad065"'), 2);
  assert.equal(count(kdl, 'accent "none"'), 2, 'no second driver may tint the ring');
});

test('the noctalia source rests on the manual color until a palette exists', () => {
  const kdl = renderNiriFragment(with_({ 'glass.ring.colorSource': 'noctalia' }),
    { noctaliaAccent: null });

  assert.equal(count(kdl, 'ring-color "#f2c14e"'), 2);
});

test('the manual source ignores a palette accent', () => {
  const kdl = renderNiriFragment(resolved, { noctaliaAccent: '#bad065' });

  assert.equal(count(kdl, 'ring-color "#f2c14e"'), 2);
  assert.equal(count(kdl, '#bad065'), 0);
});

test('each key light colour is the one the owner judged, in both materials', () => {
  for (const [choice, color] of [['white', '#ffffff'], ['warm-sun', '#ffd9a0'], ['lantern', '#ff9a3c']]) {
    const kdl = renderNiriFragment(with_({ 'glass.keyLight.color': choice }));
    assert.equal(count(kdl, `        key-light-color "${color}"\n`), 2, choice);
    assert.equal(count(kdl, 'key-light-accent'), 0, `${choice} is a fixed colour`);
  }
  const unsplit = renderNiriFragment(with_({ 'glass.focusSplit': false }));
  assert.equal(count(unsplit, 'key-light-color "#ff9a3c"'), 1);
  assert.equal(count(unsplit, 'key-light-azimuth 200'), 1);
});

test('the key light switch writes intensity 0 into both materials and nothing else', () => {
  for (const choice of ['lantern', 'familiar']) {
    const on = renderNiriFragment(with_({ 'glass.keyLight.color': choice }));
    const off = renderNiriFragment(with_({ 'glass.keyLight.color': choice, 'glass.keyLight.enabled': false }));
    assert.equal(count(on, 'key-light-intensity 0.8\n'), 2, choice);
    assert.equal(off, on.replaceAll('key-light-intensity 0.8\n', 'key-light-intensity 0\n'),
      `${choice}: color and direction stay, since the attention light reads them`);
  }
  const zero = renderNiriFragment(with_({ 'glass.keyLight.intensity': 0 }));
  assert.equal(zero, renderNiriFragment(with_({ 'glass.keyLight.enabled': false })),
    'intensity 0 is the same dark light');
});

test('the familiar key light rests on the warm sun and takes each window\'s session hue', () => {
  const [active, inactive] = renderNiriFragment(with_({ 'glass.keyLight.color': 'familiar' }))
    .match(/^material [^]*?^\}/gm);
  for (const material of [active, inactive]) {
    assert.match(material, /\n        key-light-color "#ffd9a0"\n/);
    assert.match(material, /\n        accent "none"\n        key-light-accent 1\n        focus /,
      'independent of the ring source, which keeps the accent band off here');
  }
});

test('the familiar tint keeps each stored tint and hands each material its own session-hue weight', () => {
  const familiar = { 'glass.tintSource': 'familiar', 'glass.accentTint': 0.9, 'glass.inactive.accentTint': 0.3 };
  const [active, inactive] = renderNiriFragment(with_(familiar)).match(/^material [^]*?^\}/gm);
  assert.match(active, /attenuation-color "#bbc7db"/);
  assert.match(active, /\n        accent "none"\n        accent-tint 0\.9\n        focus /);
  assert.match(inactive, /attenuation-color "#2a2f3a"/);
  assert.match(inactive, /\n        accent "none"\n        accent-tint 0\.3\n        focus /);

  const unsplit = renderNiriFragment(with_({ ...familiar, 'glass.focusSplit': false }));
  assert.equal(count(unsplit, 'accent-tint 0.9\n'), 1, 'unsplit glass carries the focused weight');
  assert.equal(count(unsplit, 'accent-tint 0.3'), 0, 'and never the unfocused one');
  assert.equal(count(unsplit, 'attenuation-color "#bbc7db"'), 1);
});

test('the tint and ring sources drive accent-tint and the accent band independently', () => {
  const palette = { noctaliaSurface: '#101010', noctaliaAccent: '#202020' };
  for (const [tint, ring, accent, tinted] of [
    ['familiar', 'manual', 'none', true],
    ['manual', 'familiar', 'ring', false],
    ['familiar', 'familiar', 'ring', true],
    ['noctalia', 'familiar', 'ring', false],
    ['manual', 'manual', 'none', false],
  ]) {
    const kdl = renderNiriFragment(with_({ 'glass.tintSource': tint, 'glass.ring.colorSource': ring }), palette);
    const label = `${tint} tint, ${ring} ring`;
    assert.equal(count(kdl, `accent "${accent}"`), 2, label);
    assert.equal(count(kdl, 'accent-tint'), tinted ? 2 : 0, label);
  }
});

test('a zero session-hue weight is written as given and leaves the stored tints alone', () => {
  const kdl = renderNiriFragment(with_({ 'glass.tintSource': 'familiar',
    'glass.accentTint': 0, 'glass.inactive.accentTint': 0 }));
  assert.equal(count(kdl, 'accent-tint 0\n'), 2);
  assert.equal(count(kdl, 'attenuation-color "#bbc7db"'), 1);
  assert.equal(count(kdl, 'attenuation-color "#2a2f3a"'), 1);
});

test('a bypassed familiar tint is no tint at all: white glass and no session hue', () => {
  const kdl = renderNiriFragment(with_({ 'glass.tintSource': 'familiar', 'glass.bypass.tint': true }));
  assert.equal(count(kdl, 'attenuation-color "#ffffff"'), 2);
  assert.equal(count(kdl, 'accent-tint'), 0);
});

test('a zero beam speed shows only the resting glow, and the retired sweep key never reaches the config', () => {
  const kdl = renderNiriFragment(with_({ 'glass.ring.beamSpeed': 0 }));

  assert.equal(count(kdl, 'ring-beam-speed 0'), 2);
  assert.equal(count(kdl, 'ring-sweep-ms'), 0);
  assert.equal(count(renderNiriFragment(resolved), 'ring-sweep-ms'), 0);
});

test('palette tint reaches both materials and bypass remains white', () => {
  const input = with_({ 'glass.tintSource': 'noctalia', 'glass.tintAccentMix': 0.1 });
  const before = structuredClone(input);
  const sources = { noctaliaSurface: '#101010', noctaliaAccent: '#202020' };
  const kdl = renderNiriFragment(input, sources);
  assert.equal(count(kdl, 'attenuation-color "#121212"'), 2);
  assert.deepEqual(input, before);
  assert.equal(count(renderNiriFragment(with_({ ...input.params,
    'glass.bypass.tint': true }), {}), 'attenuation-color "#ffffff"'), 2);
  assert.equal(count(renderNiriFragment(with_({ ...input.params,
    'glass.focusSplit': false }), sources), 'attenuation-color "#121212"'), 1);
  for (const [mix, expected] of [[0, '#101010'], [1, '#202020']]) {
    const output = renderNiriFragment(with_({ ...input.params,
      'glass.tintAccentMix': mix }), sources);
    assert.equal(count(output, `attenuation-color "${expected}"`), 2);
  }
  assert.equal(count(renderNiriFragment(with_({ ...input.params,
    'glass.tintAccentMix': 0.25 }), { noctaliaSurface: '#001020',
    noctaliaAccent: '#80c0ff' }), 'attenuation-color "#203c58"'), 2);
  const surfaceOnly = renderNiriFragment(with_({ ...input.params,
    'glass.tintAccentMix': 0 }), { noctaliaSurface: '#ABCDEF' });
  assert.equal(count(surfaceOnly, 'attenuation-color "#abcdef"'), 2);
});

test('palette tint preserves explicit depths and distances and neutral needs no surface', () => {
  const input = with_({ 'glass.tintSource': 'noctalia', 'glass.tintAccentMix': 0.1,
    'glass.thickness': 80, 'glass.inactive.thickness': 40,
    'glass.attenuationDistance': 16, 'glass.inactive.attenuationDistance': 90 });
  const before = structuredClone(input);
  const kdl = renderNiriFragment(input,
    { noctaliaSurface: '#101010', noctaliaAccent: '#202020' });
  for (const value of ['thickness 80', 'thickness 40',
    'attenuation-distance 16', 'attenuation-distance 90']) assert.ok(kdl.includes(value));
  assert.deepEqual(input, before);
  const params = Object.fromEntries([...loadDefs(defsDir())].map(([key, def]) =>
    [key, Object.hasOwn(def, 'neutral') ? def.neutral : def.default]));
  assert.equal(params['glass.tintSource'], 'manual');
  assert.equal(params['glass.tintAccentMix'], 0);
  // The shell remap reads its own palette fields, so it is left out here.
  assert.equal(count(renderNiriFragment({ params: { ...params, 'shell.remap': false } }),
    'attenuation-color "#ffffff"'), 2);
});

test('Noctalia tint names the missing validated source contract', () => {
  assert.throws(() => renderNiriFragment(with_({ 'glass.tintSource': 'noctalia',
    'glass.tintAccentMix': 0 }), {}), /noctalia tint rendered without a validated surface/);
});

test('sourceColors names exactly the colors a source resolved', () => {
  const palette = { noctaliaSurface: '#101010', noctaliaAccent: '#202020' };
  const params = (overrides) => with_(overrides).params;
  const tint = { value: '#121212', from: 'the Noctalia palette' };
  assert.deepEqual(sourceColors(params({ 'glass.tintSource': 'manual', 'glass.ring.colorSource': 'manual' }), palette), {});
  assert.deepEqual(sourceColors(params({ 'glass.enabled': false, 'glass.tintSource': 'noctalia',
    'glass.ring.colorSource': 'noctalia' }), palette), {});
  assert.deepEqual(sourceColors(params({ 'glass.tintSource': 'noctalia', 'glass.tintAccentMix': 0.1,
    'glass.ring.colorSource': 'manual' }), palette),
  { 'glass.attenuationColor': tint, 'glass.inactive.attenuationColor': tint });
  assert.deepEqual(sourceColors(params({ 'glass.tintSource': 'noctalia', 'glass.bypass.tint': true,
    'glass.ring.colorSource': 'manual' }), {}), {}, 'a bypassed tint needs and reports no palette');
  assert.deepEqual(sourceColors(params({ 'glass.tintSource': 'manual', 'glass.ring.colorSource': 'noctalia' }), palette),
    { 'glass.ring.color': { value: '#202020', from: 'the Noctalia palette' } });
  const stored = params({ 'glass.tintSource': 'manual', 'glass.ring.colorSource': 'noctalia' })['glass.ring.color'];
  assert.deepEqual(sourceColors(params({ 'glass.tintSource': 'manual', 'glass.ring.colorSource': 'noctalia' }),
    { noctaliaAccent: null }),
  { 'glass.ring.color': { value: stored, from: 'the stored Color; no Noctalia palette was found' } });
  assert.deepEqual(sourceColors(params({ 'glass.tintSource': 'manual', 'glass.ring.colorSource': 'familiar' }), {}),
    { 'glass.ring.color': { value: stored, from: "the resting color; each agent session's hue replaces it on its window" } });
  const resting = "the resting tint; each agent session's hue tints it on its window";
  assert.deepEqual(sourceColors(params({ 'glass.tintSource': 'familiar', 'glass.ring.colorSource': 'manual' }), {}), {
    'glass.attenuationColor': { value: '#bbc7db', from: resting },
    'glass.inactive.attenuationColor': { value: '#2a2f3a', from: resting },
  }, 'each state reports its own stored tint and reads no palette');
  assert.deepEqual(sourceColors(params({ 'glass.tintSource': 'familiar', 'glass.bypass.tint': true,
    'glass.ring.colorSource': 'manual' }), {}), {}, 'a bypassed familiar tint reports nothing');
  assert.deepEqual(sourceColors(params({ 'glass.enabled': false, 'glass.tintSource': 'familiar',
    'glass.ring.colorSource': 'manual' }), {}), {}, 'glass off reports nothing');
});

test('every manifest node is owned by a stage', () => {
  const schema = loadPipeline(defsDir());
  const owned = new Set(schema.stages.flatMap((st) => st.owns));
  const nodes = nodeMap(loadManifests(integrationsDir(), loadDefs(defsDir())));
  for (const [key, node] of nodes) {
    assert.ok(owned.has(node), `${key} binds node ${node}, which no stage owns`);
  }
  // Every material parameter the sink writes carries its node.
  for (const key of [
    'glass.ior', 'glass.thickness', 'glass.roughness', 'glass.backdropBlur', 'glass.noise', 'glass.noiseType',
    'glass.saturation', 'glass.attenuationColor', 'glass.attenuationDistance', 'glass.chromaticAberration',
    'glass.anisotropicBlur', 'glass.distortion', 'glass.distortionScale', 'glass.iridescence', 'glass.aurora',
    'glass.auroraDriftHz', 'glass.auroraColorA', 'glass.auroraColorB', 'glass.paneLip', 'glass.paneShiftX',
    'glass.paneShiftY', 'glass.jellyFlex', 'glass.jellyRipple', 'glass.lightIor',
    'glass.keyLight.color', 'glass.keyLight.intensity', 'glass.keyLight.azimuth',
    'glass.inactive.ior', 'glass.inactive.thickness', 'glass.inactive.roughness', 'glass.inactive.noise',
  ]) {
    assert.ok(nodes.has(key), `${key} has no node in the niri manifest`);
  }
  assert.equal(nodes.get('glass.noiseType'), 'noise type=');
  assert.equal(nodes.get('glass.distortionScale'), 'distortion scale=');
  assert.equal(nodes.get('glass.auroraColorA'), 'aurora color');
  assert.equal(nodes.get('glass.paneLip'), 'bevel');
  assert.equal(nodes.has('glass.tintSource'), false);
  assert.equal(nodes.has('glass.bypass.noise'), false);
  assert.equal(nodes.has('glass.keyLight.enabled'), false, 'the switch writes the intensity node its slider owns');
  assert.equal(nodes.has('glass.ring.gap'), false, 'ring keys write response fields, not parameters');
});

// The shell remap (niri-material docs/materials/shell-remap.md, and its design's
// section 6): one complete surface-remap node while the glass and shell.remap are
// both on, whatever the tint source.
const REMAP_RULE = [
  'layer-rule {',
  '    match namespace=r#"^noctalia-(bar-[^"]+|attached-panel|panel)$"#',
  '    surface-remap {',
  '        surface "#151310"',
  '        container "#221f1c"',
  '        outline "#4d453c"',
  '        material "terminal-glass"',
  '        hue-chroma 0.03',
  '    }',
  '}',
].join('\n');
const LIGHT = { surface: '#fdf8f3', surface_container: '#f1ece7', outline_variant: '#d0c5b8' };
const remapOn = (overrides = {}) => with_({ 'shell.remap': true, 'shell.hueChroma': 0.03, ...overrides });

test('glass and shell remap on emit one complete node naming the active glass, for every tint source', () => {
  for (const tint of ['manual', 'familiar', 'noctalia']) {
    for (const split of [true, false]) {
      const kdl = renderNiriFragment(remapOn({ 'glass.tintSource': tint, 'glass.focusSplit': split }),
        { noctaliaSurface: '#101010', noctaliaAccent: '#202020', noctaliaFamily: FAMILY });
      const label = `${tint}, split ${split}`;
      assert.equal(count(kdl, 'layer-rule {'), 1, label);
      assert.equal(count(kdl, REMAP_RULE), 1, `${label}\n${kdl}`);
      assert.ok(kdl.endsWith(`${REMAP_RULE}\n`), label);
    }
  }
});

test('the node carries the stored hue chroma, zero included', () => {
  for (const chroma of [0, 0.015, 0.1]) {
    const kdl = renderNiriFragment(remapOn({ 'shell.hueChroma': chroma }), { noctaliaFamily: FAMILY });
    assert.equal(count(kdl, `        hue-chroma ${chroma}\n`), 1, String(chroma));
  }
});

test('glass off or shell remap off leaves the rule and its palette need out', () => {
  for (const overrides of [{ 'glass.enabled': false }, { 'shell.remap': false }]) {
    const kdl = renderNiriFragment(remapOn(overrides), {});
    assert.equal(count(kdl, 'layer-rule'), 0, JSON.stringify(overrides));
    assert.equal(count(kdl, 'surface-remap'), 0, JSON.stringify(overrides));
    assert.equal(shellRemap(remapOn(overrides).params, {}), null);
  }
});

test('a light Noctalia scheme omits the rule and says why', () => {
  const params = remapOn().params;
  assert.deepEqual(shellRemap(params, { noctaliaFamily: LIGHT }), { off: LIGHT_MODE });
  assert.equal(LIGHT_MODE, 'shell remap off: Noctalia is in light mode');
  assert.equal(count(renderNiriFragment({ params }, { noctaliaFamily: LIGHT }), 'layer-rule'), 0);
});

test('light mode is niri\'s own bound: a surface lighter than Oklab L 0.4', () => {
  assert.ok(Math.abs(oklabL('#000000')) < 1e-9);
  assert.ok(Math.abs(oklabL('#ffffff') - 1) < 1e-6);
  // Gray #474747 sits just under the bound and #484848 just over it.
  assert.ok(oklabL('#474747') < 0.4, String(oklabL('#474747')));
  assert.ok(oklabL('#484848') > 0.4, String(oklabL('#484848')));
  const at = (surface) => shellRemap(remapOn().params, { noctaliaFamily: { ...FAMILY, surface } });
  assert.equal(at('#474747').surface, '#474747');
  assert.deepEqual(at('#484848'), { off: LIGHT_MODE });
});

test('the remap names the missing validated family contract', () => {
  assert.throws(() => renderNiriFragment(remapOn(), {}),
    /shell remap rendered without a validated Noctalia family/);
});

// Every case through a real niri-material build. Hosted CI and hosts without a
// build skip it; point NIRI_MATERIAL_NIRI at a niri-material `niri` to run it.
const realNiri = process.env.NIRI_MATERIAL_NIRI;
test('every key light choice, strength and the switch is a fragment niri-material accepts', {
  skip: realNiri ? false : 'NIRI_MATERIAL_NIRI does not name a niri-material build',
}, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-key-light-validate-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'prism.kdl');
  for (const choice of loadDefs(defsDir()).get('glass.keyLight.color').values) {
    for (const azimuth of [0, 135, 360]) {
      fs.writeFileSync(file, renderNiriFragment(with_({ 'glass.keyLight.color': choice,
        'glass.keyLight.azimuth': azimuth })));
      execFileSync(realNiri, ['validate', '-c', file], { stdio: 'pipe' });
    }
  }
  const { range } = loadDefs(defsDir()).get('glass.keyLight.intensity');
  for (const light of [{ 'glass.keyLight.enabled': false },
    ...range.map((intensity) => ({ 'glass.keyLight.intensity': intensity }))]) {
    fs.writeFileSync(file, renderNiriFragment(with_(light)));
    execFileSync(realNiri, ['validate', '-c', file], { stdio: 'pipe' });
  }
});

test('every shell remap case is a fragment niri-material accepts', {
  skip: realNiri ? false : 'NIRI_MATERIAL_NIRI does not name a niri-material build',
}, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-remap-validate-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Dark glass inside niri's 1% transmission bound: the design's live glass.
  const dark = { 'glass.attenuationColor': '#0d1d1e', 'glass.thickness': 31.2,
    'glass.attenuationDistance': 12, 'glass.ior': 1.28 };
  const cases = [
    ['glass and remap on', remapOn(dark), { noctaliaFamily: FAMILY }, 1],
    ['glass off', remapOn({ ...dark, 'glass.enabled': false }), {}, 0],
    ['remap off', remapOn({ ...dark, 'shell.remap': false }), {}, 0],
    ['light mode', remapOn(dark), { noctaliaFamily: LIGHT }, 0],
  ];
  for (const [label, input, sources, rules] of cases) {
    const kdl = renderNiriFragment(input, sources);
    assert.equal(count(kdl, 'surface-remap'), rules, label);
    const file = path.join(dir, 'prism.kdl');
    fs.writeFileSync(file, kdl);
    execFileSync(realNiri, ['validate', '-c', file], { stdio: 'pipe' });
  }
  // The shipped glass is lighter than the remap's 1% bound: niri refuses the
  // rule, which is why the apply appends prism's way out to niri's message.
  const shipped = renderNiriFragment({ params: resolveParams(loadDefs(defsDir()), {}) },
    { noctaliaSurface: '#151310', noctaliaAccent: '#a1b2c3', noctaliaFamily: FAMILY });
  const file = path.join(dir, 'shipped.kdl');
  fs.writeFileSync(file, shipped);
  assert.throws(() => execFileSync(realNiri, ['validate', '-c', file], { stdio: 'pipe' }),
    (error) => /surface-remap: material "terminal-glass" transmits/.test(String(error.stderr)));
});

test('every chain is a fragment niri-material accepts, and each remap refusal names its remedy', {
  skip: realNiri ? false : 'NIRI_MATERIAL_NIRI does not name a niri-material build',
}, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prism-chain-validate-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'prism.kdl');
  const validate = (kdl) => {
    fs.writeFileSync(file, kdl);
    execFileSync(realNiri, ['validate', '-c', file], { stdio: 'pipe' });
  };
  const loud = { 'glass.noise': 0.3, 'glass.inactive.noise': 0.1, 'glass.saturation': 1.5 };
  for (const chain of [
    { source: [], transmit: ['saturation', 'noise', 'tint'], film: [] },
    { source: [], transmit: ['tint', 'noise', 'saturation'], film: [] },
    { source: [], transmit: ['saturation'], film: [] },
    { source: ['noise'], transmit: ['saturation', 'tint'], film: [] },
    { source: [], transmit: ['saturation', 'tint'], film: ['noise'] },
  ]) validate(chained(chain, loud));

  const dark = { 'glass.attenuationColor': '#0d1d1e', 'glass.thickness': 31.2,
    'glass.attenuationDistance': 12, 'glass.ior': 1.28 };
  const transmit = (...ids) => ({ 'glass.chain': { source: [], transmit: ids, film: [] } });
  for (const [label, overrides, remedy] of [
    ['light glass', { 'glass.attenuationColor': '#dfe8ff', 'glass.thickness': 1 }, /darken the glass/],
    ['aurora', { 'glass.aurora': 0.5 }, /darken the glass/],
    ['iridescence', { 'glass.iridescence': 0.5 }, /darken the glass/],
    ['no tint', transmit('saturation', 'noise'), /put tint back in the transmit chain/],
    ['late saturation', { ...transmit('tint', 'saturation'), 'glass.saturation': 1.5 }, /move saturation ahead of tint/],
    ['late noise', { ...transmit('tint', 'noise'), 'glass.noise': 0.3 }, /move the noise layer ahead of tint/],
    ['film noise', { 'glass.chain': { source: [], transmit: ['tint'], film: ['noise'] }, 'glass.noise': 0.3 },
      /move the noise layer ahead of tint/],
  ]) {
    assert.throws(() => validate(renderNiriFragment(remapOn({ ...dark, ...overrides }), { noctaliaFamily: FAMILY })),
      (error) => {
        assert.match(remapRemedy(String(error.stderr)) ?? '', remedy, `${label}: ${error.stderr}`);
        return true;
      });
  }
});
