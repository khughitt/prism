-- The device order: one parameter no device owns. The rack holds it, so the
-- section's counts and its revert cover it, and no row draws it.
local H = dofile((arg[0]:match("(.*/)") or "") .. "panel_host.lua")
local host = H.host
local equal, collect, byKey, labelSet, errorBanner = H.equal, H.collect, H.byKey, H.labelSet, H.errorBanner
local renderModel, panelError, layeredModel = H.renderModel, H.panelError, H.layeredModel
local Presentation, Shell = H.Presentation, H.Shell

local default = { source = {}, transmit = { "backdrop" }, film = {} }
local function chainRack(overrides)
  local m = layeredModel()
  local chain = { key = "glass.chain", value = host.copy(default), default = host.copy(default), layer = "default",
    fallback = host.copy(default), held = {}, neutralize = false, effectiveDrag = "release",
    ui = { control = "chain", group = "Focus", order = 202, label = "Device order" } }
  for key, value in pairs(overrides or {}) do chain[key] = value end
  m.params[#m.params + 1] = chain
  return m, chain
end

;(function()
  local moved = { source = { "backdrop" }, transmit = {}, film = {} }
  local edited, chain = chainRack({ value = moved, layer = "scratch", held = { "scratch" } })
  equal(panelError(edited), nil, "the panel reads a chain")
  equal(Presentation.rack(edited).chain, chain)
  local covered = Presentation.rackParams(Presentation.rack(edited))
  equal(covered[#covered], chain, "the rack's params include its order")
  for _, label in ipairs(collect(host.rendered, "label")) do
    assert(label.props.text ~= "Device order", "the order has no row of its own")
  end

  equal(chain.edited, true)
  local revert
  for _, button in ipairs(collect(host.rendered, "button")) do
    if button.props.tooltip == "Revert section (1)" then revert = button end
  end
  assert(revert, "the edited order counts in the rack's revert")
  revert.props.onClick()
  equal(host.commands[#host.commands], Shell.command({ "prism", "reset", "revert", "--group", "Focus" }))
  equal(chain.edited, false)
  equal(chain.value, default, "and the revert shows the order beneath")

  equal(panelError((chainRack({ value = "noise" }))), "glass.chain has a malformed chain")
  equal(Presentation.rack(layeredModel()).chain, nil, "a rack without a chain still draws")
  local twice = chainRack()
  twice.params[#twice.params + 1] = host.copy(twice.params[#twice.params])
  equal(panelError(twice), "section Focus has two chains")
end)()

-- The rack as describe sends it for a chain: the fixed backdrop, then the colour
-- devices the chain places, each with its chain's family and scope, and the rest
-- unplaced. Each colour device has a mix pair of sliders and a bypass.
local siteFamily = { source = "source", transmit = "transmission", film = "post" }
local function colourRack(chain, overrides)
  local m, param = chainRack(overrides)
  param.value = chain
  local function add(key, label, order, extra)
    local added = { key = key, value = 0.5, default = 0.5, layer = "default", fallback = 0.5, held = {}, neutral = 0,
      effectiveDrag = "release", range = { 0, 1 }, ui = { control = "slider", group = "Focus", order = order, step = 0.01, label = label } }
    for name, field in pairs(extra) do added.ui[name] = field end
    m.params[#m.params + 1] = added
    return added
  end
  local records = {}
  for index, id in ipairs({ "saturation", "noise", "tint" }) do
    local label = id:sub(1, 1):upper() .. id:sub(2)
    add("glass." .. id, label, 300 + 10 * index, { state = "focused", row = label })
    add("glass.inactive." .. id, label, 301 + 10 * index, { state = "unfocused", row = label })
    local bypass = add("glass.bypass." .. id, "Bypass", 302 + 10 * index, { control = "toggle" })
    bypass.value, bypass.default, bypass.fallback, bypass.neutral, bypass.range = false, false, false, false, nil
    records[id] = { device = id, label = label, movable = true, optic = id, stage = id, family = "transmission", scope = "material",
      mix = label, rows = {}, shared = {}, bypass = bypass.key, interactions = {} }
  end
  local backdrop, placed = m.rack.devices[1], {}
  m.rack.devices, m.rack.unplaced, m.rack.chain = {}, {}, chain
  for _, site in ipairs({ "source", "transmit", "film" }) do
    if site == "transmit" then m.rack.devices[#m.rack.devices + 1] = backdrop end
    for index, id in ipairs(chain[site]) do
      local record = records[id]
      record.site, record.index, record.family = site, index - 1, siteFamily[site]
      record.scope = site == "source" and "output" or "material"
      m.rack.devices[#m.rack.devices + 1], placed[id] = record, true
    end
  end
  for _, id in ipairs({ "saturation", "noise", "tint" }) do
    if not placed[id] then m.rack.unplaced[#m.rack.unplaced + 1] = records[id] end
  end
  return m, param
end
local function cardOrder()
  local found = {}
  for _, node in ipairs(host.rendered.children) do
    local id = (node.props.key or ""):match("^(.*):card$")
    if id then found[#found + 1] = id end
  end
  return found
end
local function shown(text) return labelSet(host.rendered)[text] == true end

-- Cards follow describe's order, whatever the chain makes it.
renderModel((colourRack({ source = {}, transmit = { "saturation", "noise", "tint" }, film = {} })))
equal(errorBanner(host.rendered), nil)
equal(cardOrder(), { "backdrop", "saturation", "noise", "tint" })
renderModel((colourRack({ source = { "noise" }, transmit = { "tint", "saturation" }, film = {} })))
equal(cardOrder(), { "noise", "backdrop", "tint", "saturation" })

-- Grain in the source pass is one amount per output: the unfocused cell gives way
-- to saying so, and the keyboard has no slider there to walk to or nudge.
local shared = "One amount per output: this grain is shared by focused and unfocused glass"
;(function()
  local function walk()
    local keys, seen = {}, {}
    while true do
      onKey("j", true)
      local at
      for _, row in ipairs(collect(host.rendered, "row")) do
        if row.props.fill == "primary/0.12" then at = row.props.key end
      end
      if at == nil or seen[at] then return seen, keys end
      seen[at], keys[#keys + 1] = true, at
    end
  end

  renderModel((colourRack({ source = {}, transmit = { "noise" }, film = {} })))
  assert(not shown(shared), "grain in the glass keeps both amounts")
  equal(#byKey(host.rendered, "glass.inactive.noise"), 1)
  equal(walk()["glass.inactive.noise"], true, "and the keyboard reaches the unfocused one")

  renderModel((colourRack({ source = { "noise" }, transmit = {}, film = {} })))
  assert(shown(shared), "the card says the amount is shared")
  equal(#byKey(host.rendered, "glass.inactive.noise"), 0)
  equal(#byKey(host.rendered, "glass.noise"), 1)
  local seen = walk()
  equal(seen["glass.noise"], true)
  equal(seen["glass.inactive.noise"], nil)

  -- The focus was on the unfocused slider when the grain moved to the source.
  renderModel((colourRack({ source = {}, transmit = { "noise" }, film = {} })))
  repeat onKey("j", true) until byKey(host.rendered, "glass.inactive.noise")[1].props.fill == "primary/0.12"
  host.model = colourRack({ source = { "noise" }, transmit = {}, film = {} })
  update() update()
  host.described(host.describeOk())
  local before = #host.commands
  onKey("l", true)
  for _, cmd in ipairs({ table.unpack(host.commands, before + 1) }) do
    assert(not cmd:find("glass.inactive.noise", 1, true), "an amount with no cell cannot be nudged")
  end
end)()

-- A device in no chain is listed under the cards, saying what that means for it.
;(function()
  renderModel((colourRack({ source = {}, transmit = {}, film = {} })))
  equal(errorBanner(host.rendered), nil, "a rack with nothing placed still draws")
  equal(cardOrder(), { "backdrop" })
  local said, lastCard, firstUnplaced = {}, nil, nil
  for index, node in ipairs(host.rendered.children) do
    local key = node.props.key or ""
    local id = key:match("^(.*):unplaced$")
    if key:find(":card$") then lastCard = index end
    if id then
      firstUnplaced = firstUnplaced or index
      equal(node.children[1].props.text, id:sub(1, 1):upper() .. id:sub(2))
      said[#said + 1] = { id, node.children[2].props.text }
    end
  end
  equal(said, {
    { "saturation", "Not in the chain: no effect" },
    { "noise", "Not in the chain: no effect" },
    { "tint", "Not applied to the transmitted colour; still colours ring, aurora and reflection" },
  })
  assert(firstUnplaced > lastCard, "under the cards")

  -- An edit on an unplaced device still counts in the rack's revert.
  local m = colourRack({ source = {}, transmit = { "tint" }, film = {} })
  for _, param in ipairs(m.params) do
    if param.key == "glass.noise" then param.layer, param.held = "scratch", { "scratch" } end
  end
  renderModel(m)
  local counted = false
  for _, button in ipairs(collect(host.rendered, "button")) do
    if button.props.tooltip == "Revert section (1)" then counted = true end
  end
  assert(counted, "an unplaced device's edit is still the section's")
end)()

-- The rack says where its order comes from once a layer above the defaults holds
-- it. Only an edit can be reset here, because only scratch can be unset.
;(function()
  local value = { source = {}, transmit = { "tint", "noise", "saturation" }, film = {} }
  local function orderRow() return byKey(host.rendered, "Focus:order")[1] end
  renderModel((colourRack(value, { layer = "default", held = {} })))
  equal(orderRow(), nil, "the default order goes unsaid")
  for _, layer in ipairs({ "base", "profile", "wallpaper" }) do
    renderModel((colourRack(value, { layer = layer, held = { layer } })))
    assert(shown("Order from " .. layer))
    equal(#collect(orderRow(), "button"), 0, "an order from " .. layer .. " offers no reset")
  end

  local m, chain = colourRack(value, { layer = "scratch", held = { "base", "scratch" } })
  renderModel(m)
  assert(shown("Order edited"))
  collect(orderRow(), "button")[1].props.onClick()
  equal(host.commands[#host.commands], Shell.command({ "prism", "unset", "glass.chain" }))
  equal(chain.value, default, "the order beneath is taken at once")
  equal(orderRow(), nil, "until describe answers, nothing is claimed about where the order comes from")
  host.commandCallback({ exitCode = 0, stdout = "" })
  chain.layer, chain.held = "base", { "base" }
  host.described(host.describeOk())
  assert(shown("Order from base"))
end)()

-- A describe that moves a card redraws it in its new family and place.
;(function()
  renderModel((colourRack({ source = {}, transmit = { "noise", "tint" }, film = {} })))
  equal(byKey(host.rendered, "noise:card")[1].props.fill, Presentation.familyColors.transmission .. "1f")
  host.model = colourRack({ source = {}, transmit = { "tint" }, film = { "noise" } })
  update() update()
  host.described(host.describeOk())
  equal(byKey(host.rendered, "noise:card")[1].props.fill, Presentation.familyColors.post .. "1f")
  equal(cardOrder(), { "backdrop", "tint", "noise" })
end)()
