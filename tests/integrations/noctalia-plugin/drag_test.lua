-- A slider drag from the first pointer move to the write: which parameters
-- sample while dragged, how often, and what a close or a release leaves behind.
local H = dofile((arg[0]:match("(.*/)") or "") .. "panel_host.lua")
local host = H.host
local equal, collect, byKey, Shell = H.equal, H.collect, H.byKey, H.Shell
local renderModel, layeredModel = H.renderModel, H.layeredModel

local function sliderOf(key)
  for _, node in ipairs(collect(host.rendered, "slider")) do
    if node.props.key == key .. ":slider" then return node end
  end
  error("no slider for " .. key)
end
local function set(key, value) return Shell.command({ "prism", "set", key, value }) end

-- A live parameter samples its latest value at most once every 100 ms.
;(function()
  renderModel(layeredModel())
  local before = #host.commands
  local slider = sliderOf("glass.roughness")
  slider.props.onChange(0.31)
  for _ = 1, 6 do onFrameTick(16) end
  equal(#host.commands, before, "96 ms into the drag nothing has been written")
  slider.props.onChange(0.42)
  onFrameTick(16)
  equal(#host.commands, before + 1, "past 100 ms the drag samples once")
  equal(host.commands[#host.commands], set("glass.roughness", "0.42"), "a sample carries the latest value")
  host.commandCallback({ exitCode = 0, stdout = "" })

  for _ = 1, 20 do onFrameTick(16) end
  equal(#host.commands, before + 1, "a drag held still has nothing new to sample")
  slider.props.onChange(0.53)
  onFrameTick(60)
  equal(#host.commands, before + 1, "the next sample waits out its own 100 ms")
  onFrameTick(40)
  equal(#host.commands, before + 2)
  equal(host.commands[#host.commands], set("glass.roughness", "0.53"))
  host.commandCallback({ exitCode = 0, stdout = "" })

  slider.props.onDragEnd()
  equal(#host.commands, before + 3, "a release after a sample still writes the final value")
  equal(host.commands[#host.commands], set("glass.roughness", "0.53"))
  host.commandCallback({ exitCode = 0, stdout = "" })
  host.described(host.describeOk())
end)()

-- A drag's samples coalesce behind a slow write: only the latest follows it.
;(function()
  renderModel(layeredModel())
  local before = #host.commands
  local slider = sliderOf("glass.roughness")
  for _, value in ipairs({ 0.31, 0.42, 0.53, 0.64 }) do
    slider.props.onChange(value)
    onFrameTick(100)
  end
  equal(#host.commands, before + 1, "samples wait behind the write in flight")
  equal(host.commands[#host.commands], set("glass.roughness", "0.31"))
  host.commandCallback({ exitCode = 0, stdout = "" })
  equal(#host.commands, before + 2)
  equal(host.commands[#host.commands], set("glass.roughness", "0.64"), "the stale samples are dropped")
  host.commandCallback({ exitCode = 0, stdout = "" })
  equal(#host.commands, before + 2, "and nothing else was queued")
end)()

-- A refresh owed during a drag waits for the release, even when a sample's write
-- finishes first: an answer mid-drag would only be thrown away and asked again.
;(function()
  renderModel(layeredModel())
  local slider = sliderOf("glass.roughness")
  slider.props.onChange(0.31)
  onFrameTick(100)
  update() update()
  local before = #host.commands
  host.commandCallback({ exitCode = 0, stdout = "" })
  equal(#host.commands, before, "no describe launches while the drag is held")
  slider.props.onDragEnd()
  host.commandCallback({ exitCode = 0, stdout = "" })
  equal(#host.commands, before + 2, "the release writes, then one refresh follows")
  assert(host.commands[#host.commands]:find("describe", 1, true))
end)()

-- A release parameter writes once, at the release, however long the drag.
;(function()
  renderModel(layeredModel())
  local before = #host.commands
  local slider = sliderOf("compositor.gaps")
  slider.props.onChange(51)
  for _ = 1, 20 do onFrameTick(16) end
  equal(#host.commands, before, "a release parameter never samples")
  slider.props.onDragEnd()
  equal(#host.commands, before + 1)
  equal(host.commands[#host.commands], set("compositor.gaps", "51"))
end)()

-- The text beside the track follows the drag, before any write.
;(function()
  renderModel(layeredModel())
  local function valueText() return byKey(host.rendered, "compositor.gaps")[1].children[1].children[1].props.text end
  equal(valueText(), "40")
  sliderOf("compositor.gaps").props.onChange(51)
  onFrameTick(16)
  equal(valueText(), "51", "the value text shows the dragged value")
end)()

-- Closing mid-drag abandons it: nothing is written, then or on a late tick.
;(function()
  renderModel(layeredModel())
  local before = #host.commands
  local slider = sliderOf("glass.roughness")
  slider.props.onChange(0.31)
  equal(host.frameTick, true, "a drag asks for frame ticks")
  onFrameTick(90)
  onClose()
  equal(host.frameTick, false, "closing stops the frame tick")
  onFrameTick(200)
  slider.props.onDragEnd()
  equal(#host.commands, before, "an abandoned drag writes nothing")

  -- The runtime survives a close, so the next drag must start its own 100 ms.
  onOpen({})
  host.described(host.describeOk())
  before = #host.commands
  sliderOf("glass.roughness").props.onChange(0.64)
  onFrameTick(50)
  equal(#host.commands, before, "a new drag does not inherit the abandoned one's elapsed time")
end)()
