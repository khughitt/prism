-- The rack: describe's device list resolved into cards, and the cards the panel
-- draws, dims, expands and writes through.
local H = dofile((arg[0]:match("(.*/)") or "") .. "panel_host.lua")
local host = H.host
local equal, collect, byKey, buttonsByGlyph = H.equal, H.collect, H.byKey, H.buttonsByGlyph
local slider, resolutionOrder, Presentation, Shell = H.slider, H.resolutionOrder, H.Presentation, H.Shell

-- The rack resolves describe's device list against the group's rows and keys.
-- Every visible parameter in the group other than the header must belong to a
-- device, so a definition added without one fails here instead of vanishing.
local rackParams = {
  { key = "r.split", value = true, ui = { control = "toggle", group = "Rack", order = 1, header = true } },
  { key = "r.blur", value = 0.2, ui = { control = "slider", group = "Rack", order = 2, state = "focused", row = "Blur" } },
  { key = "r.inactive.blur", value = 0.5, ui = { control = "slider", group = "Rack", order = 3, state = "unfocused", row = "Blur" } },
  { key = "r.depth", value = 1, ui = { control = "slider", group = "Rack", order = 4, state = "focused", row = "Depth" } },
  { key = "r.inactive.depth", value = 1, ui = { control = "slider", group = "Rack", order = 5, state = "unfocused", row = "Depth" } },
  { key = "r.kind", value = "a", ui = { control = "select", group = "Rack", order = 6 } },
  { key = "r.bypass.one", value = false, ui = { control = "toggle", group = "Rack", order = 7 } },
  { key = "r.bypass.two", value = false, ui = { control = "toggle", group = "Rack", order = 8 } },
  { key = "g.one", value = 1, ui = { control = "slider", group = "Glass", order = 9 } },
  { key = "hidden", value = 1, ui = { control = "none", group = "Rack" } },
}
local rackModel = { params = rackParams, rack = { group = "Rack", devices = {
  { device = "one", label = "One", family = "transmission", mix = "Blur", rows = {}, shared = { "r.kind" }, bypass = "r.bypass.one", interactions = {} },
  { device = "two", label = "Two", family = "post", mix = "Depth", rows = {}, shared = {}, bypass = "r.bypass.two", requires = "one",
    interactions = { { kind = "attenuates", device = "one", why = "blur scales depth" }, { kind = "requires", device = "one", why = "dry" } } },
} } }
local rack = Presentation.rack(rackModel)
equal(rack.group, "Rack")
equal(rack.header, rackParams[1])
equal(#rack.cards, 2)
equal(rack.cards[1].device, "one")
equal(rack.cards[1].label, "One")
equal(rack.cards[1].family, "transmission")
equal(rack.cards[1].mix, { row = "Blur", focused = rackParams[2], unfocused = rackParams[3] })
equal(rack.cards[1].rows, {})
equal(rack.cards[1].shared, { rackParams[6] })
equal(rack.cards[1].bypass, rackParams[7])
equal(rack.cards[1].requires, nil)
equal(rack.cards[1].bypassed, false)
equal(rack.cards[1].silenced, false)
equal(rack.cards[2].mix.row, "Depth")
equal(rack.cards[2].requires, rack.cards[1])
equal(Presentation.cardParams(rack.cards[1]), { rackParams[7], rackParams[2], rackParams[3], rackParams[6] })
equal(Presentation.rackParams(rack), {
  rackParams[1], rackParams[7], rackParams[2], rackParams[3], rackParams[6], rackParams[8], rackParams[4], rackParams[5],
})
equal(Presentation.familyColors.transmission, "#4fd1c5")
equal(Presentation.familyColors.post, "#f6ad55")
equal(Presentation.familyColors.source, "#5b9cf6")
equal(Presentation.familyColors.geometry, "#c78bfa")
equal(Presentation.familyColors.light, "#f6e05e")
;(function()
  -- A card's light follows its bypass value between describes: rackState
  -- recomputes it from the param tables the structure holds.
  rackParams[7].value = true -- r.bypass.one
  Presentation.rackState(rack)
  equal(rack.cards[1].bypassed, true)
  equal(rack.cards[2].silenced, true, "a card whose required device is bypassed is silenced")
  equal(#rack.cards[2].attenuatedBy, 1)
  equal(rack.cards[2].attenuatedBy[1].card == rack.cards[1], true)
  rackParams[7].value = false
  Presentation.rackState(rack)
  equal(rack.cards[1].bypassed, false)
  equal(rack.cards[2].silenced, false)
  equal(#rack.cards[2].attenuatedBy, 0)

  -- Slider metadata is worked out once per describe entry. A fresh entry with
  -- other metadata is a fresh derivation, never the earlier one's.
  equal(Presentation.formatValue(0.5, slider({ 0, 1 }, 0.01, { display = "percent" })), "50%")
  equal(Presentation.formatValue(0.5, slider({ 0, 1 }, 0.01)), "0.5")
  equal(Presentation.sliderTo(slider({ 0.1, 10 }, 0.01, { scale = "logarithmic" })), 1)
  equal(Presentation.sliderTo(slider({ 0.1, 10 }, 0.01)), 10)
end)()
do
  local seen = {}
  for family, color in pairs(Presentation.familyColors) do
    assert(seen[color] == nil, "family colors are distinct: " .. family .. " repeats " .. color)
    seen[color] = family
  end
end

-- A bypassed upstream silences its dependents; the dependent's own key stands.
rackParams[7].value = true
local bypassed = Presentation.rack(rackModel)
equal(bypassed.cards[1].bypassed, true)
equal(bypassed.cards[1].silenced, false)
equal(bypassed.cards[2].bypassed, false)
equal(bypassed.cards[2].silenced, true)
equal(#bypassed.cards[2].attenuatedBy, 1, "a bypassed source lights its attenuates entry on the target")
equal(bypassed.cards[2].attenuatedBy[1].card.device, "one")
equal(bypassed.cards[2].attenuatedBy[1].why, "blur scales depth")
equal(#rack.cards[2].attenuatedBy, 0, "no hint while the source is active")
rackParams[7].value = false

-- The rack's group is served by the rack, not by sections.
equal(#Presentation.sections(rackParams, "Rack"), 1)
equal(Presentation.sections(rackParams, "Rack")[1].name, "Glass")
equal(#Presentation.sections(rackParams), 2)

local function rackFails(edit, pattern)
  local params, devices = {}, {}
  for i, p in ipairs(rackParams) do params[i] = { key = p.key, value = p.value, ui = p.ui } end
  for i, d in ipairs(rackModel.rack.devices) do
    devices[i] = { device = d.device, label = d.label, family = d.family, mix = d.mix, rows = {}, shared = {}, bypass = d.bypass, requires = d.requires, interactions = d.interactions }
    for j, s in ipairs(d.shared) do devices[i].shared[j] = s end
  end
  local built = { params = params, rack = { group = "Rack", devices = devices } }
  edit(built)
  local ok, err = pcall(Presentation.rack, built)
  assert(not ok, "expected a rack error matching " .. pattern)
  assert(tostring(err):find(pattern, 1, true), "expected " .. pattern .. ", got " .. tostring(err))
end
rackFails(function(m) m.rack = nil end, "prism describe returned no rack")
rackFails(function(m) m.rack.devices[1].mix = "Gap" end, "device one names no matrix row Gap")
rackFails(function(m) m.rack.devices[1].shared = { "r.nope" } end, "device one names no parameter r.nope")
rackFails(function(m) m.rack.devices[2].mix = "Blur" end, "row Blur belongs to two devices")
rackFails(function(m) m.rack.devices[2].shared = { "r.kind" } end, "parameter r.kind belongs to two devices")
rackFails(function(m) m.rack.devices[2] = nil end, "row Depth belongs to no device")
rackFails(function(m) m.rack.devices[1].shared = {} end, "parameter r.kind belongs to no device")
rackFails(function(m) m.rack.devices[2].requires = "three" end, "device two requires unknown device three")
rackFails(function(m) m.rack.devices[1].family = "glow" end, "device one has unknown family glow")

-- An older describe without interactions still renders: the list reads as empty.
do
  local devices = {}
  for i, d in ipairs(rackModel.rack.devices) do
    devices[i] = { device = d.device, label = d.label, family = d.family, mix = d.mix, rows = {}, shared = {}, bypass = d.bypass, requires = d.requires }
    for j, sh in ipairs(d.shared) do devices[i].shared[j] = sh end
  end
  local older = Presentation.rack({ params = rackParams, rack = { group = "Rack", devices = devices } })
  equal(#older.cards[1].attenuatedBy, 0, "a device without interactions renders")
end
-- sections() rejects these two shapes; the rack path must not let them through.
rackFails(function(m)
  m.params[#m.params + 1] = { key = "r.blur2", value = 0, ui = { control = "slider", group = "Rack", order = 12, state = "focused", row = "Blur" } }
end, "row Blur has two focused parameters")
rackFails(function(m)
  m.params[#m.params + 1] = { key = "r.split2", value = true, ui = { control = "toggle", group = "Rack", order = 13, header = true } }
end, "section Rack has two header toggles")

-- The panel's own model: three devices, one bypassed, over a nudged base.
host.model = { active = {}, profiles = {}, layers = resolutionOrder, params = {
  {
    key = "glass.enabled", value = true, default = true, layer = "default", fallback = true,
    effectiveDrag = "release",
    ui = { control = "toggle", group = "Title", order = 0, label = "Glass" },
  },
  {
    key = "compositor.gaps", value = 24, default = 24, layer = "default", fallback = 24,
    effectiveDrag = "release", range = { 0, 128 },
    ui = { control = "slider", group = "Glass", order = 10, step = 1, label = "Gaps" },
  },
  {
    key = "glass.focusSplit", value = true, default = true, layer = "default", fallback = true,
    effectiveDrag = "release",
    ui = { control = "toggle", group = "Focus", order = 200, label = "Focus-state glass", header = true },
  },
  {
    key = "glass.roughness", value = 0.2, default = 0.08, layer = "base", fallback = 0.1,
    description = "Backdrop test description",
    effectiveDrag = "release", range = { 0, 1 },
    ui = { control = "slider", group = "Focus", order = 220, step = 0.01, label = "Blur", display = "percent", state = "focused", row = "Blur" },
  },
  {
    key = "glass.inactive.roughness", value = 0.5, default = 0.5, layer = "default", fallback = 0.5,
    effectiveDrag = "release", range = { 0, 1 },
    ui = { control = "slider", group = "Focus", order = 221, step = 0.01, label = "Unfocused blur", display = "percent", state = "unfocused", row = "Blur" },
  },
  {
    key = "glass.saturation", value = 1, default = 1, layer = "default", fallback = 1,
    effectiveDrag = "release", range = { 0, 3 },
    ui = { control = "slider", group = "Focus", order = 280, step = 0.05, label = "Saturation", state = "focused", row = "Saturation" },
  },
  {
    key = "glass.inactive.saturation", value = 0.85, default = 0.85, layer = "default", fallback = 0.85,
    effectiveDrag = "release", range = { 0, 3 },
    ui = { control = "slider", group = "Focus", order = 281, step = 0.05, label = "Unfocused saturation", state = "unfocused", row = "Saturation" },
  },
  {
    key = "glass.noise", value = 0, default = 0, layer = "default", fallback = 0,
    effectiveDrag = "release", range = { 0, 1 },
    ui = { control = "slider", group = "Focus", order = 320, step = 0.01, label = "Noise", display = "percent", state = "focused", row = "Noise" },
  },
  {
    key = "glass.inactive.noise", value = 0.02, default = 0.02, layer = "default", fallback = 0.02,
    effectiveDrag = "release", range = { 0, 1 },
    ui = { control = "slider", group = "Focus", order = 321, step = 0.01, label = "Unfocused noise", display = "percent", state = "unfocused", row = "Noise" },
  },
  {
    key = "glass.noiseType", value = "fine", default = "fine", layer = "default", fallback = "fine",
    effectiveDrag = "release", values = { "white", "fine" },
    ui = { control = "select", group = "Focus", order = 275, label = "Noise type" },
  },
  {
    key = "glass.bypass.backdrop", value = false, default = false, layer = "default", fallback = false,
    effectiveDrag = "release",
    ui = { control = "toggle", group = "Focus", order = 400, label = "Bypass backdrop" },
  },
  {
    key = "glass.bypass.saturation", value = true, default = false, layer = "base", fallback = false,
    effectiveDrag = "release",
    ui = { control = "toggle", group = "Focus", order = 460, label = "Bypass saturation" },
  },
  {
    key = "glass.bypass.noise", value = false, default = false, layer = "default", fallback = false,
    effectiveDrag = "release",
    ui = { control = "toggle", group = "Focus", order = 470, label = "Bypass noise" },
  },
  {
    key = "extra.dim", value = 0, default = 0, layer = "default", fallback = 0,
    effectiveDrag = "release", range = { 0, 1 },
    ui = { control = "slider", group = "Extra", order = 210, step = 0.01, label = "Dim", display = "percent", state = "focused", row = "Dim" },
  },
  {
    key = "extra.inactive.dim", value = 0, default = 0, layer = "default", fallback = 0,
    effectiveDrag = "release", range = { 0, 1 },
    ui = { control = "slider", group = "Extra", order = 211, step = 0.01, label = "Unfocused dim", display = "percent", state = "unfocused", row = "Dim" },
  },
}, rack = { group = "Focus", devices = {
  { device = "backdrop", label = "Backdrop", family = "source", mix = "Blur", rows = {}, shared = {}, bypass = "glass.bypass.backdrop",
    interactions = { { kind = "attenuates", device = "saturation", why = "the prefilter level scales with ior" } } },
  { device = "saturation", label = "Saturation", family = "transmission", mix = "Saturation", rows = {}, shared = {}, bypass = "glass.bypass.saturation", requires = "backdrop", interactions = {} },
  { device = "noise", label = "Noise", family = "transmission", mix = "Noise", rows = {}, shared = { "glass.noiseType" }, bypass = "glass.bypass.noise", interactions = {} },
} } }

for _, param in ipairs(host.model.params) do
  param.held = param.layer == "default" and {} or { param.layer }
  if param.key == "glass.focusSplit" then param.neutralize = false
  elseif param.ui.control == "select" then param.neutral = param.values[1]
  elseif param.ui.control == "toggle" then param.neutral = false
  else param.neutral = 0 end
end
-- Blur is edited over base; gaps is the wallpaper's nudge.
host.model.params[4].layer, host.model.params[4].held = "scratch", { "base", "scratch" }
host.model.params[2].layer, host.model.params[2].held = "wallpaper", { "wallpaper" }

-- The panel must give its scroll root the host-owned viewport height both
-- before and after the asynchronous model arrives.
H.load("panel.luau")

onOpen({})
equal(host.rendered.kind, "scroll")
equal(host.rendered.props.flexGrow, 1, "loading scroll must fill the panel viewport")
host.described(host.describeOk())
equal(host.rendered.props.flexGrow, 1, "populated scroll must fill the panel viewport")

-- The populated tree carries both sections, the Focus header toggle, the
-- matrix column labels, and one slider per matrix cell.
local labels = {}
for _, kind in ipairs({"label", "button"}) do
  for _, label in ipairs(collect(host.rendered, kind)) do labels[label.props.text or ""] = true end
end
assert(labels["Glass"] and labels["Focus"], "section headers missing")

-- Each section announces itself in its own theme role, so a group is findable
-- without reading: header label and separator share the section's color, and
-- adjacent sections never match.
local headerColors = {}
for _, label in ipairs(collect(host.rendered, "label")) do
  if label.props.fontWeight == "bold" and label.props.fontSize == 15 then
    headerColors[label.props.text] = label.props.color
  end
end
assert(headerColors["Glass"] and headerColors["Focus"] and headerColors["Extra"],
  "every section header is colored")
assert(headerColors["Glass"] ~= headerColors["Focus"]
  and headerColors["Focus"] ~= headerColors["Extra"]
  and headerColors["Glass"] ~= headerColors["Extra"], "no two sections share a color")
local separatorColors = {}
for _, separator in ipairs(collect(host.rendered, "separator")) do
  if separator.props.color ~= nil then separatorColors[#separatorColors + 1] = separator.props.color end
end
equal(separatorColors, { headerColors["Glass"], headerColors["Focus"], headerColors["Extra"] },
  "each section separator carries its section's color")
equal(Presentation.sectionColor(1), Presentation.sectionColor(4), "the section palette cycles")
assert(Presentation.sectionColor(1) ~= Presentation.sectionColor(2), "adjacent sections differ")

assert(labels["Focused"] and labels["Unfocused"], "matrix column labels missing")
assert(labels["Backdrop"] and labels["Gaps"], "row labels missing")
assert(labels["Saturation"], "second matrix row label missing")
assert(labels["Noise type"] == nil, "details stay hidden until a card is expanded")
-- Once the Noise card expands there are two selects. Find its parameter select
-- by options rather than by position.
local function paramSelect(tree)
  for _, node in ipairs(collect(tree, "select")) do
    if (node.props.options or {})[1] ~= "Default" then return node end
  end
  return nil
end
equal(#collect(host.rendered, "select"), 1, "only the profile selector while every card is collapsed")
local sliderKeys = {}
for _, slider in ipairs(collect(host.rendered, "slider")) do sliderKeys[slider.props.key] = true end
assert(sliderKeys["glass.roughness:slider"] and sliderKeys["glass.inactive.roughness:slider"], "matrix sliders missing")
assert(sliderKeys["glass.saturation:slider"] and sliderKeys["glass.inactive.saturation:slider"], "saturation matrix sliders missing")
equal(#collect(host.rendered, "toggle"), 2, "title and Focus header toggles")

-- The row reset is revert: present on every row, opacity and tooltip carry
-- the edited state, and it optimistically shows the fallback value.
local resetCandidates = {}
for _, button in ipairs(collect(host.rendered, "button")) do
  if button.props.tooltip == "Revert edit" or button.props.tooltip == "Not edited" then
    resetCandidates[#resetCandidates + 1] = button
  end
end
equal(#resetCandidates, 9, "a reset renders for every visible cell: gaps, three mix pairs, and the extra pair")
local editedResets = {}
for _, button in ipairs(resetCandidates) do
  if button.props.tooltip == "Revert edit" and button.props.opacity == 1.0 then editedResets[#editedResets + 1] = button end
end
equal(#editedResets, 1, "only the edited roughness offers a full-strength reset")
for _, button in ipairs(resetCandidates) do
  if button ~= editedResets[1] then assert(button.props.opacity < 1.0, "an unedited reset stays dim") end
end
local sectionResets = 0
for _, button in ipairs(collect(host.rendered, "button")) do
  if button.props.tooltip == "Revert section (1)" and button.props.opacity == 1.0 then sectionResets = sectionResets + 1 end
end
equal(sectionResets, 1, "the Focus rack counts its one edit")
assert(labels["Extra"], "extra section header missing")

local roughnessReset
for _, button in ipairs(collect(byKey(host.rendered, "glass.roughness")[1], "button")) do
  if button.props.glyph == "restore" then roughnessReset = button end
end
assert(roughnessReset, "the edited roughness carries a reset")
equal(roughnessReset.props.tooltip, "Revert edit")
equal(roughnessReset.props.opacity, 1.0)
roughnessReset.props.onClick()
equal(host.commands[#host.commands], Shell.command({ "prism", "unset", "glass.roughness" }))
equal(host.model.params[4].value, 0.1, "the reset shows the fallback before describe reconciles")
equal(host.model.params[4].edited, false)
host.commandCallback({exitCode = 0, stdout = ""})
host.described(host.describeOk())

equal(#buttonsByGlyph(host.rendered, "baseline"), 4, "three sections and panel-wide")
equal(#buttonsByGlyph(host.rendered, "equal"), 3, "matrix sections and panel-wide")
local panelWide = buttonsByGlyph(host.rendered, "baseline")[1]
assert(panelWide.props.tooltip:find("everything", 1, true), "panel-wide tooltip names scope")
local beforeNeutral = {}
for index, param in ipairs(host.model.params) do beforeNeutral[index] = {param.value, param.overridden} end
panelWide.props.onClick()
equal(host.commands[#host.commands], Shell.command({"prism", "reset", "neutral"}))
host.commandCallback({exitCode = 0, stdout = ""})
host.described(host.describeOk())
for index, param in ipairs(host.model.params) do param.value, param.overridden = beforeNeutral[index][1], beforeNeutral[index][2] end
host.described(host.describeOk())
-- Labels do not honour width in the native host. Value columns must reserve
-- their space with a layout container, including non-slider and empty values.
local valueWidth
for _, key in ipairs({"compositor.gaps", "glass.roughness", "glass.saturation", "extra.dim"}) do
  local cell = byKey(host.rendered, key)[1]
  assert(cell, "missing control cell " .. key)
  local column = cell.children[1]
  assert(column.kind == "row" or column.kind == "column", "value width must be enforced by a layout container")
  assert(column.props.width and column.props.width > 0, "value column needs a reserved width")
  valueWidth = valueWidth or column.props.width
  equal(column.props.width, valueWidth, "formatted values must reserve the same width")
end

-- The rack header includes the same horizontal inset as its cards.
local rackHeader
for _, row in ipairs(collect(host.rendered, "row")) do
  if row.props.key == "Focus:columns" then rackHeader = row end
end
assert(rackHeader, "rack column header missing")
equal(rackHeader.props.paddingH, byKey(host.rendered, "backdrop:card")[1].props.paddingH,
  "rack header and card control columns must share their inset")

-- Matrix columns read unfocused left, focused right, and the header labels,
-- the section rows, and the rack cards all agree.
local function columnLabels(header)
  local texts = {}
  for _, node in ipairs(header.children) do
    if node.kind == "label" then texts[#texts + 1] = node.props.text end
  end
  return texts
end
equal(columnLabels(rackHeader), { "Unfocused", "Focused" }, "rack headers read unfocused left, focused right")
local extraHeader
for _, row in ipairs(collect(host.rendered, "row")) do
  if row.props.key == "Extra:columns" then extraHeader = row end
end
assert(extraHeader, "extra column header missing")
equal(columnLabels(extraHeader), { "Unfocused", "Focused" }, "section headers read unfocused left, focused right")
local extraRow = byKey(host.rendered, "Dim:row")[1].children[1]
equal(extraRow.children[2].props.key, "extra.inactive.dim", "the left cell is unfocused")
equal(extraRow.children[4].props.key, "extra.dim", "the right cell is focused")
local noiseCardRow = byKey(host.rendered, "noise:card")[1].children[1]
equal(noiseCardRow.children[2].props.key, "glass.inactive.noise", "the left mix cell is unfocused")
equal(noiseCardRow.children[4].props.key, "glass.noise", "the right mix cell is focused")

-- Names expose hover help without adding a second, expandable help surface.
local nameButton = byKey(host.rendered, "glass.roughness:name")[1]
assert(nameButton and nameButton.kind == "button", "effect name must be an interactive tooltip target")
equal(nameButton.props.text, "Backdrop")
equal(nameButton.props.tooltip, "Backdrop test description")
equal(nameButton.props.glyph, nil, "effect help needs no separate info glyph")
for _, button in ipairs(collect(host.rendered, "button")) do
  assert(button.props.glyph ~= "info-circle", "row help lives on names rather than info icons")
end
local commandsBeforeHelp, treeBeforeHelp = #host.commands, host.rendered
byKey(host.rendered, "compositor.gaps:name")[1].props.onClick()
assert(host.rendered == treeBeforeHelp, "parameter name clicks must not expand help")
equal(#host.commands, commandsBeforeHelp, "reading help must not write parameters")

equal(#byKey(host.rendered, "backdrop:card"), 1)
equal(#byKey(host.rendered, "saturation:card"), 1)
equal(#byKey(host.rendered, "noise:card"), 1)
equal(byKey(host.rendered, "backdrop:card")[1].props.fill, "#5b9cf61f")
equal(byKey(host.rendered, "saturation:card")[1].props.opacity < 1.0, true, "a bypassed card dims")
equal(byKey(host.rendered, "noise:card")[1].props.opacity, 1.0)
local function light(device)
  local row = byKey(host.rendered, device .. ":light")[1]
  return row, collect(row, "glyph")[1]
end
local _, backdropLight = light("backdrop")
equal(backdropLight.props.name, "circle-filled")
equal(backdropLight.props.color, "#5b9cf6")
local _, saturationLight = light("saturation")
equal(saturationLight.props.name, "circle")
equal(saturationLight.props.color, "on_surface_variant")

-- The collapsed light is the bypass control: it must stay inert when the
-- bypass has no consumer, even while both mix cells remain available.
local noiseBypass = host.model.params[13]
noiseBypass.effectiveDrag = nil
H.load("panel.luau")
onOpen({})
host.described(host.describeOk())
local unavailableLight = light("noise")
equal(unavailableLight.props.onClick, nil, "an unavailable bypass light has no write handler")
assert(unavailableLight.props.opacity < 1.0, "an unavailable bypass light dims")
local unavailableLabels = {}
for _, label in ipairs(collect(host.rendered, "label")) do unavailableLabels[label.props.text or ""] = true end
assert(unavailableLabels["Unavailable"], "a collapsed card reports its unavailable bypass")

-- A bypass the wallpaper nudges is not dimmed and still writes; the card's
-- hint says where the value comes from.
noiseBypass.effectiveDrag, noiseBypass.layer, noiseBypass.held = "release", "wallpaper", { "wallpaper" }
host.model.active = { wallpaper = { id = "f8eb0556", path = "/pics/Deep Field.jpg" } }
H.load("panel.luau")
onOpen({})
host.described(host.describeOk())
equal(light("noise").props.opacity, 1.0, "nothing is shadowed any more")
local hintLabels = {}
for _, label in ipairs(collect(host.rendered, "label")) do hintLabels[label.props.text or ""] = true end
assert(hintLabels["wallpaper"], "a collapsed card reports the wallpaper's nudge")
assert(hintLabels["Blur is flattened while Saturation is bypassed"], "the attenuates hint names the bypassed source")
local commandsBeforeNudgedLight = #host.commands
light("noise").props.onClick()
equal(#host.commands, commandsBeforeNudgedLight + 1, "a nudged bypass light writes like any other")
noiseBypass.layer, noiseBypass.held = "default", {}
host.model.active = {}

-- Clicking a light flips the bypass key with a plain set, whatever the layer.
-- The stub host never completes a write, so the reset above left an unset in
-- flight and anything enqueued now would only wait behind it: start clean.
H.load("panel.luau")
onOpen({})
host.described(host.describeOk())
local commandsBeforeLight = #host.commands
local backdropLightRow = light("backdrop")
backdropLightRow.props.onClick()
equal(#host.commands, commandsBeforeLight + 1)
assert(host.commands[#host.commands]:find("set", 1, true) and host.commands[#host.commands]:find("glass.bypass.backdrop", 1, true)
  and host.commands[#host.commands]:find("true", 1, true), "light click sets the bypass")

-- Silenced: active itself, but the device it requires is bypassed.
for _, param in ipairs(host.model.params) do
  if param.key == "glass.bypass.backdrop" then param.value, param.layer = true, "base" end
  if param.key == "glass.bypass.saturation" then param.value, param.layer = false, "default" end
end
H.load("panel.luau")
onOpen({})
host.described(host.describeOk())
local _, silencedLight = light("saturation")
equal(silencedLight.props.name, "circle")
equal(silencedLight.props.color, "#4fd1c5", "a silenced light keeps its family color, hollow")
for _, param in ipairs(host.model.params) do
  if param.key == "glass.bypass.backdrop" then param.value, param.layer = false, "default" end
  if param.key == "glass.bypass.saturation" then param.value, param.layer = true, "base" end
end
H.load("panel.luau")
onOpen({})
host.described(host.describeOk())

-- Expanding a card shows its details without repeating the bypass toggle.
-- Cards with nothing to expand (empty rows and shared) have no chevron and no
-- expanded state; clicking their name is a no-op.
local function chevron(device)
  for _, button in ipairs(collect(byKey(host.rendered, device .. ":card")[1], "button")) do
    if button.props.tooltip == "Show details" or button.props.tooltip == "Hide details" then return button end
  end
  return nil
end
local function bypassReset(device)
  return byKey(host.rendered, device .. ":bypass-reset")[1]
end
equal(chevron("backdrop"), nil, "a card with empty rows and shared has no chevron")
equal(chevron("saturation"), nil, "a bypassed card with no details has no chevron")
equal(chevron("noise").props.tooltip, "Show details")
local commandsBeforeNameClick, treeBeforeNameClick = #host.commands, host.rendered
byKey(host.rendered, "glass.roughness:name")[1].props.onClick()
assert(host.rendered == treeBeforeNameClick, "clicking a non-expandable card title must not expand or re-render")
equal(#host.commands, commandsBeforeNameClick, "clicking a non-expandable card title writes nothing")

local commandsBeforeExpansion = #host.commands
byKey(host.rendered, "glass.noise:name")[1].props.onClick()
equal(chevron("noise").props.tooltip, "Hide details", "card titles expand details")
chevron("noise").props.onClick()
equal(chevron("noise").props.tooltip, "Show details", "chevrons share the title's expansion state")
byKey(host.rendered, "glass.noise:name")[1].props.onClick()
equal(chevron("noise").props.tooltip, "Hide details")
byKey(host.rendered, "glass.noise:name")[1].props.onClick()
equal(chevron("noise").props.tooltip, "Show details", "card titles collapse details")
byKey(host.rendered, "glass.noise:name")[1].props.onClick()
equal(#host.commands, commandsBeforeExpansion, "expansion must not write parameters")
equal(#collect(host.rendered, "select"), 2, "the noise type select appears once its card is expanded")
equal(paramSelect(host.rendered).props.options, { "white", "fine" })
equal(paramSelect(host.rendered).props.selectedIndex, 1)
local noiseCard = byKey(host.rendered, "noise:card")[1]
local selectValueColumn = byKey(noiseCard, "glass.noiseType")[1].children[1]
equal(selectValueColumn.props.width, valueWidth, "non-slider controls reserve the value column too")
equal(collect(selectValueColumn, "label")[1].props.text, "")
local selectName = byKey(noiseCard, "glass.noiseType:name")[1]
equal(selectName.props.tooltip, "glass.noiseType", "missing descriptions fall back to the parameter key")
-- A width alone does not make a native spacer fixed: Spacer defaults to grow=1.
-- Fixed indentation must leave the rest of the head available for long names.
for _, spacer in ipairs(collect(host.rendered, "spacer")) do
  if spacer.props.width ~= nil then
    equal(spacer.props.flexGrow, 0, "sized spacers must not compete with names or column titles")
  end
end

local expandedToggles = collect(noiseCard, "toggle")
equal(#expandedToggles, 0, "expanded cards drop the redundant bypass toggle row")
equal(#byKey(noiseCard, "glass.bypass.noise:row"), 0, "no bypass row renders inside an expanded card")
local detailRows = {}
for _, node in ipairs(collect(noiseCard, "column")) do
  if node.props.key == "glass.bypass.noise:row" or node.props.key == "glass.noiseType:row" then
    detailRows[#detailRows + 1] = node.props.key
  end
end
equal(detailRows, { "glass.noiseType:row" })

-- Compact bypass reset beside the light: absent until the bypass is edited in
-- scratch, reachable without expanding the card, and issues prism unset.
equal(bypassReset("backdrop"), nil, "an unedited default bypass shows no restore button")
equal(bypassReset("saturation"), nil, "an unedited base bypass shows no restore button")
equal(bypassReset("noise"), nil, "an unedited expandable card bypass shows no restore button")

light("backdrop").props.onClick()
equal(host.commands[#host.commands], Shell.command({ "prism", "set", "glass.bypass.backdrop", "true" }))
host.commandCallback({ exitCode = 0, stdout = "" })
local backdropHead = byKey(host.rendered, "backdrop:card")[1].children[1].children[1]
equal(backdropHead.children[1].props.key, "backdrop:light", "the light stays first in the card head")
equal(backdropHead.children[2].props.key, "backdrop:bypass-reset", "the restore button sits immediately beside the light")
local backdropReset = bypassReset("backdrop")
equal(backdropReset.props.glyph, "restore")
equal(backdropReset.props.variant, "ghost")
equal(backdropReset.props.controlSize, "sm")
equal(backdropReset.props.tooltip, "Revert bypass edit")
equal(backdropReset.props.opacity, 1.0)
equal(backdropReset.props.enabled, true)

local staleBackdropReset = backdropReset
staleBackdropReset.props.onClick()
equal(host.commands[#host.commands], Shell.command({ "prism", "unset", "glass.bypass.backdrop" }),
  "the compact restore button enqueues prism unset")
equal(host.model.params[11].value, false, "reverting restores backdrop's default fallback")
equal(host.model.params[11].edited, false)
equal(bypassReset("backdrop"), nil, "reverting hides the restore button immediately")
local commandsBeforeStaleReset = #host.commands
staleBackdropReset.props.onClick()
equal(#host.commands, commandsBeforeStaleReset, "a stale bypass-reset closure does nothing once unedited")
host.commandCallback({ exitCode = 0, stdout = "" })
host.described(host.describeOk())

-- A non-expandable card (saturation, base = true) toggled to false via the
-- light persists a real false scratch override over base; its compact reset
-- appears without expanding and restores base's true, opacity, and hints.
-- glass.roughness is already edited in scratch, so Focus moves from 1 to 2 edits.
host.model.params[12].fallback = true
host.described(host.describeOk())
light("saturation").props.onClick()
equal(host.commands[#host.commands], Shell.command({ "prism", "set", "glass.bypass.saturation", "false" }),
  "clicking a base-bypassed light writes a false scratch override")
host.commandCallback({ exitCode = 0, stdout = "" })
equal(chevron("saturation"), nil, "saturation stays non-expandable while its bypass is edited")
equal(byKey(host.rendered, "saturation:card")[1].props.opacity, 1.0, "unbypassing restores full card opacity")
local function hasButtonTooltip(text)
  for _, button in ipairs(collect(host.rendered, "button")) do
    if button.props.tooltip == text and button.props.opacity == 1.0 then return true end
  end
  return false
end
assert(hasButtonTooltip("Revert section (2)"), "Focus section revert counts the edited bypass alongside roughness")
local saturationReset = bypassReset("saturation")
assert(saturationReset, "the edited non-expandable card offers a compact bypass reset")
equal(saturationReset.props.tooltip, "Revert bypass edit")
equal(saturationReset.props.opacity, 1.0)
saturationReset.props.onClick()
assert(host.commands[#host.commands]:find("'unset' 'glass.bypass.saturation'", 1, true), "bypass reset enqueues prism unset")
equal(host.model.params[12].value, true, "bypass reset optimistically restores the fallback value")
equal(host.model.params[12].edited, false)
assert(hasButtonTooltip("Revert section (1)"), "reverting the bypass drops Focus's section edit count by one")
equal(byKey(host.rendered, "saturation:card")[1].props.opacity < 1.0, true, "reverted bypassed card dims immediately")
equal(bypassReset("saturation"), nil, "reverted bypass hides its compact reset")
local restoredHints = {}
for _, label in ipairs(collect(host.rendered, "label")) do restoredHints[label.props.text or ""] = true end
assert(restoredHints["Blur is flattened while Saturation is bypassed"],
  "reverted bypass immediately restores downstream attenuates hints")
host.commandCallback({ exitCode = 0, stdout = "" })
host.model.params[12].value, host.model.params[12].fallback = true, false
host.model.params[12].layer, host.model.params[12].held = "base", { "base" }
host.described(host.describeOk())

-- An unavailable bypass that is edited in scratch keeps its restore button
-- disabled and handler-guarded, matching ordinary unavailable rows.
noiseBypass.effectiveDrag = nil
noiseBypass.layer, noiseBypass.held = "scratch", { "scratch" }
host.described(host.describeOk())
local unavailableReset = bypassReset("noise")
assert(unavailableReset, "an edited unavailable bypass still renders its disabled restore button")
equal(unavailableReset.props.enabled, false, "an unavailable bypass reset is disabled")
local commandsBeforeUnavailableReset = #host.commands
unavailableReset.props.onClick()
equal(#host.commands, commandsBeforeUnavailableReset, "an unavailable bypass reset is handler-guarded")
noiseBypass.effectiveDrag = "release"
noiseBypass.layer, noiseBypass.held = "default", {}
host.described(host.describeOk())

-- Expansion survives close and reopen within a session.
onClose()
onOpen({})
host.described(host.describeOk())
equal(chevron("noise").props.tooltip, "Hide details")
chevron("noise").props.onClick()
equal(chevron("noise").props.tooltip, "Show details")

-- A card whose only detail row is hidden by ui.when loses its chevron and
-- expanded state while hidden, and regains them when the gate opens again.
;(function()
  local gated = H.layeredModel()
  gated.params[#gated.params + 1] = {
    key = "glass.tintSource", value = "noctalia", default = "noctalia", layer = "default", fallback = "noctalia",
    held = {}, neutral = "manual", effectiveDrag = "release", values = { "familiar", "noctalia", "manual" },
    ui = { control = "select", group = "Glass", order = 15, label = "Tint source" },
  }
  gated.params[#gated.params + 1] = {
    key = "glass.tintAccentMix", value = 0.3, default = 0.1, layer = "default", fallback = 0.1,
    held = {}, neutral = 0, effectiveDrag = "release", range = { 0, 1 },
    ui = { control = "slider", group = "Focus", order = 244, step = 0.01, label = "Palette accent mix",
      when = { param = "glass.tintSource", ["in"] = { "noctalia" }, otherwise = "hidden" } },
  }
  gated.rack.devices[1].shared = { "glass.tintAccentMix" }
  local savedModel = host.model
  H.renderModel(gated)
  local openChevron = chevron("backdrop")
  assert(openChevron and openChevron.props.tooltip == "Show details", "visible gated detail shows chevron")
  openChevron.props.onClick()
  assert(byKey(host.rendered, "glass.tintAccentMix:row")[1], "expanded gated detail renders")
  local staleHideChevron = chevron("backdrop")

  -- Flip gate to manual: the only detail hides, so the chevron and expanded
  -- state both disappear, and stale chevron / name clicks stay inert.
  H.cellFor(host.rendered, "glass.tintSource").children[2].props.onChange(2)
  equal(chevron("backdrop"), nil, "hiding a card's only detail removes its chevron")
  equal(byKey(host.rendered, "glass.tintAccentMix:row")[1], nil, "hidden detail does not render")
  local treeWhileHidden = host.rendered
  byKey(host.rendered, "glass.roughness:name")[1].props.onClick()
  assert(host.rendered == treeWhileHidden, "name click is inert while all details are gated out")
  staleHideChevron.props.onClick()
  assert(host.rendered == treeWhileHidden, "stale chevron closure cannot toggle a non-expandable card")

  -- Flip gate back to noctalia: chevron returns.
  H.cellFor(host.rendered, "glass.tintSource").children[2].props.onChange(1)
  assert(chevron("backdrop"), "reopening the gate restores the chevron")

  -- Even between an accepted describe and its deferred frame-tick render,
  -- a stale chevron click checks live gates from state.model rather than
  -- the previous render's gates.
  local preDescribeChevron = chevron("backdrop")
  local gatedClosed = host.copy(gated)
  gatedClosed.params[#gatedClosed.params - 1].value = "manual"
  host.model = gatedClosed
  update(); update()
  host.rawDescribed(host.describeOk())
  local treeBeforeTick = host.rendered
  preDescribeChevron.props.onClick()
  assert(host.rendered == treeBeforeTick, "chevron click before frame tick respects newly accepted gates")
  onFrameTick(16)
  equal(chevron("backdrop"), nil, "frame tick renders the card without a chevron")

  host.model = savedModel
  H.load("panel.luau")
  onOpen({})
  host.described(host.describeOk())
end)()

-- Rack header expand/collapse-all control: one ghost sm button over expandable
-- cards, sharing state.expanded with individual chevrons.
;(function()
  local savedModel = host.model
  local multi = host.copy(savedModel)
  multi.params[#multi.params + 1] = {
    key = "glass.tintSource", value = "noctalia", default = "noctalia", layer = "default", fallback = "noctalia",
    held = {}, neutral = "manual", effectiveDrag = "release", values = { "familiar", "noctalia", "manual" },
    ui = { control = "select", group = "Glass", order = 15, label = "Tint source" },
  }
  multi.params[#multi.params + 1] = {
    key = "glass.tintAccentMix", value = 0.3, default = 0.1, layer = "default", fallback = 0.1,
    held = {}, neutral = 0, effectiveDrag = "release", range = { 0, 1 },
    ui = { control = "slider", group = "Focus", order = 244, step = 0.01, label = "Palette accent mix",
      when = { param = "glass.tintSource", ["in"] = { "noctalia" }, otherwise = "hidden" } },
  }
  multi.rack.devices[1].shared = { "glass.tintAccentMix" }
  H.renderModel(multi)

  local function expandAllButton()
    return byKey(host.rendered, "Focus:expand-all")[1]
  end

  local btn = expandAllButton()
  assert(btn, "rack header carries expand-all button while expandable cards exist")
  equal(btn.props.variant, "ghost")
  equal(btn.props.controlSize, "sm")
  equal(btn.props.glyph, "chevrons-down")
  equal(btn.props.tooltip, "Show every card's details")
  equal(byKey(host.rendered, "Glass:expand-all")[1], nil, "ordinary sections carry no expand-all button")
  equal(byKey(host.rendered, "Ring:expand-all")[1], nil, "ordinary sections carry no expand-all button")

  -- Mixed state: opening one card leaves the rack button on expand-all, which
  -- opens the remaining collapsed cards without writing parameters.
  local commandsBeforeBulk = #host.commands
  chevron("noise").props.onClick()
  equal(chevron("noise").props.tooltip, "Hide details")
  equal(chevron("backdrop").props.tooltip, "Show details")
  equal(expandAllButton().props.glyph, "chevrons-down", "mixed state keeps chevrons-down")
  equal(expandAllButton().props.tooltip, "Show every card's details", "mixed state prompts to expand remaining cards")

  expandAllButton().props.onClick()
  equal(#host.commands, commandsBeforeBulk, "expand-all must not write parameters")
  equal(chevron("noise").props.tooltip, "Hide details", "already-open card stays expanded")
  equal(chevron("backdrop").props.tooltip, "Hide details", "collapsed card expands")
  equal(chevron("saturation"), nil, "non-expandable card stays without chevron")
  equal(expandAllButton().props.glyph, "chevrons-up", "all expanded flips glyph to chevrons-up")
  equal(expandAllButton().props.tooltip, "Hide every card's details", "all expanded flips tooltip to collapse-all")

  -- Individual chevron shares state.expanded: closing one card flips the
  -- header button back to expand-all.
  chevron("backdrop").props.onClick()
  equal(expandAllButton().props.glyph, "chevrons-down")
  equal(expandAllButton().props.tooltip, "Show every card's details")
  expandAllButton().props.onClick()
  equal(expandAllButton().props.glyph, "chevrons-up")

  -- Collapse-all closes every expanded card and flips back to expand-all.
  expandAllButton().props.onClick()
  equal(#host.commands, commandsBeforeBulk, "collapse-all must not write parameters")
  equal(chevron("noise").props.tooltip, "Show details")
  equal(chevron("backdrop").props.tooltip, "Show details")
  equal(expandAllButton().props.glyph, "chevrons-down")
  equal(expandAllButton().props.tooltip, "Show every card's details")

  -- Expand-all from all-collapsed opens every expandable card in one click,
  -- and survives close/reopen within the session.
  expandAllButton().props.onClick()
  equal(chevron("noise").props.tooltip, "Hide details")
  equal(chevron("backdrop").props.tooltip, "Hide details")
  equal(expandAllButton().props.glyph, "chevrons-up")
  onClose()
  onOpen({})
  host.described(host.describeOk())
  equal(expandAllButton().props.glyph, "chevrons-up", "expand-all state survives close and reopen")

  -- Gate change: closing backdrop's only detail while noise is open leaves all
  -- remaining expandable cards open (chevrons-up); when no card is expandable,
  -- the button hides and a stale pre-tick closure is inert.
  chevron("backdrop").props.onClick()
  equal(expandAllButton().props.glyph, "chevrons-down")
  H.cellFor(host.rendered, "glass.tintSource").children[2].props.onChange(2)
  equal(chevron("backdrop"), nil)
  equal(expandAllButton().props.glyph, "chevrons-up", "gating out the only collapsed card flips header to collapse-all")

  local staleBulk = expandAllButton()
  local noDetails = host.copy(multi)
  noDetails.params[#noDetails.params - 1].value = "manual"
  for index = #noDetails.params, 1, -1 do
    if noDetails.params[index].key == "glass.noiseType" then table.remove(noDetails.params, index) end
  end
  noDetails.rack.devices[3].shared = {}
  host.model = noDetails
  update(); update()
  host.rawDescribed(host.describeOk())
  local treeBeforeBulkTick = host.rendered
  staleBulk.props.onClick()
  assert(host.rendered == treeBeforeBulkTick, "stale expand-all click before frame tick respects live empty details")
  onFrameTick(16)
  equal(expandAllButton(), nil, "rack header omits expand-all button when no card is expandable")

  host.model = savedModel
  H.load("panel.luau")
  onOpen({})
  host.described(host.describeOk())
end)()

-- A plain matrix section outside the rack still renders.
local extraSliders = {}
for _, node in ipairs(collect(host.rendered, "slider")) do extraSliders[node.props.key] = true end
assert(extraSliders["extra.dim:slider"] and extraSliders["extra.inactive.dim:slider"],
  "extra matrix sliders missing")

-- A model without a rack is a contract error, named.
local savedRack = host.model.rack
host.model.rack = nil
H.load("panel.luau")
onOpen({})
host.described(host.describeOk())
local errorLabel = collect(host.rendered, "label")[1]
equal(errorLabel.props.text, "prism describe returned no rack")
host.model.rack = savedRack

-- Clicking a reset with nothing edited must do nothing: the onClick guard
-- checks the live param, not just whether the button is drawn dim.
local uneditedReset
for _, button in ipairs(resetCandidates) do
  if button ~= editedResets[1] then uneditedReset = button break end
end
local commandCountBeforeGuard = #host.commands
uneditedReset.props.onClick()
equal(#host.commands, commandCountBeforeGuard, "clicking an unedited reset enqueues nothing")

local noise
for _, param in ipairs(host.model.params) do
  if param.key == "glass.noiseType" then noise = param end
end
for index, value in ipairs(noise.values) do
  noise.value, noise.layer = "fine", "default"
  H.load("panel.luau")
  onOpen({})
  host.described(host.describeOk())
  chevron("noise").props.onClick()
  paramSelect(host.rendered).props.onChange(index - 1)
  equal(noise.value, value)
  equal(paramSelect(host.rendered).props.selectedIndex, index - 1)
  equal(host.commands[#host.commands], Shell.command({ "prism", "set", "glass.noiseType", value }))
end

noise.values = nil
H.load("panel.luau")
onOpen({})
host.described(host.describeOk())
local missingValuesError = false
for _, label in ipairs(collect(host.rendered, "label")) do
  if label.props.text == "glass.noiseType has no select values" then missingValuesError = true end
end
assert(missingValuesError, "select without values was accepted")
