-- Retained subtrees: the memo itself, the digests it keys on, and that a
-- retained tree always equals a fresh one.
local H = dofile((arg[0]:match("(.*/)") or "") .. "panel_host.lua")
local host = H.host
local equal, collect, byKey, glyphButton, cellFor = H.equal, H.collect, H.byKey, H.glyphButton, H.cellFor
local renderModel, layeredModel, twoEdits, tintRack, gatedRing = H.renderModel, H.layeredModel, H.twoEdits, H.tintRack, H.gatedRing
local Retain, encode = H.Retain, H.encode

;(function()
  equal(encode({ z = 0.1, b = { z = false, a = 1 }, a = "quoted" }),
    '{a="quoted",b={a=1,z=false},z=0.10000000000000001}', "digest keys sort recursively")
  equal(encode({ a = "quoted", b = { a = 1, z = false }, z = 0.1 }),
    '{a="quoted",b={a=1,z=false},z=0.10000000000000001}', "digest ignores insertion order")
  equal(encode(1.0000000000000002), "1.0000000000000002", "digest preserves 17-digit number precision")
end)()

;(function()
  -- Retain hands back the stored node while the signature holds, rebuilds when
  -- it changes, and drops only the ids the structure no longer names.
  local memo = Retain.new()
  local builds = 0
  local function build() builds = builds + 1; return { built = builds } end
  local first = Retain.get(memo, "a", "s1", build)
  equal(Retain.get(memo, "a", "s1", build) == first, true, "an unchanged signature returns the stored node")
  equal(builds, 1)
  equal(Retain.get(memo, "a", "s2", build) == first, false, "a changed signature rebuilds")
  equal(builds, 2)
  Retain.get(memo, "b", "s1", build)
  memo.trace = {}
  Retain.get(memo, "b", "s1", build)
  Retain.get(memo, "b", "s9", build)
  equal(memo.trace, { "b" }, "the trace names what was built, not what was reused")
  Retain.keep(memo, { a = true })
  equal(memo.entries.b, nil, "an id the structure dropped goes")
  equal(memo.entries.a ~= nil, true, "an id the structure keeps stays")
  Retain.clear(memo)
  equal(next(memo.entries), nil)
end)()

;(function()
  -- Deep equality, ignoring which function a handler is: a retained node's
  -- closures come from the render that built it.
  local function sameTree(a, b, path)
    if type(a) == "function" or type(b) == "function" then
      assert(type(a) == type(b), path .. ": a handler on one side only")
      return
    end
    if type(a) ~= "table" or type(b) ~= "table" then
      assert(a == b, path .. ": retained " .. tostring(a) .. ", fresh " .. tostring(b))
      return
    end
    for key, value in pairs(a) do sameTree(value, b[key], path .. "." .. tostring(key)) end
    for key in pairs(b) do assert(a[key] ~= nil, path .. "." .. tostring(key) .. " only in the fresh tree") end
  end

  -- The tree on screen must equal what an empty memo would draw. Help on and
  -- off is a plain re-render.
  local function retainedMatchesFresh(label)
    local retainedTree = host.rendered
    Retain.clear(retainedMemo())
    onKey("F1", true)
    onKey("F1", true)
    sameTree(retainedTree, host.rendered, label)
  end

  local function param(m, key)
    for _, candidate in ipairs(m.params) do if candidate.key == key then return candidate end end
  end
  local function expandAll()
    for _, button in ipairs(collect(host.rendered, "button")) do
      if button.props.tooltip == "Show details" then button.props.onClick() end
    end
  end

  -- The first button a predicate picks, clicked, then the check.
  local function clickFirst(predicate, label)
    for _, button in ipairs(collect(host.rendered, "button")) do
      if predicate(button.props) then
        button.props.onClick()
        retainedMatchesFresh(label)
        return
      end
    end
    error("fixture: no button for " .. label)
  end

  -- Gestures, each followed by the check.
  host.copies = true
  renderModel(tintRack("noctalia"))
  expandAll()
  retainedMatchesFresh("expanded rack")
  local mix = byKey(host.rendered, "glass.inactive.roughness:slider")[1]
  mix.props.onChange(mix.props.value + 0.1)
  onFrameTick(16)
  retainedMatchesFresh("a drag's frame render")
  mix.props.onDragEnd()
  retainedMatchesFresh("a release")
  collect(cellFor(host.rendered, "glass.inactive.roughness"), "button")[1].props.onClick() -- its reset
  retainedMatchesFresh("a revert")
  collect(host.rendered, "toggle")[2].props.onChange(false) -- the Focus header toggle
  retainedMatchesFresh("a section toggle")
  collect(cellFor(host.rendered, "glass.tintSource"), "select")[1].props.onChange(0)
  retainedMatchesFresh("a select that closes one gate and opens another")
  clickFirst(function(p) return tostring(p.tooltip):find("^Revert section") ~= nil end, "a section revert")
  clickFirst(function(p) return p.glyph == "equal" and p.opacity == 1.0 end, "a mirror")
  clickFirst(function(p) return tostring(p.tooltip):find("^Neutralize") ~= nil end, "a neutralize")
  onKey("j", true); onKey("j", true)
  retainedMatchesFresh("focus moving")
  byKey(host.rendered, "backdrop:light")[1].props.onClick()
  retainedMatchesFresh("bypass set via light")
  byKey(host.rendered, "backdrop:bypass-reset")[1].props.onClick()
  retainedMatchesFresh("bypass unset via compact reset")
  for _, button in ipairs(collect(host.rendered, "button")) do
    if button.props.tooltip == "Hide details" then button.props.onClick(); break end
  end
  retainedMatchesFresh("a collapsed card")
  byKey(host.rendered, "Focus:expand-all")[1].props.onClick()
  retainedMatchesFresh("expand all rack cards")
  byKey(host.rendered, "Focus:expand-all")[1].props.onClick()
  retainedMatchesFresh("collapse all rack cards")

  -- A gate that hides or reveals a card's only detail toggles expandability
  -- without changing the device digest or bypass/mix signatures.
  local soloDetail = layeredModel()
  soloDetail.params[#soloDetail.params + 1] = {
    key = "glass.tintSource", value = "noctalia", default = "noctalia", layer = "default", fallback = "noctalia",
    held = {}, neutral = "manual", effectiveDrag = "release", values = { "familiar", "noctalia", "manual" },
    ui = { control = "select", group = "Glass", order = 15, label = "Tint source" },
  }
  soloDetail.params[#soloDetail.params + 1] = {
    key = "glass.tintAccentMix", value = 0.3, default = 0.1, layer = "default", fallback = 0.1,
    held = {}, neutral = 0, effectiveDrag = "release", range = { 0, 1 },
    ui = { control = "slider", group = "Focus", order = 244, step = 0.01, label = "Palette accent mix",
      when = { param = "glass.tintSource", ["in"] = { "noctalia" }, otherwise = "hidden" } },
  }
  soloDetail.rack.devices[1].shared = { "glass.tintAccentMix" }
  renderModel(soloDetail)
  retainedMatchesFresh("card with single visible gated detail")
  collect(cellFor(host.rendered, "glass.tintSource"), "select")[1].props.onChange(2)
  retainedMatchesFresh("gate hides card's only detail")
  collect(cellFor(host.rendered, "glass.tintSource"), "select")[1].props.onChange(1)
  retainedMatchesFresh("gate reveals card's only detail")

  -- A color write, through the host's picker.
  host.model = gatedRing("manual", nil)
  host.described(host.describeOk())
  local realPicker = noctalia.openColorPicker
  noctalia.openColorPicker = function(_, done) done("#123456"); return true end
  glyphButton(host.rendered, "palette").props.onClick()
  noctalia.openColorPicker = realPicker
  retainedMatchesFresh("a color write")

  -- Describes: one value, then a different structure.
  param(host.model, "glass.ior").value = 1.7
  host.described(host.describeOk())
  retainedMatchesFresh("a describe that changes one value")
  host.model = layeredModel()
  host.described(host.describeOk())
  retainedMatchesFresh("a describe with another structure")

  -- Describes that change only metadata, every value unchanged.
  host.model = tintRack("noctalia")
  host.described(host.describeOk())
  expandAll()
  local metadata = {
    { "a slider's range", function(m) param(m, "glass.ior").range = { 1, 3 } end },
    { "a slider's step", function(m) param(m, "glass.ior").ui.step = 0.1 end },
    { "a slider's display", function(m) param(m, "glass.ior").ui.display = "percent" end },
    { "a slider's scale", function(m) param(m, "glass.ior").ui.scale = "logarithmic" end },
    { "a slider's unit", function(m) param(m, "compositor.gaps").ui.unit = "px" end },
    { "a select's values", function(m) param(m, "glass.tintSource").values = { "familiar", "noctalia", "manual", "mood" } end },
    { "a label", function(m) param(m, "glass.ior").ui.label = "Index" end },
    { "a description", function(m) param(m, "glass.ior").description = "How far light bends" end },
    { "a device's label", function(m) m.rack.devices[1].label = "Back" end },
    { "a device's family", function(m) m.rack.devices[1].family = "transmission" end },
  }
  for _, case in ipairs(metadata) do
    case[2](host.model)
    host.described(host.describeOk())
    retainedMatchesFresh(case[1])
  end

  -- An effective color's source shows in the lock beside its select.
  host.model = gatedRing("noctalia", { value = "#112233", from = "noctalia" })
  host.described(host.describeOk())
  host.model = gatedRing("noctalia", { value = "#112233", from = "familiar" })
  host.described(host.describeOk())
  retainedMatchesFresh("an effective color's from")

  -- A device's interactions name the card that flattens it. The fixture rack
  -- has one device, so it names itself.
  host.model = layeredModel()
  param(host.model, "glass.bypass.backdrop").value = true
  host.described(host.describeOk())
  host.model.rack.devices[1].interactions = { { kind = "attenuates", device = "backdrop", why = "self" } }
  host.described(host.describeOk())
  retainedMatchesFresh("a device's interactions")

  -- A commit and a profile pick.
  renderModel(twoEdits())
  glyphButton(host.rendered, "bookmark").props.onClick()
  retainedMatchesFresh("a commit")
  collect(host.rendered, "select")[1].props.onChange(1) -- the profile selector: dawn
  retainedMatchesFresh("a profile pick")

  -- Two values that differ only past the fifteenth digit never share a signature.
  param(host.model, "glass.roughness").value = 0.1 + 0.2
  host.described(host.describeOk())
  param(host.model, "glass.roughness").value = 0.3
  host.described(host.describeOk())
  retainedMatchesFresh("a value that differs past the fifteenth digit")
  host.copies = false

  -- Retention reach: an unchanged render builds nothing; a drag builds only its
  -- path; a parent's rebuild keeps every sibling it reused.
  renderModel(tintRack("noctalia"))
  expandAll()
  local memo = retainedMemo()
  memo.trace = {}
  onKey("F1", true); onKey("F1", true)
  equal(memo.trace, {}, "an unchanged render builds nothing")
  local unfocused = byKey(host.rendered, "glass.inactive.roughness:slider")[1]
  unfocused.props.onChange(unfocused.props.value + 0.1)
  onFrameTick(16)
  local built = {}
  for _, id in ipairs(memo.trace) do built[id] = true end
  equal(built, { ["c:glass.inactive.roughness"] = true, ["h:backdrop"] = true, ["d:backdrop"] = true, ["s:Focus"] = true },
    "a drag rebuilds its cell, its card head, its card, and the header whose edit count moved")
  memo.trace = {}
  onKey("F1", true); onKey("F1", true)
  equal(memo.trace, {}, "the render after the drag reuses every sibling the card kept")
  equal(memo.entries["r:glass.tintSource"] ~= nil, true, "the detail row inside the card is still cached")
  equal(memo.entries["r:glass.bypass.backdrop"], nil, "no bypass row is cached inside the card")
  memo.trace = nil
  unfocused.props.onDragEnd()

  -- The keyboard walk survives a render where every unit was a hit.
  renderModel(layeredModel())
  onKey("F1", true); onKey("F1", true)
  onKey("j", true)
  equal(cellFor(host.rendered, "compositor.gaps").props.fill, "primary/0.12", "j focuses the first slider")
  onKey("j", true)
  equal(cellFor(host.rendered, "glass.ior").props.fill, "primary/0.12", "and the next")
end)()
