-- The mock Noctalia host the plugin suites share: the panel as a plain tree, the
-- commands it ran, and describe's answers. It returns everything in one table, not
-- as globals, so no helper here can stand in for a name the plugin left undefined.
local H = {}

local test = debug.getinfo(1, "S").source:match("^@(.*/)") or ""
local plugin = test .. "../../../integrations/noctalia-plugin/"

H.Presentation = dofile(plugin .. "presentation.luau")
H.Queue = dofile(plugin .. "queue.luau")
H.Shell = dofile(plugin .. "shell.luau")
H.Retain = dofile(plugin .. "retain.luau")
H.encode = dofile(test .. "test_encode.lua")

-- Runs one of the plugin's entry files afresh.
function H.load(entry) dofile(plugin .. entry) end

-- What one panel session sees and does. Tests read it, and set what they vary:
-- the model describe answers with, whether decoding copies it, and the encoder.
local host = {
  rendered = nil, described = nil, rawDescribed = nil, commandCallback = nil,
  model = nil, commands = {}, encode = H.encode, copies = false,
  renders = 0, decodes = 0, serial = 0, frameTick = false,
}
H.host = host

function H.equal(actual, expected, message)
  if type(actual) ~= type(expected) then
    error(message or ("expected " .. type(expected) .. ", got " .. type(actual)))
  end
  if type(actual) ~= "table" then
    assert(actual == expected, message or ("expected " .. tostring(expected) .. ", got " .. tostring(actual)))
    return
  end
  for key, value in pairs(expected) do H.equal(actual[key], value, message) end
  for key in pairs(actual) do assert(expected[key] ~= nil, message or "unexpected key") end
end

-- Each describe answers with fresh output, as a model change would; the tests
-- that pin the unchanged-output shortcut resend one answer on purpose.
function host.describeOk()
  host.serial = host.serial + 1
  return { exitCode = 0, stdout = '{"serial":' .. host.serial .. '}' }
end

-- The host decodes fresh tables on every describe; most tests hand back the one
-- model they mutate, and the ones that need the host's behaviour set copies.
function host.copy(value)
  if type(value) ~= "table" then return value end
  local copied = {}
  for key, held in pairs(value) do copied[key] = host.copy(held) end
  return copied
end

-- The panel renders an accepted describe in the next frame tick, not in the
-- describe's own callback. Most tests only care that the render lands, so the
-- recorded callback runs that tick too; rawDescribed is the callback alone.
local answered
function host.describeThenTick(callback)
  local function answer(result)
    answered = result.stdout
    callback(result)
  end
  host.rawDescribed = answer
  return function(result)
    answer(result)
    if host.frameTick then onFrameTick(16) end
  end
end

-- The panel may reach the host's shell only with text Shell.command built, and
-- only with a timeout, so both are part of the mock.
local quoted
package.loaded["./presentation.luau"] = H.Presentation
package.loaded["./queue.luau"] = H.Queue
package.loaded["./retain.luau"] = H.Retain
package.loaded["./shell.luau"] = {
  command = function(argv)
    quoted = H.Shell.command(argv)
    return quoted
  end,
}

ui = setmetatable({}, { __index = function(_, kind)
  return function(props, children) return { kind = kind, props = props or {}, children = children or {} } end
end })
panel = {
  render = function(tree) host.rendered = tree; host.renders = host.renders + 1 end,
  setNeedsFrameTick = function(on) host.frameTick = on end,
  setWantsSecondTicks = function(on) host.secondTicks = on end,
}
noctalia = {
  runAsync = function(cmd, callback, timeoutMs)
    assert(cmd == quoted, "a command bypassed Shell.command: " .. tostring(cmd))
    H.equal(type(callback), "function", "a command needs its callback")
    H.equal(timeoutMs, 10000, "a command needs its timeout")
    quoted = nil
    host.commands[#host.commands + 1] = cmd
    if cmd:find("describe", 1, true) then host.described = host.describeThenTick(callback)
    else host.commandCallback = callback end
    return true
  end,
  json = {
    decode = function(text)
      assert(text == answered, "the panel decoded something other than describe's output")
      host.decodes = host.decodes + 1
      if not host.copies then return host.model end
      host.lastDecoded = host.copy(host.model)
      return host.lastDecoded
    end,
    encode = function(value) return host.encode(value) end,
  },
}

function H.renderModel(next)
  host.model = next
  H.load("panel.luau")
  onOpen({})
  host.described(host.describeOk())
  return host.rendered
end

-- Finding nodes in a rendered tree.
function H.collect(tree, kind, found)
  found = found or {}
  if type(tree) ~= "table" then return found end
  if tree.kind == kind then found[#found + 1] = tree end
  for _, child in ipairs(tree.children or {}) do H.collect(child, kind, found) end
  return found
end

function H.byKey(tree, key, found)
  found = found or {}
  if type(tree) ~= "table" then return found end
  if tree.props and tree.props.key == key then found[#found + 1] = tree end
  for _, child in ipairs(tree.children or {}) do H.byKey(child, key, found) end
  return found
end

function H.buttonsByGlyph(tree, glyph)
  local found = {}
  for _, node in ipairs(H.collect(tree, "button")) do
    if node.props.glyph == glyph then found[#found + 1] = node end
  end
  return found
end

function H.glyphButton(tree, glyph)
  for _, button in ipairs(H.collect(tree, "button")) do
    if button.props.glyph == glyph then return button end
  end
  return nil
end

function H.textButton(tree, text)
  for _, button in ipairs(H.collect(tree, "button")) do
    if button.props.text == text then return button end
  end
  return nil
end

function H.cellFor(tree, key)
  for _, row in ipairs(H.collect(tree, "row")) do
    if row.props.key == key then return row end
  end
  return nil
end

function H.labelSet(tree)
  local found = {}
  for _, label in ipairs(H.collect(tree, "label")) do found[label.props.text or ""] = true end
  return found
end

function H.selectWithOption(tree, option)
  for _, node in ipairs(H.collect(tree, "select")) do
    for _, candidate in ipairs(node.props.options or {}) do
      if candidate == option then return node end
    end
  end
  return nil
end

-- The text of the error banner, or nil when none shows.
function H.errorBanner(tree)
  for _, label in ipairs(H.collect(tree, "label")) do
    if label.props.color == "error" and (label.props.text or "") ~= "" then return label.props.text end
  end
  return nil
end

function H.panelError(next)
  return H.errorBanner(H.renderModel(next))
end

-- Models. The resolution order is the store's, low to high, as describe states it.
H.resolutionOrder = { "default", "base", "profile", "wallpaper", "state", "scratch" }

function H.slider(range, step, ui)
  ui = ui or {}
  ui.control = "slider"
  ui.step = step
  return { range = range, ui = ui }
end

function H.layeredModel(overrides)
  local m = {
    active = { wallpaper = { id = "f8eb0556", path = "/pics/Deep Field.jpg" } },
    profiles = {},
    layers = H.resolutionOrder,
    params = {
      { key = "glass.enabled", value = true, default = true, layer = "wallpaper", fallback = true,
        effectiveDrag = "release", ui = { control = "toggle", group = "Title", order = 0, label = "Glass" } },
      { key = "compositor.gaps", value = 40, default = 24, layer = "wallpaper", fallback = 24,
        effectiveDrag = "release", range = { 0, 128 },
        ui = { control = "slider", group = "Glass", order = 10, step = 1, label = "Gaps" } },
      { key = "glass.ior", value = 1.5, default = 1.4, layer = "base", fallback = 1.4,
        effectiveDrag = "release", range = { 1, 2 },
        ui = { control = "slider", group = "Glass", order = 11, step = 0.01, label = "Ior" } },
      { key = "glass.focusSplit", value = true, default = true, layer = "wallpaper", fallback = true,
        effectiveDrag = "release", ui = { control = "toggle", group = "Focus", order = 200, label = "Focus-state glass", header = true } },
      { key = "glass.roughness", value = 0.2, default = 0.08, layer = "base", fallback = 0.1,
        effectiveDrag = "live", range = { 0, 1 },
        ui = { control = "slider", group = "Focus", order = 220, step = 0.01, label = "Blur", state = "focused", row = "Blur" } },
      { key = "glass.inactive.roughness", value = 0.5, default = 0.5, layer = "wallpaper", fallback = 0.5,
        effectiveDrag = "release", range = { 0, 1 },
        ui = { control = "slider", group = "Focus", order = 221, step = 0.01, label = "Unfocused blur", state = "unfocused", row = "Blur" } },
      { key = "glass.bypass.backdrop", value = false, default = false, layer = "default", fallback = false,
        effectiveDrag = "release", ui = { control = "toggle", group = "Focus", order = 400, label = "Bypass backdrop" } },
      { key = "debug.backdrop", value = false, default = false, layer = "wallpaper", fallback = false,
        ui = { control = "none", group = "Debug" } },
    },
    rack = { group = "Focus", devices = {
      { device = "backdrop", label = "Backdrop", family = "source", mix = "Blur", rows = {}, shared = {}, bypass = "glass.bypass.backdrop", interactions = {} },
    } },
  }
  for key, value in pairs(overrides or {}) do m[key] = value end
  for _, param in ipairs(m.params) do
    param.held = param.layer == "default" and {} or { param.layer }
    if param.ui.control ~= "none" then
      if param.key == "glass.focusSplit" then param.neutralize = false
      elseif param.ui.control == "toggle" then param.neutral = false
      else param.neutral = 0 end
    end
  end
  return m
end

function H.profileModel(overrides)
  local m = H.layeredModel({ profiles = { "dawn", "dusk" } })
  for key, value in pairs(overrides or {}) do m[key] = value end
  return m
end

function H.twoEdits()
  local m = H.profileModel({ active = { profile = "dusk", wallpaper = { id = "f8eb0556", path = "/pics/a.jpg" } } })
  m.params[3].layer, m.params[3].held = "scratch", { "base", "scratch" }
  m.params[5].layer, m.params[5].held = "scratch", { "base", "scratch" }
  return m
end

function H.ringParam(key, control, value, order, extra)
  local ui = { control = control, group = "Ring", order = order, label = key }
  for name, field in pairs(extra or {}) do ui[name] = field end
  local param = { key = key, value = value, default = value, layer = "default", fallback = value, held = {},
    neutral = value, effectiveDrag = "release", ui = ui }
  if control == "slider" then param.range, ui.step = { 0, 3000 }, 1 end
  if control == "select" then param.values = { "familiar", "noctalia", "manual" } end
  return param
end

function H.ringModel(params)
  local m = H.layeredModel()
  for _, param in ipairs(params) do m.params[#m.params + 1] = param end
  return m
end

function H.gatedRing(source, effective)
  local color = H.ringParam("glass.ring.color", "color", "#ccccff", 520,
    { subgroup = "Band — every window", when = { param = "glass.ring.colorSource", ["in"] = { "manual" }, otherwise = "effective" } })
  color.effective = effective
  return H.ringModel({
    H.ringParam("glass.ring.focus", "toggle", true, 500, { header = true }),
    H.ringParam("glass.ring.colorSource", "select", source, 510, { subgroup = "Band — every window" }),
    color,
  })
end

function H.tintRack(source)
  local m = H.layeredModel()
  local function add(param) m.params[#m.params + 1] = param end
  add({ key = "glass.tintSource", value = source, default = "noctalia", layer = "default", fallback = "noctalia",
    held = {}, neutral = "manual", effectiveDrag = "release", values = { "familiar", "noctalia", "manual" },
    ui = { control = "select", group = "Focus", order = 242, label = "Tint source" } })
  add({ key = "glass.tintAccentMix", value = 0.3, default = 0.1, layer = "scratch", fallback = 0.1,
    held = { "scratch" }, neutral = 0, effectiveDrag = "release", range = { 0, 1 },
    ui = { control = "slider", group = "Focus", order = 244, step = 0.01, label = "Palette accent mix",
      when = { param = "glass.tintSource", ["in"] = { "noctalia" }, otherwise = "hidden" } } })
  for _, half in ipairs({ { "glass.accentTint", 245, "focused", "Session hue" },
                          { "glass.inactive.accentTint", 246, "unfocused", "Unfocused session hue" } }) do
    add({ key = half[1], value = 1, default = 1, layer = "default", fallback = 1,
      held = {}, neutral = 0, effectiveDrag = "release", range = { 0, 1 },
      ui = { control = "slider", group = "Focus", order = half[2], step = 0.01, label = half[4],
        state = half[3], row = "Session hue",
        when = { param = "glass.tintSource", ["in"] = { "familiar" }, otherwise = "hidden" } } })
  end
  m.rack.devices[1].rows = { "Session hue" }
  m.rack.devices[1].shared = { "glass.tintSource", "glass.tintAccentMix" }
  return m
end

function H.expandBackdrop(tree)
  for _, button in ipairs(H.collect(tree, "button")) do
    if button.props.tooltip == "Show details" then button.props.onClick(); return host.rendered end
  end
  error("no collapsed card")
end

return H
