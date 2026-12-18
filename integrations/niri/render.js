import { fileURLToPath } from 'node:url';
import { readDry } from '../../src/dry.js';

const MATERIAL = 'terminal-glass';
const INACTIVE_MATERIAL = 'terminal-glass-inactive';

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function rawKdl(value) {
  let hashes = '#';
  while (value.includes(`"${hashes}`)) hashes += '#';
  return `r${hashes}"${value}"${hashes}`;
}

// terminal.apps holds literal app ids; niri matches them as regexes.
function appMatcher(apps) {
  return apps.length === 0
    ? null
    : rawKdl(`^(${apps.map(escapeRegex).join('|')})$`);
}

// familiar hands the glass body to niri's per-window accent: the stored manual
// tint stays the attenuation color and accent-tint moves each window toward its
// session's hue, so a window without a session keeps the manual tint. A bypassed
// tint is no tint at all, and noctalia and manual leave the line out, which is
// niri's own 0, so their output is unchanged.
const familiarTint = (params) => params['glass.tintSource'] === 'familiar'
  && params['glass.bypass.tint'] !== true;

// The key light's colour: the three the owner judged on niri-material's
// key-light sheet. familiar rests on the warm sun, and its response block has
// niri turn each window's light toward its signal accent, so a window without
// a session keeps the warm sun.
const KEY_LIGHTS = {
  white: '#ffffff',
  'warm-sun': '#ffd9a0',
  lantern: '#ff9a3c',
  familiar: '#ffd9a0',
};

const familiarKeyLight = (params) => params['glass.keyLight.color'] === 'familiar';

// The switch is intensity 0, niri's own dark key light. The colour and the
// direction are still written: niri's attention light reads both, and it has
// its own switch.
const keyLightIntensity = (params) => (params['glass.keyLight.enabled']
  ? params['glass.keyLight.intensity'] : 0);

// niri-material refuses a positive attention-rate below 0.01 (a swing no
// deadline can carry), and with it the whole config. The slider's step never
// lands there; a hand-written value does, and is written as the slowest
// swing niri accepts.
const attentionRate = (rate) => (rate > 0 && rate < 0.01 ? 0.01 : rate);

// The one filament is shared by the focus light and signal accents, so the
// ring's color has one driver at a time. familiar tints it live through its
// per-window signal (accent stays on only then); noctalia hands over the
// colorscheme accent the apply read (resolved by sourceColors); manual pins the palette's own color.
// The tint source, independently of the ring source, decides accent-tint, and
// the key light's choice, independently of both, decides key-light-accent.
// The band's own geometry is prism's now: ring-gap places it under the face
// and ring-width sizes it. niri rejects a width of zero, so the def's lower
// bound is strictly positive and no slider position can reach the error.
function responseBlock(params, sources, prefix) {
  const source = params['glass.ring.colorSource'];
  const color = sourceColors(params, sources)['glass.ring.color']?.value ?? params['glass.ring.color'];
  return [
    '    response "default" {',
    `        accent ${JSON.stringify(source === 'familiar' ? 'ring' : 'none')}`,
    ...(familiarTint(params) ? [`        accent-tint ${params[`${prefix}accentTint`]}`] : []),
    ...(familiarKeyLight(params) ? ['        key-light-accent 1'] : []),
    `        focus ${JSON.stringify(params['glass.ring.focus'] ? 'ring-light' : 'none')}`,
    `        attention ${JSON.stringify(params['glass.ring.edgeTint'] ? 'rim-orbit' : 'none')}`,
    `        attention-intensity ${params['glass.attention.intensity']}`,
    `        attention-softness ${params['glass.attention.softness']}`,
    `        attention-width ${params['glass.attention.width']}`,
    `        attention-travel ${params['glass.attention.travel']}`,
    `        attention-rate ${attentionRate(params['glass.attention.rate'])}`,
    `        ring-color ${JSON.stringify(color)}`,
    `        ring-beam-speed ${params['glass.ring.beamSpeed']}`,
    `        ring-beam-noise ${params['glass.ring.beamNoise']}`,
    `        ring-beam-noise-hz ${params['glass.ring.beamNoiseHz']}`,
    `        ring-beam-decay ${params['glass.ring.decay']}`,
    `        ring-gap ${params['glass.ring.gap']}`,
    `        ring-width ${params['glass.ring.width']}`,
    `        ring-glow ${params['glass.ring.glow']}`,
    `        ring-rest ${params['glass.ring.rest']}`,
    `        ring-accent ${params['glass.ring.accent']}`,
    '    }',
  ];
}

// The line each chained slot writes. A bypassed slot keeps its place with its
// dry value; `tint` names the transmitted colour's step, whose colour and
// distance stay on the glass because the key light reads them too.
const SLOTS = {
  saturation: (glass) => `saturation ${glass.saturation}`,
  noise: (glass, params) => `noise ${glass.noise} type=${JSON.stringify(params['glass.noiseType'])}`
    + ` scale=${params['glass.noiseScale']} slot=0`,
  tint: () => 'tint',
};

// niri runs the source chain once per output, for focused and unfocused glass
// alike, so both materials write the focused glass's amounts there.
function chainBlocks(chain, glass, sourceGlass, params) {
  const block = (site, from) => (chain[site].length === 0 ? [`        ${site} {}`] : [
    `        ${site} {`,
    ...chain[site].map((id) => `            ${SLOTS[id](from, params)}`),
    '        }',
  ]);
  return [...block('source', sourceGlass), ...block('transmit', glass), ...block('film', glass)];
}

function definition(name, params, glass, sourceGlass, sources, prefix) {
  const bevel = params['glass.paneLip'] + Math.max(
    Math.abs(params['glass.paneShiftX']),
    Math.abs(params['glass.paneShiftY']),
  );
  return [
    `material ${JSON.stringify(name)} {`,
    '    glass {',
    `        ior ${glass.ior}`,
    `        light-ior ${params['glass.lightIor']}`,
    `        thickness ${glass.thickness}`,
    `        attenuation-color ${JSON.stringify(glass.attenuationColor)}`,
    `        attenuation-distance ${glass.attenuationDistance}`,
    `        chromatic-aberration ${glass.chromaticAberration}`,
    `        distortion ${glass.distortion} scale=${glass.distortionScale}`,
    `        anisotropic-blur ${glass.anisotropicBlur}`,
    `        roughness ${glass.roughness}`,
    `        reflection ${glass.reflection}`,
    `        edge-highlight ${glass.edgeHighlight}`,
    `        iridescence ${glass.iridescence}`,
    `        aurora ${glass.aurora} {`,
    `            drift-hz ${glass.auroraDriftHz}`,
    `            color ${JSON.stringify(glass.auroraColorA)}`,
    `            color ${JSON.stringify(glass.auroraColorB)}`,
    '        }',
    ...chainBlocks(params['glass.chain'], glass, sourceGlass, params),
    `        backdrop-blur ${glass.backdropBlur}`,
    `        jelly-flex ${params['glass.jellyFlex']}`,
    `        jelly-ripple ${params['glass.jellyRipple']}`,
    `        bevel ${bevel}`,
    `        bevel-profile ${glass.bevelProfile}`,
    `        offset-x ${params['glass.paneShiftX']}`,
    `        offset-y ${params['glass.paneShiftY']}`,
    `        key-light-color ${JSON.stringify(KEY_LIGHTS[params['glass.keyLight.color']])}`,
    `        key-light-intensity ${keyLightIntensity(params)}`,
    `        key-light-azimuth ${params['glass.keyLight.azimuth']}`,
    '    }',
    ...responseBlock(params, sources, prefix),
    '}',
  ].join('\n');
}

// Every optic split by focus state: the Focus matrix, and the Glass group's Edge
// profile, which shapes the bevel without resizing it. The slab frame, the pane
// motion, and the grain type stay in `params`: they are shared, because a
// material swap is a hard cut and a divergent frame would make focus resize the glass.
const OPTICS = [
  'backdropBlur', 'roughness', 'attenuationColor', 'attenuationDistance',
  'ior', 'thickness', 'chromaticAberration', 'distortion', 'distortionScale',
  'anisotropicBlur', 'noise', 'saturation',
  'iridescence', 'aurora', 'auroraDriftHz', 'auroraColorA', 'auroraColorB',
  'reflection', 'edgeHighlight', 'bevelProfile',
];

// What "off" means for each rack device lives in dry.yaml beside this file;
// the rack loader reads the same file to derive which device requires which.
export function loadDry() {
  return readDry(fileURLToPath(new URL('./dry.yaml', import.meta.url)), 'dry.yaml');
}

export const DRY = loadDry();

const paletteTint = (surface, accent, mix) => mix === 0
  ? surface.toLowerCase()
  : '#' + [1, 3, 5].map((offset) => Math.round(
    parseInt(surface.slice(offset, offset + 2), 16) * (1 - mix)
    + parseInt(accent.slice(offset, offset + 2), 16) * mix,
  ).toString(16).padStart(2, '0')).join('');

const NOCTALIA = 'the Noctalia palette';
const FAMILIAR_TINT = "the resting tint; each agent session's hue tints it on its window";

// The colors a source resolves, keyed as the store names them. The render
// emits these and the apply reports them, so the KDL and the report cannot
// disagree. A key is present only when a source, not the store, decided it.
export function sourceColors(params, sources) {
  const colors = {};
  if (params['glass.enabled'] !== true) return colors;
  if (params['glass.tintSource'] === 'noctalia' && params['glass.bypass.tint'] !== true) {
    if (!sources.noctaliaSurface) throw new Error('noctalia tint rendered without a validated surface');
    const tint = { value: paletteTint(sources.noctaliaSurface, sources.noctaliaAccent,
      params['glass.tintAccentMix']), from: NOCTALIA };
    colors['glass.attenuationColor'] = tint;
    colors['glass.inactive.attenuationColor'] = tint;
  } else if (familiarTint(params)) {
    for (const key of ['glass.attenuationColor', 'glass.inactive.attenuationColor']) {
      colors[key] = { value: params[key], from: FAMILIAR_TINT };
    }
  }
  const ring = params['glass.ring.colorSource'];
  if (ring === 'noctalia') {
    colors['glass.ring.color'] = typeof sources.noctaliaAccent === 'string'
      ? { value: sources.noctaliaAccent, from: NOCTALIA }
      : { value: params['glass.ring.color'], from: 'the stored Color; no Noctalia palette was found' };
  } else if (ring === 'familiar') {
    colors['glass.ring.color'] = { value: params['glass.ring.color'],
      from: "the resting color; each agent session's hue replaces it on its window" };
  }
  return colors;
}

// A bypass is shared by both focus states, so the override lands in whichever
// material this is building. The resolved values on the bus are untouched.
const glassFor = (params, prefix, sources) => {
  const glass = Object.fromEntries(OPTICS.map((optic) => [optic, params[`${prefix}${optic}`]]));
  const tint = sourceColors(params, sources)[`${prefix}attenuationColor`];
  if (tint) glass.attenuationColor = tint.value;
  for (const [key, dry] of Object.entries(DRY)) {
    if (params[key] === true) Object.assign(glass, dry);
  }
  return glass;
};

const activeGlass = (params, sources) => glassFor(params, 'glass.', sources);
const inactiveGlass = (params, sources) => glassFor(params, 'glass.inactive.', sources);

// The shell remap: niri-material's surface-remap layer rule recolors the
// Noctalia bar and panels, and their pop-ups, from Noctalia's surface family
// to the active glass's face color and the output's held project hue
// (niri-material docs/materials/shell-remap.md). It rides on the glass: with the
// glass off there is no material to name, so the rule and its need for the
// palette go with it. niri supports only a dark source scheme and rejects a
// lighter one at load, so light mode omits the rule rather than failing the
// whole apply.
const SHELL_NAMESPACES = rawKdl('^noctalia-(bar-[^"]+|attached-panel|panel)$');
const MAX_SOURCE_SURFACE_L = 0.4;
export const LIGHT_MODE = 'shell remap off: Noctalia is in light mode';

export const shellRemapWanted = (params) => params['glass.enabled'] === true
  && params['shell.remap'] === true;

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

// Oklab lightness of a #rrggbb color, as niri computes it for the same check.
export function oklabL(hex) {
  const [r, g, b] = [1, 3, 5].map((offset) => srgbToLinear(parseInt(hex.slice(offset, offset + 2), 16) / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
}

// null when the rule is not wanted, `{ off }` with the reason when the scheme
// rules it out, otherwise every field of the one complete node.
export function shellRemap(params, sources) {
  if (!shellRemapWanted(params)) return null;
  const family = sources.noctaliaFamily;
  if (!family) throw new Error('shell remap rendered without a validated Noctalia family');
  if (oklabL(family.surface) > MAX_SOURCE_SURFACE_L) return { off: LIGHT_MODE };
  return {
    surface: family.surface.toLowerCase(),
    container: family.surface_container.toLowerCase(),
    outline: family.outline_variant.toLowerCase(),
    material: MATERIAL,
    hueChroma: params['shell.hueChroma'],
  };
}

function remapRule(remap) {
  return [
    'layer-rule {',
    `    match namespace=${SHELL_NAMESPACES}`,
    '    surface-remap {',
    `        surface ${JSON.stringify(remap.surface)}`,
    `        container ${JSON.stringify(remap.container)}`,
    `        outline ${JSON.stringify(remap.outline)}`,
    `        material ${JSON.stringify(remap.material)}`,
    `        hue-chroma ${remap.hueChroma}`,
    '    }',
    '}',
  ].join('\n');
}

// The inert background effect pins the superseded blur/noise pass off for the
// windows this file owns. It needs no xray override: an inert effect never
// reaches niri's automatic xray path.
function assignmentRule(matcher, material, active) {
  return [
    'window-rule {',
    `    match app-id=${matcher}${active === undefined ? '' : ` is-active=${active}`}`,
    ...(material === null ? [] : [`    material ${JSON.stringify(material)}`]),
    '    background-effect {',
    '        blur false',
    '        noise 0',
    '        saturation 1',
    '    }',
    '}',
  ].join('\n');
}

// niri merges this block into the host's own layout, so it carries only what
// prism owns. The material's ring of light lights every focused glass window,
// and niri-material's guidance is to switch the static gradient ring off or
// both draw; a later host focus-ring block that sets width or gradient leaves
// the off flag in force.
function layoutBlock(params) {
  return [
    'layout {',
    `    gaps ${params['compositor.gaps']}`,
    ...(params['glass.enabled'] ? ['    focus-ring { off; }'] : []),
    '}',
  ].join('\n');
}

export function renderNiriFragment(resolved, sources = {}) {
  const params = resolved.params;
  const matcher = appMatcher(params['terminal.apps']);
  const glass = params['glass.enabled'];
  const split = glass && params['glass.focusSplit'];
  const remap = shellRemap(params, sources);
  const focused = activeGlass(params, sources);
  return [
    '// generated by prism — do not edit',
    layoutBlock(params),
    // Glass off leaves no material node behind: the node is niri-material's
    // own, and a niri without it rejects the whole config over one it does not
    // know. Everything that remains is upstream vocabulary.
    ...(glass ? [definition(MATERIAL, params, focused, focused, sources, 'glass.')] : []),
    ...(split ? [definition(INACTIVE_MATERIAL, params, inactiveGlass(params, sources), focused, sources, 'glass.inactive.')] : []),
    ...(matcher === null ? []
      : split ? [
        assignmentRule(matcher, MATERIAL, true),
        assignmentRule(matcher, INACTIVE_MATERIAL, false),
      ]
      : [assignmentRule(matcher, glass ? MATERIAL : null)]),
    ...(remap === null || remap.off ? [] : [remapRule(remap)]),
    '',
  ].join('\n');
}
