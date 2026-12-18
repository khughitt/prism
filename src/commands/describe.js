// The describe command: the whole resolved state, as text or one JSON document.
import { loadRack } from '../rack.js';
import { loadDry } from '../dry.js';
import { nodeMap } from '../nodes.js';
import { readEffective } from '../effective.js';
import { activeJson, RESOLUTION_ORDER } from '../layers.js';
import { defsDir, integrationsDir } from '../paths.js';
import { load, snapshot } from './load.js';

const LIVENESS_ORDER = { live: 0, reload: 1, restart: 2 };

function describeText(store, rack) {
  const active = activeJson(store.active);
  const lines = [
    `wallpaper: ${active.wallpaper === null ? 'none' : `${active.wallpaper.id}  ${active.wallpaper.path}${active.wallpaper.pinned ? ' (pinned)' : ''}`}`,
    `profile: ${active.profile ?? 'none'}`,
    `edits: ${Object.keys(store.scratch).length}`,
    `profiles: ${store.profiles.length === 0 ? 'none' : store.profiles.join(', ')}`,
    `layers: ${RESOLUTION_ORDER.join(', ')}`,
    `rack: ${rack.group}: ${rack.devices.map((device) => device.device).join(', ')}`,
    'params:',
    ...Object.keys(store.params).map((key) => `  ${key} = ${JSON.stringify(store.params[key])}  [${store.layerOf[key]}]`),
  ];
  return `${lines.join('\n')}\n`;
}

export async function describe(_inv, { print, json }) {
  const { defs, manifests } = load();
  const store = await snapshot(defs);
  const rack = loadRack(defsDir(), defs, { dry: loadDry(integrationsDir()), nodes: nodeMap(manifests), chain: store.params['glass.chain'] });
  const effective = readEffective(defs);
  if (!json) {
    print(describeText(store, rack));
    return 0;
  }
  const described = [];

  for (const [key, def] of defs) {
    const rawBindings = manifests.flatMap((manifest) => manifest.binds
      .filter((binding) => binding.param === key)
      .map((binding) => ({ ...binding, sink: manifest.sink })));
    const bindings = rawBindings.map(({ sink, liveness }) => ({ sink, liveness }));
    const effectiveLiveness = bindings.reduce((slowest, binding) =>
      slowest === null || LIVENESS_ORDER[binding.liveness] > LIVENESS_ORDER[slowest]
        ? binding.liveness
        : slowest, null);
    const effectiveDrag = rawBindings.length === 0
      ? null
      : rawBindings.some((binding) => binding.liveness !== 'live' || binding.drag === 'release')
        ? 'release'
        : 'live';
    described.push({
      key,
      type: def.type,
      range: def.range,
      values: def.values,
      default: def.default,
      neutral: def.neutral,
      neutralize: def.neutralize,
      held: store.held[key],
      value: store.params[key],
      layer: store.layerOf[key],
      fallback: store.fallback[key],
      ui: def.ui,
      description: def.description,
      bindings,
      effectiveLiveness,
      effectiveDrag,
      ...(effective.has(key) ? { effective: effective.get(key) } : {}),
    });
  }

  print(`${JSON.stringify({ active: activeJson(store.active), profiles: store.profiles, layers: RESOLUTION_ORDER, rack, params: described }, null, 2)}\n`);
  return 0;
}
