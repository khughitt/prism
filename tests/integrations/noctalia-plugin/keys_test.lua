-- The keyboard: chords, the focus walk, the nudge, the dice and the legend.
local H = dofile((arg[0]:match("(.*/)") or "") .. "panel_host.lua")
local host = H.host
local equal, collect, glyphButton, cellFor, labelSet = H.equal, H.collect, H.glyphButton, H.cellFor, H.labelSet
local selectWithOption, renderModel, layeredModel, profileModel, twoEdits = H.selectWithOption, H.renderModel, H.layeredModel, H.profileModel, H.twoEdits
local Presentation, Shell = H.Presentation, H.Shell

;(function()
-- Keys: the panel captures declared chords and dispatches them through one
-- table, so the manifest, onKey, and the conformance test cannot drift apart.
-- ctrl+s is the bookmark: it keeps the edits in the loaded look, profile or
-- Default, and with the name field open it submits the field instead.
local editsModel = twoEdits()
renderModel(editsModel)
local beforeSave = #host.commands
onKey("ctrl+s", false)
equal(#host.commands, beforeSave, "a release does nothing")
onKey("ctrl+s", true)
equal(host.commands[#host.commands], Shell.command({ "prism", "commit", "profile",
  "--expect-look", "profile:dusk", "--expect-wallpaper", "id:f8eb0556" }), "ctrl+s keeps the edits in the loaded profile")
equal(editsModel.params[3].edited, false, "the edits clear at once, as the bookmark clears them")
host.commandCallback({ exitCode = 0, stdout = "" })
host.described(host.describeOk())

local defaultEdits = profileModel({ active = {} })
defaultEdits.params[3].layer, defaultEdits.params[3].held = "scratch", { "scratch" }
renderModel(defaultEdits)
onKey("ctrl+s", true)
equal(host.commands[#host.commands], Shell.command({ "prism", "commit", "base",
  "--expect-look", "default", "--expect-wallpaper", "none" }), "with no profile loaded, Default is the look kept")
host.commandCallback({ exitCode = 0, stdout = "" })
host.described(host.describeOk())

renderModel(profileModel({ active = {} }))
local beforeClean = #host.commands
onKey("ctrl+s", true)
equal(#host.commands, beforeClean, "nothing edited, nothing to keep")

-- An open name field is what the user is saving: ctrl+s submits it, the way
-- Enter does, whichever mode opened it.
local saveTree = renderModel(profileModel())
glyphButton(saveTree, "device-floppy").props.onClick()
collect(host.rendered, "input")[1].props.onChange("noon")
onKey("ctrl+s", true)
equal(host.commands[#host.commands], Shell.command({ "prism", "commit", "profile", "noon",
  "--expect-look", "default", "--expect-wallpaper", "id:f8eb0556" }), "ctrl+s submits the save-as field")
equal(#collect(host.rendered, "input"), 0, "and closes it")
host.commandCallback({ exitCode = 0, stdout = "" })
host.described(host.describeOk())

local renameTree = renderModel(profileModel({ active = { profile = "dusk", wallpaper = { id = "f8eb0556", path = "/pics/a.jpg" } } }))
glyphButton(renameTree, "pencil").props.onClick()
collect(host.rendered, "input")[1].props.onChange("dusk2")
onKey("ctrl+s", true)
equal(host.commands[#host.commands], Shell.command({ "prism", "context", "rename", "profile", "dusk", "dusk2",
  "--expect-look", "profile:dusk", "--expect-wallpaper", "id:f8eb0556" }), "ctrl+s submits the rename field")
host.commandCallback({ exitCode = 0, stdout = "" })
host.described(host.describeOk())

equal(keyTable()["ctrl+s"], { action = "save" }, "the key table names the chord's action")
end)()

;(function()
-- Focus: j/k walk the sliders in draw order (Glass singles first, then the
-- rack's mix cells, unfocused left of focused), h/l step the focused one by
-- its own ui.step through the ordinary write path, and the edge is a no-op.
local function focusedCell(tree)
  for _, row in ipairs(collect(tree, "row")) do
    if row.props.fill == "primary/0.12" then return row.props.key end
  end
  return nil
end

renderModel(layeredModel())
equal(focusedCell(host.rendered), nil, "nothing is focused until a key asks")
onKey("j", true)
equal(focusedCell(host.rendered), "compositor.gaps", "j from nowhere focuses the first slider")
onKey("j", true)
equal(focusedCell(host.rendered), "glass.ior")
onKey("Down", true)
equal(focusedCell(host.rendered), "glass.inactive.roughness", "the unfocused mix cell is drawn first")
onKey("j", true)
equal(focusedCell(host.rendered), "glass.roughness")
onKey("j", true)
equal(focusedCell(host.rendered), "glass.roughness", "j at the last slider stays put")
onKey("k", true)
onKey("k", true)
onKey("Up", true)
equal(focusedCell(host.rendered), "compositor.gaps")
onKey("k", true)
equal(focusedCell(host.rendered), "compositor.gaps", "k at the first slider stays put")

onKey("j", true) -- glass.ior, value 1.5, step 0.01
onKey("l", true)
equal(host.commands[#host.commands], Shell.command({ "prism", "set", "glass.ior", "1.51" }), "l steps up by ui.step")
host.commandCallback({ exitCode = 0, stdout = "" })
onKey("Left", true)
equal(host.commands[#host.commands], Shell.command({ "prism", "set", "glass.ior", "1.5" }), "Left steps back down")
host.commandCallback({ exitCode = 0, stdout = "" })
equal(cellFor(host.rendered, "glass.ior").children[1].children[1].props.text, "1.5", "the row shows the nudged value")
host.described(host.describeOk())

-- Arrows reach the panel before a focused field, so while the name field is
-- open the walk and the nudge stand down rather than act behind it.
local namingTree = renderModel(profileModel())
onKey("j", true)
glyphButton(namingTree, "device-floppy").props.onClick()
local beforeNaming = #host.commands
onKey("Right", true)
onKey("Down", true)
equal(#host.commands, beforeNaming, "no nudge while the name field is open")
equal(focusedCell(host.rendered), "compositor.gaps", "no walk while the name field is open")

renderModel(layeredModel())
local beforeEdge = #host.commands
onKey("h", true)
equal(#host.commands, beforeEdge, "h with nothing focused writes nothing")
onKey("k", true) -- k from nowhere focuses the last slider
equal(focusedCell(host.rendered), "glass.roughness")
host.model.params[5].value = 1 -- at the top of its range
onKey("l", true)
equal(#host.commands, beforeEdge, "a nudge past the range edge writes nothing")
end)()

;(function()
-- Random rolls every available slider to a snapped value inside its range,
-- one set per slider, and shows the result at once. The dice button is the
-- same action for the pointer.
local rollTree = renderModel(layeredModel())
local beforeRoll = #host.commands
local before = {}
for _, param in ipairs(Presentation.visibleParams(host.model)) do before[param.key] = param.value end
onKey("r", true)
-- The FIFO launches one write at a time: the first set is in flight now, the rest
-- wait. Every slider already shows its rolled value, before any write lands.
equal(#host.commands, beforeRoll + 1, "one write in flight, the rest queued")
for _, param in ipairs(Presentation.visibleParams(host.model)) do
  if param.ui.control == "slider" then
    assert(param.value >= param.range[1] and param.value <= param.range[2], param.key .. " rolled out of range")
    equal(Presentation.snapValue(param.value, param.range, param.ui.step), param.value, param.key .. " rolled off its step")
    equal(param.edited, true, param.key .. " shows as an edit")
  else
    equal(param.value, before[param.key], param.key .. " is not a slider and must not roll")
  end
end
-- Drain: completing each write launches the next; the loop stops at the describe
-- refresh that follows the last set.
local rolled = {}
local index = beforeRoll + 1
while index <= #host.commands do
  local key, value = host.commands[index]:match("^'prism' 'set' '([^']+)' '([^']+)'$")
  if key == nil then break end
  rolled[key] = tonumber(value)
  index = index + 1
  host.commandCallback({ exitCode = 0, stdout = "" })
end
for _, param in ipairs(Presentation.visibleParams(host.model)) do
  if param.ui.control == "slider" then
    equal(rolled[param.key], param.value, param.key .. " wrote the value it shows")
  else
    equal(rolled[param.key], nil, param.key .. " is not a slider and must not roll")
  end
end
host.described(host.describeOk())
local dice = glyphButton(rollTree, "dice")
assert(dice, "the title row offers the dice")
equal(dice.props.tooltip, "Roll every slider (r)")

-- Digits load the nth named profile in the selector's (sorted) order, the way
-- a pick does: optimistic, one activate. A digit past the list is nothing.
renderModel(profileModel())
onKey("2", true)
equal(host.commands[#host.commands], Shell.command({ "prism", "context", "activate", "profile", "dusk" }))
equal(selectWithOption(host.rendered, "Default").props.selectedIndex, 2, "the pick shows at once")
host.commandCallback({ exitCode = 0, stdout = "" })
host.described(host.describeOk())
local beforeMissing = #host.commands
onKey("3", true)
equal(#host.commands, beforeMissing, "no third profile, nothing to load")
onKey("2", true)
equal(#host.commands, beforeMissing, "the loaded profile is not re-activated")

-- Help replaces the body until dismissed by the same keys; opening the panel
-- always starts on the controls.
renderModel(layeredModel())
onKey("shift+question", true)
assert(labelSet(host.rendered)["Keyboard shortcuts"], "? shows the legend")
equal(#collect(host.rendered, "slider"), 0, "the legend replaces the controls")
onKey("F1", true)
assert(not labelSet(host.rendered)["Keyboard shortcuts"], "F1 hides it again")
onKey("F1", true)
onClose()
onOpen({})
host.described(host.describeOk())
assert(not labelSet(host.rendered)["Keyboard shortcuts"], "reopening starts on the controls")

-- The chord table is complete and every entry has a handler.
local expectedChords = { "shift+question", "F1", "k", "Up", "j", "Down", "h", "Left", "l", "Right", "r", "ctrl+s",
  "1", "2", "3", "4", "5", "6", "7", "8", "9" }
local table_ = keyTable()
for _, chord in ipairs(expectedChords) do assert(table_[chord], "missing chord " .. chord) end
local count = 0
for _ in pairs(table_) do count = count + 1 end
equal(count, #expectedChords, "no chord beyond the declared set")
equal(table_["5"], { action = "select", arg = "profile 5" })
end)()
