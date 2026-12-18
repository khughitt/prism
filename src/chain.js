// The order of the glass colour devices: one value naming, for each orderable
// site, the devices that sit there in light order. A device left out of every
// site has no effect. Messages carry no key; the caller names the definition.

// `devices` are the rack's entries (defs/rack/devices.yaml) and `schema` the
// validated pipeline: an orderable site may hold a chain, and a device that
// names an `optic` may sit in one, wherever that optic's placements say.
export function chainGrammar(devices, schema) {
  const fail = (msg) => { throw new Error(`invalid rack: ${msg}`); };
  const slots = new Map();
  const placed = new Map();
  for (const { device, optic } of devices) {
    if (optic === undefined) continue;
    const stage = schema.stageById.get(optic);
    if (stage?.placements === undefined) fail(`device ${device}: unknown optic ${optic}`);
    if (slots.has(device)) fail(`device ${device}: duplicate id`);
    const count = (placed.get(optic) ?? 0) + 1;
    if (count > stage.instances) fail(`device ${device}: one glass holds at most ${stage.instances} ${optic}`);
    placed.set(optic, count);
    slots.set(device, { optic, placements: stage.placements });
  }
  return { sites: schema.sites.filter((site) => site.orderable).map((site) => site.id), slots };
}

export function validateChain({ sites, slots }, value) {
  const fail = (msg) => { throw new Error(msg); };
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(`must be an object with ${sites.join(', ')}`);
  }
  for (const site of Object.keys(value)) {
    if (!sites.includes(site)) fail(`${site}: not a chain; the chains are ${sites.join(', ')}`);
  }
  const placed = new Map();
  for (const site of sites) {
    if (!Object.hasOwn(value, site)) fail(`${site}: missing`);
    if (!Array.isArray(value[site])) fail(`${site}: must be a list`);
    for (const id of value[site]) {
      const slot = slots.get(id);
      if (slot === undefined) fail(`${site}: unknown device ${id}`);
      if (placed.has(id)) fail(`${site}: ${id} is already in ${placed.get(id)}`);
      if (!slot.placements.includes(site)) fail(`${site}: ${id} may not sit here; it may sit in ${slot.placements.join(', ')}`);
      placed.set(id, site);
    }
  }
}
