import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { parse as parseYaml } from 'yaml';

const pluginDir = new URL('../../../integrations/noctalia-plugin/', import.meta.url);
const encoderPath = fileURLToPath(new URL('./test_encode.lua', import.meta.url));

test('v5 manifest declares the Prism widget and panel only', async () => {
  const manifest = tomlToJson(fileURLToPath(new URL('plugin.toml', pluginDir)));
  assert.equal(manifest.id, 'khughitt/prism');
  assert.equal(manifest.plugin_api, 22);
  assert.ok(manifest.plugin_api <= 23);
  assert.deepEqual(manifest.dependencies, ['prism']);
  assert.deepEqual(manifest.widget, [{ id: 'widget', entry: 'widget.luau' }]);
  assert.deepEqual(manifest.panel, [{
    id: 'panel',
    entry: 'panel.luau',
    width: 756,
    height: 798,
    placement: 'attached',
    position: 'auto',
    keyboard_focus: 'exclusive',
    capture_keys: ['shift+question', 'F1', 'k', 'Up', 'j', 'Down', 'h', 'Left', 'l', 'Right', 'r', 'ctrl+s', '1', '2', '3', '4', '5', '6', '7', '8', '9'],
  }]);
  assert.equal(manifest.setting, undefined);

  await Promise.all(['widget.luau', 'panel.luau'].map((file) => access(new URL(file, pluginDir))));
  await Promise.all([
    'manifest.json',
    'Main.qml',
    'BarWidget.qml',
    'Panel.qml',
    'ParamControl.qml',
    'PrismClient.qml',
    'presentation.mjs',
    'queue.mjs',
  ].map(async (file) => {
    await assert.rejects(access(new URL(file, pluginDir)), { code: 'ENOENT' });
  }));
});

const luaEscapes = { '\\': '\\\\', '"': '\\"', '\n': '\\n', '\r': '\\r', '\t': '\\t' };

// A Lua literal for what `noctalia.json.decode` would hand the panel: nulls
// become absent keys, the way a decoder into Lua tables has to render them.
function luaLiteral(value) {
  if (value === null || value === undefined) return 'nil';
  if (typeof value === 'boolean' || typeof value === 'number') return JSON.stringify(value);
  // Lua spells \u escapes with braces, so escape only what a Lua string must
  // escape and pass every other byte through as the UTF-8 it already is. A
  // decimal escape is padded to three digits, or a digit following it would be
  // read as part of the escape.
  if (typeof value === 'string') {
    return `"${value.replace(/[\\"\u0000-\u001f]/g, (c) =>
      luaEscapes[c] ?? `\\${String(c.charCodeAt(0)).padStart(3, '0')}`)}"`;
  }
  if (Array.isArray(value)) return `{${value.map(luaLiteral).join(',')}}`;
  return `{${Object.entries(value)
    .filter(([, held]) => held !== null && held !== undefined)
    .map(([key, held]) => `[${luaLiteral(key)}]=${luaLiteral(held)}`)
    .join(',')}}`;
}

const prismBin = fileURLToPath(new URL('../../bin/prism', pluginDir));

test('every queue argv shape reaches a CLI command rather than usage parsing', () => {
  const script = String.raw`
local Queue = dofile(arg[1])
local expected = { look = "default", wallpaper = "none" }
local items = {
  { verb = "set", key = "glass.ior", value = 1.6 },
  { verb = "unset", key = "glass.ior" },
  { verb = "reset", mode = "revert" },
  { verb = "reset", mode = "neutral", group = "Focus" },
  { verb = "commit", destination = "base", expected = expected },
  { verb = "commit", destination = "profile", target = "Saved", expected = expected },
  { verb = "commit", destination = "wallpaper", target = "w1", expected = expected },
  { verb = "clear", id = "w1", expected = expected },
  { verb = "activate", name = "Saved" },
  { verb = "deactivate" },
  { verb = "rename", name = "Saved", newName = "New", expected = expected },
  { verb = "delete", name = "Saved", expected = expected },
}
for _, item in ipairs(items) do print(table.concat(Queue.argvFor(item), "\t")) end
`;
  const generated = spawnSync('lua', ['-', fileURLToPath(new URL('queue.luau', pluginDir))],
    { input: script, encoding: 'utf8' });
  assert.equal(generated.status, 0, generated.stderr);
  const commands = generated.stdout.trim().split('\n').map((line) => line.split('\t'));
  assert.equal(commands.length, 12);
  const integrations = mkdtempSync(join(tmpdir(), 'prism-contract-integ-'));
  for (const argv of commands) {
    const configDir = mkdtempSync(join(tmpdir(), 'prism-contract-cfg-'));
    const stateDir = mkdtempSync(join(tmpdir(), 'prism-contract-state-'));
    writeFileSync(join(configDir, 'values.yaml'), '{}\n');
    const result = spawnSync(prismBin, argv.slice(1), { encoding: 'utf8',
      env: { ...process.env, PRISM_CONFIG_DIR: configDir, PRISM_STATE_DIR: stateDir,
        PRISM_INTEGRATIONS_DIR: integrations } });
    assert.doesNotMatch(result.stderr, /usage:|invalid expected|expected slots require|unknown kind|invalid context name/,
      `${argv.join(' ')}: ${result.stderr}`);
  }
});

// A store the CLI reads but no sink writes: describe is read-only, so the
// contexts can be laid down as files instead of driven through `prism set`.
function describeStore(contexts, exercise) {
  const configDir = mkdtempSync(join(tmpdir(), 'prism-contract-cfg-'));
  const stateDir = mkdtempSync(join(tmpdir(), 'prism-contract-state-'));
  // JSON is YAML, so the fixtures need no writer of their own.
  writeFileSync(join(configDir, 'values.yaml'), `${JSON.stringify(contexts.base ?? {})}\n`);
  for (const [name, values] of Object.entries(contexts.profiles ?? {})) {
    mkdirSync(join(configDir, 'contexts', 'profile'), { recursive: true });
    writeFileSync(join(configDir, 'contexts', 'profile', `${name}.yaml`), `${JSON.stringify(values)}\n`);
  }
  if (contexts.active) writeFileSync(join(stateDir, 'active.json'), JSON.stringify(contexts.active));

  const env = { ...process.env, PRISM_CONFIG_DIR: configDir, PRISM_STATE_DIR: stateDir,
    PRISM_INTEGRATIONS_DIR: mkdtempSync(join(tmpdir(), 'prism-contract-integ-')) };
  const run = (args) => spawnSync(prismBin, args, { encoding: 'utf8', env });
  if (exercise) exercise(run, configDir, stateDir);
  const result = run(['describe', '--json']);
  assert.equal(result.status, 0, result.stderr);
  const model = JSON.parse(result.stdout);
  for (const param of model.params) {
    assert.ok(Array.isArray(param.held), `${param.key} held`);
    if (param.ui.control === 'none') continue;
    assert.notEqual(Object.hasOwn(param, 'neutral'), Object.hasOwn(param, 'neutralize'),
      `${param.key} declares exactly one of neutral and neutralize`);
    if (Object.hasOwn(param, 'neutralize')) assert.equal(param.neutralize, false);
  }
  return model;
}

// Loads panel.luau against a model and reports what it did with it: the error
// text validateModel returned, and the control node each parameter row drew.
const harness = String.raw`
local pluginDir, models = arg[1], MODELS

local function collect(tree, found)
  found = found or {}
  if type(tree) ~= "table" then return found end
  if tree.kind ~= nil then found[#found + 1] = tree end
  for _, child in ipairs(tree.children or {}) do collect(child, found) end
  return found
end

local canonical = dofile(arg[2])

local function inspect(model)
  local rendered
  local ui = setmetatable({}, {__index = function(_, kind)
    return function(props, children) return {kind = kind, props = props or {}, children = children or {}} end
  end})
  local panel = {render = function(tree) rendered = tree end, setNeedsFrameTick = function() end, setWantsSecondTicks = function() end}
  local described
  local noctalia = {
    json = {decode = function() return model end, encode = canonical},
    runAsync = function(command, callback)
      if command:find("describe", 1, true) then described = callback end
      return true
    end,
  }
  local env = {noctalia = noctalia, panel = panel, ui = ui}
  setmetatable(env, {__index = _G})
  env.require = function(name)
    return assert(loadfile(pluginDir .. name:gsub("^%./", ""), "t", env))()
  end
  assert(loadfile(pluginDir .. "panel.luau", "t", env))()

  env.onOpen({})
  assert(described, "the panel never spawned prism describe")
  described({timedOut = false, exitCode = 0, stdout = "{}", stderr = "",
    stdoutTruncated = false, stderrTruncated = false})
  env.onFrameTick(16)

  -- Every card starts collapsed; the contract is that each control kind can
  -- be drawn, so open them all with the rack header control before reading.
  local expandAll
  for _, node in ipairs(collect(rendered)) do
    if node.kind == "button" and node.props.key == "Focus:expand-all" then expandAll = node; break end
  end
  assert(expandAll and expandAll.props.glyph == "chevrons-down", "rack header starts with chevrons-down")
  expandAll.props.onClick()
  local collapseAll
  for _, node in ipairs(collect(rendered)) do
    if node.kind == "button" and node.props.key == "Focus:expand-all" then collapseAll = node; break end
  end
  assert(collapseAll and collapseAll.props.glyph == "chevrons-up", "expand-all flips rack header to chevrons-up")

  -- render() puts the error label first and hides it when there is nothing to
  -- say, so its text is exactly what validateModel returned.
  local errorLabel = rendered.children[1]
  local report = {
    error = errorLabel.props.visible and errorLabel.props.text or nil,
    cells = {},
    labels = {},
    chevrons = {},
    bypassResets = {},
  }
  local byKey = {}
  for _, param in ipairs(model.params) do byKey[param.key] = true end
  for _, node in ipairs(collect(rendered)) do
    if node.kind == "label" and node.props.text then report.labels[node.props.text] = true end
    if node.kind == "button" and (node.props.tooltip == "Show details" or node.props.tooltip == "Hide details") then
      report.chevrons[node.props.key or "unknown"] = true
    end
    if node.kind == "button" and node.props.key and node.props.key:sub(-13) == ":bypass-reset" then
      report.bypassResets[node.props.key] = true
    end
    -- controlCell keys its row with the bare parameter key; the row column and
    -- the slider inside it both suffix theirs.
    if node.kind == "row" and byKey[node.props.key] then
      local control = node.children[2]
      report.cells[node.props.key] = {kind = control.kind, glyph = control.props.glyph}
    end
  end
  return report
end

local reports = {}
for index, model in ipairs(models) do reports[index] = inspect(model) end

-- A hand-rolled encoder, because the plugin's only JSON is the host's decoder,
-- and the report has to travel back to the assertions in Node.
local function quote(text)
  return '"' .. text:gsub('[\\"]', "\\%0"):gsub("%c", function(c)
    return string.format("\\u%04x", string.byte(c))
  end) .. '"'
end

local function encode(value)
  if type(value) ~= "table" then
    return type(value) == "string" and quote(value) or tostring(value)
  end
  local parts = {}
  if #value > 0 then
    for _, held in ipairs(value) do parts[#parts + 1] = encode(held) end
    return "[" .. table.concat(parts, ",") .. "]"
  end
  for key, held in pairs(value) do parts[#parts + 1] = quote(key) .. ":" .. encode(held) end
  return "{" .. table.concat(parts, ",") .. "}"
end
io.write(encode(reports))
`;

function inspectModels(models) {
  const script = harness.replace('MODELS', () => `{${models.map(luaLiteral).join(',')}}`);
  const result = spawnSync('lua', ['-', fileURLToPath(pluginDir), encoderPath], { input: script, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

// The node each control kind must draw. `color` opens the host picker from a
// button, so the glyph is what separates it from the reset beside it.
const controlNode = { slider: 'slider', toggle: 'toggle', select: 'select', color: 'button' };

test('real describe output satisfies the panel model validator', () => {
  const fresh = describeStore({});
  // A profile shadows the override below it, which is where the panel reads
  // `layers` and `active`.
  const tuned = describeStore({
    base: { 'glass.roughness': 0.3 },
    profiles: { night: { 'glass.roughness': 0.7 } },
    active: { profile: 'night', wallpaper: { id: 'abc12345', path: '/nonexistent/wall.png' } },
  });
  assert.deepEqual(
    tuned.params.filter((param) => param.layer === 'profile')
      .map(({ key, value, fallback }) => ({ key, value, fallback })),
    [{ key: 'glass.roughness', value: 0.7, fallback: 0.7 }],
  );

  const [freshReport, tunedReport] = inspectModels([fresh, tuned]);
  for (const [model, report] of [[fresh, freshReport], [tuned, tunedReport]]) {
    assert.equal(report.error, undefined,
      `prism describe and the panel disagree about the model shape: ${report.error}`);

    // Every drawn parameter draws the control its `ui.control` names, and every
    // kind describe emits reaches at least one row.
    const emitted = new Set();
    const drawn = new Set();
    for (const param of model.params) {
      if (param.ui.control === 'none') continue;
      // A chain is drawn as the order of the rack's cards, never as a row.
      if (param.ui.control === 'chain') {
        assert.equal(report.cells[param.key], undefined, `${param.key} drew a row`);
        continue;
      }
      const expected = controlNode[param.ui.control];
      assert.ok(expected, `describe emits control kind ${param.ui.control}, which the panel cannot draw`);
      emitted.add(param.ui.control);
      // The title, section-header, and rack bypass toggles render outside parameter rows.
      const cell = report.cells[param.key];
      if (!cell) continue;
      assert.equal(cell.kind, expected, `${param.key} drew ${cell.kind}, not ${expected}`);
      if (param.ui.control === 'color') {
        const when = param.ui.when;
        const open = when === undefined
          || when.in.includes(model.params.find((other) => other.key === when.param).value);
        assert.equal(cell.glyph, open ? 'palette' : 'lock',
          `${param.key} drew ${cell.glyph}, not the ${open ? 'picker' : 'read-only lock'}`);
      }
      drawn.add(param.ui.control);
    }
    assert.deepEqual([...emitted].filter((control) => !drawn.has(control)), [],
      'control kinds describe emits that no parameter row drew');
  }

  // Real rack bypass contract: no bypass rows inside expanded cards, chevrons
  // only on cards with rows or shared controls, and a compact reset beside the
  // light when scratch holds a bypass edit (including false over base = true,
  // while setting back to the underlying default normalizes scratch empty).
  const bypassEdited = describeStore({ base: { 'glass.bypass.saturation': true } }, (run) => {
    assert.equal(run(['set', 'glass.bypass.fringing', 'true']).status, 0);
    assert.equal(run(['set', 'glass.bypass.saturation', 'false']).status, 0);
  });
  const bypassNormalized = describeStore({}, (run) => {
    assert.equal(run(['set', 'glass.bypass.fringing', 'true']).status, 0);
    assert.equal(run(['set', 'glass.bypass.fringing', 'false']).status, 0);
  });
  const [bypassReport, normalizedReport] = inspectModels([bypassEdited, bypassNormalized]);
  assert.equal(bypassReport.error, undefined);
  assert.equal(normalizedReport.error, undefined);
  for (const device of bypassEdited.rack.devices) {
    assert.equal(bypassReport.cells[device.bypass], undefined,
      `${device.bypass} must not render as an expanded row`);
  }
  assert.deepEqual(Object.keys(bypassReport.chevrons).sort(), [
    'aurora:chevron',
    'backdrop:chevron',
    'distortion:chevron',
    'noise:chevron',
    'refraction:chevron',
    'tint:chevron',
  ]);
  assert.deepEqual(Object.keys(bypassReport.bypassResets).sort(), [
    'fringing:bypass-reset',
    'saturation:bypass-reset',
  ]);
  assert.deepEqual(Object.keys(normalizedReport.bypassResets), []);
});

test('glass.ring.accent and its solo subgroup heading show only under the familiar ring source', () => {
  const familiar = describeStore({ base: { 'glass.ring.colorSource': 'familiar' } });
  const noctalia = describeStore({ base: { 'glass.ring.colorSource': 'noctalia' } });
  const manual = describeStore({ base: { 'glass.ring.colorSource': 'manual' } });
  const [familiarReport, noctaliaReport, manualReport] = inspectModels([familiar, noctalia, manual]);

  const accentHeading = 'Signal accent — any window with a signal';
  const stableHeadings = [
    'Band — every window',
    'Focus light — focused window only',
    'Attention light — any window with a signal',
  ];

  assert.equal(familiarReport.error, undefined);
  assert.equal(familiarReport.cells['glass.ring.accent']?.kind, 'slider');
  assert.equal(familiarReport.labels[accentHeading], true);

  for (const [source, report] of [['noctalia', noctaliaReport], ['manual', manualReport]]) {
    assert.equal(report.error, undefined, `${source}: ${report.error}`);
    assert.equal(report.cells['glass.ring.accent'], undefined, `${source}: accent slider hides`);
    assert.equal(report.labels[accentHeading], undefined, `${source}: solo subgroup heading hides`);
  }

  for (const [source, report] of [['familiar', familiarReport], ['noctalia', noctaliaReport], ['manual', manualReport]]) {
    for (const heading of stableHeadings) {
      assert.equal(report.labels[heading], true, `${source}: keeps ${heading}`);
    }
    assert.equal(report.cells['glass.ring.edgeTint']?.kind, 'toggle', `${source}: attention toggle stays`);
    assert.equal(report.cells['glass.attention.intensity']?.kind, 'slider', `${source}: attention slider stays`);
  }
});


test('pair controls reconcile real CLI transitions, locality, guards, and replacement', () => {
  const pair = (values, source = '/W.jpg') => ({ _source: source, ...values });
  const profiles = {
    Aurora: { 'glass.roughness': 0.4, 'glass.noise': 0.1,
      _wallpapers: { other: pair({ 'glass.noise': 0.6 }, '/other.jpg') } },
    Dark: { 'glass.roughness': 0.8, 'glass.noise': 0.3,
      _wallpapers: { w1: pair({ 'glass.noise': 0.35 }), other: pair({ 'glass.noise': 0.7 }, '/other.jpg') } },
  };
  describeStore({ profiles, active: { profile: 'Aurora', wallpaper: { id: 'w1', path: '/W.jpg' } } },
    (run, configDir, stateDir) => {
      const ok = (...args) => {
        const result = run(args);
        assert.equal(result.status, 0, result.stderr);
        return result.stdout;
      };
      const describe = () => JSON.parse(ok('describe', '--json'));
      const profileBytes = (look) => readFileSync(join(configDir, 'contexts', 'profile', `${look}.yaml`), 'utf8');
      const runtime = () => JSON.parse(readFileSync(join(stateDir, 'active.json'), 'utf8'));
      const visible = (model) => model.params.filter((p) => p.ui.control !== 'none');
      const pending = (model) => visible(model).filter((p) => p.held.includes('scratch')).length;
      const value = (model, key) => model.params.find((p) => p.key === key).value;
      const guards = ['--expect-look', 'profile:Aurora', '--expect-wallpaper', 'id:w1'];
      const initial = describe();
      ok('set', 'glass.roughness', '0.55'); ok('set', 'glass.noise', '0.2');
      const edited = describe();
      assert.equal(pending(edited), 2);
      ok('context', 'activate', 'profile', 'Dark');
      const dark = describe();
      assert.equal(pending(dark), 0);
      assert.equal(value(dark, 'glass.roughness'), 0.8);
      assert.equal(value(dark, 'glass.noise'), 0.35);
      for (const destination of [['profile'], ['wallpaper', 'w1']]) {
        const before = [profileBytes('Dark'), JSON.stringify(runtime())];
        const refused = run(['commit', ...destination, ...guards]);
        assert.equal(refused.status, 1);
        assert.match(refused.stderr, /changed|expected|stale/);
        assert.deepEqual([profileBytes('Dark'), JSON.stringify(runtime())], before);
      }
      ok('context', 'activate', 'profile', 'Aurora');
      const restored = describe();
      assert.equal(pending(restored), 0);
      assert.equal(value(restored, 'glass.roughness'), 0.55);
      assert.equal(value(restored, 'glass.noise'), 0.2);
      const reports = inspectModels([initial, edited, dark, restored]);
      assert.ok(reports[0].labels['0 for Aurora + this wallpaper']);
      assert.ok(reports[1].labels['2 edits']);
      assert.ok(reports[2].labels['1 for Dark + this wallpaper']);
      assert.ok(reports[3].labels['2 for Aurora + this wallpaper']);
      for (const index of [0, 2, 3]) assert.ok(reports[index].labels['No edits']);

      const saved = profileBytes('Aurora');
      ok('reset', 'neutral'); ok('reset', 'revert');
      assert.equal(profileBytes('Aurora'), saved, 'Neutral/Revert cannot rewrite the look or pairs');
      assert.equal(value(describe(), 'glass.roughness'), 0.55);
      const darkBytes = profileBytes('Dark');
      ok('set', 'glass.roughness', '0.6');
      ok('commit', 'profile', ...guards);
      assert.equal(value(describe(), 'glass.roughness'), 0.6);
      assert.equal(profileBytes('Dark'), darkBytes);
      ok('set', 'glass.noise', '0.25');
      const scratch = runtime()._scratch;
      ok('context', 'clear', 'wallpaper', 'w1', ...guards);
      assert.deepEqual(runtime()._scratch, scratch, 'Clear preserves scratch');
      assert.equal(profileBytes('Dark'), darkBytes);
      const shown = describe();
      ok('commit', 'profile', 'Dark', ...guards);
      const snapshot = describe();
      assert.equal(value(snapshot, 'glass.roughness'), value(shown, 'glass.roughness'));
      assert.equal(value(snapshot, 'glass.noise'), value(shown, 'glass.noise'));
      assert.ok(inspectModels([snapshot])[0].labels['0 for Dark + this wallpaper']);
      const other = parseYaml(ok('context', 'show', 'wallpaper', 'other', '--look', 'profile:Dark'));
      assert.equal(other['glass.noise'], 0.7);
      const auroraOther = parseYaml(ok('context', 'show', 'wallpaper', 'other', '--look', 'profile:Aurora'));
      assert.equal(auroraOther['glass.noise'], 0.6);

      // A genuine slider write behind selection is incoming scratch.
      ok('context', 'activate', 'profile', 'Aurora'); ok('set', 'glass.noise', '0.45');
      assert.equal(runtime().profile, 'Aurora');
      assert.equal(runtime()._scratch['glass.noise'], 0.45);
      const destinationBytes = profileBytes('Dark');
      ok('commit', 'wallpaper', 'w1', ...guards);
      assert.equal(pending(describe()), 0);
      assert.equal(value(describe(), 'glass.noise'), 0.45);
      assert.equal(profileBytes('Dark'), destinationBytes);
      assert.equal(parseYaml(ok('context', 'show', 'wallpaper', 'other', '--look', 'profile:Aurora'))['glass.noise'], 0.6);
      ok('context', 'activate', 'wallpaper', 'other');
      for (const destination of [['profile'], ['wallpaper', 'w1']]) {
        const before = [profileBytes('Aurora'), JSON.stringify(runtime())];
        assert.equal(run(['commit', ...destination, ...guards]).status, 1);
        assert.deepEqual([profileBytes('Aurora'), JSON.stringify(runtime())], before);
      }
    });
});

test('a moved chain reaches the panel: shared grain, unplaced devices, and who set the order', () => {
  const shared = 'One amount per output: this grain is shared by focused and unfocused glass';
  const moved = describeStore({ base: { 'glass.chain': { source: ['noise'], transmit: ['tint'], film: [] } } });
  const [fresh, report] = inspectModels([describeStore({}), moved]);
  assert.equal(fresh.labels[shared], undefined);
  assert.equal(fresh.cells['glass.inactive.noise'].kind, 'slider');

  assert.equal(report.error, undefined);
  assert.equal(report.labels[shared], true);
  assert.equal(report.cells['glass.noise'].kind, 'slider');
  assert.equal(report.cells['glass.inactive.noise'], undefined);
  assert.equal(report.cells['glass.saturation'], undefined, 'an unplaced device has no card');
  assert.equal(report.labels['Not in the chain: no effect'], true);
  assert.equal(report.labels['Order from base'], true);
});

test('each tint source shows its own controls: pickers under manual, mix under noctalia, session hue under familiar', () => {
  for (const source of ['familiar', 'noctalia', 'manual']) {
    const model = describeStore({ base: { 'glass.tintSource': source } });
    const [report] = inspectModels([model]);
    assert.equal(report.error, undefined);
    assert.equal(report.cells['glass.tintSource'].kind, 'select');
    if (source === 'noctalia') assert.equal(report.cells['glass.tintAccentMix'].kind, 'slider');
    else assert.equal(report.cells['glass.tintAccentMix'], undefined, `the mix hides under ${source}`);
    for (const key of ['glass.accentTint', 'glass.inactive.accentTint']) {
      if (source === 'familiar') assert.equal(report.cells[key].kind, 'slider', key);
      else assert.equal(report.cells[key], undefined, `${key} hides under ${source}`);
    }
    for (const key of ['glass.attenuationColor', 'glass.inactive.attenuationColor']) {
      assert.equal(report.cells[key].glyph, source === 'manual' ? 'palette' : 'lock', `${key} under ${source}`);
      assert.equal(model.params.find((param) => param.key === key).value, '#dfe8ff', 'the stored tint is untouched');
    }
  }
});

// The vocabulary contract: every chord the panel captures is a row of the
// ops-owned table, and every prism row is a captured chord. The live side is
// keyTable(), which onKey dispatches from, so a chord cannot be handled without
// being counted. Only `?` has a host spelling of its own.
const hostSpellings = { '?': 'shift+question' };
const canonicalSeq = Object.fromEntries(Object.entries(hostSpellings).map(([seq, host]) => [host, seq]));

function tomlToJson(path) {
  const parsed = spawnSync('python3', [
    '-c',
    'import json, sys, tomllib; print(json.dumps(tomllib.load(open(sys.argv[1], "rb"))))',
    path,
  ], { encoding: 'utf8' });
  assert.equal(parsed.status, 0, parsed.stderr);
  return JSON.parse(parsed.stdout);
}

const keyDump = String.raw`
local pluginDir = arg[1]
local ui = setmetatable({}, {__index = function(_, kind)
  return function(props, children) return {kind = kind, props = props or {}, children = children or {}} end
end})
local env = {
  ui = ui,
  panel = {render = function() end, setNeedsFrameTick = function() end},
  noctalia = {json = {decode = function() return {} end}, runAsync = function() return true end},
}
setmetatable(env, {__index = _G})
env.require = function(name)
  return assert(loadfile(pluginDir .. name:gsub("^%./", ""), "t", env))()
end
assert(loadfile(pluginDir .. "panel.luau", "t", env))()
local parts = {}
for chord, entry in pairs(env.keyTable()) do
  parts[#parts + 1] = string.format('{"chord":%q,"action":%q,"arg":%s}',
    chord, entry.action, entry.arg and string.format("%q", entry.arg) or "null")
end
io.write("[" .. table.concat(parts, ",") .. "]")
`;

const rowKey = (row) =>
  `${row.scope}\t${row.seq}\t${row.action}\t${row.arg ?? ''}\t${row.alias ? 'alias' : ''}`;

test('the manifest declares native material control, with prism its only dependency', () => {
  const manifest = tomlToJson(fileURLToPath(new URL('plugin.toml', pluginDir)));
  assert.match(manifest.description, /native niri material/);
  assert.doesNotMatch(manifest.description, /preview/i);
  assert.deepEqual(manifest.dependencies, ['prism']);
});

test('the panel captures exactly the prism rows of tools/keys.toml', () => {
  const keys = tomlToJson(fileURLToPath(new URL('../../tools/keys.toml', pluginDir)));
  const rows = keys.project.prism.binding;
  const manifest = tomlToJson(fileURLToPath(new URL('plugin.toml', pluginDir)));

  const dumped = spawnSync('lua', ['-', fileURLToPath(pluginDir)], { input: keyDump, encoding: 'utf8' });
  assert.equal(dumped.status, 0, dumped.stderr || dumped.stdout);
  const live = JSON.parse(dumped.stdout).map((entry) => ({
    scope: 'panel',
    seq: canonicalSeq[entry.chord] ?? entry.chord,
    action: entry.action,
    arg: entry.arg ?? undefined,
    alias: false,
  }));

  const inventory = new Set(rows.map(rowKey));
  const captured = new Set(live.map(rowKey));
  assert.deepEqual({
    missingFromPanel: [...inventory].filter((row) => !captured.has(row)),
    missingFromKeysToml: [...captured].filter((row) => !inventory.has(row)),
  }, { missingFromPanel: [], missingFromKeysToml: [] });

  assert.deepEqual(
    [...manifest.panel[0].capture_keys].sort(),
    rows.map((row) => hostSpellings[row.seq] ?? row.seq).sort(),
    'capture_keys must be the inventory rows in host spelling',
  );
});

// Render cost in Lua calls, on real describe output with every card expanded.
// In the shell each call also pays the budget interrupt's clock read, so calls
// are the unit the 25 ms budget is spent in
// (docs/noctalia-plugin.md). The host's decode and
// encode are single C calls, so their stand-ins run unhooked.
const costHarness = String.raw`
local pluginDir, model = arg[1], MODEL
local canonical = dofile(arg[2])
local function copyOf(value)
  if type(value) ~= "table" then return value end
  local copied = {}
  for key, held in pairs(value) do copied[key] = copyOf(held) end
  return copied
end
local function unhooked(fn, value)
  local hook, mask, count = debug.gethook()
  debug.sethook()
  local result = fn(value)
  if hook then debug.sethook(hook, mask, count) end
  return result
end

local calls = 0
local function measure(action)
  calls = 0
  debug.sethook(function() calls = calls + 1 end, "c")
  action()
  debug.sethook()
  return calls
end

local function collect(tree, found)
  found = found or {}
  if type(tree) ~= "table" then return found end
  if tree.kind ~= nil then found[#found + 1] = tree end
  for _, child in ipairs(tree.children or {}) do collect(child, found) end
  return found
end

local rendered, described
local ui = setmetatable({}, {__index = function(_, kind)
  return function(props, children) return {kind = kind, props = props or {}, children = children or {}} end
end})
local panel = {render = function(tree) rendered = tree end, setNeedsFrameTick = function() end, setWantsSecondTicks = function() end}
local noctalia = {
  json = {
    decode = function() return unhooked(copyOf, model) end,
    encode = function(value) return unhooked(canonical, value) end,
  },
  runAsync = function(command, callback)
    if command:find("describe", 1, true) then described = callback end
    return true
  end,
}
local env = {noctalia = noctalia, panel = panel, ui = ui}
setmetatable(env, {__index = _G})
env.require = function(name)
  return assert(loadfile(pluginDir .. name:gsub("^%./", ""), "t", env))()
end
assert(loadfile(pluginDir .. "panel.luau", "t", env))()
local Retain = env.require("./retain.luau")

local serial = 0
local function answer()
  serial = serial + 1
  return {timedOut = false, exitCode = 0, stdout = tostring(serial), stderr = "",
    stdoutTruncated = false, stderrTruncated = false}
end

env.onOpen({})
described(answer())
env.onFrameTick(16)
for _, node in ipairs(collect(rendered)) do
  if node.kind == "button" and node.props.tooltip == "Show details" then node.props.onClick() end
end

local counts = {}
Retain.clear(env.retainedMemo())
env.onKey("F1", true)
counts.fullRender = measure(function() env.onKey("F1", true) end)

local sliders = {}
for _, node in ipairs(collect(rendered)) do
  if node.kind == "slider" then sliders[#sliders + 1] = node end
end
local dragged = sliders[#sliders]
dragged.props.onChange(dragged.props.min + (dragged.props.max - dragged.props.min) * 0.37)
counts.dragTick = measure(function() env.onFrameTick(16) end)
counts.dragEnd = measure(function() dragged.props.onDragEnd() end)

local function sliderParams()
  local list = {}
  for _, param in ipairs(model.params) do
    if param.ui.control == "slider" then list[#list + 1] = param end
  end
  return list
end
local one = sliderParams()[1]
one.value = one.value == one.range[2] and one.range[1] or one.range[2]
counts.describeChanged = measure(function() described(answer()) end)
counts.describeRender = measure(function() env.onFrameTick(16) end)

for _, param in ipairs(sliderParams()) do
  param.value = param.value == param.range[1] and param.range[2] or param.range[1]
end
described(answer())
counts.switchRender = measure(function() env.onFrameTick(16) end)

local parts = {}
for name, count in pairs(counts) do parts[#parts + 1] = string.format('"%s":%d', name, count) end
io.write("{" .. table.concat(parts, ",") .. "}")
`;

// Measured on 2026-10-17 at 61fba00 (fullRender 8704, dragTick 3211, dragEnd
// 3103, describeChanged 3995, describeRender 3376, switchRender 7916); each
// ceiling is about 1.25x the measurement. In the shell that day a cold render
// with every card expanded took 16 ms median, 24 ms at worst, and a release
// 18 ms (prism-f15cbf). Raise one only with the in-host figure for it beside
// the new number.
const renderCostCeilings = {
  fullRender: 10900,
  dragTick: 4100,
  dragEnd: 3900,
  describeChanged: 5000,
  describeRender: 4300,
  switchRender: 9900,
};

test('panel render cost on real describe output stays under its recorded ceilings', () => {
  const model = describeStore({});
  const script = costHarness.replace('MODEL', () => luaLiteral(model));
  const result = spawnSync('lua', ['-', fileURLToPath(pluginDir), encoderPath], { input: script, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const counts = JSON.parse(result.stdout);
  console.log('panel render cost (Lua calls):', counts);
  for (const [name, ceiling] of Object.entries(renderCostCeilings)) {
    assert.ok(counts[name] <= ceiling, `${name}: ${counts[name]} calls is over its ceiling of ${ceiling}`);
  }
  // Retention reuses every unchanged subtree, but each render still computes
  // the signatures it compares, so a drag's render costs about a third of a
  // full rebuild; one near a full rebuild means retention stopped working.
  assert.ok(counts.dragTick * 2 < counts.fullRender,
    `a drag tick (${counts.dragTick}) should cost under half a full render (${counts.fullRender})`);
});
