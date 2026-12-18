-- What the panel accepts from describe and from a command: every way the model
-- or the process can fail is named in the banner, and nothing broken is drawn.
local H = dofile((arg[0]:match("(.*/)") or "") .. "panel_host.lua")
local host = H.host
local equal, collect, errorBanner, Shell = H.equal, H.collect, H.errorBanner, H.Shell
local renderModel, panelError, layeredModel = H.renderModel, H.panelError, H.layeredModel

-- The parameter list itself, then each field a drawn parameter must carry.
for _, params in ipairs({ "glass", {}, { [2] = { key = "glass.enabled" } } }) do
  local m = layeredModel()
  m.params = params
  equal(panelError(m), "prism describe returned an invalid parameter array")
end
for _, case in ipairs({
  { function(param) param.key = nil end, "parameter 2 has no key" },
  { function(param) param.value = nil end, "compositor.gaps has no value" },
  { function(param) param.default = nil end, "compositor.gaps has no default" },
  { function(param) param.fallback = nil end, "compositor.gaps has no fallback" },
  { function(param) param.ui.group = nil end, "compositor.gaps has no UI group" },
  { function(param) param.ui.order = nil end, "compositor.gaps has no UI order" },
  { function(param) param.ui.control = nil end, "parameter 2 has invalid UI metadata" },
  { function(param) param.ui.control = "knob" end, "compositor.gaps has unsupported control knob" },
  { function(param) param.ui.step = 0 end, "compositor.gaps has invalid slider metadata" },
  { function(param) param.range = nil end, "compositor.gaps has invalid slider metadata" },
  { function(param) param.effectiveDrag = "soon" end, "compositor.gaps has invalid drag behavior" },
}) do
  local m = layeredModel()
  case[1](m.params[2])
  equal(panelError(m), case[2])
  equal(#collect(host.rendered, "slider"), 0, "a refused model draws no controls")
end

-- A process that fails says how; its own stderr wins over the exit code.
local function describeError(result)
  H.load("panel.luau")
  onOpen({})
  host.described(result)
  return errorBanner(host.rendered)
end
local function commandError(result)
  renderModel(layeredModel())
  for _, slider in ipairs(collect(host.rendered, "slider")) do
    if slider.props.key == "compositor.gaps:slider" then
      slider.props.onChange(51)
      slider.props.onDragEnd()
    end
  end
  equal(host.commands[#host.commands], Shell.command({ "prism", "set", "compositor.gaps", "51" }))
  host.commandCallback(result)
  host.described(host.describeOk())
  return errorBanner(host.rendered)
end
host.model = layeredModel()
for name, reported in pairs({ ["prism describe"] = describeError, ["Prism command"] = commandError }) do
  equal(reported({ timedOut = true, exitCode = 0, stdout = "" }), name .. " timed out")
  equal(reported({ exitCode = 3, stdout = "", stderr = "  " }), name .. " exited 3")
  equal(reported({ exitCode = 3, stdout = "", stderr = " no store\n" }), "no store")
  equal(reported({ exitCode = 0, stdout = "", stdoutTruncated = true }), name .. " output was truncated")
  equal(reported({ exitCode = 0, stdout = "", stderrTruncated = true }), name .. " output was truncated")
end

-- A command's error is kept past the refresh it triggered, but only until the
-- panel is reopened: a describe error after that clears with the next good answer.
commandError({ exitCode = 3, stdout = "", stderr = "no store" })
onClose()
onOpen({})
host.described({ exitCode = 4, stdout = "" })
equal(errorBanner(host.rendered), "prism describe exited 4")
update() update()
host.described(host.describeOk())
equal(errorBanner(host.rendered), nil, "a good describe clears a describe error")

-- Output that does not decode is refused with the decoder's reason, or a plain one.
;(function()
  local decode = noctalia.json.decode
  noctalia.json.decode = function() return nil, "unexpected end of input" end
  equal(describeError(host.describeOk()), "unexpected end of input")
  noctalia.json.decode = function() return nil end
  equal(describeError(host.describeOk()), "prism describe returned invalid JSON")
  noctalia.json.decode = decode
end)()

-- A command the host will not start is an error too, not a silent no-op.
;(function()
  local runAsync = noctalia.runAsync
  renderModel(layeredModel())
  noctalia.runAsync = function(cmd, ...) return cmd:find("describe", 1, true) ~= nil and runAsync(cmd, ...) end
  collect(host.rendered, "toggle")[1].props.onChange(false)
  equal(errorBanner(host.rendered), "Failed to launch Prism command")
  noctalia.runAsync = function() return false end
  H.load("panel.luau")
  onOpen({})
  equal(errorBanner(host.rendered), "Failed to launch prism describe")
  noctalia.runAsync = runAsync
end)()

-- Opening restarts the two-second count, so a reopened panel waits a full period.
;(function()
  renderModel(layeredModel())
  update()
  onClose()
  onOpen({})
  host.described(host.describeOk())
  local before = #host.commands
  update()
  equal(#host.commands, before, "the tick before the close does not count")
  update()
  equal(#host.commands, before + 1)
end)()
