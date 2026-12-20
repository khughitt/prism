// niri names what it rejected in the shell remap, never prism's way out. Each
// reason follows `surface-remap: material "<name>" `.
const SWITCH_OFF = "turn the shell remap off with 'prism set shell.remap false'";
const DARKEN = 'darken the glass (a darker attenuation color, more thickness or less attenuation distance), '
  + 'set aurora and iridescence to 0';

const REMEDIES = [
  ['leaves tint out of transmit', 'put tint back in the transmit chain'],
  ['has saturation after tint', 'move saturation ahead of tint'],
  ['has noise after tint', 'move the noise layer ahead of tint or set it to 0'],
  ['transmits ', DARKEN],
  ['sets aurora', DARKEN],
  ['sets iridescence', DARKEN],
];

// null when the rejection is not the shell remap's. niri wraps its diagnostics
// at the terminal width behind a `│` gutter, so the lines are joined before the
// reason is read. A reason prism does not know gets the one remedy that always
// holds.
export function remapRemedy(stderr) {
  const said = stderr.replace(/\s*\n\s*(?:[│|]\s*)?/g, ' ');
  if (!said.includes('surface-remap:')) return null;
  const reason = /surface-remap: material "[^"]*" (.*)/.exec(said)?.[1] ?? '';
  const known = REMEDIES.find(([phrase]) => reason.startsWith(phrase));
  return known ? `${known[1]}, or ${SWITCH_OFF}` : SWITCH_OFF;
}
