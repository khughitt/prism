import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { loadDefs } from '../../../src/defs.js';
import { defsDir } from '../../../src/paths.js';

test('shipped presentation is Glass and Lighting sections, a Focus matrix, and a Ring section', () => {
  const defs = [...loadDefs(defsDir()).values()];
  const visible = defs.filter((def) => def.ui.control !== 'none');
  const ordered = visible.slice().sort((a, b) => a.ui.order - b.ui.order);
  const title = defs.find((def) => def.ui.group === 'Title');
  assert.equal(title.key, 'glass.enabled');
  assert.equal(title.ui.control, 'toggle');

  const glass = ordered.filter((def) => def.ui.group === 'Glass').map((def) => def.key);
  assert.deepEqual(glass, [
    'compositor.gaps',
    'glass.paneLip',
    'glass.bevelProfile',
    'glass.inactive.bevelProfile',
    'glass.paneShiftX',
    'glass.paneShiftY',
    'glass.jellyFlex',
    'glass.jellyRipple',
  ]);

  const lighting = ordered.filter((def) => def.ui.group === 'Lighting');
  assert.deepEqual(lighting.map((def) => def.key), [
    'glass.keyLight.enabled',
    'glass.keyLight.color',
    'glass.keyLight.intensity',
    'glass.keyLight.azimuth',
  ]);
  assert.equal(lighting.find((def) => def.ui.header === true).key,
    'glass.keyLight.enabled', 'the light switch heads the section');

  const focus = ordered.filter((def) => def.ui.group === 'Focus');
  assert.equal(focus[0].key, 'glass.focusSplit');
  const rows = [];
  for (const def of focus.slice(1)) {
    if (!def.ui.state) rows.push({ row: def.ui.label, single: def.key });
    else if (def.ui.state === 'focused') rows.push({ row: def.ui.row, focused: def.key });
    else {
      assert.equal(rows.at(-1).row, def.ui.row, `${def.key} follows its focused twin`);
      rows.at(-1).unfocused = def.key;
    }
  }
  assert.deepEqual(rows.map((row) => row.row), [
    'Device order', 'Frosted backdrop', 'Blur', 'Tint', 'Tint source', 'Palette accent mix', 'Session hue', 'Tint distance', 'Refraction',
    'Depth', 'Fringing', 'Distortion', 'Distortion detail', 'Directional blur',
    'Noise', 'Noise type', 'Noise scale', 'Saturation', 'Iridescence', 'Aurora', 'Drift rate', 'Color A', 'Color B',
    'Reflection', 'Edge highlight',
    'Bypass backdrop', 'Bypass distortion', 'Bypass refraction', 'Bypass fringing',
    'Bypass iridescence', 'Bypass directional blur', 'Bypass tint', 'Bypass aurora',
    'Bypass reflection', 'Bypass edge highlight', 'Bypass saturation', 'Bypass noise',
  ]);
  assert.deepEqual(rows.filter((row) => row.single).map((row) => row.single), [
    'glass.chain', 'glass.tintSource', 'glass.tintAccentMix', 'glass.noiseType', 'glass.noiseScale',
    'glass.bypass.backdrop', 'glass.bypass.distortion', 'glass.bypass.refraction',
    'glass.bypass.fringing', 'glass.bypass.iridescence', 'glass.bypass.directionalBlur', 'glass.bypass.tint', 'glass.bypass.aurora',
    'glass.bypass.reflection', 'glass.bypass.edgeHighlight', 'glass.bypass.saturation', 'glass.bypass.noise',
  ]);
  assert.ok(rows.filter((row) => !row.single).every((row) => row.focused && row.unfocused));

  const terminal = ordered.filter((def) => def.ui.group === 'Terminal').map((def) => def.key);
  assert.deepEqual(terminal, [], 'the terminal opacity pair is CLI-only');

  const ring = ordered.filter((def) => def.ui.group === 'Ring').map((def) => def.key);
  assert.deepEqual(ring, [
    'glass.ring.focus',
    'glass.ring.colorSource',
    'glass.ring.color',
    'glass.ring.gap',
    'glass.ring.width',
    'glass.lightIor',
    'glass.ring.accent',
    'glass.ring.beamSpeed',
    'glass.ring.beamNoise',
    'glass.ring.beamNoiseHz',
    'glass.ring.decay',
    'glass.ring.glow',
    'glass.ring.rest',
    'glass.ring.edgeTint',
    'glass.attention.intensity',
    'glass.attention.softness',
    'glass.attention.width',
    'glass.attention.travel',
    'glass.attention.rate',
  ]);
  assert.equal(defs.find((def) => def.ui.group === 'Ring' && def.ui.header === true).key,
    'glass.ring.focus', 'the light switch heads the section');

  const groups = new Set(visible.map((def) => def.ui.group));
  assert.deepEqual([...groups].sort(), ['Focus', 'Glass', 'Lighting', 'Ring', 'Title']);
  assert.equal(visible.length,
    1 + glass.length + lighting.length + 1 + rows.reduce((n, row) => n + (row.single ? 1 : 2), 0) + ring.length);
  assert.ok(ordered.filter((def) => def.ui.group === 'Glass').every((def) => def.ui.order < lighting[0].ui.order),
    'the Glass section precedes the Lighting section');
  assert.ok(lighting.every((def) => def.ui.order < focus[0].ui.order),
    'the Lighting section precedes the Focus section');
  const ringDefs = ordered.filter((def) => def.ui.group === 'Ring');
  assert.ok(focus.every((def) => def.ui.order < ringDefs[0].ui.order),
    'the Focus section precedes the Ring section');
});

test('shipped defs declare exact value presentation', () => {
  const defs = loadDefs(defsDir());
  assert.equal(defs.has('glass.transmission'), false);
  assert.equal(defs.get('terminal.background.opacity.active').ui.control, 'none');
  assert.equal(defs.get('compositor.gaps').ui.unit, 'px');
  assert.deepEqual(
    [...defs.values()].filter((def) => Object.hasOwn(def.ui, 'affectsPreview'))
      .map((def) => def.key),
    [],
  );
});

test('every shipped slider maps one host step to one canonical grid step', () => {
  const params = [...loadDefs(defsDir()).values()]
    .filter((param) => param.ui.control === 'slider')
    .map((param) => ({
      key: param.key,
      range: param.range,
      default: param.default,
      ui: {
        control: param.ui.control,
        step: param.ui.step,
        display: param.ui.display,
        scale: param.ui.scale,
        exponent: param.ui.exponent,
      },
    }));
  const toLua = (value) => {
    if (Array.isArray(value)) return `{${value.map(toLua).join(',')}}`;
    if (value && typeof value === 'object') {
      return `{${Object.entries(value).map(([key, item]) => `[${JSON.stringify(key)}]=${toLua(item)}`).join(',')}}`;
    }
    if (value === undefined) return 'nil';
    return JSON.stringify(value);
  };
  const luaParams = toLua(params);
  const presentationPath = fileURLToPath(new URL(
    '../../../integrations/noctalia-plugin/presentation.luau', import.meta.url,
  ));
  const script = `
local Presentation = dofile(${JSON.stringify(presentationPath)})
local params = ${luaParams}
local function close(actual, expected)
  return math.abs(actual - expected) <= 1e-9 * math.max(1, math.abs(expected))
end
for _, param in ipairs(params) do
  for _, current in ipairs({param.range[1], param.default, param.range[2]}) do
    local shown = Presentation.toSliderValue(current, param)
    local nativeStep = Presentation.sliderStep(param)
    if nativeStep == 0 then nativeStep = (Presentation.sliderTo(param) - Presentation.sliderFrom(param)) * 0.05 end
    for _, direction in ipairs({-1, 1}) do
      local incoming = shown + direction * nativeStep
      if incoming >= Presentation.sliderFrom(param) and incoming <= Presentation.sliderTo(param) then
        local expected = Presentation.stepCanonicalValue(current, direction, param)
        local actual = Presentation.canonicalFromSliderStep(incoming, current, param)
          or Presentation.canonicalFromSlider(incoming, param)
        assert(close(actual, expected), param.key .. " failed direction " .. direction .. " at " .. current)
      end
    end
  end
end
`;
  const result = spawnSync('lua', ['-e', script], { encoding: 'utf8' });

  assert.equal(result.status, 0, result.stderr || result.stdout);
});


test('wallpaper headers name the look and count only saved visible keys', () => {
  const script = String.raw`
local P = dofile(arg[1])
local model = {active = {wallpaper = {id = "w1", path = "/pics/W.jpg"}}, params = {
  {ui = {control = "slider"}, held = {"profile", "wallpaper"}},
  {ui = {control = "toggle"}, held = {"wallpaper", "scratch"}},
  {ui = {control = "none"}, held = {"wallpaper", "scratch"}},
  {ui = {control = "slider"}, held = {"profile"}},
}}
for _, look in ipairs({"Aurora", "Default"}) do
  model.active.profile = look == "Aurora" and look or nil
  local header = P.wallpaperHeader(model)
  assert(header.look == look and header.tuned == 2 and header.name == "W.jpg")
  assert(P.editedCount(P.visibleParams(model)) == 0, "saved keys never count as pending")
end
for _, param in ipairs(model.params) do param.held = {"profile"} end
assert(P.wallpaperHeader(model).tuned == 0)
model.active.wallpaper = nil
assert(P.wallpaperHeader(model) == nil)
`;
  const result = spawnSync('lua', ['-', fileURLToPath(new URL(
    '../../../integrations/noctalia-plugin/presentation.luau', import.meta.url,
  ))], { input: script, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('the Ring reads band, signal accent, then focus light, each heading naming whom it lights', () => {
  const defs = [...loadDefs(defsDir()).values()]
    .filter((def) => def.ui.group === 'Ring' && def.ui.header !== true)
    .sort((a, b) => a.ui.order - b.ui.order);
  assert.deepEqual(defs.map((def) => [def.key, def.ui.subgroup]), [
    ['glass.ring.colorSource', 'Band — every window'],
    ['glass.ring.color', 'Band — every window'],
    ['glass.ring.gap', 'Band — every window'],
    ['glass.ring.width', 'Band — every window'],
    ['glass.lightIor', 'Band — every window'],
    ['glass.ring.accent', 'Signal accent — any window with a signal'],
    ['glass.ring.beamSpeed', 'Focus light — focused window only'],
    ['glass.ring.beamNoise', 'Focus light — focused window only'],
    ['glass.ring.beamNoiseHz', 'Focus light — focused window only'],
    ['glass.ring.decay', 'Focus light — focused window only'],
    ['glass.ring.glow', 'Focus light — focused window only'],
    ['glass.ring.rest', 'Focus light — focused window only'],
    ['glass.ring.edgeTint', 'Attention light — any window with a signal'],
    ['glass.attention.intensity', 'Attention light — any window with a signal'],
    ['glass.attention.softness', 'Attention light — any window with a signal'],
    ['glass.attention.width', 'Attention light — any window with a signal'],
    ['glass.attention.travel', 'Attention light — any window with a signal'],
    ['glass.attention.rate', 'Attention light — any window with a signal'],
  ]);
});
