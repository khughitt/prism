-- The bar widget: its icon, and a click that stores the output it came from and
-- then toggles the panel by its qualified name. The mock offers only these calls.
local here = arg[0]:match("(.*/)") or ""

local calls = {}
local function record(name)
  return function(...) calls[#calls + 1] = name .. "(" .. table.concat({ ... }, ", ") .. ")" end
end
barWidget = {
  setGlyph = record("setGlyph"),
  setTooltip = record("setTooltip"),
  outputName = function() calls[#calls + 1] = "outputName()"; return "DP-1" end,
}
noctalia = { state = { set = record("state.set") }, togglePanel = record("togglePanel") }

dofile(here .. "../../../integrations/noctalia-plugin/widget.luau")
assert(table.concat(calls, "; ") == "setGlyph(wand); setTooltip(Prism)", table.concat(calls, "; "))

calls = {}
onClick()
assert(table.concat(calls, "; ") == "outputName(); state.set(originOutput, DP-1); togglePanel(khughitt/prism:panel)",
  table.concat(calls, "; "))
