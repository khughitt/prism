-- The write queue and the argv and shell quoting each item becomes.
local H = dofile((arg[0]:match("(.*/)") or "") .. "panel_host.lua")
local equal, Queue, Shell = H.equal, H.Queue, H.Shell

local function sample(key, value) return { verb = "set", key = key, value = value, sample = true } end
local function release(key, value) return { verb = "set", key = key, value = value, sample = false } end
local function unset(key) return { verb = "unset", key = key } end

local function drain(state)
  local ran = {}
  while true do
    local result = Queue.finish(state)
    state = result.state
    if result.drained then return ran end
    ran[#ran + 1] = result.launch
  end
end

equal(Queue.argvFor({verb = "reset", mode = "neutral"}), {"prism", "reset", "neutral"})
equal(Queue.argvFor({verb = "reset", mode = "revert", group = "Glass"}), {"prism", "reset", "revert", "--group", "Glass"})
assert(Queue.affectsParams({verb = "reset", mode = "neutral"}), "a reset moves the model")

-- Queue golden vectors.
local result = Queue.enqueue(Queue.new(), sample("a.x", 1))
equal(result.launch, sample("a.x", 1))
equal(result.state.pending, {})

local state = Queue.enqueue(Queue.new(), sample("a.x", 1)).state
state = Queue.enqueue(state, sample("a.x", 2)).state
state = Queue.enqueue(state, sample("a.x", 3)).state
equal(drain(state), { sample("a.x", 3) })

state = Queue.enqueue(Queue.new(), unset("a.x")).state
state = Queue.enqueue(state, unset("b.y")).state
state = Queue.enqueue(state, unset("c.z")).state
equal(drain(state), { unset("b.y"), unset("c.z") })

state = Queue.enqueue(Queue.new(), sample("a.x", 1)).state
state = Queue.enqueue(state, sample("a.x", 2)).state
state = Queue.enqueue(state, release("b.y", true)).state
state = Queue.enqueue(state, sample("a.x", 3)).state
equal(drain(state), { sample("a.x", 2), release("b.y", true), sample("a.x", 3) })

state = Queue.enqueue(Queue.new(), sample("a.x", 0.1)).state
state = Queue.enqueue(state, sample("a.x", 0.2)).state
state = Queue.enqueue(state, release("a.x", 0.2)).state
local ran = drain(state)
equal(ran[#ran].sample, false)

result = Queue.enqueue(Queue.new(), release("a.x", 1))
state = Queue.enqueue(result.state, unset("b.y")).state
state = Queue.enqueue(state, sample("a.x", 2)).state
equal({ result.launch, table.unpack(drain(state)) }, { release("a.x", 1), unset("b.y"), sample("a.x", 2) })

equal(Queue.argvFor(sample("a.x", 0.5)), { "prism", "set", "a.x", "0.5" })
equal(Queue.argvFor(release("a.x", 0.5)), { "prism", "set", "a.x", "0.5" })
equal(Queue.argvFor(unset("a.x")), { "prism", "unset", "a.x" })
-- prism is the only backend: a retired transport verb must fail loudly, not
-- fall through to some other command.
equal(pcall(Queue.argvFor, { verb = "preview-show", output = "DP-1" }), false)
equal(pcall(Queue.argvFor, { verb = "preview-hide" }), false)
equal(Queue.affectsParams(sample("a.x", 1)), true)
equal(Queue.affectsParams(release("a.x", 1)), true)
equal(Queue.affectsParams(unset("a.x")), true)
equal(Queue.shouldRefresh(false, unset("a.x")), false)
equal(Queue.shouldRefresh(true, release("a.x", 1)), true)
equal(Queue.shouldRefresh(true, unset("a.x")), true)
equal(Queue.shouldRefresh(true, sample("a.x", 1)), false)
equal(Queue.shouldRefresh(true, sample("a.x", 2)), false)
equal(Queue.isSample(sample("a.x", 0.5)), true)
equal(Queue.isSample(release("a.x", 0.5)), false)
equal(Queue.isSample(unset("a.x")), false)

equal(Shell.quote("a'b"), "'a'\"'\"'b'")
equal(Shell.command({ "prism", "set", "name with space", "a'b" }), "'prism' 'set' 'name with space' 'a'\"'\"'b'")

-- Clear and commit name what they act on, and each moves the model.
equal(Queue.argvFor({ verb = "clear", id = "f8eb0556" }), { "prism", "context", "clear", "wallpaper", "f8eb0556" })
equal(Queue.argvFor({ verb = "commit", destination = "base" }), { "prism", "commit", "base" })
equal(Queue.argvFor({ verb = "commit", destination = "profile" }), { "prism", "commit", "profile" })
equal(Queue.argvFor({ verb = "commit", destination = "profile", target = "noon" }), { "prism", "commit", "profile", "noon" })
equal(Queue.argvFor({ verb = "commit", destination = "wallpaper", target = "f8eb0556" }), { "prism", "commit", "wallpaper", "f8eb0556" })
for _, item in ipairs({ { verb = "clear", id = "x" }, { verb = "commit", destination = "base" } }) do
  assert(Queue.affectsParams(item), item.verb .. " must leave the model stale")
end
for _, verb in ipairs({ "pin", "save" }) do
  local ok = pcall(Queue.argvFor, { verb = verb, name = "x" })
  assert(not ok, verb .. " is no longer a queue verb")
end

-- Profile transport. Loading, clearing, and deleting are context verbs, and
-- each leaves the model stale exactly as a parameter write does.
equal(Queue.captureSlots({ active = {} }), { look = "default", wallpaper = "none" })
equal(Queue.captureSlots({ active = { profile = "Default", wallpaper = { id = "w1" } } }),
  { look = "profile:Default", wallpaper = "id:w1" })
equal(Queue.argvFor({ verb = "commit", destination = "wallpaper", target = "w1",
  expected = { look = "profile:Aurora", wallpaper = "id:w1" } }),
  { "prism", "commit", "wallpaper", "w1", "--expect-look", "profile:Aurora", "--expect-wallpaper", "id:w1" })
equal(Queue.argvFor({ verb = "clear", id = "w1", expected = { look = "default", wallpaper = "id:w1" } }),
  { "prism", "context", "clear", "wallpaper", "w1", "--expect-look", "default", "--expect-wallpaper", "id:w1" })
equal(Queue.argvFor({ verb = "activate", name = "dusk" }), { "prism", "context", "activate", "profile", "dusk" })
equal(Queue.argvFor({ verb = "deactivate" }), { "prism", "context", "deactivate", "profile" })
equal(Queue.argvFor({ verb = "delete", name = "dusk" }), { "prism", "context", "delete", "profile", "dusk" })
equal(Queue.argvFor({ verb = "rename", name = "dusk", newName = "dawn" }),
  { "prism", "context", "rename", "profile", "dusk", "dawn" })
for _, item in ipairs({
  { verb = "activate", name = "dusk" }, { verb = "deactivate" },
  { verb = "delete", name = "dusk" },
  { verb = "rename", name = "dusk", newName = "dawn" },
}) do
  equal(Queue.affectsParams(item), true)
end

local ok, message = pcall(Queue.argvFor, { verb = "preview" })
assert(not ok and tostring(message):find("unknown queue verb: preview", 1, true), "an unknown verb never becomes a command")
