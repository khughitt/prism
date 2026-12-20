local Presentation = require("./presentation.luau")
local Queue = require("./queue.luau")
local Shell = require("./shell.luau")
local Retain = require("./retain.luau")

local state = {
  open = false,
  model = nil,
  -- What the accepted describe fixes until the next one; see buildStructure.
  structure = nil,
  selectionPending = false,
  errorText = nil,
  queue = Queue.new(),
  batchAffectsParams = false,
  refreshPending = false,
  describeInvalidated = false,
  refreshAfterDrag = false,
  drag = nil,
  -- An accepted describe's render, waiting for the next frame tick.
  renderPending = false,
  -- The one name field, shared by save and rename: {mode, text}, or nil.
  naming = nil,
  -- A destructive action waiting for its answer: {kind, name}, or nil.
  confirm = nil,
  errorSticky = false,
  ticks = 0,
  sampleElapsedMs = 0,
  renderedSliderCorrection = nil,
  expanded = {},
  -- The key legend replaces the controls while true.
  help = false,
  -- The keyboard's current slider, by key, and the sliders in the order the
  -- last render drew them. Keyed so a refresh keeps it; rebuilt per render so
  -- a collapsed card simply drops out of the walk.
  focus = nil,
  focusOrder = {},
  -- Writes enqueued so far, and the describe output and write count the model
  -- on screen came from: an identical answer with no write since changes nothing.
  enqueued = 0,
  shownStdout = nil,
  shownEnqueued = 0,
}

local describeRunning = false
-- Noctalia Slider::setValue suppresses changes smaller than this epsilon.
local hostSliderEpsilon = 0.0001
-- Fixed row geometry. Every row reserves the same widths whether or not its
-- parameter has a value to show, so nothing moves when a value crosses its
-- default or a control changes state.
local labelColumnWidth = 150
local headColumnWidth = 190
local valueColumnWidth = 56
local cardPadding = 6
local inertOpacity = 0.35
-- A control that is unavailable, or a bypassed card, dims without going inert.
local dimOpacity = 0.55
local render
local refresh
local enqueue
local launch
local gates = {}
local attached = {}

-- Subtrees from earlier renders, each under the signature of what shaped it
-- (docs/noctalia-plugin.md). A full tree costs
-- more of the host's budget than one callback can spare, so a render rebuilds
-- only the units whose inputs changed.
local memo = Retain.new()
-- This render's signatures by memo id: a row, card, or header reuses its
-- cells' signatures instead of recomputing them.
local signatures = {}

-- Exposed to the tests, like keyTable: they clear it to compare a retained
-- render with a fresh one, and trace it to see what a render rebuilt.
function retainedMemo()
  return memo
end

local function gateOf(param, gateMap) return (gateMap or gates)[param.key] or "control" end
-- A read-only color is drawn beside its select, never as a row of its own.
local function rowHidden(param, gateMap) return gateOf(param, gateMap) ~= "control" end

-- A card expands only while it has at least one visible detail row or shared
-- control; empty cards and cards whose details are all gated out carry no
-- chevron or expanded state.
local function hasDetails(card, gateMap)
  for _, row in ipairs(card.rows) do
    if not rowHidden(row.focused, gateMap) then return true end
  end
  for _, param in ipairs(card.shared) do
    if not rowHidden(param, gateMap) then return true end
  end
  return false
end

-- Handlers name what they act on by key and look it up when they run: a
-- retained subtree can outlive the model its closures were built against. A
-- key the last describe removed has no control left to act on.
local function current(key)
  return state.structure.byKey[key]
end

-- Numbers print with every digit, so two values that differ never share a
-- signature.
local function sig(value)
  if type(value) == "number" then return string.format("%.17g", value) end
  return tostring(value)
end

-- A cell is what describe said of its param (the digest) and what the panel
-- changed since: the optimistic value and edit, the gate, keyboard focus, and
-- the read-only color drawn beside a gating select. A builder reads nothing
-- else; a new panel-side input goes here in the same change.
local function cellSignature(param)
  local id = "c:" .. param.key
  local found = signatures[id]
  if found ~= nil then return found end
  local color = attached[param.key]
  found = table.concat({
    state.structure.digest[param.key], sig(param.value), sig(param.edited), gateOf(param),
    sig(state.focus == param.key),
    color ~= nil and state.structure.digest[color.key] or "", color ~= nil and sig(color.value) or "",
  }, "\1")
  signatures[id] = found
  return found
end

-- The keyboard walks the sliders in the order the render lays them out. A
-- reused cell runs no builder, so the walk is collected by the render's own
-- traversal, never inside a builder.
local function noteFocus(param)
  if param.ui.control == "slider" and gateOf(param) ~= "effective" then
    state.focusOrder[#state.focusOrder + 1] = param
  end
end

-- The source pass runs once per output, so a device there has one amount.
local function perOutput(card) return card.scope == "output" end

local function noteCardFocus(card)
  if not perOutput(card) then noteFocus(card.mix.unfocused) end
  noteFocus(card.mix.focused)
  if state.expanded[card.device] ~= true then return end
  for _, row in ipairs(card.rows) do
    if not rowHidden(row.focused) then
      noteFocus(row.unfocused)
      noteFocus(row.focused)
    end
  end
  for _, param in ipairs(card.shared) do
    if not rowHidden(param) then noteFocus(param) end
  end
end

local function run(argv, callback)
  return noctalia.runAsync(Shell.command(argv), callback, 10000)
end

local function trimmed(value)
  return tostring(value or ""):match("^%s*(.-)%s*$")
end

local function resultError(result, label)
  if result.timedOut then return label .. " timed out" end
  if result.exitCode ~= 0 then
    local stderr = trimmed(result.stderr)
    return stderr ~= "" and stderr or label .. " exited " .. tostring(result.exitCode)
  end
  if result.stdoutTruncated or result.stderrTruncated then return label .. " output was truncated" end
  return nil
end

local function denseStringArray(value)
  if type(value) ~= "table" then return false end
  local count = 0
  for _ in pairs(value) do count = count + 1 end
  if count ~= #value then return false end
  for index = 1, #value do
    if type(value[index]) ~= "string" or value[index] == "" then return false end
  end
  return true
end

local function visibleParamError(param, index)
  if type(param.key) ~= "string" or param.key == "" then return "parameter " .. index .. " has no key" end
  if param.value == nil then return param.key .. " has no value" end
  if param.default == nil then return param.key .. " has no default" end
  if type(param.layer) ~= "string" then return param.key .. " has no layer" end
  if param.fallback == nil then return param.key .. " has no fallback" end
  if not denseStringArray(param.held) then return param.key .. " has no held layers" end
  if (param.neutral ~= nil) == (param.neutralize ~= nil) then
    return param.key .. " must declare exactly one of neutral and neutralize"
  end
  if param.neutralize ~= nil and param.neutralize ~= false then
    return param.key .. " has invalid neutralize value"
  end
  if type(param.ui.group) ~= "string" or param.ui.group == "" then return param.key .. " has no UI group" end
  if type(param.ui.order) ~= "number" then return param.key .. " has no UI order" end
  if param.effectiveDrag ~= nil and param.effectiveDrag ~= "live" and param.effectiveDrag ~= "release" then
    return param.key .. " has invalid drag behavior"
  end
  if param.effective ~= nil and (type(param.effective) ~= "table"
    or type(param.effective.value) ~= "string" or type(param.effective.from) ~= "string") then
    return param.key .. " has a malformed effective color"
  end
  if param.ui.control == "slider" then
    if type(param.range) ~= "table" or type(param.range[1]) ~= "number" or type(param.range[2]) ~= "number"
      or type(param.ui.step) ~= "number" or param.ui.step <= 0 then
      return param.key .. " has invalid slider metadata"
    end
  elseif param.ui.control == "select" then
    if type(param.values) ~= "table" then return param.key .. " has no select values" end
  elseif param.ui.control == "chain" then
    if type(param.value) ~= "table" then return param.key .. " has a malformed chain" end
  elseif param.ui.control ~= "toggle" and param.ui.control ~= "color" then
    return param.key .. " has unsupported control " .. tostring(param.ui.control)
  end
  return nil
end

-- The order is a ranking, so it has to be a dense list of distinct names. A
-- hole, a stray key, a non-string entry, or a repeat breaks provenance.
local function layerOrderError(layers)
  if type(layers) ~= "table" then return "prism describe returned no layer order" end
  if next(layers) == nil then return "prism describe returned no layer order" end
  if not denseStringArray(layers) then return "prism describe returned a malformed layer order" end
  local seen = {}
  for _, name in ipairs(layers) do
    if seen[name] then return "prism describe returned a malformed layer order" end
    seen[name] = true
  end
  return nil
end

-- No saved profiles is an empty list, not an absent field: an absent one would
-- draw an empty selector that looks like an answer.
local function profileListError(profiles)
  if type(profiles) ~= "table" then return "prism describe returned no profile list" end
  if not denseStringArray(profiles) then return "prism describe returned a malformed profile list" end
  return nil
end

-- What one accepted describe fixes until the next: the layout, the lookups
-- handlers resolve through when they run, every memo id the layout can use,
-- and the digest of each entry, which is what a retained subtree's signature
-- says describe reported. Digests are taken before markEdits adds the
-- panel's own fields.
local function buildStructure(model, title, rack, sections)
  local structure = {
    title = title, rack = rack, sections = sections,
    byKey = {}, cardById = {}, paramsOf = {}, digest = {}, ids = {},
  }
  local ids = structure.ids
  for _, param in ipairs(model.params) do
    structure.byKey[param.key] = param
    structure.digest[param.key] = noctalia.json.encode(param)
    ids["c:" .. param.key], ids["r:" .. param.key] = true, true
  end
  for _, devices in ipairs({ model.rack.devices, model.rack.unplaced or {} }) do
    for _, device in ipairs(devices) do
      local card = rack.byId[tostring(device.device)]
      structure.cardById[card.device] = card
      structure.digest["device:" .. card.device] = noctalia.json.encode(device)
      ids["h:" .. card.device], ids["d:" .. card.device] = true, true
      for _, row in ipairs(card.rows) do ids["m:" .. rack.group .. "\0" .. row.row] = true end
    end
  end
  structure.paramsOf[rack.group] = Presentation.rackParams(rack)
  ids["s:" .. rack.group] = true
  for _, section in ipairs(sections) do
    structure.paramsOf[section.name] = Presentation.sectionParams(section)
    ids["s:" .. section.name] = true
    for _, row in ipairs(section.rows) do
      if row.param == nil then ids["m:" .. section.name .. "\0" .. row.row] = true end
    end
  end
  return structure
end

local function validateModel(model)
  if type(model) ~= "table" or type(model.params) ~= "table" or #model.params == 0 then
    return "prism describe returned an invalid parameter array"
  end
  for key in pairs(model.params) do
    if type(key) ~= "number" or key < 1 or key > #model.params or key % 1 ~= 0 then
      return "prism describe returned an invalid parameter array"
    end
  end
  local orderError = layerOrderError(model.layers)
  if orderError then return orderError end
  local profileError = profileListError(model.profiles)
  if profileError then return profileError end
  -- describe always states the active slots, empty or not, so an absent object
  -- is a broken contract rather than "nothing is active".
  if type(model.active) ~= "table" then return "prism describe returned no active contexts" end
  local ranks = {}
  for index, name in ipairs(model.layers) do ranks[name] = index end
  for index, param in ipairs(model.params) do
    if type(param) ~= "table" or type(param.ui) ~= "table" or type(param.ui.control) ~= "string" then
      return "parameter " .. index .. " has invalid UI metadata"
    end
    if param.ui.control ~= "none" then
      local message = visibleParamError(param, index)
      if message then return message end
    end
    -- Every parameter is ranked, not only the drawn ones: a CLI-only parameter
    -- on an unknown layer is the same broken contract, just quieter. This sits
    -- after the visible checks so a drawn parameter missing `layer` outright
    -- still reports that, which is the older-CLI symptom the contract note
    -- names.
    if ranks[param.layer] == nil then
      return tostring(param.key) .. " reports layer " .. tostring(param.layer) .. " outside the layer order"
    end
    if not denseStringArray(param.held) then return tostring(param.key) .. " has no held layers" end
    for _, name in ipairs(param.held) do
      if ranks[name] == nil then
        return tostring(param.key) .. " is held in " .. tostring(name) .. ", outside the layer order"
      end
    end
  end
  local gatesOk, gatesError = pcall(Presentation.gates, model.params)
  if not gatesOk then return tostring(gatesError) end
  local titleOk, title = pcall(Presentation.titleParam, model.params)
  if not titleOk then return tostring(title) end
  local rackOk, rack = pcall(Presentation.rack, model)
  if not rackOk then return tostring(rack) end
  local sectionsOk, sections = pcall(Presentation.sections, model.params, model.rack.group)
  if not sectionsOk then return tostring(sections) end
  return nil, buildStructure(model, title, rack, sections)
end

local function finishRefresh()
  if state.drag or state.queue.inFlight ~= nil then return end
  if state.refreshPending or state.refreshAfterDrag then
    state.refreshPending = false
    state.refreshAfterDrag = false
    refresh()
  end
end

-- Edited means scratch holds the key. Nothing is ever shadowed: scratch is
-- the topmost layer, so every write shows. A row the wallpaper nudges is
-- marked so the user can see which rows a wallpaper changes.
local function markEdits(model)
  for _, param in ipairs(model.params) do
    local visible = param.ui.control ~= "none"
    param.edited = visible and Presentation.holds(param, "scratch")
    param.fromWallpaper = visible and param.layer == "wallpaper"
  end
end

-- Frame ticks run while a drag needs its throttled render or a describe's
-- render waits for its own callback.
local function syncFrameTick()
  if not state.open then return end
  panel.setNeedsFrameTick(state.drag ~= nil or state.renderPending)
end

local function described(result)
  describeRunning = false
  local invalidated = state.describeInvalidated or state.drag ~= nil
  state.describeInvalidated = false
  local message = resultError(result, "prism describe")
  -- The two-second re-read almost always answers what is already on screen.
  -- Decoding and rebuilding the tree for it costs most of the host's 25 ms
  -- per-callback CPU budget, so that answer is a no-op.
  if not message and not invalidated and state.errorText == nil
    and result.stdout == state.shownStdout and state.enqueued == state.shownEnqueued then
    finishRefresh()
    return
  end
  local model, structure
  if not message then
    local decodeError
    model, decodeError = noctalia.json.decode(result.stdout)
    if model == nil then message = decodeError or "prism describe returned invalid JSON" end
  end
  if not message then message, structure = validateModel(model) end

  if message then state.errorText = message end
  if invalidated then
    state.refreshAfterDrag = true
  elseif not message then
    markEdits(model)
    state.model = model
    state.structure = structure
    Retain.keep(memo, structure.ids)
    state.shownStdout = result.stdout
    state.shownEnqueued = state.enqueued
    state.selectionPending = false
    -- A command's error outlives the refresh it triggers. Clearing it here
    -- would flash the reason a profile would not load past the user and leave
    -- the panel looking fine.
    if not state.errorSticky then state.errorText = nil end
  end
  -- The decode and validation above already spent much of this callback's
  -- budget, so the render waits for the next frame tick and its own budget.
  state.renderPending = true
  syncFrameTick()
  finishRefresh()
end

refresh = function()
  -- A reopen must not snapshot an outstanding write; replay once after drain.
  if describeRunning or state.queue.inFlight ~= nil then
    state.refreshPending = true
    return
  end
  describeRunning = true
  state.describeInvalidated = state.drag ~= nil
  -- No render here: every caller renders once itself, and a second full render
  -- in the same callback overran the host's CPU budget and disabled the panel.
  if not run({"prism", "describe", "--json"}, described) then
    describeRunning = false
    state.errorText = "Failed to launch prism describe"
    render()
    finishRefresh()
  end
end

local function finishWrite(result, launchError)
  local message = launchError or resultError(result, "Prism command")
  if message then
    state.errorText = message
    state.errorSticky = true
  end

  local completed = state.queue.inFlight
  local shouldRefresh = Queue.shouldRefresh(state.batchAffectsParams, completed)
  local next = Queue.finish(state.queue)
  state.queue = next.state
  if next.launch then
    launch(next.launch)
  elseif next.drained then
    state.batchAffectsParams = false
    if shouldRefresh then state.refreshAfterDrag = true end
    finishRefresh()
  end
  render()
end

launch = function(item)
  if not run(Queue.argvFor(item), function(result) finishWrite(result, nil) end) then
    finishWrite(nil, "Failed to launch Prism command")
  end
end

enqueue = function(item)
  state.enqueued = state.enqueued + 1
  state.batchAffectsParams = state.batchAffectsParams or Queue.affectsParams(item)
  if state.queue.inFlight == nil then
    state.errorText = nil
    state.errorSticky = false
  end
  -- A describe already in flight would land over this write's optimistic
  -- change. Mark it stale the way beginDrag does; described() then keeps the
  -- current model and finishRefresh replays once the queue drains.
  if describeRunning then state.describeInvalidated = true end
  local result = Queue.enqueue(state.queue, item)
  state.queue = result.state
  if result.launch then launch(result.launch) end
end

local function updateParam(param, value)
  param.value = value
  param.edited = true
end

local function writeParam(key, value)
  local param = current(key)
  if param == nil then return end
  updateParam(param, value)
  enqueue({verb = "set", key = key, value = value, sample = false})
  render()
end

local function unsetParam(key)
  local param = current(key)
  if param == nil then return end
  param.value = param.fallback
  param.edited = false
  enqueue({verb = "unset", key = key})
  render()
end

-- What a reset covers, as the model now holds it: a section's or the rack's
-- params by group name, every visible param without one.
local function resetScope(group)
  if group == nil then return Presentation.visibleParams(state.model) end
  return state.structure.paramsOf[group]
end

local function resetAction(mode, group)
  return function()
    local params = resetScope(group)
    -- The section left with the last describe; its button is still on screen.
    if params == nil then return end
    for _, param in ipairs(params) do
      if mode == "revert" then
        if param.edited then param.value, param.edited = param.fallback, false end
      elseif mode == "neutral" and param.neutralize ~= false and param.value ~= param.neutral then
        updateParam(param, param.neutral)
      end
    end
    if mode == "symmetric" then
      for _, row in ipairs(Presentation.pairsOf(params)) do
        if row.focused.value ~= row.unfocused.value then updateParam(row.unfocused, row.focused.value) end
      end
    end
    enqueue({verb = "reset", mode = mode, group = group})
    render()
  end
end

-- A commit keeps every value and moves the edits into a persisted layer, so
-- the optimistic change is only that nothing is edited any more.
local function commitAction(item)
  item.expected = item.expected or Queue.captureSlots(state.model)
  return function()
    if state.selectionPending then return end
    for _, param in ipairs(Presentation.visibleParams(state.model)) do param.edited = false end
    if item.destination == "profile" and item.target ~= nil then
      state.selectionPending = true
      if not Presentation.profileExists(state.model, item.target) then
        state.model.profiles[#state.model.profiles + 1] = item.target
        table.sort(state.model.profiles)
      end
      state.model.active.profile = item.target
    end
    enqueue(item)
    render()
  end
end

local function beginDrag(key, sliderValue)
  local param = current(key)
  if param == nil then return end
  sliderValue = tonumber(sliderValue)
  local correction = state.renderedSliderCorrection
  if correction and correction.key == param.key
    and math.abs(sliderValue - correction.expectedPresentationValue) < hostSliderEpsilon then
    state.renderedSliderCorrection = nil
    return
  end
  -- Noctalia emits onChange when reconciliation applies the value we rendered.
  if math.abs(sliderValue - Presentation.toSliderValue(param.value, param)) < hostSliderEpsilon then return end
  local canonical = Presentation.canonicalFromSlider(sliderValue, param)
  if not state.drag or state.drag.key ~= param.key then
    state.drag = {
      key = param.key,
      value = canonical,
      sliderValue = sliderValue,
      originValue = param.value,
      pendingSample = nil,
      dirty = false,
    }
    state.sampleElapsedMs = 0
    if describeRunning then state.describeInvalidated = true end
    -- Every drag needs the tick, not only live-mode ones: it is what throttles
    -- the render below to one per frame instead of one per pointer-move event.
    syncFrameTick()
  else
    state.drag.value = canonical
    state.drag.sliderValue = sliderValue
  end
  updateParam(param, canonical)
  if param.effectiveDrag == "live" then
    state.drag.pendingSample = {verb = "set", key = param.key, value = canonical, sample = true}
  elseif param.effectiveDrag == "release" then
    state.drag.pendingSample = nil
  end
  -- A native slider can fire onChange far faster than the panel can render a
  -- full tree of sections and rack cards; rendering here on every event once
  -- blew the host's per-callback CPU budget and got the panel disabled.
  -- onFrameTick flushes this at most once per rendered frame instead.
  state.drag.dirty = true
end

local function endDrag(key)
  local drag = state.drag
  if not drag or drag.key ~= key then return end
  local param = current(key)
  -- ponytail: A pointer release after exactly Noctalia's 5% step is indistinguishable until it exposes interaction source.
  local canonical = Presentation.canonicalFromSliderStep(drag.sliderValue, drag.originValue, param)
  local correctedSliderValue
  if canonical ~= nil then
    drag.value = canonical
    updateParam(param, canonical)
    correctedSliderValue = Presentation.toSliderValue(canonical, param)
  end
  state.drag = nil
  state.sampleElapsedMs = 0
  enqueue({verb = "set", key = param.key, value = drag.value, sample = false})
  if correctedSliderValue ~= nil then
    state.renderedSliderCorrection = {key = param.key, expectedPresentationValue = correctedSliderValue}
  end
  render()
  state.renderedSliderCorrection = nil
  syncFrameTick()
end

local function selectIndex(param)
  for index, value in ipairs(param.values) do
    if value == param.value then return index - 1 end
  end
  return 0
end

local function selectOptions(param)
  local options = {}
  for index, value in ipairs(param.values) do options[index] = tostring(value) end
  return options
end

-- Always in the tree so the slider keeps its geometry during a drag.
local function resetButton(param, available)
  local key = param.key
  return ui.button({
    glyph = "restore",
    variant = "ghost",
    controlSize = "sm",
    opacity = param.edited and 1.0 or inertOpacity,
    tooltip = param.edited and "Revert edit" or "Not edited",
    enabled = available,
    onClick = function() local now = current(key); if now ~= nil and now.edited then unsetParam(key) end end,
  })
end

local function nativeControl(param, available)
  local key = param.key
  if param.ui.control == "toggle" then
    return ui.toggle({
      checked = param.value == true,
      enabled = available,
      onChange = function(value) writeParam(key, value == true or value == "true") end,
    })
  end
  if param.ui.control == "select" then
    return ui.select({
      options = selectOptions(param),
      selectedIndex = selectIndex(param),
      controlSize = "sm",
      enabled = available,
      onChange = function(index)
        local now = current(key)
        if now == nil then return end
        local value = now.values[(tonumber(index) or -1) + 1]
        if value == nil then
          state.errorText = "Prism returned an invalid selection index"
          render()
          return
        end
        writeParam(key, value)
      end,
    })
  end
  if param.ui.control == "slider" then
    return ui.slider({
      key = param.key .. ":slider",
      min = Presentation.sliderFrom(param),
      max = Presentation.sliderTo(param),
      step = Presentation.sliderStep(param),
      value = Presentation.toSliderValue(param.value, param),
      controlSize = "sm",
      flexGrow = 1,
      enabled = available,
      onChange = function(value) beginDrag(key, value) end,
      onDragEnd = function() endDrag(key) end,
    })
  end
  return ui.button({
    text = tostring(param.value),
    glyph = "palette",
    controlSize = "sm",
    enabled = available,
    onClick = function()
      local now = current(key)
      if now == nil then return end
      if not noctalia.openColorPicker(tostring(now.value), function(color)
        if color ~= nil then writeParam(key, color) end
      end) then
        state.errorText = "Failed to open the color picker"
        render()
      end
    end,
  })
end

-- Only buttons expose native tooltips, and their hit area needs a handler.
-- Expandable card titles toggle details; other names only expose hover help.
local function nameButton(text, param, onClick)
  return ui.button({
    key = param.key .. ":name", text = text,
    variant = "ghost", controlSize = "sm", contentAlign = "start", flexGrow = 1,
    tooltip = param.description or param.key,
    onClick = onClick or function() end,
  })
end

-- A wallpaper's nudge says where a value comes from, and Live is the mildest
-- of the three hints.
local function rowHint(params)
  for _, param in ipairs(params) do
    if param.effectiveDrag == nil then
      return ui.label({text = "Unavailable", fontSize = 11, color = "error"})
    end
  end
  for _, param in ipairs(params) do
    if param.fromWallpaper then
      return ui.label({text = "wallpaper", fontSize = 11, color = "on_surface_variant"})
    end
  end
  for _, param in ipairs(params) do
    if param.effectiveDrag == "live" then
      return ui.label({text = "Live", fontSize = 11, color = "on_surface_variant"})
    end
  end
  return nil
end

-- The leading column reserves one fixed span for the name and its help
-- target, shared by ordinary rows, cards, and the matrix header. Sized
-- spacers need explicit zero growth: the native spacer defaults to grow=1.
local function headCell(text, param, indent)
  indent = indent or 0
  local children = {}
  if indent > 0 then children[#children + 1] = ui.spacer({width = indent, flexGrow = 0}) end
  children[#children + 1] = nameButton(text, param)
  return ui.row({width = headColumnWidth, gap = 6, align = "center", opacity = 1.0}, children)
end

-- A color its source supplies: the swatch shows what the sink installed, and a
-- lock stands beside the select that chose the source. Only buttons carry a
-- tooltip, so the lock is an enabled button whose click does nothing.
local function sourceSwatch(color)
  return ui.box({
    width = 28, height = 16, radius = 4,
    fill = color.effective ~= nil and color.effective.value or nil,
    border = "on_surface_variant/0.4",
    borderWidth = 1,
  })
end

local function sourceLock(color)
  local effective = color.effective
  local tooltip = effective ~= nil
    and ("From " .. effective.from .. ", as of the last apply. Select the manual source to edit.")
    or "No rendered color: the tint is bypassed, glass is off, or prism has not applied this source yet."
  return ui.button({glyph = "lock", variant = "ghost", controlSize = "sm", tooltip = tooltip, onClick = function() end})
end

-- The card head's mix row cannot be hidden, so a read-only mix color keeps its
-- own swatch and lock in place of the picker.
local function readOnlyCell(param, grow)
  return ui.row({key = param.key, gap = 6, align = "center", flexGrow = grow, opacity = 1.0}, {
    ui.row({width = valueColumnWidth, justify = "end", align = "center"}, {sourceSwatch(param)}),
    sourceLock(param),
    ui.spacer({flexGrow = 1}),
  })
end

-- A control cell: formatted value, native control, and reset. Shared by the
-- single rows and both halves of a matrix row.
local function controlCell(param, grow)
  if gateOf(param) == "effective" then return readOnlyCell(param, grow) end
  local color = attached[param.key]
  local available = param.effectiveDrag ~= nil
  local formattedValue = param.ui.control == "slider" and Presentation.formatValue(param.value, param) or nil
  local focused = param.ui.control == "slider" and state.focus == param.key
  local children = {
    -- The native label ignores width. Its container reserves the value column,
    -- even when empty, so value length and control kind never shift the track.
    -- A color cell has no text there: the swatch is the value, and its border
    -- keeps a pale tint visible on a pale surface.
    ui.row({width = valueColumnWidth, justify = "end", align = "center"}, {
      color ~= nil and sourceSwatch(color) or param.ui.control == "color" and ui.box({
        width = 28, height = 16, radius = 4,
        fill = tostring(param.value),
        border = "on_surface_variant/0.4",
        borderWidth = 1,
      }) or ui.label({text = formattedValue or "", fontSize = 12, color = "on_surface_variant", maxWidth = valueColumnWidth, maxLines = 1, textAlign = "end"}),
    }),
    nativeControl(param, available),
  }
  if color ~= nil then children[#children + 1] = sourceLock(color) end
  -- Sliders absorb the cell's slack themselves; the other controls keep their
  -- natural width, so the slack goes here to hold the reset at the right edge.
  if param.ui.control ~= "slider" then children[#children + 1] = ui.spacer({flexGrow = 1}) end
  children[#children + 1] = resetButton(param, available)
  return ui.row({
    key = param.key, gap = 6, align = "center", flexGrow = grow, radius = 6,
    -- Always named: the host keeps a reused row's old fill when one is omitted.
    fill = focused and "primary/0.12" or "primary/0",
    opacity = 1.0,
  }, children)
end

local function retainedCell(param, grow)
  return Retain.get(memo, "c:" .. param.key, cellSignature(param) .. "\1" .. grow,
    function() return controlCell(param, grow) end)
end

local function paramRow(key, cells, hint)
  local children = {ui.row({gap = 8, align = "center"}, cells)}
  if hint then children[#children + 1] = ui.row({gap = 8, align = "center", justify = "end"}, {hint}) end
  return ui.column({key = key, gap = 2, paddingV = 2}, children)
end

-- A subgroup's name heads its rows; a name may say whom the rows reach.
local function subgroupHeading(group, name)
  return ui.row({key = group .. ":" .. name .. ":subgroup", paddingV = 2}, {
    ui.label({text = name, fontSize = 12, fontWeight = "bold", color = "on_surface_variant"}),
  })
end

local function singleRow(param, indent)
  return paramRow(param.key .. ":row", {
    headCell(param.ui.label or param.key, param, indent),
    retainedCell(param, 1),
  }, rowHint({param}))
end

-- The label heads both cells.
local function matrixRow(row, indent)
  return paramRow(row.row .. ":row", {
    headCell(row.row, row.focused, indent),
    retainedCell(row.unfocused, 1),
    ui.separator({orientation = "vertical", spacing = 4}),
    retainedCell(row.focused, 1),
  }, rowHint({row.focused, row.unfocused}))
end

local function retainedSingleRow(param, indent)
  return Retain.get(memo, "r:" .. param.key, sig(indent or 0) .. "\2" .. cellSignature(param),
    function() return singleRow(param, indent) end)
end

-- A matrix row's label is its focused half's ui.row, which that half's digest
-- covers.
local function retainedMatrixRow(row, indent)
  return Retain.get(memo, "m:" .. row.focused.ui.group .. "\0" .. row.row,
    sig(indent or 0) .. "\2" .. cellSignature(row.unfocused) .. "\2" .. cellSignature(row.focused),
    function() return matrixRow(row, indent) end)
end

-- Mirrors matrixRow's children exactly - fixed head, grow, separator, grow - so
-- each column title sits over the cell it names.
local function matrixHeader(group, inset)
  return ui.row({key = group .. ":columns", gap = 8, align = "center", paddingH = inset or 0}, {
    ui.spacer({width = headColumnWidth, flexGrow = 0}),
    ui.label({text = "Unfocused", fontSize = 12, color = "on_surface_variant", textAlign = "center", flexGrow = 1}),
    ui.separator({orientation = "vertical", spacing = 4}),
    ui.label({text = "Focused", fontSize = 12, color = "on_surface_variant", textAlign = "center", flexGrow = 1}),
  })
end

local detailIndent = 26
local lightWidth = 20

-- The light: family color while the device is active, grey and hollow while
-- its own bypass is set, hollow in the family color while the device it
-- requires is bypassed. A glyph in a clickable row, because a toggle carries
-- no tooltip and a button no color at the API this plugin declares. The click
-- is a plain set when available; an edited bypass shows a compact restore
-- button beside the light to issue unset without expanding the card.
local function lightRow(card)
  local device = card.device
  local available = card.bypass.effectiveDrag ~= nil
  local color = card.bypassed and "on_surface_variant" or Presentation.familyColors[card.family]
  local name = (card.bypassed or card.silenced) and "circle" or "circle-filled"
  return ui.row({
    key = card.device .. ":light", width = lightWidth, align = "center", justify = "center",
    opacity = available and 1.0 or dimOpacity,
    onClick = available and function()
      local now = state.structure.cardById[device]
      if now == nil or now.bypass.effectiveDrag == nil then return end
      writeParam(now.bypass.key, not (now.bypass.value == true))
    end or nil,
  }, {
    ui.glyph({name = name, size = 12, color = color}),
  })
end

-- Shown beside the light only while scratch holds an edit for this bypass.
local function bypassResetButton(card)
  local key = card.bypass.key
  local available = card.bypass.effectiveDrag ~= nil
  return ui.button({
    key = card.device .. ":bypass-reset",
    glyph = "restore",
    variant = "ghost",
    controlSize = "sm",
    opacity = 1.0,
    tooltip = "Revert bypass edit",
    enabled = available,
    onClick = function()
      local now = current(key)
      if now ~= nil and now.edited and now.effectiveDrag ~= nil then unsetParam(key) end
    end,
  })
end

-- The card's head spans the same fixed width as every other head cell, so the
-- mix cells line up under the matrix header: light, optional bypass reset,
-- optional chevron, name.
local function cardHead(card, expandable, expanded)
  local mix = card.mix
  local device = card.device
  local toggleExpanded = expandable and function()
    local now = state.structure.cardById[device]
    if now == nil or not hasDetails(now, Presentation.gates(state.model.params)) then return end
    state.expanded[device] = not (state.expanded[device] == true)
    render()
  end or nil
  local children = { lightRow(card) }
  if card.bypass.edited then children[#children + 1] = bypassResetButton(card) end
  if expandable then
    children[#children + 1] = ui.button({
      key = device .. ":chevron",
      glyph = expanded and "chevron-down" or "chevron-right",
      variant = "ghost",
      controlSize = "sm",
      tooltip = expanded and "Hide details" or "Show details",
      onClick = toggleExpanded,
    })
  end
  children[#children + 1] = nameButton(card.label, mix.focused, toggleExpanded)
  return ui.row({width = headColumnWidth, gap = 6, align = "center", opacity = 1.0}, children)
end

local function deviceDigest(card)
  return state.structure.digest["device:" .. card.device]
end

-- A card's place is read live: the digest only says where describe put it. The
-- card and its head both sign with this, so a render computes it once.
local function cardHeadSignature(card, expandable, expanded)
  local id = "h:" .. card.device
  local found = signatures[id]
  if found ~= nil then return found end
  found = table.concat({
    deviceDigest(card), card.site or "", card.index or "", card.family, card.scope or "",
    sig(expandable), sig(expanded), sig(card.bypassed), sig(card.silenced),
    cellSignature(card.bypass), cellSignature(card.mix.unfocused), cellSignature(card.mix.focused),
  }, "\2")
  signatures[id] = found
  return found
end

-- Where the unfocused amount would be, for a device with one amount per output.
local function sharedAmountCell()
  return ui.row({flexGrow = 1, align = "center"}, {
    ui.label({
      text = "One amount per output: this grain is shared by focused and unfocused glass",
      fontSize = 11, color = "on_surface_variant", maxWidth = 220, maxLines = 3,
    }),
  })
end

-- The light, optional bypass reset and chevron, name, and mix cells beside them.
local function retainedCardHead(card, expandable, expanded)
  return Retain.get(memo, "h:" .. card.device, cardHeadSignature(card, expandable, expanded), function()
    return ui.row({gap = 8, align = "center"}, {
      cardHead(card, expandable, expanded),
      perOutput(card) and sharedAmountCell() or retainedCell(card.mix.unfocused, 1),
      ui.separator({orientation = "vertical", spacing = 4}),
      retainedCell(card.mix.focused, 1),
    })
  end)
end

-- A card prints the labels of the devices that flatten it, so their digests
-- belong to its signature; the "|" part keeps that list apart from the rows.
local function cardSignature(card, expandable, expanded)
  local parts = { cardHeadSignature(card, expandable, expanded) }
  for _, entry in ipairs(card.attenuatedBy) do parts[#parts + 1] = deviceDigest(entry.card) end
  parts[#parts + 1] = "|"
  if expanded then
    for _, row in ipairs(card.rows) do
      parts[#parts + 1] = cellSignature(row.unfocused) .. "\2" .. cellSignature(row.focused)
    end
    for _, param in ipairs(card.shared) do parts[#parts + 1] = cellSignature(param) end
  end
  return table.concat(parts, "\3")
end

local function deviceCard(card, expandable, expanded)
  local mix = card.mix
  local children = { retainedCardHead(card, expandable, expanded) }
  local hint = rowHint(perOutput(card) and {card.bypass, mix.focused} or {card.bypass, mix.focused, mix.unfocused})
  if hint then children[#children + 1] = ui.row({gap = 8, align = "center", justify = "end"}, {hint}) end
  for _, entry in ipairs(card.attenuatedBy) do
    children[#children + 1] = ui.row({gap = 8, align = "center", justify = "end"}, {
      ui.label({
        text = mix.focused.ui.row .. " is flattened while " .. entry.card.label .. " is bypassed",
        fontSize = 11, color = "on_surface_variant",
      }),
    })
  end
  if expanded then
    for _, row in ipairs(card.rows) do
      if not rowHidden(row.focused) then children[#children + 1] = retainedMatrixRow(row, detailIndent) end
    end
    for _, param in ipairs(card.shared) do
      if not rowHidden(param) then children[#children + 1] = retainedSingleRow(param, detailIndent) end
    end
  end
  return ui.column({
    key = card.device .. ":card", gap = 2, paddingV = 4, paddingH = cardPadding, radius = 8,
    fill = Presentation.familyColors[card.family] .. "1f",
    opacity = card.bypassed and dimOpacity or 1.0,
  }, children)
end

local function retainedCard(card, expandable, expanded)
  return Retain.get(memo, "d:" .. card.device, cardSignature(card, expandable, expanded),
    function() return deviceCard(card, expandable, expanded) end)
end

local function resetModeButton(spec)
  return ui.button({
    glyph = spec.glyph,
    variant = "ghost",
    controlSize = "sm",
    enabled = spec.enabled ~= false,
    opacity = spec.count > 0 and 1.0 or inertOpacity,
    tooltip = spec.count > 0 and spec.active or spec.inert,
    onClick = function() if spec.enabled ~= false and spec.count > 0 then spec.act() end end,
  })
end

local function resetModeButtons(scope, group, params)
  local edited = Presentation.editedCount(params)
  local buttons = {resetModeButton({
    glyph = "restore", count = edited,
    active = scope == "everything" and ("Revert " .. edited .. (edited == 1 and " edit" or " edits"))
      or ("Revert " .. scope .. " (" .. edited .. ")"),
    inert = "No edits in this " .. scope,
    act = resetAction("revert", group),
  })}
  if #Presentation.pairsOf(params) > 0 then
    local differing = Presentation.symmetricCount(params)
    buttons[#buttons + 1] = resetModeButton({
      glyph = "equal", count = differing,
      active = "Mirror focused onto unfocused (" .. differing .. ")",
      inert = "Focused and unfocused already match",
      act = resetAction("symmetric", group),
    })
  end
  local away = Presentation.neutralCount(params)
  buttons[#buttons + 1] = resetModeButton({
    glyph = "baseline", count = away,
    active = "Neutralize " .. scope .. " (" .. away .. ")",
    inert = scope == "everything" and "Everything is already neutral" or "Section is already neutral",
    act = resetAction("neutral", group),
  })
  return buttons
end

local function sectionHeader(name, toggle, sectionParams, color, extra)
  local toggleKey = toggle and toggle.key
  local children = {
    ui.label({text = name, fontSize = 15, fontWeight = "bold", flexGrow = 1, color = color}),
    ui.label({text = toggle and (toggle.ui.label or toggle.key) or "", fontSize = 12, color = "on_surface_variant", visible = toggle ~= nil}),
    toggle and ui.toggle({
      checked = toggle.value == true,
      enabled = toggle.effectiveDrag ~= nil,
      onChange = function(value) writeParam(toggleKey, value == true or value == "true") end,
    }) or ui.spacer({}),
  }
  if extra ~= nil then children[#children + 1] = extra end
  for _, button in ipairs(resetModeButtons("section", name, sectionParams)) do children[#children + 1] = button end
  return ui.row({gap = 8, align = "center"}, children)
end

-- A header draws its name, color, toggle, any rack control, and the three
-- counts its reset buttons report; whether the mirror button shows is whether
-- pairs exist.
local function sectionHeaderSignature(name, toggle, params, color, extraSig)
  local pairsShown = #Presentation.pairsOf(params) > 0
  return table.concat({
    name, color,
    toggle ~= nil and state.structure.digest[toggle.key] or "", toggle ~= nil and sig(toggle.value) or "",
    Presentation.editedCount(params), pairsShown and Presentation.symmetricCount(params) or -1,
    Presentation.neutralCount(params), extraSig or "",
  }, "\1")
end

local function retainedSectionHeader(name, toggle, params, color, extraSig, buildExtra)
  return Retain.get(memo, "s:" .. name, sectionHeaderSignature(name, toggle, params, color, extraSig),
    function() return sectionHeader(name, toggle, params, color, buildExtra and buildExtra() or nil) end)
end

-- Keep-in-look goes to the loaded profile, else to Default.
local function keepInLook(model)
  return {verb = "commit", destination = model.active.profile ~= nil and "profile" or "base"}
end

-- The edits row: what scratch holds, where to keep it, and the three resets
-- over everything.
local function editsRow(model)
  local params = Presentation.visibleParams(model)
  local edited = Presentation.editedCount(params)
  local plural = edited == 1 and " edit" or " edits"
  local look = model.active.profile ~= nil and ("profile " .. model.active.profile) or "Default"
  local wallpaper = model.active.wallpaper
  local children = {
    ui.label({text = edited > 0 and (edited .. plural) or "No edits", fontSize = 12, color = "on_surface_variant", flexGrow = 1}),
    resetModeButton({
      glyph = "bookmark", count = edited, enabled = not state.selectionPending,
      active = "Keep " .. edited .. plural .. " in " .. look,
      inert = "Nothing to keep",
      act = commitAction(keepInLook(model)),
    }),
    resetModeButton({
      glyph = "photo-check", count = wallpaper ~= nil and edited or 0, enabled = not state.selectionPending,
      active = "Keep " .. edited .. plural .. " for " .. (model.active.profile or "Default") .. " + this wallpaper",
      inert = wallpaper == nil and "No wallpaper on screen" or "Nothing to keep",
      act = commitAction({verb = "commit", destination = "wallpaper", target = wallpaper and wallpaper.id}),
    }),
  }
  for _, button in ipairs(resetModeButtons("everything", nil, params)) do children[#children + 1] = button end
  return ui.row({gap = 8, align = "center"}, children)
end

local function appendSection(children, section, color)
  local sectionParams = state.structure.paramsOf[section.name]
  children[#children + 1] = ui.separator({spacing = 6, color = color})
  children[#children + 1] = retainedSectionHeader(section.name, section.toggle, sectionParams, color)
  local hasMatrix = false
  for _, row in ipairs(section.rows) do
    if row.param == nil then hasMatrix = true end
  end
  if hasMatrix then children[#children + 1] = matrixHeader(section.name) end
  local subgroup = nil
  for _, row in ipairs(section.rows) do
    local first = row.param or row.focused
    if not rowHidden(first) then
      if first.ui.subgroup ~= nil and first.ui.subgroup ~= subgroup then
        subgroup = first.ui.subgroup
        children[#children + 1] = subgroupHeading(section.name, subgroup)
      end
      if row.param then
        noteFocus(row.param)
        children[#children + 1] = retainedSingleRow(row.param)
      else
        noteFocus(row.unfocused)
        noteFocus(row.focused)
        children[#children + 1] = retainedMatrixRow(row)
      end
    end
  end
end

-- Who set the order on screen. Only scratch can be unset, so only an edited
-- order offers a reset.
local function orderRow(group, chain)
  local text = Presentation.orderLabel(chain)
  if text == nil then return nil end
  local children = {ui.label({text = text, fontSize = 11, color = "on_surface_variant"})}
  if chain.edited then children[#children + 1] = resetButton(chain, chain.effectiveDrag ~= nil) end
  return ui.row({key = group .. ":order", gap = 6, align = "center", paddingH = cardPadding}, children)
end

local function unplacedRow(card)
  return ui.row({key = card.device .. ":unplaced", gap = 8, align = "center", paddingH = cardPadding}, {
    ui.label({text = card.label, fontSize = 12, fontWeight = "bold", color = "on_surface_variant"}),
    ui.label({text = Presentation.unplacedText(card), fontSize = 11, color = "on_surface_variant"}),
  })
end

local function rackExpansionState(cards, gateMap)
  local expandable, expanded = 0, 0
  for _, card in ipairs(cards) do
    if hasDetails(card, gateMap) then
      expandable = expandable + 1
      if state.expanded[card.device] == true then expanded = expanded + 1 end
    end
  end
  return expandable, expanded
end

local function rackExpandButton(group, allExpanded)
  return ui.button({
    key = group .. ":expand-all",
    glyph = allExpanded and "chevrons-up" or "chevrons-down",
    variant = "ghost",
    controlSize = "sm",
    tooltip = allExpanded and "Hide every card's details" or "Show every card's details",
    onClick = function()
      local rack = state.structure and state.structure.rack
      if rack == nil then return end
      local liveGates = Presentation.gates(state.model.params)
      local expandable, expanded = rackExpansionState(rack.cards, liveGates)
      if expandable == 0 then return end
      local expand = expanded < expandable
      for _, card in ipairs(rack.cards) do
        if expand then
          if hasDetails(card, liveGates) then state.expanded[card.device] = true end
        else
          state.expanded[card.device] = nil
        end
      end
      render()
    end,
  })
end

local function appendRack(children, rack, color)
  local expandableCount, expandedCount = 0, 0
  local cardStates = {}
  for index, card in ipairs(rack.cards) do
    local expandable = hasDetails(card)
    local expanded = expandable and state.expanded[card.device] == true
    if expandable then
      expandableCount = expandableCount + 1
      if expanded then expandedCount = expandedCount + 1 end
    end
    cardStates[index] = expanded and 2 or (expandable and 1 or 0)
  end
  local expandMode = expandableCount == 0 and "" or (expandedCount == expandableCount and "all" or "some")
  children[#children + 1] = ui.separator({spacing = 6, color = color})
  children[#children + 1] = retainedSectionHeader(
    rack.group, rack.header, state.structure.paramsOf[rack.group], color, expandMode,
    expandableCount > 0 and function() return rackExpandButton(rack.group, expandedCount == expandableCount) end or nil)
  if rack.chain ~= nil then children[#children + 1] = orderRow(rack.group, rack.chain) end
  children[#children + 1] = matrixHeader(rack.group, cardPadding)
  for index, card in ipairs(rack.cards) do
    local mode = cardStates[index]
    noteCardFocus(card)
    children[#children + 1] = retainedCard(card, mode > 0, mode == 2)
  end
  for _, card in ipairs(rack.unplaced) do children[#children + 1] = unplacedRow(card) end
end

local function showNameError(text)
  state.errorText = text
  state.errorSticky = true
  render()
end

-- Save and rename share the field. A save under a taken name becomes a
-- question rather than a command. A rename onto a taken name is refused.
local function commitName(text, naming)
  local name = trimmed(text)
  if state.selectionPending or state.naming ~= naming then return end
  if not Presentation.validProfileName(name) then
    showNameError("A profile name may use letters, digits, dot, dash, and underscore")
    return
  end
  local active = naming.activeName
  if naming.mode == "rename" then
    if name ~= active then
      if Presentation.profileExists(state.model, name) then
        showNameError("A profile named " .. name .. " already exists")
        return
      end
      enqueue({verb = "rename", name = active, newName = name, expected = naming.expected})
    end
  elseif name ~= active and Presentation.profileExists(state.model, name) then
    state.confirm = {kind = "replace", name = name, expected = naming.expected}
  elseif name == active and Presentation.editedCount(Presentation.visibleParams(state.model)) == 0 then
    -- Nothing to commit: the field just closes.
  else
    -- The commit renders; a second render here would double the callback's cost.
    state.naming = nil
    commitAction({verb = "commit", destination = "profile", target = name ~= active and name or nil,
      expected = naming.expected})()
    return
  end
  state.naming = nil
  render()
end

-- One field and one question share the space under the profile row, so
-- opening either closes the other.
local function toggleNaming(mode, text, expected, activeName)
  if state.selectionPending then return end
  state.confirm = nil
  if state.naming ~= nil and state.naming.mode == mode then
    state.naming = nil
  else
    state.naming = {mode = mode, text = text, expected = expected, activeName = activeName}
  end
  render()
end

local function ask(kind, name, expected)
  if state.selectionPending then return end
  state.naming = nil
  state.confirm = {kind = kind, name = name, expected = expected}
  render()
end

local function focusIndex()
  for index, param in ipairs(state.focusOrder) do
    if param.key == state.focus then return index end
  end
  return nil
end

-- From nowhere, j starts at the top and k at the bottom; at an edge the walk
-- stays put rather than wrapping, so a held key settles instead of cycling.
-- Arrows reach the panel before a focused field, so an open name field stops
-- the walk and the nudge.
local function moveFocus(delta)
  local order = state.focusOrder
  if state.naming ~= nil or #order == 0 then return end
  local index = focusIndex()
  if index == nil then
    index = delta > 0 and 1 or #order
  else
    index = math.max(1, math.min(#order, index + delta))
  end
  state.focus = order[index].key
  render()
end

-- One ui.step in canonical units through the same write a released drag makes.
local function nudgeFocused(direction)
  if state.naming ~= nil then return end
  local index = focusIndex()
  if index == nil then return end
  -- The walk holds the last render's tables; the model may already be newer.
  local param = current(state.focusOrder[index].key)
  if param == nil or param.effectiveDrag == nil then return end
  local value = Presentation.stepCanonicalValue(param.value, direction, param)
  if value == param.value then return end
  writeParam(param.key, value)
end

-- The dice: every available slider lands on a random value snapped to its
-- own step, written through the ordinary FIFO into scratch, so revert undoes
-- it. Toggles, selects, and colors are left alone; a random bypass is not a
-- tuning gesture. Values update first so the rows show the roll at once.
local function rollDice()
  if state.model == nil then return end
  for _, param in ipairs(Presentation.visibleParams(state.model)) do
    if param.ui.control == "slider" and param.effectiveDrag ~= nil then
      local low, high = param.range[1], param.range[2]
      local value = Presentation.snapValue(low + math.random() * (high - low), param.range, param.ui.step)
      updateParam(param, value)
      enqueue({verb = "set", key = param.key, value = value, sample = false})
    end
  end
  render()
end

local function toggleHelp()
  state.help = not state.help
  render()
end

local function keyChip(keys)
  return ui.row({fill = "tertiary/0.12", radius = 5, minWidth = 80, justify = "center", paddingV = 2}, {
    ui.label({text = keys, fontFamily = "monospace", fontSize = 12, fontWeight = "medium", color = "tertiary"}),
  })
end

local function helpGroup(title, rows)
  local children = {
    ui.label({text = title, fontSize = 11, fontWeight = "semibold", color = "on_surface_variant"}),
  }
  for _, row in ipairs(rows) do
    children[#children + 1] = ui.row({align = "center", gap = 8}, {
      keyChip(row[1]),
      ui.label({text = row[2], fontSize = 12, maxLines = 1}),
    })
  end
  return ui.column({gap = 6}, children)
end

local function helpView()
  return ui.column({flexGrow = 1, padding = 18, gap = 10}, {
    ui.label({text = "Keyboard shortcuts", fontSize = 20, fontWeight = "semibold"}),
    ui.row({gap = 20, align = "start"}, {
      helpGroup("Sliders", {
        {"j / ↓", "Focus the next slider"},
        {"k / ↑", "Focus the previous slider"},
        {"l / →", "Nudge the focused slider up"},
        {"h / ←", "Nudge the focused slider down"},
        {"r", "Roll every slider"},
      }),
      ui.column({gap = 12}, {
        helpGroup("Profiles", {
          {"1 – 9", "Load the nth profile"},
          {"ctrl+s", "Keep the edits in the loaded look, or submit the name field"},
        }),
        helpGroup("Panel", {
          {"? / F1", "Toggle this help"},
          {"esc", "Close the panel"},
        }),
      }),
    }),
  })
end

-- The keyboard save is the bookmark: the edits go to the loaded look. An open
-- name field is what is being saved, so it is submitted instead.
local function saveShortcut()
  if state.model == nil or state.selectionPending then return end
  if state.naming ~= nil then
    commitName(state.naming.text, state.naming)
    return
  end
  local params = Presentation.visibleParams(state.model)
  if Presentation.editedCount(params) == 0 then return end
  commitAction(keepInLook(state.model))()
end

-- A pick is optimistic, like a slider edit: Noctalia re-applies selectedIndex
-- on every render, so the render below must already declare the pick or the
-- selector snaps back to the old name for the whole round trip. The describe
-- that follows the command reconciles either way. Index 0 is Default.
local function pickProfile(index)
  local section = Presentation.profileSection(state.model)
  if index == section.selectedIndex then return end
  local name = section.options[index + 1]
  if name == nil then
    state.errorText = "Prism returned an invalid selection index"
    render()
    return
  end
  state.selectionPending = true
  state.naming, state.confirm = nil, nil
  for _, param in ipairs(state.model.params) do param.edited = false end
  state.model.active.profile = index ~= 0 and name or nil
  enqueue(index == 0 and {verb = "deactivate"} or {verb = "activate", name = name})
  render()
end

-- Digit N is the selector's Nth name: profiles arrive sorted from describe.
local function loadProfile(n)
  if state.model == nil or state.selectionPending or state.model.profiles[n] == nil then return end
  pickProfile(n)
end

-- One selector loads and clears: index 0 is "no profile", which deactivates.
-- Save, rename, and delete follow the reset idiom - always in the tree, state
-- carried by opacity and tooltip. Pair actions are disabled until selection
-- reconciles. While a mode's field is open its icon turns into a plain cancel:
-- a floppy that closes the field reads as a broken save.
local function profileRow(section)
  local loaded = section.activeName ~= nil
  local mode = state.naming ~= nil and state.naming.mode or nil
  local expected = Queue.captureSlots(state.model)
  return ui.row({gap = 8, align = "center"}, {
    ui.label({text = "Profile", fontWeight = "medium", width = labelColumnWidth, maxLines = 1}),
    ui.select({
      options = section.options,
      selectedIndex = section.selectedIndex,
      controlSize = "sm",
      flexGrow = 1,
      onChange = function(index) pickProfile(tonumber(index) or -1) end,
    }),
    ui.button({
      glyph = mode == "save" and "x" or "device-floppy",
      enabled = not state.selectionPending,
      variant = "ghost",
      controlSize = "sm",
      tooltip = mode == "save" and "Cancel" or "Save what is on screen as a profile",
      onClick = function() toggleNaming("save", "", expected, section.activeName) end,
    }),
    ui.button({
      glyph = mode == "rename" and "x" or "pencil",
      enabled = not state.selectionPending,
      variant = "ghost",
      controlSize = "sm",
      opacity = loaded and 1.0 or inertOpacity,
      tooltip = mode == "rename" and "Cancel"
        or (loaded and ("Rename profile " .. section.activeName) or "No profile loaded to rename"),
      onClick = function()
        if section.activeName == nil then return end
        toggleNaming("rename", section.activeName, expected, section.activeName)
      end,
    }),
    ui.button({
      glyph = "trash",
      enabled = not state.selectionPending,
      variant = "ghost",
      controlSize = "sm",
      opacity = loaded and 1.0 or inertOpacity,
      tooltip = loaded and ("Delete profile " .. section.activeName) or "No profile loaded to delete",
      onClick = function()
        if section.activeName == nil then return end
        ask("delete", section.activeName, expected)
      end,
    }),
  })
end

-- Noctalia's input is uncontrolled: value seeds the host buffer once per
-- slot, so the key carries the mode and switching modes re-seeds. Enter is
-- not the only submit, since it needs keyboard focus: the check submits what
-- onChange tracked.
local function nameRow()
  local naming = state.naming
  local renaming = naming.mode == "rename"
  return ui.row({gap = 8, align = "center"}, {
    ui.spacer({width = labelColumnWidth, flexGrow = 0}),
    ui.input({
      key = "name-" .. naming.mode,
      value = naming.text,
      placeholder = renaming and "New name" or "Profile name",
      controlSize = "sm",
      flexGrow = 1,
      focus = true,
      submitOnEnter = true,
      onChange = function(text) naming.text = tostring(text or "") end,
      onSubmit = function(text) commitName(text, naming) end,
    }),
    ui.button({
      glyph = "check",
      enabled = not state.selectionPending,
      variant = "ghost",
      controlSize = "sm",
      tooltip = renaming and "Rename to this name" or "Save under this name",
      onClick = function() commitName(naming.text, naming) end,
    }),
  })
end

-- Noctalia has no dialog, so a destructive action asks in the row the name
-- field would occupy: the question, the action named plainly, and a cancel.
local confirmActions = {
  replace = {label = "Replace", question = "Replace profile %s?"},
  delete = {label = "Delete", question = "Delete profile %s?"},
}

local function confirmRow()
  local confirm = state.confirm
  local action = confirmActions[confirm.kind]
  return ui.row({gap = 8, align = "center"}, {
    ui.spacer({width = labelColumnWidth, flexGrow = 0}),
    ui.label({text = string.format(action.question, confirm.name), flexGrow = 1, maxLines = 1}),
    ui.button({
      text = action.label,
      enabled = not state.selectionPending,
      variant = "destructive",
      controlSize = "sm",
      onClick = function()
        if state.selectionPending then return end
        state.confirm = nil
        if confirm.kind == "replace" then
          -- The commit renders, so this branch must not render again.
          commitAction({verb = "commit", destination = "profile", target = confirm.name,
            expected = confirm.expected})()
          return
        end
        enqueue({verb = "delete", name = confirm.name, expected = confirm.expected})
        render()
      end,
    }),
    ui.button({
      text = "Cancel",
      variant = "ghost",
      controlSize = "sm",
      onClick = function()
        state.confirm = nil
        render()
      end,
    }),
  })
end

-- The wallpaper on screen: a lit glyph while its delta holds nudges, the
-- count, and a clear that names the wallpaper so a stale panel is refused.
local function wallpaperHeaderRow(header)
  local tuned = header.tuned > 0
  local plural = header.tuned == 1 and " adjustment" or " adjustments"
  local expected = Queue.captureSlots(state.model)
  return ui.row({gap = 8, align = "center"}, {
    ui.button({
      glyph = tuned and "photo-filled" or "photo",
      variant = "ghost", controlSize = "sm",
      tooltip = header.name,
      onClick = function() end,
    }),
    ui.label({
      text = header.tuned .. " for " .. header.look .. " + this wallpaper",
      fontSize = 12, color = "on_surface_variant", flexGrow = 1,
    }),
    ui.button({
      glyph = "eraser", variant = "ghost", controlSize = "sm",
      enabled = not state.selectionPending,
      opacity = tuned and 1.0 or inertOpacity,
      tooltip = tuned and ("Clear " .. header.look .. " + this wallpaper's " .. header.tuned .. plural) or "This look + wallpaper holds no adjustments",
      onClick = function()
        if state.selectionPending or not tuned then return end
        enqueue({verb = "clear", id = header.id, expected = expected})
        render()
      end,
    }),
  })
end

render = function()
  state.renderPending = false
  signatures = {}
  local children = {
    ui.label({
      text = state.errorText,
      color = "error",
      visible = state.errorText ~= nil,
      maxLines = 3,
    }),
  }
  state.focusOrder = {}
  if state.help then
    panel.render(helpView())
    return
  end
  if state.model == nil then
    children[#children + 1] = ui.label({text = "Loading Prism…", color = "on_surface_variant"})
  else
    local structure = state.structure
    local title = structure.title
    children[#children + 1] = ui.row({gap = 10, align = "center"}, {
      ui.label({text = "Prism", fontSize = 18, fontWeight = "bold", flexGrow = 1}),
      ui.button({
        glyph = "dice", variant = "ghost", controlSize = "sm",
        tooltip = "Roll every slider (r)",
        onClick = rollDice,
      }),
      ui.toggle({
        checked = title.value == true,
        enabled = title.effectiveDrag ~= nil,
        onChange = function(value) writeParam(title.key, value == true or value == "true") end,
      }),
    })
    -- The profile selector and wallpaper header stay together above the edits.
    children[#children + 1] = profileRow(Presentation.profileSection(state.model))
    if state.naming ~= nil then children[#children + 1] = nameRow() end
    if state.confirm ~= nil then children[#children + 1] = confirmRow() end
    local header = Presentation.wallpaperHeader(state.model)
    if header then children[#children + 1] = wallpaperHeaderRow(header) end
    children[#children + 1] = editsRow(state.model)
    gates = Presentation.gates(state.model.params)
    attached = Presentation.attachedSwatches(state.model.params, gates)
    local rack = structure.rack
    Presentation.rackState(rack)
    local sections = structure.sections
    local rackPlaced = false
    local sectionIndex = 0
    for _, section in ipairs(sections) do
      if not rackPlaced and rack.header ~= nil and section.rows[1] ~= nil then
        local first = section.rows[1].param or section.rows[1].focused
        if first.ui.order > rack.header.ui.order then
          sectionIndex = sectionIndex + 1
          appendRack(children, rack, Presentation.sectionColor(sectionIndex))
          rackPlaced = true
        end
      end
      sectionIndex = sectionIndex + 1
      appendSection(children, section, Presentation.sectionColor(sectionIndex))
    end
    if not rackPlaced then
      sectionIndex = sectionIndex + 1
      appendRack(children, rack, Presentation.sectionColor(sectionIndex))
    end
  end
  panel.render(ui.scroll({flexGrow = 1, gap = 6, padding = 16}, children))
end

-- Opening the panel is a fresh gesture, like starting a batch: the Luau runtime
-- survives a close, so a sticky command error would otherwise greet the next
-- session behind a model that reconciles perfectly well. The host's second
-- tick drives the periodic refresh that follows a wallpaper rotation.
function onOpen(context)
  state.open = true
  state.help = false
  state.errorText = nil
  state.errorSticky = false
  state.ticks = 0
  panel.setWantsSecondTicks(true)
  render()
  refresh()
end

function onClose()
  state.open = false
  state.drag = nil
  state.sampleElapsedMs = 0
  state.renderPending = false
  panel.setNeedsFrameTick(false)
  panel.setWantsSecondTicks(false)
end

-- Every second tick asks for a describe. A drag or a busy queue turns it into
-- the one pending flag finishRefresh already replays, so a long drag replays
-- one refresh rather than one per tick.
function update()
  state.ticks = state.ticks + 1
  if state.ticks % 2 ~= 0 then return end
  if state.drag or state.queue.inFlight ~= nil or describeRunning then
    state.refreshPending = true
    return
  end
  refresh()
end

function onFrameTick(deltaMs)
  local dragDirty = state.drag ~= nil and state.drag.dirty
  if state.renderPending or dragDirty then
    if dragDirty then state.drag.dirty = false end
    render()
  end
  if not state.drag then
    syncFrameTick()
    return
  end
  if not state.drag.pendingSample then return end
  state.sampleElapsedMs = state.sampleElapsedMs + deltaMs
  if state.sampleElapsedMs < 100 then return end
  state.sampleElapsedMs = 0
  enqueue(state.drag.pendingSample)
  state.drag.pendingSample = nil
end

-- Every captured chord, spelled as the manifest spells it, and the action it
-- dispatches. onKey reads only this table, and keyTable exposes it to the
-- conformance test, so a chord cannot be captured without an action here.
local keyActions = {
  ["shift+question"] = {action = "help"}, F1 = {action = "help"},
  k = {action = "up"}, Up = {action = "up"},
  j = {action = "down"}, Down = {action = "down"},
  h = {action = "prev"}, Left = {action = "prev"},
  l = {action = "next"}, Right = {action = "next"},
  r = {action = "random"},
  ["ctrl+s"] = {action = "save"},
}
for digit = 1, 9 do keyActions[tostring(digit)] = {action = "select", arg = "profile " .. digit} end

local handlers = {
  help = toggleHelp,
  up = function() moveFocus(-1) end,
  down = function() moveFocus(1) end,
  prev = function() nudgeFocused(-1) end,
  next = function() nudgeFocused(1) end,
  random = rollDice,
  save = saveShortcut,
  select = function(arg) loadProfile(tonumber(arg:match("%d+$"))) end,
}

function keyTable()
  return keyActions
end

function onKey(chord, pressed)
  if not pressed then return end
  local entry = keyActions[chord]
  if entry == nil then return end
  handlers[entry.action](entry.arg)
end
