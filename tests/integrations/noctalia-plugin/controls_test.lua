-- One row at a time: what each native control writes, how an unavailable or
-- unedited one looks, the hint beneath it, and the columns every row shares.
local H = dofile((arg[0]:match("(.*/)") or "") .. "panel_host.lua")
local host = H.host
local equal, collect, byKey, buttonsByGlyph, Shell = H.equal, H.collect, H.byKey, H.buttonsByGlyph, H.Shell
local renderModel, layeredModel, errorBanner = H.renderModel, H.layeredModel, H.errorBanner

-- One more row in the Glass section, of any control.
local function withParam(control, value, extra)
  local m = layeredModel()
  local param = { key = "glass.sample", value = value, default = value, layer = "base", fallback = value,
    held = { "base" }, neutral = value, effectiveDrag = "release",
    ui = { control = control, group = "Glass", order = 20, label = "Sample" } }
  for key, field in pairs(extra or {}) do param[key] = field end
  if control == "slider" then param.range, param.ui.step = { 0, 10 }, 1 end
  m.params[#m.params + 1] = param
  return m, param
end
local samples = {
  toggle = { true }, slider = { 5 }, color = { "#3366cc" },
  select = { "white", { values = { "white", "fine" } } },
}
local nodeKind = { toggle = "toggle", slider = "slider", color = "button", select = "select" }
local function controlIn(key, kind) return collect(byKey(host.rendered, key)[1], kind)[1] end

-- A parameter nothing consumes keeps its row and says so; every control is off.
for control, sample in pairs(samples) do
  local m, param = withParam(control, sample[1], sample[2])
  renderModel(m)
  equal(controlIn("glass.sample", nodeKind[control]).props.enabled, true, control .. " is usable")
  equal(H.labelSet(host.rendered)["Unavailable"], nil)

  param.effectiveDrag = nil
  renderModel(m)
  equal(controlIn("glass.sample", nodeKind[control]).props.enabled, false, control .. " without a consumer is off")
  equal(buttonsByGlyph(byKey(host.rendered, "glass.sample")[1], "restore")[1].props.enabled, false)
  equal(H.labelSet(byKey(host.rendered, "glass.sample:row")[1])["Unavailable"], true, control .. " says it is unavailable")
end

-- The value column holds the formatted value, and keeps its width when there is
-- none: a hidden child would leave the layout and pull the control left.
for control, sample in pairs(samples) do
  renderModel((withParam(control, sample[1], sample[2])))
  local column = byKey(host.rendered, "glass.sample")[1].children[1]
  equal(column.kind, "row")
  equal(column.props.width, 56)
  equal(column.props.visible, nil, control .. " reserves the value column")
  if control ~= "color" then
    equal(column.children[1].kind, "label")
    equal(column.children[1].props.text, control == "slider" and "5" or "")
    equal(column.children[1].props.visible, nil)
  end
end
;(function()
  local m, param = withParam("slider", 0.25)
  param.range, param.ui.step, param.ui.display = { 0, 1 }, 0.01, "percent"
  renderModel(m)
  equal(byKey(host.rendered, "glass.sample")[1].children[1].children[1].props.text, "25%", "the text is the formatted value")
end)()

-- The color picker opens on the current color; a choice is an ordinary write, a
-- cancel is nothing, and a picker that will not open is reported.
;(function()
  local opened, answer
  noctalia.openColorPicker = function(color, done) opened, answer = color, done; return true end
  renderModel((withParam("color", "#3366cc")))
  local before = #host.commands
  controlIn("glass.sample", "button").props.onClick()
  equal(opened, "#3366cc", "the picker starts from the current color")
  answer(nil)
  equal(#host.commands, before, "a cancelled pick writes nothing")
  answer("#112233")
  equal(host.commands[#host.commands], Shell.command({ "prism", "set", "glass.sample", "#112233" }))
  equal(controlIn("glass.sample", "button").props.text, "#112233")

  noctalia.openColorPicker = function() return false end
  renderModel((withParam("color", "#3366cc")))
  controlIn("glass.sample", "button").props.onClick()
  equal(errorBanner(host.rendered), "Failed to open the color picker")
  noctalia.openColorPicker = nil
end)()

-- One hint per row, chosen across both halves: an unavailable consumer, then the
-- wallpaper's nudge, then Live. Writing on release is the norm and goes unsaid.
;(function()
  local function hint(focused, unfocused)
    local m = layeredModel()
    m.rack.devices = {}
    m.params = { m.params[1], m.params[2] }
    for _, half in ipairs({ { "focused", focused }, { "unfocused", unfocused } }) do
      local drag, layer = half[2][1], half[2][2]
      m.params[#m.params + 1] = { key = "pair." .. half[1], value = 1, default = 1, layer = layer, fallback = 1,
        held = { layer }, neutral = 0, effectiveDrag = drag, range = { 0, 10 },
        ui = { control = "slider", group = "Pair", order = 30 + #m.params, step = 1, label = half[1], state = half[1], row = "Pair" } }
    end
    renderModel(m)
    -- The row's first line is its cells; a hint is a second line.
    local lines = byKey(host.rendered, "Pair:row")[1].children
    return lines[2] and lines[2].children[1].props.text
  end
  equal(hint({ nil, "wallpaper" }, { "live", "wallpaper" }), "Unavailable")
  equal(hint({ "live", "wallpaper" }, { nil, "base" }), "Unavailable", "either half can be the unavailable one")
  equal(hint({ "live", "base" }, { "release", "wallpaper" }), "wallpaper")
  equal(hint({ "release", "base" }, { "live", "base" }), "Live")
  equal(hint({ "release", "base" }, { "release", "base" }), nil, "writing on release is the norm")
end)()

-- Nothing moves when a value crosses its default: an idle reset dims in place,
-- and the matrix header mirrors the children of the rows it heads.
;(function()
  local m = layeredModel()
  m.params[3].layer, m.params[3].held = "scratch", { "base", "scratch" }
  renderModel(m)
  local function reset(key) return buttonsByGlyph(byKey(host.rendered, key)[1], "restore")[1].props end
  equal(reset("glass.ior").opacity, 1.0)
  equal(reset("compositor.gaps").opacity, 0.35, "an unedited reset dims and keeps its place")
  for _, glyph in ipairs({ "restore", "equal", "baseline" }) do
    for _, button in ipairs(buttonsByGlyph(host.rendered, glyph)) do
      equal(button.props.visible, nil, "no reset hides itself")
    end
  end

  for _, slider in ipairs(collect(host.rendered, "slider")) do
    equal(slider.props.flexGrow, 1, "every slider takes its cell's slack, so both halves end flush")
  end
  local header = byKey(host.rendered, "Focus:columns")[1]
  local head = byKey(host.rendered, "backdrop:card")[1].children[1]
  local function kinds(node)
    local found = {}
    for index, child in ipairs(node.children) do found[index] = child.kind end
    return found
  end
  equal(kinds(header), { "spacer", "label", "separator", "label" })
  equal(kinds(head), { "row", "row", "separator", "row" })
  equal(header.children[1].props.width, 190)
  equal(header.children[1].props.flexGrow, 0, "the native spacer grows unless told not to")
  equal(head.children[1].props.width, 190, "the header reserves the head column's width")
  equal(byKey(host.rendered, "compositor.gaps:row")[1].children[1].children[1].props.width, 190, "and so does an ordinary row")
  equal(header.children[3].props, head.children[3].props, "one separator between both pairs")
  equal(header.props.gap, head.props.gap)
end)()

-- Mirror writes one section-wide reset and shows the copied values at once.
;(function()
  local m = layeredModel()
  renderModel(m)
  local before = #host.commands
  local mirror = buttonsByGlyph(host.rendered, "equal")[2]
  equal(mirror.props.tooltip, "Mirror focused onto unfocused (1)", "the Focus section offers its one differing pair")
  equal(mirror.props.opacity, 1.0)
  mirror.props.onClick()
  equal(#host.commands, before + 1)
  equal(host.commands[#host.commands], Shell.command({ "prism", "reset", "symmetric", "--group", "Focus" }))
  equal(m.params[6].value, 0.2, "the unfocused half takes the focused value before describe answers")
  for _, button in ipairs(buttonsByGlyph(host.rendered, "equal")) do
    equal(button.props.opacity, 0.35, "with nothing left to mirror the button dims")
  end
end)()
