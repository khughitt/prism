-- The profile row and the edits row: load, save, rename, delete, and where
-- edits are kept.
local H = dofile((arg[0]:match("(.*/)") or "") .. "panel_host.lua")
local host = H.host
local equal, collect, buttonsByGlyph, glyphButton, textButton = H.equal, H.collect, H.buttonsByGlyph, H.glyphButton, H.textButton
local labelSet, errorBanner, selectWithOption, renderModel, layeredModel = H.labelSet, H.errorBanner, H.selectWithOption, H.renderModel, H.layeredModel
local profileModel, twoEdits, Shell = H.profileModel, H.twoEdits, H.Shell

-- Loading and clearing both run through the one selector.
local profileTree = renderModel(profileModel())
local selector = selectWithOption(profileTree, "Default")
assert(selector, "the panel offers a profile selector")
equal(selector.props.options, { "Default", "dawn", "dusk" })
equal(selector.props.selectedIndex, 0)
selector.props.onChange(2)
equal(host.commands[#host.commands], Shell.command({ "prism", "context", "activate", "profile", "dusk" }))

local loadedTree = renderModel(profileModel({ active = { profile = "dusk" } }))
equal(selectWithOption(loadedTree, "Default").props.selectedIndex, 2)
selectWithOption(loadedTree, "Default").props.onChange(0)
equal(host.commands[#host.commands], Shell.command({ "prism", "context", "deactivate", "profile" }))

-- A pick is optimistic, like a slider edit: the render that follows it already
-- declares the picked index. Noctalia re-applies selectedIndex on every render,
-- so a render that still declared the old model's index would snap the
-- selector back to the old name for the whole activate round trip, compositor
-- reload included. The describe that follows reconciles either way.
local pickTree = renderModel(profileModel({ active = { profile = "dawn" } }))
equal(selectWithOption(pickTree, "Default").props.selectedIndex, 1)
selectWithOption(pickTree, "Default").props.onChange(2)
equal(selectWithOption(host.rendered, "Default").props.selectedIndex, 2, "the pick shows at once")
equal(host.commands[#host.commands], Shell.command({ "prism", "context", "activate", "profile", "dusk" }))
host.commandCallback({ exitCode = 1, stdout = "", stderr = "profile dusk: no such context" })
assert(host.commands[#host.commands]:find("describe", 1, true), "a failed activate still re-reads the model")
-- The harness decodes describe output to the fixture by reference, so hand it
-- a fresh model the way the real describe would.
host.model = profileModel({ active = { profile = "dawn" } })
host.described(host.describeOk())
equal(selectWithOption(host.rendered, "Default").props.selectedIndex, 1,
  "a failed activate is reconciled by the describe that follows")

local clearTree = renderModel(profileModel({ active = { profile = "dawn" } }))
selectWithOption(clearTree, "Default").props.onChange(0)
equal(selectWithOption(host.rendered, "Default").props.selectedIndex, 0, "clearing shows at once too")

-- Neutral lands in scratch above the profile, so nothing is cleared first.
local neutralTree = renderModel(profileModel({ active = { profile = "dawn" } }))
local wide = buttonsByGlyph(neutralTree, "baseline")[1]
assert(wide.props.tooltip:find("everything", 1, true), "the first baseline button is panel-wide")
local beforeWide = #host.commands
wide.props.onClick()
equal(#host.commands, beforeWide + 1, "one command")
equal(host.commands[#host.commands], Shell.command({ "prism", "reset", "neutral" }))
equal(selectWithOption(host.rendered, "Default").props.selectedIndex, 1, "the profile stays loaded")
host.commandCallback({ exitCode = 0, stdout = "" })
host.described(host.describeOk())

-- Save-as is one command: commit profile <name> snapshots the screen and
-- loads the new profile, so the selector shows it at once.
local function state_activeProfile()
  local picked = selectWithOption(host.rendered, "Default")
  return picked.props.options[picked.props.selectedIndex + 1]
end
local saveTree = renderModel(profileModel())
equal(#collect(saveTree, "input"), 0, "the name field stays out of the way until asked for")
glyphButton(saveTree, "device-floppy").props.onClick()
local nameField = collect(host.rendered, "input")[1]
assert(nameField, "the save button opens a name field")
nameField.props.onSubmit("noon")
equal(host.commands[#host.commands], Shell.command({ "prism", "commit", "profile", "noon",
  "--expect-look", "default", "--expect-wallpaper", "id:f8eb0556" }))
equal(state_activeProfile(), "noon", "the pick shows at once")
host.commandCallback({ exitCode = 0, stdout = "" })
assert(host.commands[#host.commands]:find("describe", 1, true), "a finished batch still re-reads the model")
host.described(host.describeOk())

-- A command error has to survive the refresh that follows it.
local failTree = renderModel(profileModel())
glyphButton(failTree, "device-floppy").props.onClick()
collect(host.rendered, "input")[1].props.onSubmit("noon")
host.commandCallback({ exitCode = 1, stdout = "", stderr = "disk full" })
host.described(host.describeOk())
local banner
for _, label in ipairs(collect(host.rendered, "label")) do
  if label.props.color == "error" and label.props.visible then banner = label.props.text end
end
equal(banner, "disk full", "a successful describe must not erase why the last command failed")

-- Names are checked before anything is queued.
local badTree = renderModel(profileModel())
glyphButton(badTree, "device-floppy").props.onClick()
local before = #host.commands
collect(host.rendered, "input")[1].props.onSubmit("a b")
equal(#host.commands, before, "an invalid name queues nothing")
local nameError
for _, label in ipairs(collect(host.rendered, "label")) do
  if label.props.color == "error" and (label.props.text or "") ~= "" then nameError = label.props.text end
end
assert((nameError or ""):find("letters", 1, true), "an invalid name says what a name may contain")

-- Delete follows the reset idiom: inert and dim with nothing loaded, live once
-- a profile is.
local deleteTree = renderModel(profileModel())
local trash = glyphButton(deleteTree, "trash")
assert(trash.props.opacity < 1.0, "delete is dim with no profile loaded")
local beforeDelete = #host.commands
trash.props.onClick()
equal(#host.commands, beforeDelete, "delete with nothing loaded enqueues nothing")


-- Deleting is asked about in place: Noctalia has no dialog, so the question is
-- a row where the name field would be, and only ever about the loaded profile.
local loadedDelete = renderModel(profileModel({ active = { profile = "dusk" } }))
local liveTrash = glyphButton(loadedDelete, "trash")
equal(liveTrash.props.opacity, 1.0)
local beforeConfirm = #host.commands
liveTrash.props.onClick()
equal(#host.commands, beforeConfirm, "delete asks before it acts")
assert(labelSet(host.rendered)["Delete profile dusk?"], "the question names the profile")
textButton(host.rendered, "Cancel").props.onClick()
equal(#host.commands, beforeConfirm, "cancel deletes nothing")
equal(labelSet(host.rendered)["Delete profile dusk?"], nil, "cancel closes the question")
glyphButton(host.rendered, "trash").props.onClick()
textButton(host.rendered, "Delete").props.onClick()
equal(host.commands[#host.commands], Shell.command({ "prism", "context", "delete", "profile", "dusk",
  "--expect-look", "profile:dusk", "--expect-wallpaper", "none" }))
equal(labelSet(host.rendered)["Delete profile dusk?"], nil, "a confirmed delete closes the question")

-- Saving under a name that already exists asks first. The loaded profile's own
-- name does not: every edit already lands there, so a resave replaces nothing
-- the user has not already seen.
local overwriteTree = renderModel(profileModel())
glyphButton(overwriteTree, "device-floppy").props.onClick()
local beforeOverwrite = #host.commands
collect(host.rendered, "input")[1].props.onSubmit("dawn")
equal(#host.commands, beforeOverwrite, "an existing name is not replaced without asking")
assert(labelSet(host.rendered)["Replace profile dawn?"], "the question names the profile")
equal(#collect(host.rendered, "input"), 0, "the question takes the name field's place")
textButton(host.rendered, "Cancel").props.onClick()
equal(#host.commands, beforeOverwrite, "cancel saves nothing")
equal(labelSet(host.rendered)["Replace profile dawn?"], nil, "cancel closes the question")
glyphButton(host.rendered, "device-floppy").props.onClick()
collect(host.rendered, "input")[1].props.onSubmit("dawn")
textButton(host.rendered, "Replace").props.onClick()
equal(host.commands[#host.commands], Shell.command({ "prism", "commit", "profile", "dawn",
  "--expect-look", "default", "--expect-wallpaper", "id:f8eb0556" }))
host.commandCallback({ exitCode = 0, stdout = "" })
host.described(host.describeOk())

-- Saving the loaded profile under its own name is the merging commit when
-- there are edits, and closes the field without a command when there are none.
local resaveTree = renderModel(profileModel({ active = { profile = "dusk" } }))
local beforeResave = #host.commands
glyphButton(resaveTree, "device-floppy").props.onClick()
collect(host.rendered, "input")[1].props.onSubmit("dusk")
equal(#host.commands, beforeResave, "nothing edited, nothing to commit")
equal(#collect(host.rendered, "input"), 0, "the field closes")
local editedModel = profileModel({ active = { profile = "dusk" } })
editedModel.params[3].layer, editedModel.params[3].held = "scratch", { "base", "scratch" }
renderModel(editedModel)
glyphButton(host.rendered, "device-floppy").props.onClick()
collect(host.rendered, "input")[1].props.onSubmit("dusk")
equal(host.commands[#host.commands], Shell.command({ "prism", "commit", "profile",
  "--expect-look", "profile:dusk", "--expect-wallpaper", "none" }), "with edits it is the merging commit")
host.commandCallback({ exitCode = 0, stdout = "" })
host.described(host.describeOk())


-- The edits row: the count, keep-in-look, keep-for-wallpaper, revert,
-- symmetric, neutral. Every button keeps the reset idiom.
local editsModel = twoEdits()
local editsTree = renderModel(editsModel)
assert(labelSet(editsTree)["2 edits"], "the edits row counts scratch")
local keep = glyphButton(editsTree, "bookmark")
equal(keep.props.tooltip, "Keep 2 edits in profile dusk")
equal(keep.props.opacity, 1.0)
keep.props.onClick()
equal(host.commands[#host.commands], Shell.command({ "prism", "commit", "profile",
  "--expect-look", "profile:dusk", "--expect-wallpaper", "id:f8eb0556" }))
equal(editsModel.params[3].edited, false, "the edits clear optimistically")
host.commandCallback({ exitCode = 0, stdout = "" })
host.described(host.describeOk())
local wallpaperEditsTree = renderModel(twoEdits())
local keepWall = glyphButton(wallpaperEditsTree, "photo-check")
equal(keepWall.props.tooltip, "Keep 2 edits for dusk + this wallpaper")
keepWall.props.onClick()
equal(host.commands[#host.commands], Shell.command({ "prism", "commit", "wallpaper", "f8eb0556",
  "--expect-look", "profile:dusk", "--expect-wallpaper", "id:f8eb0556" }))
host.commandCallback({ exitCode = 0, stdout = "" })
host.described(host.describeOk())
local revertTree = renderModel(twoEdits())
local revert = buttonsByGlyph(revertTree, "restore")[1]
equal(revert.props.tooltip, "Revert 2 edits")
revert.props.onClick()
equal(host.commands[#host.commands], Shell.command({ "prism", "reset", "revert" }))
host.commandCallback({ exitCode = 0, stdout = "" })
host.described(host.describeOk())

local defaultEdits = profileModel({ active = {} })
defaultEdits.params[3].layer, defaultEdits.params[3].held = "scratch", { "scratch" }
local defaultTree = renderModel(defaultEdits)
equal(glyphButton(defaultTree, "bookmark").props.tooltip, "Keep 1 edit in Default")
glyphButton(defaultTree, "bookmark").props.onClick()
equal(host.commands[#host.commands], Shell.command({ "prism", "commit", "base",
  "--expect-look", "default", "--expect-wallpaper", "none" }))
host.commandCallback({ exitCode = 0, stdout = "" })
host.described(host.describeOk())
local noWall = glyphButton(defaultTree, "photo-check")
assert(noWall.props.opacity < 1.0, "no wallpaper on screen, so keep-for-wallpaper is inert")
equal(noWall.props.tooltip, "No wallpaper on screen")
local beforeNoWall = #host.commands
noWall.props.onClick()
equal(#host.commands, beforeNoWall)

local cleanTree = renderModel(profileModel({ active = {} }))
assert(labelSet(cleanTree)["No edits"], "an empty scratch says so")
assert(glyphButton(cleanTree, "bookmark").props.opacity < 1.0)
equal(glyphButton(cleanTree, "bookmark").props.tooltip, "Nothing to keep")

-- Rename follows the reset idiom and reuses the name field, seeded with the
-- current name. A taken name is refused here, the way the store refuses it,
-- and the same name is a no-op that just closes the field.
local renameTree = renderModel(profileModel())
local pencil = glyphButton(renameTree, "pencil")
assert(pencil, "the profile row offers a rename button")
assert(pencil.props.opacity < 1.0, "rename is dim with no profile loaded")
pencil.props.onClick()
equal(#collect(host.rendered, "input"), 0, "rename with nothing loaded opens nothing")

local loadedRename = renderModel(profileModel({ active = { profile = "dusk" } }))
local livePencil = glyphButton(loadedRename, "pencil")
equal(livePencil.props.opacity, 1.0)
local beforeRename = #host.commands
livePencil.props.onClick()
local renameField = collect(host.rendered, "input")[1]
assert(renameField, "rename opens the name field")
equal(renameField.props.value, "dusk", "the field starts from the current name")
renameField.props.onSubmit("dawn")
equal(#host.commands, beforeRename, "a taken name queues nothing")
assert((errorBanner(host.rendered) or ""):find("already", 1, true), "a taken name says so")
assert(collect(host.rendered, "input")[1], "the field stays open to try again")
collect(host.rendered, "input")[1].props.onSubmit("dusk")
equal(#host.commands, beforeRename, "the same name changes nothing")
equal(#collect(host.rendered, "input"), 0, "and closes the field")
glyphButton(host.rendered, "pencil").props.onClick()
collect(host.rendered, "input")[1].props.onSubmit("noon")
equal(host.commands[#host.commands], Shell.command({ "prism", "context", "rename", "profile", "dusk", "noon",
  "--expect-look", "profile:dusk", "--expect-wallpaper", "none" }))
equal(#collect(host.rendered, "input"), 0, "a queued rename closes the field")

-- Enter is not the only submit: it needs keyboard focus, so the check beside
-- the field hands commitName the text onChange tracked.
local clickSave = renderModel(profileModel())
glyphButton(clickSave, "device-floppy").props.onClick()
local clickSaveField = collect(host.rendered, "input")[1]
clickSaveField.props.onChange("noon")
local check = glyphButton(host.rendered, "check")
assert(check, "the field has a submit button beside it")
check.props.onClick()
equal(host.commands[#host.commands], Shell.command({ "prism", "commit", "profile", "noon",
  "--expect-look", "default", "--expect-wallpaper", "id:f8eb0556" }),
  "the check submits what onChange tracked")
equal(#collect(host.rendered, "input"), 0, "a clicked save closes the field")

local clickRename = renderModel(profileModel({ active = { profile = "dusk" } }))
glyphButton(clickRename, "pencil").props.onClick()
collect(host.rendered, "input")[1].props.onChange("noon")
glyphButton(host.rendered, "check").props.onClick()
equal(host.commands[#host.commands], Shell.command({ "prism", "context", "rename", "profile", "dusk", "noon",
  "--expect-look", "profile:dusk", "--expect-wallpaper", "none" }),
  "the check submits a rename too")

-- While a mode's field is open its icon stops offering that mode and is a
-- plain cancel instead; the other mode's icon still switches.
local cancelTree = renderModel(profileModel({ active = { profile = "dusk" } }))
glyphButton(cancelTree, "device-floppy").props.onClick()
local openCancel = glyphButton(host.rendered, "x")
assert(openCancel, "the open mode's icon becomes a cancel")
equal(openCancel.props.tooltip, "Cancel")
assert(glyphButton(host.rendered, "device-floppy") == nil, "no save affordance while its field is open")
assert(glyphButton(host.rendered, "pencil"), "the other mode still offers its switch")
openCancel.props.onClick()
equal(#collect(host.rendered, "input"), 0, "the cancel closes the field")
glyphButton(host.rendered, "pencil").props.onClick()
local renameCancel = glyphButton(host.rendered, "x")
assert(renameCancel, "rename's icon becomes a cancel too")
renameCancel.props.onClick()
equal(#collect(host.rendered, "input"), 0, "and closes the rename field")

-- The save and rename buttons share one field, so opening one closes the
-- other, and either closes a pending question. The field's key carries the
-- mode: Noctalia seeds an uncontrolled input once per slot, so the switch
-- must create a fresh slot or rename would keep save's buffer.
local switchTree = renderModel(profileModel({ active = { profile = "dusk" } }))
glyphButton(switchTree, "trash").props.onClick()
assert(labelSet(host.rendered)["Delete profile dusk?"])
glyphButton(host.rendered, "device-floppy").props.onClick()
equal(labelSet(host.rendered)["Delete profile dusk?"], nil, "opening the name field drops the question")
equal(collect(host.rendered, "input")[1].props.value, "", "save starts from an empty name")
equal(collect(host.rendered, "input")[1].props.key, "name-save", "save gets its own slot")
glyphButton(host.rendered, "pencil").props.onClick()
equal(collect(host.rendered, "input")[1].props.value, "dusk", "rename opens on a fresh slot seeded with the current name")
equal(collect(host.rendered, "input")[1].props.key, "name-rename", "rename gets a fresh slot, so the seed applies")
glyphButton(host.rendered, "x").props.onClick()
equal(#collect(host.rendered, "input"), 0, "the open mode's icon, now a plain cancel, closes it")


-- Actions retain the slots represented by their rendered controls even when
-- the mutable model changes before the click, submit, or confirmation.
;(function()
local staleKeepModel = profileModel({ active = { profile = "dawn", wallpaper = { id = "w1", path = "/w" } } })
staleKeepModel.params[3].layer, staleKeepModel.params[3].held = "scratch", { "scratch" }
local staleKeepTree = renderModel(staleKeepModel)
staleKeepModel.active.profile = "dusk"
glyphButton(staleKeepTree, "photo-check").props.onClick()
equal(host.commands[#host.commands], Shell.command({ "prism", "commit", "wallpaper", "w1",
  "--expect-look", "profile:dawn", "--expect-wallpaper", "id:w1" }))

local staleNameModel = profileModel({ active = { profile = "dawn", wallpaper = { id = "w1", path = "/w" } } })
renderModel(staleNameModel)
glyphButton(host.rendered, "pencil").props.onClick()
local staleNameField = collect(host.rendered, "input")[1]
staleNameModel.active.profile = "dusk"
staleNameField.props.onSubmit("NewName")
equal(host.commands[#host.commands], Shell.command({ "prism", "context", "rename", "profile", "dawn", "NewName",
  "--expect-look", "profile:dawn", "--expect-wallpaper", "id:w1" }))

local staleSaveModel = profileModel({ active = { profile = "dawn", wallpaper = { id = "w1", path = "/w" } } })
renderModel(staleSaveModel)
glyphButton(host.rendered, "device-floppy").props.onClick()
local staleSaveField = collect(host.rendered, "input")[1]
staleSaveModel.active.profile = "dusk"
staleSaveField.props.onSubmit("NewName")
equal(host.commands[#host.commands], Shell.command({ "prism", "commit", "profile", "NewName",
  "--expect-look", "profile:dawn", "--expect-wallpaper", "id:w1" }))

local staleReplaceModel = profileModel({ active = { profile = "dawn", wallpaper = { id = "w1", path = "/w" } } })
renderModel(staleReplaceModel)
glyphButton(host.rendered, "device-floppy").props.onClick()
collect(host.rendered, "input")[1].props.onSubmit("dusk")
local staleReplace = textButton(host.rendered, "Replace")
staleReplaceModel.active.profile = nil
staleReplace.props.onClick()
equal(host.commands[#host.commands], Shell.command({ "prism", "commit", "profile", "dusk",
  "--expect-look", "profile:dawn", "--expect-wallpaper", "id:w1" }))

local staleDeleteModel = profileModel({ active = { profile = "dawn", wallpaper = { id = "w1", path = "/w" } } })
renderModel(staleDeleteModel)
glyphButton(host.rendered, "trash").props.onClick()
local staleDelete = textButton(host.rendered, "Delete")
staleDeleteModel.active.profile = "dusk"
staleDelete.props.onClick()
equal(host.commands[#host.commands], Shell.command({ "prism", "context", "delete", "profile", "dawn",
  "--expect-look", "profile:dawn", "--expect-wallpaper", "id:w1" }))

local staleClearModel = layeredModel()
local staleClearTree = renderModel(staleClearModel)
staleClearModel.active.profile = "dusk"
glyphButton(staleClearTree, "eraser").props.onClick()
equal(host.commands[#host.commands], Shell.command({ "prism", "context", "clear", "wallpaper", "f8eb0556",
  "--expect-look", "default", "--expect-wallpaper", "id:f8eb0556" }))
end)()
