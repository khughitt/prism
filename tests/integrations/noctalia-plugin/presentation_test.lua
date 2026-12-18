-- What presentation.luau makes of describe's params: sections, counts, slider
-- and label arithmetic, and the profile and wallpaper header rows.
local H = dofile((arg[0]:match("(.*/)") or "") .. "panel_host.lua")
local equal, slider, Presentation = H.equal, H.slider, H.Presentation

-- Presentation golden vectors: sections in order of first appearance, one
-- optional header toggle per section, and paired matrix rows.
local params = {
  { key = "title.enabled", ui = { control = "toggle", group = "Title", order = 0 } },
  { key = "f.split", ui = { control = "toggle", group = "Focus", order = 200, header = true } },
  { key = "g.one", ui = { control = "slider", group = "Glass", order = 10 } },
  { key = "f.blur.unfocused", ui = { control = "slider", group = "Focus", order = 221, state = "unfocused", row = "Blur" } },
  { key = "hidden.one", ui = { control = "none", group = "CLI" } },
  { key = "f.blur.focused", ui = { control = "slider", group = "Focus", order = 220, state = "focused", row = "Blur" } },
  { key = "g.two", ui = { control = "toggle", group = "Glass", order = 5 } },
  { key = "f.tint.focused", ui = { control = "slider", group = "Focus", order = 230, state = "focused", row = "Tint" } },
  { key = "f.tint.unfocused", ui = { control = "slider", group = "Focus", order = 231, state = "unfocused", row = "Tint" } },
}
equal(Presentation.titleParam(params).key, "title.enabled")
local sections = Presentation.sections(params)
equal(#sections, 2)
equal(sections[1].name, "Glass")
equal(sections[1].toggle, nil)
equal(sections[1].rows, { { param = params[7] }, { param = params[3] } })
equal(sections[2].name, "Focus")
equal(sections[2].toggle, params[2])
equal(sections[2].rows, {
  { row = "Blur", focused = params[6], unfocused = params[4] },
  { row = "Tint", focused = params[8], unfocused = params[9] },
})
equal(Presentation.sectionParams(sections[2]), { params[2], params[6], params[4], params[8], params[9] })

-- A focus row pairs on ui.state alone, so the frosted-backdrop toggles and the
-- tint colors pair exactly like the slider rows do.
local mixed = {
  { key = "f.frost.focused", ui = { control = "toggle", group = "Focus", order = 220, state = "focused", row = "Frosted backdrop" } },
  { key = "f.frost.unfocused", ui = { control = "toggle", group = "Focus", order = 221, state = "unfocused", row = "Frosted backdrop" } },
  { key = "f.tint.focused", ui = { control = "color", group = "Focus", order = 240, state = "focused", row = "Tint" } },
  { key = "f.tint.unfocused", ui = { control = "color", group = "Focus", order = 241, state = "unfocused", row = "Tint" } },
}
equal(Presentation.sections(mixed)[1].rows, {
  { row = "Frosted backdrop", focused = mixed[1], unfocused = mixed[2] },
  { row = "Tint", focused = mixed[3], unfocused = mixed[4] },
})

local function fails(candidate, pattern)
  local ok, err = pcall(Presentation.sections, candidate)
  assert(not ok and tostring(err):find(pattern, 1, true), "expected failure containing " .. pattern .. ", got " .. tostring(err))
end
local function failsAny(candidate, patterns)
  local ok, err = pcall(Presentation.sections, candidate)
  assert(not ok, "expected a failure, got none")
  for _, pattern in ipairs(patterns) do
    if tostring(err):find(pattern, 1, true) then return end
  end
  error("unexpected failure: " .. tostring(err))
end
fails({
  { key = "t", ui = { control = "toggle", group = "Title", order = 0 } },
  { key = "a", ui = { control = "slider", group = "Focus", order = 1, state = "focused", row = "Blur" } },
}, "Blur has no unfocused")
fails({
  { key = "a", ui = { control = "slider", group = "Focus", order = 1, state = "focused", row = "Blur" } },
  { key = "b", ui = { control = "slider", group = "Focus", order = 2, state = "focused", row = "Blur" } },
}, "Blur has two focused")
failsAny({
  { key = "a", ui = { control = "slider", group = "Focus", order = 1, state = "focused", row = "Blur" } },
  { key = "b", ui = { control = "slider", group = "Glass", order = 2, state = "unfocused", row = "Blur" } },
}, {"Blur has no unfocused", "Blur has no focused"})
fails({
  { key = "a", ui = { control = "toggle", group = "Focus", order = 1, header = true } },
  { key = "b", ui = { control = "toggle", group = "Focus", order = 2, header = true } },
}, "Focus has two header toggles")

local reusedLabel = {
  { key = "one.f", ui = { control = "slider", group = "One", order = 1, state = "focused", row = "Blur" } },
  { key = "one.u", ui = { control = "slider", group = "One", order = 2, state = "unfocused", row = "Blur" } },
  { key = "two.f", ui = { control = "slider", group = "Two", order = 3, state = "focused", row = "Blur" } },
  { key = "two.u", ui = { control = "slider", group = "Two", order = 4, state = "unfocused", row = "Blur" } },
}
local reused = Presentation.sections(reusedLabel)
equal(#reused, 2, "one section per group")
equal(reused[1].rows[1].focused.key, "one.f")
equal(reused[2].rows[1].focused.key, "two.f")

local counted = {
  { key = "g.lip", value = 9, neutral = 0, held = { "base", "scratch" }, ui = { control = "slider", group = "Glass", order = 1 } },
  { key = "f.split", value = false, neutralize = false, held = { "scratch" }, ui = { control = "toggle", group = "Focus", order = 2, header = true } },
  { key = "f.blur", value = 0.3, neutral = 0, held = { "wallpaper" }, ui = { control = "slider", group = "Focus", order = 3, state = "focused", row = "Blur" } },
  { key = "f.blur.off", value = 0.5, neutral = 0, held = {}, ui = { control = "slider", group = "Focus", order = 4, state = "unfocused", row = "Blur" } },
  { key = "f.sat", value = 1, neutral = 1, held = {}, ui = { control = "slider", group = "Focus", order = 5, state = "focused", row = "Sat" } },
  { key = "f.sat.off", value = 1, neutral = 1, held = {}, ui = { control = "slider", group = "Focus", order = 6, state = "unfocused", row = "Sat" } },
}
for _, param in ipairs(counted) do param.edited = Presentation.holds(param, "scratch") end
equal(#Presentation.pairsOf(counted), 2, "two matrix rows")
equal(Presentation.symmetricCount(counted), 1, "one pair differs")
equal(Presentation.neutralCount(counted), 3, "three eligible keys differ")
equal(Presentation.editedCount(counted), 2, "two keys are in scratch")
equal(Presentation.neutralCount({counted[2]}), 0, "an exempt parameter never counts")
equal(Presentation.holds(counted[3], "wallpaper"), true)
equal(Presentation.holds(counted[3], "scratch"), false)

equal(Presentation.stepPrecision(0.000001), 6)
equal(Presentation.snapValue(100.04, { 0.1, 200 }, 0.1), 100)
equal(Presentation.snapValue(100.06, { 0.1, 200 }, 0.1), 100.1)
equal(Presentation.snapValue(-1, { 0.1, 200 }, 0.1), 0.1)
equal(Presentation.snapValue(201, { 0.1, 200 }, 0.1), 200)
equal(Presentation.snapValue(0.05, { 0.05, 1.05 }, 0.1), 0.05)
equal(Presentation.snapValue(0.15, { 0.05, 1.05 }, 0.1), 0.15)
equal(Presentation.snapValue(1.05, { 0.05, 1.05 }, 0.1), 1.05)
local halfwayPercent = slider({ 0, 1 }, 0.01, { display = "percent" })
equal(Presentation.toSliderValue(0.005, halfwayPercent), 1)
equal(Presentation.formatValue(0.5, slider({ 0, 1 }, 1)), "1")
equal(Presentation.formatValue(2.5, slider({ 0, 3 }, 1)), "3")
equal(Presentation.formatValue(-0.5, slider({ -1, 1 }, 1)), "-1")
equal(Presentation.formatValue(0.125, slider({ 0, 1 }, 0.01)), "0.13")
equal(Presentation.formatValue(2.675, slider({ 0, 3 }, 0.01)), "2.67")
equal(Presentation.formatValue(0.015, slider({ 0, 1 }, 0.01)), "0.01")
equal(Presentation.formatValue(0.105, slider({ 0, 2 }, 0.02, { unit = "×" })), "0.1×")

local raw = slider({ 0, 2 }, 0.05, { unit = "×" })
local percent = slider({ 0, 1 }, 0.01, { display = "percent" })
local coarsePercent = slider({ 0, 0.98 }, 0.07, { display = "percent" })
local offsetPercent = slider({ 0.005, 1.005 }, 0.01, { display = "percent" })
local depth = slider({ 0.1, 200 }, 0.1, { display = "normalized" })
local tint = slider({ 1, 10000 }, 1, { display = "normalized", scale = "logarithmic" })
equal({ Presentation.sliderFrom(raw), Presentation.sliderTo(raw), Presentation.sliderStep(raw) }, { 0, 2, 0.05 })
equal({ Presentation.sliderFrom(percent), Presentation.sliderTo(percent), Presentation.sliderStep(percent) }, { 0, 100, 1 })
equal(Presentation.sliderStep(coarsePercent), 7)
equal({ Presentation.sliderFrom(offsetPercent), Presentation.sliderTo(offsetPercent), Presentation.sliderStep(offsetPercent) }, { 0.5, 100.5, 1 })
equal({ Presentation.sliderFrom(depth), Presentation.sliderTo(depth), Presentation.sliderStep(depth) }, { 0, 1, 0 })
equal({ Presentation.sliderFrom(tint), Presentation.sliderTo(tint), Presentation.sliderStep(tint) }, { 0, 1, 0 })
equal(Presentation.toSliderValue(1, tint), 0)
equal(Presentation.toSliderValue(10000, tint), 1)
equal(Presentation.canonicalFromSlider(0.5, tint), 100)
local midpoint = Presentation.canonicalFromSlider(0.5, depth)
assert(math.abs(midpoint - 100.05) <= depth.ui.step / 2 + 1e-9)
assert(math.abs(Presentation.toSliderValue(midpoint, depth) - 0.5) <= depth.ui.step / (depth.range[2] - depth.range[1]))

equal(Presentation.stepCanonicalValue(1, 1, tint), 2)
equal(Presentation.stepCanonicalValue(2, -1, tint), 1)

-- A power scale runs the track in normalized space like logarithmic does, but it
-- may start at zero: position p is low + (high - low) * p^exponent.
local rough = slider({ 0, 1 }, 0.01, { display = "percent", scale = "power", exponent = 2 })
equal({ Presentation.sliderFrom(rough), Presentation.sliderTo(rough), Presentation.sliderStep(rough) }, { 0, 1, 0 })
equal(Presentation.toSliderValue(0, rough), 0)
equal(Presentation.toSliderValue(1, rough), 1)
equal(Presentation.toSliderValue(0.25, rough), 0.5)
equal(Presentation.canonicalFromSlider(0.5, rough), 0.25)
equal(Presentation.canonicalFromSlider(0, rough), 0)
equal(Presentation.formatValue(0.25, rough), "25%")
local depthPower = slider({ 0, 100 }, 0.1, { scale = "power", exponent = 2, unit = "px" })
equal(Presentation.canonicalFromSlider(0.5, depthPower), 25)
equal(Presentation.toSliderValue(25, depthPower), 0.5)
equal(Presentation.formatValue(25, depthPower), "25px")
equal(Presentation.stepCanonicalValue(25, 1, depthPower), 25.1)
-- The percent label on a curved track is a label, not a track: the logarithmic
-- slider keeps its normalized endpoints when its display is percent.
local percentLog = slider({ 0.01, 1 }, 0.01, { display = "percent", scale = "logarithmic" })
equal({ Presentation.sliderFrom(percentLog), Presentation.sliderTo(percentLog), Presentation.sliderStep(percentLog) }, { 0, 1, 0 })
equal(Presentation.toSliderValue(0.1, percentLog), 0.5)
equal(Presentation.formatValue(0.1, percentLog), "10%")
equal(Presentation.stepCanonicalValue(1, -1, tint), 1)
equal(Presentation.stepCanonicalValue(10000, 1, tint), 10000)
equal(Presentation.formatValue(0.08, slider({ 0, 1 }, 0.01, { display = "percent" })), "8%")
equal(Presentation.formatValue(0.14, slider({ 0, 0.98 }, 0.07, { display = "percent" })), "14%")
equal(Presentation.formatValue(0.015, slider({ 0.005, 1.005 }, 0.01, { display = "percent" })), "1.5%")
equal(Presentation.formatValue(6, slider({ -128, 128 }, 1, { unit = "px" })), "6px")
equal(Presentation.formatValue(0.5, slider({ 0, 2 }, 0.02, { unit = "×" })), "0.5×")
equal(Presentation.formatValue(20, slider({ 0.1, 200 }, 0.1, { display = "normalized" })), "0.1")
equal(Presentation.formatValue(20.2, slider({ 0.1, 200 }, 0.1, { display = "normalized" })), "0.101")
equal(Presentation.formatValue(0.0001, slider({ 0.000001, 1 }, 0.000001)), "0.0001")
equal(Presentation.formatValue(0.000001, slider({ 0.000001, 1 }, 0.000001)), "0.000001")
equal(Presentation.formatValue(0.00001, slider({ 0.000001, 1 }, 0.000001, { unit = "s" })), "0.00001s")
equal(Presentation.formatValue(-0.0, slider({ -1, 1 }, 0.000001, { unit = "px" })), "0px")

equal(Presentation.canonicalFromSliderStep(0.5497498749374688, 100, depth), 100.1)
equal(Presentation.canonicalFromSliderStep(0.4497498749374687, 100, depth), 99.9)
equal(Presentation.canonicalFromSliderStep(0.55, 100, tint), 101)
equal(Presentation.canonicalFromSliderStep(0.45, 100, tint), 99)
equal(Presentation.canonicalFromSliderStep(0.6, 100, tint), nil)

-- The wallpaper header row: which wallpaper is on screen, and how many
-- visible keys its delta holds. Hidden keys and keys the wallpaper does not
-- hold never count, and a key scratch covers still counts for the wallpaper.
local function layered(held, control)
  return { key = "k" .. #held, held = held, layer = held[#held] or "default", ui = { control = control or "slider" } }
end
local header = Presentation.wallpaperHeader({
  active = { wallpaper = { id = "f8eb0556", path = "/pics/Deep Field.jpg" }, profile = nil },
  params = { layered({ "wallpaper" }), layered({ "base" }), layered({ "wallpaper", "scratch" }, "toggle"), layered({ "wallpaper" }, "none") },
})
equal(header.id, "f8eb0556")
equal(header.name, "Deep Field.jpg", "the header names the wallpaper by basename")
equal(header.look, "Default")
equal(header.tuned, 2, "the CLI-only wallpaper parameter is not a visible nudge")
equal(Presentation.wallpaperHeader({ active = { wallpaper = nil, profile = nil }, params = {} }), nil,
  "no wallpaper is no header")

-- Names are the store's rule, checked here so a bad one never becomes a failed
-- command the user has to read out of a banner.
equal(Presentation.validProfileName("dusk"), true)
equal(Presentation.validProfileName("dusk-2.0_a"), true)
equal(Presentation.validProfileName("a b"), false)
equal(Presentation.validProfileName(""), false)
equal(Presentation.validProfileName("a/b"), false)

-- Index 0 is the Default look: the unnamed base values, truthful now that the
-- wallpaper delta shows on top of it exactly as on top of a profile.
local section = Presentation.profileSection({
  active = { profile = "dusk" }, profiles = { "dawn", "dusk", "noon" },
})
equal(section.options, { "Default", "dawn", "dusk", "noon" })
equal(section.selectedIndex, 2)
equal(section.activeName, "dusk")

local none = Presentation.profileSection({ active = {}, profiles = { "dawn" } })
equal(none.options, { "Default", "dawn" })
equal(none.selectedIndex, 0)
equal(none.activeName, nil)
