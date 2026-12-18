import { renderNiriFragment, shellRemap, shellRemapWanted, sourceColors } from './render.js';
import { noctaliaColorsPath, readNoctaliaPalette, REMEDIES } from './palette.js';

// Load only the colors needed by enabled, non-bypassed consumers.
function paletteSources(params) {
  const enabled = params['glass.enabled'] === true;
  const tint = enabled && params['glass.tintSource'] === 'noctalia'
    && params['glass.bypass.tint'] !== true;
  const ring = enabled && params['glass.ring.colorSource'] === 'noctalia';
  const remap = shellRemapWanted(params);
  const fields = [...new Set([
    ...(tint || remap ? ['surface'] : []),
    ...(ring || (tint && params['glass.tintAccentMix'] > 0) ? ['primary'] : []),
    ...(remap ? ['surface_container', 'outline_variant'] : []),
  ])];
  if (!fields.length) return {};
  const file = noctaliaColorsPath();
  const consumer = tint && remap ? 'tintRemap' : tint ? 'tint' : remap ? 'remap' : 'ring';
  const palette = readNoctaliaPalette(file, fields, consumer);
  if ((tint || remap) && palette === null) {
    throw new Error(`${file}: palette missing — ${REMEDIES[consumer]}`);
  }
  return {
    noctaliaAccent: palette?.primary ?? null,
    noctaliaSurface: palette?.surface,
    ...(remap ? { noctaliaFamily: palette } : {}),
  };
}

// Everything the apply decides before it touches the installed config: the KDL,
// the colors a source resolved, and what the store did not ask for, one line each.
export function composeFragment(resolved) {
  const { params } = resolved;
  const sources = paletteSources(params);
  return {
    kdl: renderNiriFragment(resolved, sources),
    report: sourceColors(params, sources),
    notices: [shellRemap(params, sources)?.off].filter(Boolean),
  };
}
