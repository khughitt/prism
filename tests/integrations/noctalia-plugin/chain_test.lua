-- The device order: one parameter no device owns. The rack holds it, so the
-- section's counts and its revert cover it, and no row draws it.
local H = dofile((arg[0]:match("(.*/)") or "") .. "panel_host.lua")
local host = H.host
local equal, collect, panelError, layeredModel = H.equal, H.collect, H.panelError, H.layeredModel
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
