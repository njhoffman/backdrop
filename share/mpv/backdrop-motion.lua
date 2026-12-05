-- backdrop's slow pan and zoom on still images (display.image_motion), run inside each wallpaper's mpv so no IPC is
-- needed per step. Over an image's display time it eases mpv's video-zoom and video-pan from one framing to another,
-- panning only as far as the zoom leaves room, so no edge of the picture shows. Videos are left alone.
-- The daemon starts mpv with --script=<this file> and --script-opts=backdrop-motion-mode=...,backdrop-motion-zoom=...,
-- and changes them live with `script-message backdrop-motion <mode> <zoom>`.
--   mode: none, drift (zoom in or out with a pan, at random), zoom-in, zoom-out
--   zoom: how much larger the picture gets at its closest (0.15: 1.15 times)

local options = { mode = 'none', zoom = 0.15, fps = 30 }
require('mp.options').read_options(options, 'backdrop-motion')

local timer = nil
local motion = nil

local function reset()
  if timer then timer:kill() end
  timer = nil
  motion = nil
  mp.set_property_number('video-zoom', 0)
  mp.set_property_number('video-pan-x', 0)
  mp.set_property_number('video-pan-y', 0)
end

-- The furthest a picture scaled by scale can move each way (in video-pan's units, fractions of the scaled picture)
local function room(scale)
  return (1 - 1 / scale) / 2
end

-- A framing: a scale and a pan within the room it leaves, toward a random corner by at most share of it
local function framing(scale, share)
  local limit = room(scale) * share
  return { scale = scale, x = (math.random() * 2 - 1) * limit, y = (math.random() * 2 - 1) * limit }
end

local function plan()
  local closest = 1 + math.max(0, math.min(1, tonumber(options.zoom) or 0.15))
  local wide = framing(1 + (closest - 1) * 0.1, 0)
  local close = framing(closest, 0.8)
  if options.mode == 'zoom-in' then return wide, close end
  if options.mode == 'zoom-out' then return close, wide end
  if math.random() < 0.5 then return wide, close end
  return close, wide
end

local function ease(t)
  return (1 - math.cos(math.pi * t)) / 2
end

local function step()
  if not motion then return end
  local t = math.min(1, (mp.get_time() - motion.start) / motion.length)
  local k = ease(t)
  local scale = motion.from.scale + (motion.to.scale - motion.from.scale) * k
  local x = motion.from.x + (motion.to.x - motion.from.x) * k
  local y = motion.from.y + (motion.to.y - motion.from.y) * k
  -- Kept within the room this moment's scale leaves
  local limit = room(scale)
  mp.set_property_number('video-zoom', math.log(scale) / math.log(2))
  mp.set_property_number('video-pan-x', math.max(-limit, math.min(limit, x)))
  mp.set_property_number('video-pan-y', math.max(-limit, math.min(limit, y)))
  if t >= 1 and timer then timer:kill() end
end

local function isImage()
  return mp.get_property_bool('current-tracks/video/image', false)
end

local function begin()
  reset()
  if options.mode == 'none' or not isImage() then return end
  local length = mp.get_property_number('image-display-duration', 0)
  if not length or length <= 0 or length == math.huge then length = 300 end
  local from, to = plan()
  motion = { from = from, to = to, start = mp.get_time(), length = length }
  step()
  timer = mp.add_periodic_timer(1 / math.max(1, tonumber(options.fps) or 30), step)
end

math.randomseed(os.time())
mp.register_event('file-loaded', begin)
mp.register_event('end-file', reset)
mp.register_script_message('backdrop-motion', function(mode, zoom)
  options.mode = mode or 'none'
  options.zoom = tonumber(zoom) or options.zoom
  begin()
end)
