-- The panel as a whole: the model it accepts, what each layer and gate shows,
-- and when it re-reads, renders and ticks.
local H = dofile((arg[0]:match("(.*/)") or "") .. "panel_host.lua")
local host = H.host
local equal, collect, byKey, buttonsByGlyph, glyphButton = H.equal, H.collect, H.byKey, H.buttonsByGlyph, H.glyphButton
local cellFor, labelSet, errorBanner, selectWithOption, ringParam = H.cellFor, H.labelSet, H.errorBanner, H.selectWithOption, H.ringParam
local ringModel, renderModel, panelError, layeredModel, profileModel = H.ringModel, H.renderModel, H.panelError, H.layeredModel, H.profileModel
local twoEdits, tintRack, gatedRing, expandBackdrop, Presentation = H.twoEdits, H.tintRack, H.gatedRing, H.expandBackdrop, H.Presentation
local Queue, Shell = H.Queue, H.Shell

-- The header row: a lit glyph while the wallpaper holds nudges, the count,
-- and a clear that names the wallpaper it acts on.
local tunedModel = layeredModel()
local tree = renderModel(tunedModel)
local shown = labelSet(tree)
assert(shown["4 for Default + this wallpaper"], "the header row must count the wallpaper's visible keys")
local photo = glyphButton(tree, "photo-filled")
assert(photo, "a tuned wallpaper shows the lit glyph")
equal(photo.props.tooltip, "Deep Field.jpg", "the basename lives in the tooltip")
local clear = glyphButton(tree, "eraser")
assert(clear, "a tuned wallpaper offers a clear button")
equal(clear.props.opacity, 1.0)
equal(clear.props.tooltip, "Clear Default + this wallpaper's 4 adjustments")
clear.props.onClick()
equal(host.commands[#host.commands], Shell.command({ "prism", "context", "clear", "wallpaper", "f8eb0556",
  "--expect-look", "default", "--expect-wallpaper", "id:f8eb0556" }))
host.commandCallback({ exitCode = 0, stdout = "" })
assert(host.commands[#host.commands]:find("describe", 1, true), "a completed clear re-reads the model")
host.described(host.describeOk())

-- Nothing is dimmed: scratch is topmost, so no write can be covered. A row the
-- wallpaper nudges carries a provenance marker instead.
equal(cellFor(tree, "compositor.gaps").props.opacity, 1.0)
assert(shown["wallpaper"], "a nudged row says where its value comes from")
assert(labelSet(tree)["Overridden by wallpaper; pin to edit"] == nil, "the shadow hint is gone")
for _, toggle in ipairs(collect(tree, "toggle")) do equal(toggle.props.opacity, nil, "no toggle dims") end

-- An untuned wallpaper draws the hollow glyph and an inert clear.
local untunedModel = layeredModel()
for _, param in ipairs(untunedModel.params) do
  if param.layer == "wallpaper" then param.layer, param.held = "default", {} end
end
local untunedTree = renderModel(untunedModel)
assert(glyphButton(untunedTree, "photo"), "an untuned wallpaper shows the hollow glyph")
local inertClear = glyphButton(untunedTree, "eraser")
assert(inertClear.props.opacity < 1.0)
equal(inertClear.props.tooltip, "This look + wallpaper holds no adjustments")
local beforeInert = #host.commands
inertClear.props.onClick()
equal(#host.commands, beforeInert, "an inert clear enqueues nothing")

-- Editing a row the wallpaper nudges marks it edited at once.
local editTree = renderModel(tunedModel)
local gaps = tunedModel.params[2]
local slider = nil
for _, node in ipairs(collect(editTree, "slider")) do
  if node.props.key == "compositor.gaps:slider" then slider = node end
end
slider.props.onChange(64)
slider.props.onDragEnd()
equal(gaps.edited, true, "the write landed in scratch")

-- With no wallpaper there is no header row.
local bareTree = renderModel(layeredModel({ active = {}, rack = { group = "Focus", devices = {} }, params = {
  { key = "glass.enabled", value = true, default = true, layer = "base", fallback = true, held = { "base" },
    effectiveDrag = "release", ui = { control = "toggle", group = "Title", order = 0, label = "Glass" } },
} }))
equal(glyphButton(bareTree, "eraser"), nil, "no wallpaper means no clear button")

-- A color control shows the chosen color: a swatch in the value column, which
-- a color cell has no text for.
local tintModel = layeredModel()
tintModel.params[#tintModel.params + 1] = {
  key = "glass.attenuationColor", value = "#3366cc", default = "#dfe8ff", layer = "base", fallback = "#dfe8ff",
  effectiveDrag = "release", neutral = "#ffffff", held = { "base" },
  ui = { control = "color", group = "Glass", order = 20, label = "Tint" },
}
local tintTree = renderModel(tintModel)
local tintCell = cellFor(tintTree, "glass.attenuationColor")
assert(tintCell, "the color row renders")
local swatchColumn = tintCell.children[1]
equal(swatchColumn.children[1].kind, "box", "a color cell's value column carries a swatch, not empty text")
equal(swatchColumn.children[1].props.fill, "#3366cc", "the swatch shows the current color")


-- The layer order is part of the contract: provenance must name a ranked layer.
local missingLayers = layeredModel()
missingLayers.layers = nil
equal(panelError(missingLayers), "prism describe returned no layer order")
equal(panelError(layeredModel({ layers = {} })), "prism describe returned no layer order")
local unrankable = layeredModel()
unrankable.params[2].layer = "theme"
assert((panelError(unrankable) or ""):find("compositor.gaps", 1, true),
  "a parameter on an unrankable layer names itself")

-- The layer order is a ranking, so it has to be a dense list of distinct names.
-- A hole, a stray key, a non-string entry, or a repeat all rank silently wrong,
-- which is worse than refusing to draw.
equal(panelError(layeredModel({ layers = { "default", "base", 3, "state", "profile" } })),
  "prism describe returned a malformed layer order")
equal(panelError(layeredModel({ layers = { "default", nil, "wallpaper" } })),
  "prism describe returned a malformed layer order")
equal(panelError(layeredModel({ layers = { "default", "base", "wallpaper", "state", "profile", extra = "x" } })),
  "prism describe returned a malformed layer order")
equal(panelError(layeredModel({ layers = { "default", "base", "base", "state", "profile" } })),
  "prism describe returned a malformed layer order")

-- Every parameter is ranked, not just the visible ones: a CLI-only parameter on
-- an unknown layer is the same broken contract.
local hiddenUnrankable = layeredModel()
hiddenUnrankable.params[8].layer = "theme"
assert((panelError(hiddenUnrankable) or ""):find("debug.backdrop", 1, true),
  "a hidden parameter on an unrankable layer names itself")
-- A drawn parameter missing `layer` outright keeps its own message: that is the
-- symptom of an older CLI, and the contract note names it.
local visibleNoLayer = layeredModel()
visibleNoLayer.params[2].layer = nil
equal(panelError(visibleNoLayer), "compositor.gaps has no layer")

local noHeld = layeredModel()
noHeld.params[2].held = nil
equal(panelError(noHeld), "compositor.gaps has no held layers")
local badHeld = layeredModel()
badHeld.params[2].held = { "theme" }
equal(panelError(badHeld), "compositor.gaps is held in theme, outside the layer order")
local withTarget = layeredModel({ target = "base" })
equal(panelError(withTarget), nil, "an older field the panel does not read is ignored")
local hiddenNoHeld = layeredModel()
hiddenNoHeld.params[8].held = nil
equal(panelError(hiddenNoHeld), "debug.backdrop has no held layers")
local hiddenMalformedHeld = layeredModel()
hiddenMalformedHeld.params[8].held = { "wallpaper", [3] = "scratch" }
equal(panelError(hiddenMalformedHeld), "debug.backdrop has no held layers")
local noNeutral = layeredModel()
noNeutral.params[2].neutral = nil
equal(panelError(noNeutral), "compositor.gaps must declare exactly one of neutral and neutralize")
local badNeutralize = layeredModel()
badNeutralize.params[4].neutralize = true
equal(panelError(badNeutralize), "glass.focusSplit has invalid neutralize value")
local missingDataFirst = layeredModel()
missingDataFirst.params[2].default, missingDataFirst.params[2].held = nil, nil
equal(panelError(missingDataFirst), "compositor.gaps has no default",
  "core parameter data is checked before reset metadata")

local hiddenNoLayer = layeredModel()
hiddenNoLayer.params[8].layer = nil
assert((panelError(hiddenNoLayer) or ""):find("debug.backdrop", 1, true),
  "a hidden parameter with no layer at all is refused")

-- The profile list is part of the contract, not an optional extra: an absent
-- field must report that, never quietly draw an empty selector.
equal(panelError(layeredModel({ profiles = "dusk" })), "prism describe returned no profile list")
equal(panelError(layeredModel({ profiles = { "dusk", 7 } })), "prism describe returned a malformed profile list")
local noProfiles = layeredModel()
noProfiles.profiles = nil
equal(panelError(noProfiles), "prism describe returned no profile list")

local noActive = layeredModel()
noActive.active = nil
equal(panelError(noActive), "prism describe returned no active contexts")

-- A command's error outlives the refresh it triggers, but it must not outlive
-- the panel. The Luau runtime survives a close, so without this a failure from
-- one session greets the next one behind a model that is perfectly fine.

local reopenTree = renderModel(profileModel({ active = { profile = "dusk" } }))
glyphButton(reopenTree, "trash").props.onClick()
host.commandCallback({ exitCode = 1, stdout = "", stderr = "profile in use" })
host.described(host.describeOk())
equal(errorBanner(host.rendered), "profile in use", "the error survives the refresh it triggered")

onClose()
onOpen({})
host.described(host.describeOk())
equal(errorBanner(host.rendered), nil, "opening the panel is a fresh gesture and starts without the last error")

-- Following the rotation: the store is the only authority on which wallpaper
-- is active, so the panel re-reads describe every two seconds while open,
-- through the same stale-and-replay path as every other refresh.
;(function()
  local ticksWanted = nil
  panel.setWantsSecondTicks = function(value) ticksWanted = value end
  renderModel(profileModel())
  equal(ticksWanted, true, "opening the panel asks for second ticks")
  local beforeTicks = #host.commands
  update()
  equal(#host.commands, beforeTicks, "one tick is not yet a refresh")
  update()
  equal(#host.commands, beforeTicks + 1, "the second tick refreshes")
  assert(host.commands[#host.commands]:find("describe", 1, true))
  host.described(host.describeOk())

-- During a drag the tick sets one flag and the refresh replays once the
-- panel is idle, however many ticks passed.
  local depthSlider
  for _, node in ipairs(collect(host.rendered, "slider")) do
    if node.props.key == "glass.roughness:slider" then depthSlider = node end
  end
  depthSlider.props.onChange(0.3)
  local beforeDrag = #host.commands
  update() update() update() update()
  equal(#host.commands, beforeDrag, "no describe lands during a drag")
  depthSlider.props.onDragEnd()
  equal(#host.commands, beforeDrag + 1, "the release writes")
  host.commandCallback({ exitCode = 0, stdout = "" })
  equal(#host.commands, beforeDrag + 2, "then one refresh, not four")
  assert(host.commands[#host.commands]:find("describe", 1, true))
  host.described(host.describeOk())

  onClose()
  equal(ticksWanted, false, "closing the panel stops the tick")

-- A describe the tick launched must not land over a write that started after
-- it: a periodic describe now races every optimistic edit, not only drags.
-- The write invalidates the outstanding describe, whose result is dropped and
-- replayed once the queue drains.
  local raceTree = renderModel(profileModel({ active = { profile = "dawn" } }))
  update() update()
  assert(host.commands[#host.commands]:find("describe", 1, true), "the tick launched a describe")
  local staleDescribe = host.described
  selectWithOption(raceTree, "Default").props.onChange(2)
  equal(host.commands[#host.commands], Shell.command({ "prism", "context", "activate", "profile", "dusk" }))
  host.model = profileModel({ active = { profile = "dawn" } })
  staleDescribe({ exitCode = 0, stdout = "{}" })
  equal(selectWithOption(host.rendered, "Default").props.selectedIndex, 2,
    "an older describe must not overwrite the pick made after it launched")
  host.commandCallback({ exitCode = 0, stdout = "" })
  assert(host.commands[#host.commands]:find("describe", 1, true), "the invalidated describe is replayed once the write lands")
  host.model = profileModel({ active = { profile = "dusk" } })
  host.described(host.describeOk())
  equal(selectWithOption(host.rendered, "Default").props.selectedIndex, 2)
end)()

-- A native slider can fire onChange far more often than the panel can afford
-- to rebuild its tree; rendering unconditionally there once blew the host's
-- per-callback CPU budget and got the panel disabled until reload. Render
-- must throttle to at most one per frame tick, whatever the effectiveDrag.
;(function()
  local tree = renderModel(profileModel())
  local depthSlider
  for _, node in ipairs(collect(tree, "slider")) do
    if node.props.key == "glass.roughness:slider" then depthSlider = node end
  end
  assert(depthSlider, "fixture slider missing")
  local beforeBurst = host.rendered
  depthSlider.props.onChange(0.30)
  depthSlider.props.onChange(0.32)
  depthSlider.props.onChange(0.34)
  assert(host.rendered == beforeBurst, "onChange alone must not render; it only marks the drag dirty")
  onFrameTick(16)
  local afterOneTick = host.rendered
  assert(afterOneTick ~= beforeBurst, "the frame tick must flush exactly one render for the whole burst")
  onFrameTick(16)
  assert(host.rendered == afterOneTick, "a tick with nothing newly dirty renders nothing")
  depthSlider.props.onDragEnd()
  assert(host.rendered ~= afterOneTick, "release still forces a final render")
end)()

;(function()
-- The Ring: a heading per subgroup naming whom its rows light, and no column
-- header, since no Ring row differs between focused and unfocused windows.
local ringParams = {
  ringParam("glass.ring.focus", "toggle", true, 500, { header = true }),
  ringParam("glass.ring.colorSource", "select", "manual", 510, { subgroup = "Band — every window" }),
  ringParam("glass.ring.color", "color", "#ccccff", 520, { subgroup = "Band — every window" }),
  ringParam("glass.ring.accent", "slider", 1, 545, { subgroup = "Signal accent — any window with a signal" }),
  ringParam("glass.ring.beamSpeed", "slider", 300, 550, { subgroup = "Focus light — focused window only" }),
}
local ringTree = renderModel(ringModel(ringParams))
local order = {}
for index, node in ipairs(ringTree.children) do
  if node.props.key then order[node.props.key] = index end
end
equal(order["Ring:columns"], nil, "no Ring row splits by focus, so no column header")
local bandHeading, accentHeading, lightHeading = "Ring:Band — every window:subgroup", "Ring:Signal accent — any window with a signal:subgroup", "Ring:Focus light — focused window only:subgroup"
for _, key in ipairs({ bandHeading, "glass.ring.colorSource:row", accentHeading, "glass.ring.accent:row",
  lightHeading, "glass.ring.beamSpeed:row" }) do
  assert(order[key], "missing " .. key)
end
assert(order[bandHeading] < order["glass.ring.colorSource:row"]
  and order["glass.ring.color:row"] < order[accentHeading]
  and order[accentHeading] < order["glass.ring.accent:row"]
  and order["glass.ring.accent:row"] < order[lightHeading]
  and order[lightHeading] < order["glass.ring.beamSpeed:row"], "headings lead their rows")
equal(collect(ringTree.children[order[lightHeading]], "label")[1].props.text, "Focus light — focused window only")
for _, key in ipairs({ "glass.ring.accent:row", "glass.ring.beamSpeed:row" }) do
  equal(#byKey(ringTree, key)[1].children[1].children, 2, key .. " is head and one control")
end
-- Gates: only manual edits the ring Color; otherwise the cell is the reported
-- color behind a lock that says where it came from.
local function colorCell(tree) return byKey(tree, "glass.ring.color")[1] end
local function sourceCell(tree) return byKey(tree, "glass.ring.colorSource")[1] end
local reportedTooltip = "From the Noctalia palette, as of the last apply. Select the manual source to edit."

local manualTree = renderModel(gatedRing("manual"))
assert(colorCell(manualTree), "manual keeps the picker row")
equal(#buttonsByGlyph(sourceCell(manualTree), "lock"), 0, "manual shows no lock beside the source")

local reportedTree = renderModel(gatedRing("noctalia", { value = "#a1b2c3", from = "the Noctalia palette" }))
equal(colorCell(reportedTree), nil, "a read-only color has no row of its own")
local reported = sourceCell(reportedTree)
equal(reported.children[1].children[1].props.fill, "#a1b2c3", "the swatch beside the source shows the reported color")
equal(buttonsByGlyph(reported, "lock")[1].props.tooltip, reportedTooltip)
equal(#buttonsByGlyph(reported, "restore"), 1, "the source keeps its own reset only")

local unreported = sourceCell(renderModel(gatedRing("familiar")))
equal(unreported.children[1].children[1].props.fill, nil, "no report draws a hollow swatch")
equal(buttonsByGlyph(unreported, "lock")[1].props.tooltip,
  "No rendered color: the tint is bypassed, glass is off, or prism has not applied this source yet.")

-- Switching the source flips the gate on the optimistic value, and the
-- reconciled model decides the next render.
local switchModel = gatedRing("noctalia", { value = "#a1b2c3", from = "the Noctalia palette" })
local switchTree = renderModel(switchModel)
sourceCell(switchTree).children[2].props.onChange(2)
assert(colorCell(host.rendered), "manual opens the picker at once")
host.commandCallback({ exitCode = 1, stdout = "", stderr = "rejected" })
switchModel.params[#switchModel.params - 1].value = "noctalia"
host.described(host.describeOk())
equal(colorCell(host.rendered), nil, "a rejected switch closes it again")
equal(#buttonsByGlyph(sourceCell(host.rendered), "lock"), 1)

-- A hidden shared key leaves the expanded card but still counts in its reset.
local noctaliaRack = expandBackdrop(renderModel(tintRack("noctalia")))
assert(byKey(noctaliaRack, "glass.tintAccentMix:row")[1], "the mix shows under noctalia")
local manualRack = expandBackdrop(renderModel(tintRack("manual")))
equal(byKey(manualRack, "glass.tintAccentMix:row")[1], nil, "the mix hides under manual")
equal(byKey(noctaliaRack, "Session hue:row")[1], nil, "session hue hides under noctalia")
equal(byKey(manualRack, "Session hue:row")[1], nil, "session hue hides under manual")
local familiarRack = expandBackdrop(renderModel(tintRack("familiar")))
assert(byKey(familiarRack, "Session hue:row")[1], "session hue shows under familiar")
equal(byKey(familiarRack, "glass.tintAccentMix:row")[1], nil, "the mix hides under familiar")
local revertsHidden = false
for _, button in ipairs(collect(manualRack, "button")) do
  if button.props.tooltip == "Revert section (1)" and button.props.opacity == 1.0 then revertsHidden = true end
end
assert(revertsHidden, "the hidden edited mix still counts in the section reset")

-- A gate that hides a card's mix row has no head to draw.
local headless = layeredModel()
for _, param in ipairs(headless.params) do
  if param.key == "glass.roughness" or param.key == "glass.inactive.roughness" then
    param.ui.when = { param = "glass.focusSplit", ["in"] = { true }, otherwise = "hidden" }
  end
end
local ok, message = pcall(Presentation.rack, headless)
assert(not ok and tostring(message):find("mix row Blur cannot be hidden", 1, true), tostring(message))

-- A malformed report is a broken contract, not a swatch.
local badReport = gatedRing("noctalia", { value = 7, from = "x" })
equal(panelError(badReport), "glass.ring.color has a malformed effective color")

-- Accent strength is the sole row in its subgroup and hides outside familiar:
-- its solo subgroup heading hides with it, Attention light stays visible,
-- live switching (and rollback) updates immediately, hidden edits still count
-- in Ring's section resets, and keyboard focus skips the hidden slider.
local function gatedAccentRing(source, editedAccent)
  local accent = ringParam("glass.ring.accent", "slider", editedAccent and 2 or 1, 545, {
    subgroup = "Signal accent — any window with a signal",
    when = { param = "glass.ring.colorSource", ["in"] = { "familiar" }, otherwise = "hidden" },
  })
  if editedAccent then
    accent.default, accent.neutral, accent.fallback = 1, 1, 1
    accent.layer, accent.held = "scratch", { "scratch" }
  end
  return ringModel({
    ringParam("glass.ring.focus", "toggle", true, 500, { header = true }),
    ringParam("glass.ring.colorSource", "select", source, 510, { subgroup = "Band — every window" }),
    ringParam("glass.ring.color", "color", "#ccccff", 520, {
      subgroup = "Band — every window",
      when = { param = "glass.ring.colorSource", ["in"] = { "manual" }, otherwise = "effective" },
    }),
    accent,
    ringParam("glass.ring.beamSpeed", "slider", 300, 550, { subgroup = "Focus light — focused window only" }),
    ringParam("glass.ring.edgeTint", "toggle", true, 570, { subgroup = "Attention light — any window with a signal" }),
    ringParam("glass.attention.intensity", "slider", 1, 572, { subgroup = "Attention light — any window with a signal" }),
  })
end

local attentionHeading = "Ring:Attention light — any window with a signal:subgroup"
local famAccentTree = renderModel(gatedAccentRing("familiar"))
assert(byKey(famAccentTree, accentHeading)[1], "familiar shows Signal accent heading")
assert(byKey(famAccentTree, "glass.ring.accent:row")[1], "familiar shows Accent strength row")

for _, source in ipairs({ "noctalia", "manual" }) do
  local hiddenTree = renderModel(gatedAccentRing(source))
  equal(byKey(hiddenTree, accentHeading)[1], nil, source .. " hides solo Signal accent heading")
  equal(byKey(hiddenTree, "glass.ring.accent:row")[1], nil, source .. " hides Accent strength row")
  for _, kept in ipairs({ bandHeading, lightHeading, attentionHeading, "glass.ring.edgeTint:row", "glass.attention.intensity:row" }) do
    assert(byKey(hiddenTree, kept)[1], source .. " keeps " .. kept)
  end
end

-- Live switch from familiar to manual hides the row and solo heading at once;
-- a rejected write reconciling back to familiar restores both.
local accentSwitch = gatedAccentRing("familiar")
local accentSwitchTree = renderModel(accentSwitch)
sourceCell(accentSwitchTree).children[2].props.onChange(2)
equal(byKey(host.rendered, accentHeading)[1], nil, "switching to manual hides solo Signal accent heading at once")
equal(byKey(host.rendered, "glass.ring.accent:row")[1], nil, "switching to manual hides Accent strength at once")
host.commandCallback({ exitCode = 1, stdout = "", stderr = "rejected" })
for _, param in ipairs(accentSwitch.params) do
  if param.key == "glass.ring.colorSource" then param.value = "familiar" end
end
host.described(host.describeOk())
assert(byKey(host.rendered, accentHeading)[1], "rollback to familiar restores solo Signal accent heading")
assert(byKey(host.rendered, "glass.ring.accent:row")[1], "rollback to familiar restores Accent strength")

-- Presentation-only gate: a hidden edited Accent strength still counts in
-- Ring's section revert and neutralize buttons.
local hiddenEdited = renderModel(gatedAccentRing("noctalia", true))
equal(byKey(hiddenEdited, "glass.ring.accent:row")[1], nil, "edited Accent strength still hides under noctalia")
local hasRingRevert, hasRingNeutral = false, false
for _, button in ipairs(collect(hiddenEdited, "button")) do
  if button.props.tooltip == "Revert section (1)" and button.props.opacity == 1.0 then hasRingRevert = true end
  if button.props.tooltip == "Neutralize section (1)" and button.props.opacity == 1.0 then hasRingNeutral = true end
end
assert(hasRingRevert, "hidden edited Accent strength still counts in Ring revert")
assert(hasRingNeutral, "hidden edited Accent strength still counts in Ring neutralize")

-- Keyboard focus walk skips hidden Accent strength under noctalia and visits
-- it under familiar.
local function visitedFocusKeys(model)
  renderModel(model)
  local seen = {}
  for _ = 1, 12 do
    onKey("j", true)
    for _, row in ipairs(collect(host.rendered, "row")) do
      if row.props.fill == "primary/0.12" and row.props.key then seen[row.props.key] = true end
    end
  end
  return seen
end
local nocVisited = visitedFocusKeys(gatedAccentRing("noctalia"))
equal(nocVisited["glass.ring.accent"], nil, "keyboard focus skips hidden Accent strength under noctalia")
assert(nocVisited["glass.ring.beamSpeed"], "keyboard focus still reaches Ring's visible sliders")
assert(nocVisited["glass.attention.intensity"], "keyboard focus still reaches Attention light sliders")
local famVisited = visitedFocusKeys(gatedAccentRing("familiar"))
assert(famVisited["glass.ring.accent"], "keyboard focus visits Accent strength under familiar")
end)()

-- A full render costs 10-14 ms of the host's 25 ms per-callback CPU budget in
-- the real shell, and three overruns in a row disable the panel until reload.
-- No callback may render twice, and the idle re-read must cost nothing when
-- describe answers what is already on screen.
;(function()
  renderModel(profileModel())
  local title = collect(host.rendered, "toggle")[1]
  title.props.onChange(false)
  host.renders = 0
  host.commandCallback({exitCode = 0, stdout = ""})
  equal(host.renders, 1, "a drained write that triggers the refresh renders once, not once more inside refresh")
  equal(host.commands[#host.commands], Shell.command({ "prism", "describe", "--json" }))

  host.renders = 0
  host.described(host.describeOk())
  equal(host.renders, 1, "an accepted describe renders once")

  host.renders = 0
  update(); update()
  equal(host.commands[#host.commands], Shell.command({ "prism", "describe", "--json" }))
  equal(host.renders, 0, "the second-tick refresh launches describe without rendering")

  local unchanged = { exitCode = 0, stdout = '{"unchanged":true}' }
  host.described(unchanged)
  update(); update()
  host.renders, host.decodes = 0, 0
  host.described(unchanged)
  equal(host.decodes, 0, "an unchanged describe is not decoded again")
  equal(host.renders, 0, "an unchanged describe does not rebuild the tree")

  collect(host.rendered, "toggle")[1].props.onChange(true)
  host.commandCallback({exitCode = 0, stdout = ""})
  host.renders, host.decodes = 0, 0
  host.described(unchanged)
  equal(host.decodes, 1, "a write since the model was shown makes the same answer authoritative again")
  equal(host.renders, 1)

  update(); update()
  host.described({ exitCode = 1, stdout = "", stderr = "boom" })
  assert(collect(host.rendered, "label")[1].props.text ~= nil, "fixture: the failed describe shows its error")
  update(); update()
  host.renders = 0
  host.described(unchanged)
  equal(host.renders, 1, "an unchanged answer still clears the error a failed describe left")
  equal(collect(host.rendered, "label")[1].props.text, nil)

  host.renders = 0
  onClose()
  onOpen({})
  equal(host.renders, 1, "opening renders at once, before describe answers")
end)()

;(function()
-- The host reuses a keyed row and changes its fill only when the new tree
-- names one, so a row the focus left must say transparent, not omit the fill.
renderModel(layeredModel())
onKey("j", true)
onKey("j", true)
for _, key in ipairs({ "compositor.gaps", "glass.inactive.roughness", "glass.roughness" }) do
  equal(cellFor(host.rendered, key).props.fill, "primary/0", key .. " clears the highlight explicitly")
end
equal(cellFor(host.rendered, "glass.ior").props.fill, "primary/0.12")

-- One render per gesture: a full render costs 10-14 ms in the host against a
-- 25 ms callback budget, so a second render in the same callback can trip it.
local function rendersOf(action)
  host.renders = 0
  action()
  return host.renders
end
local editsModel = twoEdits()
renderModel(editsModel)
equal(rendersOf(function() onKey("ctrl+s", true) end), 1, "ctrl+s keep renders once")
host.commandCallback({ exitCode = 0, stdout = "" })
host.described(host.describeOk())

local saveTree = renderModel(profileModel())
glyphButton(saveTree, "device-floppy").props.onClick()
collect(host.rendered, "input")[1].props.onChange("noon")
equal(rendersOf(function() onKey("ctrl+s", true) end), 1, "ctrl+s save-as renders once")
host.commandCallback({ exitCode = 0, stdout = "" })
host.described(host.describeOk())

local renameTree = renderModel(profileModel({ active = { profile = "dusk", wallpaper = { id = "f8eb0556", path = "/pics/a.jpg" } } }))
glyphButton(renameTree, "pencil").props.onClick()
collect(host.rendered, "input")[1].props.onChange("dusk2")
equal(rendersOf(function() onKey("ctrl+s", true) end), 1, "ctrl+s rename renders once")
host.commandCallback({ exitCode = 0, stdout = "" })
host.described(host.describeOk())

local replaceTree = renderModel(profileModel())
glyphButton(replaceTree, "device-floppy").props.onClick()
collect(host.rendered, "input")[1].props.onChange("dusk")
onKey("ctrl+s", true) -- a taken name becomes the replace question
local replace
for _, button in ipairs(collect(host.rendered, "button")) do
  if button.props.text == "Replace" then replace = button end
end
assert(replace, "a taken name asks before replacing")
equal(rendersOf(replace.props.onClick), 1, "replace renders once")
end)()

;(function()
  -- A render reads the structure the accepted describe built; it does not
  -- rebuild the rack or the sections.
  renderModel(layeredModel())
  local realRack, realSections = Presentation.rack, Presentation.sections
  local rackCalls, sectionCalls = 0, 0
  Presentation.rack = function(...) rackCalls = rackCalls + 1; return realRack(...) end
  Presentation.sections = function(...) sectionCalls = sectionCalls + 1; return realSections(...) end
  onKey("F1", true)
  onKey("F1", true)
  Presentation.rack, Presentation.sections = realRack, realSections
  equal(rackCalls, 0, "a render reuses the accepted rack")
  equal(sectionCalls, 0, "a render reuses the accepted sections")

  -- Handlers in a tree drawn before a describe act on the model that describe
  -- brought, never on the tables they were built with.
  host.copies = true
  local oldTree = renderModel(twoEdits())
  local old = host.lastDecoded
  host.described(host.describeOk())
  local new = host.lastDecoded
  assert(old ~= new, "fixture: the second describe decoded fresh tables")
  local function param(m, key)
    for _, candidate in ipairs(m.params) do if candidate.key == key then return candidate end end
  end

  local iorReset
  for _, button in ipairs(collect(cellFor(oldTree, "glass.ior"), "button")) do
    if button.props.glyph == "restore" then iorReset = button end
  end
  iorReset.props.onClick()
  equal(host.commands[#host.commands], Shell.command({ "prism", "unset", "glass.ior" }))
  equal(param(new, "glass.ior").edited, false, "the reset reverts the current model")
  equal(param(old, "glass.ior").edited, true, "and leaves the drawn-from tables alone")

  byKey(oldTree, "backdrop:light")[1].props.onClick()
  equal(param(new, "glass.bypass.backdrop").value, true, "the light writes the current bypass")
  equal(param(old, "glass.bypass.backdrop").value, false)

  collect(oldTree, "toggle")[2].props.onChange(false) -- the Focus header toggle
  equal(param(new, "glass.focusSplit").value, false, "a section toggle writes the current param")
  equal(param(old, "glass.focusSplit").value, true)

  -- Glass and Focus each hold one edit; the Focus rack comes after Glass, so
  -- the last match is its revert.
  local sectionRevert
  for _, button in ipairs(collect(oldTree, "button")) do
    if button.props.tooltip == "Revert section (1)" then sectionRevert = button end
  end
  sectionRevert.props.onClick()
  equal(param(new, "glass.roughness").edited, false, "a section reset reverts the current params")
  equal(param(old, "glass.roughness").edited, true)
  host.copies = false
end)()

;(function()
  -- The decode and validation spend much of the describe's callback, so its
  -- render waits for the next frame tick and that tick's own budget.
  renderModel(layeredModel())
  host.renders = 0
  update(); update()
  host.rawDescribed(host.describeOk())
  equal(host.renders, 0, "a changed describe does not render in its own callback")
  equal(host.frameTick, true, "it asks for the next frame tick instead")
  onFrameTick(16)
  equal(host.renders, 1, "the next frame tick renders it once")
  equal(host.frameTick, false, "with no drag and nothing pending the tick stops")
  onFrameTick(16)
  equal(host.renders, 1, "a tick with nothing pending renders nothing")

  update(); update()
  host.rawDescribed({ exitCode = 1, stdout = "", stderr = "boom" })
  equal(host.renders, 1, "an error describe also waits for the tick")
  onFrameTick(16)
  equal(collect(host.rendered, "label")[1].props.text, "boom")

  -- Closing with a render pending leaves no tick behind; reopening renders once.
  renderModel(layeredModel())
  update(); update()
  host.rawDescribed(host.describeOk())
  equal(host.frameTick, true)
  onClose()
  equal(host.frameTick, false, "a closed panel keeps no tick for a pending render")
  host.renders = 0
  onOpen({})
  equal(host.renders, 1, "reopening renders the accepted model once")

  -- A describe that lands mid-drag is stale and held back; the release renders
  -- once and nothing is left ticking.
  renderModel(layeredModel())
  local gaps = byKey(host.rendered, "compositor.gaps:slider")[1]
  gaps.props.onChange(gaps.props.value + 5)
  equal(host.frameTick, true, "a drag ticks")
  host.rawDescribed(host.describeOk())
  host.renders = 0
  gaps.props.onDragEnd()
  equal(host.renders, 1, "the release renders once")
  equal(host.frameTick, false, "and nothing is left pending")

  -- A control the last describe removed acts on nothing, even before that
  -- describe's render replaces it.
  local staleTree = renderModel(layeredModel())
  local staleGaps = byKey(staleTree, "compositor.gaps:slider")[1]
  local without = layeredModel()
  table.remove(without.params, 2) -- compositor.gaps
  host.model = without
  update(); update()
  host.rawDescribed(host.describeOk())
  local before = #host.commands
  staleGaps.props.onChange(staleGaps.props.value + 5)
  staleGaps.props.onDragEnd()
  equal(#host.commands, before, "a removed control writes nothing")
  equal(host.frameTick, true, "only the describe's own render is waiting")

  -- So does the reset of a section the last describe removed.
  local sectionTree = renderModel(twoEdits())
  local glassRevert
  for _, button in ipairs(collect(sectionTree, "button")) do
    if button.props.tooltip == "Revert section (1)" then glassRevert = button; break end
  end
  local withoutGlass = twoEdits()
  for index = #withoutGlass.params, 1, -1 do
    if withoutGlass.params[index].ui.group == "Glass" then table.remove(withoutGlass.params, index) end
  end
  host.model = withoutGlass
  update(); update()
  host.rawDescribed(host.describeOk())
  local beforeReset = #host.commands
  glassRevert.props.onClick()
  equal(#host.commands, beforeReset, "a removed section's reset writes nothing")

  -- The keyboard walk holds the last render's tables. A nudge between a describe
  -- and its render steps from the value that describe brought.
  renderModel(layeredModel())
  onKey("j", true); onKey("j", true) -- glass.ior, drawn at 1.5
  local moved = layeredModel()
  moved.params[3].value = 1.8
  host.model = moved
  update(); update()
  host.rawDescribed(host.describeOk())
  onKey("l", true)
  equal(host.commands[#host.commands], Shell.command(Queue.argvFor({ verb = "set", key = "glass.ior", value = 1.81 })),
    "the nudge steps from the accepted 1.8, not the drawn 1.5")

  -- Keep from a tree drawn before a describe clears the edits the model now holds.
  local keepTree = renderModel(twoEdits())
  local oldKeep = glyphButton(keepTree, "bookmark")
  host.model = twoEdits()
  update(); update()
  host.rawDescribed(host.describeOk())
  oldKeep.props.onClick()
  assert(labelSet(host.rendered)["No edits"], "Keep clears the edits of the model now held")
end)()

;(function()
  -- An outstanding describe may finish after close. Keep the accepted model
  -- for reopen without reviving the closed panel's frame ticks.
  host.model = layeredModel()
  host.model.params[3].value = 1.8
  H.load("panel.luau")
  onOpen({})
  onClose()
  host.renders = 0
  host.rawDescribed(host.describeOk())
  equal(host.frameTick, false, "a late successful describe keeps closed panel ticks stopped")
  equal(host.renders, 0, "a late successful describe does not draw the closed panel")
  onOpen({})
  equal(host.renders, 1, "reopen draws the model accepted after close once")
  equal(byKey(host.rendered, "glass.ior:slider")[1].props.value, 1.8,
    "reopen uses the model accepted after close")
  equal(host.frameTick, false, "reopen consumes the late describe's pending render")

  renderModel(layeredModel())
  update(); update()
  onClose()
  host.renders = 0
  host.rawDescribed({ exitCode = 1, stdout = "", stderr = "late failure" })
  equal(host.frameTick, false, "a late failed describe keeps closed panel ticks stopped")
  equal(host.renders, 0, "a late failed describe does not draw the closed panel")
  onOpen({})
  equal(host.renders, 1, "reopen after a late failure draws the held model once")
  equal(byKey(host.rendered, "glass.ior:slider")[1].props.value, 1.5,
    "reopen after a late failure keeps the accepted model")
  equal(collect(host.rendered, "label")[1].props.text, nil,
    "reopen clears the late error as a fresh gesture")
  equal(host.frameTick, false, "reopen after a late failure leaves no pending tick")
end)()
