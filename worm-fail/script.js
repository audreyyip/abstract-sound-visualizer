"use strict";

/*
  WORM BEATS

  Grug rules for this file:
    - plain functions, plain objects, no framework, no clever
    - one thing per function, top to bottom: knobs, worm body, ears, brain, drawing
    - if change one number and worm look wrong, change it back

  Whole idea: sound change big -> worm get big and fast. Bass drop biggest.

  Worm is simplified C. elegans, same trick as the browser worm sims:
    - body is chain of dots
    - head wiggles, wave runs down body (forward). wave run tail to head (backward).
    - mud drag: moving sideways is hard, moving along is easy. wiggle turns into crawl.
    - tiny "brain": sometimes reverse, sometimes omega turn, reverse when nose hit wall.
  This is NOT the 302-neuron connectome. It is the grug version.
*/

// ======================= KNOBS =======================
const FFT_SIZE = 2048;
const BASS_HZ = [25, 180];
const MID_HZ = [180, 2000];
const HIGH_HZ = [2000, 10000];

const POINTS = 22;              // dots along body, dot 0 is head
const JOINTS = POINTS - 2;      // places body can bend
const BASE_FREQ = 1.0;          // wiggles per second when calm
const WAVES_PER_BODY = 0.85;    // how many wave humps fit on body
const BEND = 0.24;              // radians per joint, max
const DRAG_SIDE = 12;           // sideways drag vs 1 along body
const LOCK = 14;                // how hard joints follow the neighbour in front
const SUBSTEP = 1 / 120;        // physics step, seconds

const EXCITE_DECAY = 0.9;       // seconds excitement hangs around
const BASS_KICK_GAIN = 4.5;     // bass jump -> excitement
const CHANGE_KICK_GAIN = 6;     // any-sound jump -> excitement (smaller than bass on purpose)
const OMEGA_TIME = 1.0;         // seconds for the deep head-bend turn
const WALL = 14;                // px from edge counts as nose touch

// ======================= WORM BODY (no screen stuff in here) =======================
// ---- BEGIN PHYSICS ----
function rand(a, b) { return a + Math.random() * (b - a); }
function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
function ease(cur, target, rate, dt) { return cur + (target - cur) * (1 - Math.exp(-rate * dt)); }

function makeWorm(x, y) {
  const lag = 2 * Math.PI * WAVES_PER_BODY / JOINTS;
  const w = {
    x: x, y: y, phi: rand(0, Math.PI * 2),
    baseLen: 100, size: 1, prevSize: 1, speed: 1, heat: 0,
    phase: new Float64Array(JOINTS),
    q: new Float64Array(POINTS * 2),      // body shape, centred on itself
    qPrev: new Float64Array(POINTS * 2),
    vs: new Float64Array(POINTS * 2),
    pts: new Float64Array(POINTS * 2),    // body shape in screen place
    reversing: false, stateTime: rand(0, 3), reverseFor: 1.5, longReverse: false,
    omegaTimer: 0, omegaSign: 1,
    steer: 0, steerNow: 0, steerTarget: 0, steerTimer: 0,
    mood: rand(0.8, 1.25),                // each worm care about sound a bit different
    hueShift: rand(-25, 25),
  };
  const start = rand(0, Math.PI * 2);
  for (let j = 0; j < JOINTS; j++) w.phase[j] = start - j * lag;
  shapeInto(w, w.q);
  w.qPrev.set(w.q);
  placePoints(w);
  return w;
}

// Build body shape from joint phases. Head at (0,0) first, body goes back from it.
function shapeInto(w, out) {
  const seg = w.baseLen * w.size / (POINTS - 1);
  let angle = Math.PI;   // pointing from head toward tail
  let x = 0, y = 0;
  out[0] = 0; out[1] = 0;
  for (let s = 0; s < POINTS - 1; s++) {
    x += seg * Math.cos(angle);
    y += seg * Math.sin(angle);
    out[2 * (s + 1)] = x;
    out[2 * (s + 1) + 1] = y;
    if (s < JOINTS) {
      const amp = BEND * (1.25 - 0.5 * s / JOINTS);          // head bend more, tail less
      const headBias = Math.max(0, 1 - s / 5) * w.steerNow;  // steering only near head
      angle += amp * Math.sin(w.phase[s]) + headBias;
    }
  }
  let cx = 0, cy = 0;
  for (let i = 0; i < POINTS; i++) { cx += out[2 * i]; cy += out[2 * i + 1]; }
  cx /= POINTS; cy /= POINTS;
  for (let i = 0; i < POINTS; i++) { out[2 * i] -= cx; out[2 * i + 1] -= cy; }
}

// Wave: head joint is boss going forward, tail joint is boss going backward.
// Every other joint copies neighbour in front, a little late. That lateness is the wave.
function updatePhases(w, dt, freq) {
  const omega = 2 * Math.PI * freq;
  const lag = 2 * Math.PI * WAVES_PER_BODY / JOINTS;
  const ph = w.phase;
  if (!w.reversing) {
    ph[0] += omega * dt;
    for (let j = 1; j < JOINTS; j++) ph[j] += (omega + LOCK * Math.sin(ph[j - 1] - lag - ph[j])) * dt;
  } else {
    ph[JOINTS - 1] += omega * dt;
    for (let j = JOINTS - 2; j >= 0; j--) ph[j] += (omega + LOCK * Math.sin(ph[j + 1] - lag - ph[j])) * dt;
  }
}

function det3(a, b, c, d, e, f, g, h, i) {
  return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
}

// Mud drag. Each dot feels force = -D * velocity, D hard sideways, easy along body.
// Find body push (ux,uy) and spin (om) so total force and total twist are zero.
// All in body's own frame, so no rotating needed here.
function solveDrag(q, vs, out) {
  let a00 = 0, a01 = 0, a02 = 0, a10 = 0, a11 = 0, a12 = 0, a20 = 0, a21 = 0, a22 = 0;
  let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < POINTS; i++) {
    const ia = Math.max(0, i - 1), ib = Math.min(POINTS - 1, i + 1);
    let tx = q[2 * ib] - q[2 * ia], ty = q[2 * ib + 1] - q[2 * ia + 1];
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl; ty /= tl;
    const dxx = DRAG_SIDE + (1 - DRAG_SIDE) * tx * tx;
    const dxy = (1 - DRAG_SIDE) * tx * ty;
    const dyy = DRAG_SIDE + (1 - DRAG_SIDE) * ty * ty;
    const rx = q[2 * i], ry = q[2 * i + 1];
    const px = -ry, py = rx;                       // spin direction at this dot
    const dpx = dxx * px + dxy * py, dpy = dxy * px + dyy * py;
    const vx = vs[2 * i], vy = vs[2 * i + 1];
    const dvx = dxx * vx + dxy * vy, dvy = dxy * vx + dyy * vy;
    a00 += dxx; a01 += dxy; a02 += dpx;
    a10 += dxy; a11 += dyy; a12 += dpy;
    a20 += rx * dxy - ry * dxx;
    a21 += rx * dyy - ry * dxy;
    a22 += rx * dpy - ry * dpx;
    b0 -= dvx; b1 -= dvy; b2 -= rx * dvy - ry * dvx;
  }
  const d = det3(a00, a01, a02, a10, a11, a12, a20, a21, a22);
  if (Math.abs(d) < 1e-9) { out[0] = 0; out[1] = 0; out[2] = 0; return; }
  out[0] = det3(b0, a01, a02, b1, a11, a12, b2, a21, a22) / d;
  out[1] = det3(a00, b0, a02, a10, b1, a12, a20, b2, a22) / d;
  out[2] = det3(a00, a01, b0, a10, a11, b1, a20, a21, b2) / d;
}

function placePoints(w) {
  const c = Math.cos(w.phi), s = Math.sin(w.phi);
  for (let i = 0; i < POINTS; i++) {
    const qx = w.q[2 * i], qy = w.q[2 * i + 1];
    w.pts[2 * i] = w.x + c * qx - s * qy;
    w.pts[2 * i + 1] = w.y + s * qx + c * qy;
  }
}

const solution = [0, 0, 0];
function physicsStep(w, h) {
  shapeInto(w, w.q);
  // growing is not crawling: scale old shape to new size before comparing
  const grow = w.size / w.prevSize;
  for (let i = 0; i < POINTS * 2; i++) w.vs[i] = (w.q[i] - w.qPrev[i] * grow) / h;
  solveDrag(w.q, w.vs, solution);
  const c = Math.cos(w.phi), s = Math.sin(w.phi);
  w.x += (c * solution[0] - s * solution[1]) * h;
  w.y += (s * solution[0] + c * solution[1]) * h;
  w.phi += solution[2] * h;
  w.qPrev.set(w.q);
  w.prevSize = w.size;
  placePoints(w);
}
// ---- END PHYSICS ----

// ======================= SCREEN + SETTINGS =======================
const $ = (id) => document.getElementById(id);
const canvas = $("stage");
const ctx = canvas.getContext("2d");
let W = 0, H = 0;

const settings = { sensitivity: 1, count: 5, grow: 2.6, speed: 4, trails: true, bg: "#140f22" };
const MAX_SPEED_MUL = 6;   // above this the wiggle stops making worm faster (tested), so stop there
let worms = [];

function resize() {
  const dpr = window.devicePixelRatio || 1;
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  canvas.style.width = W + "px";
  canvas.style.height = H + "px";
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = settings.bg;
  ctx.fillRect(0, 0, W, H);
}

function baseLength() { return Math.min(W, H) * 0.15; }

function isLight(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lum = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return lum > 150;
}

// ======================= EARS =======================
const sound = {
  actx: null, analyser: null, freq: null, prev: null,
  player: $("player"), fileSource: null, fileURL: null,
  micSource: null, micStream: null,
  mode: "none",
  bass: 0, mid: 0, high: 0, level: 0,
  bassFast: 0, bassSlow: 0, flux: 0, fluxAvg: 0.02,
  kick: 0, change: 0, excite: 0, drive: 0, drop: 0, dropCooldown: 0,
};

function say(text) { $("status").textContent = text; }

function ensureAudio() {
  if (sound.actx) {
    if (sound.actx.state === "suspended") sound.actx.resume();
    return;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  sound.actx = new AC();
  sound.analyser = sound.actx.createAnalyser();
  sound.analyser.fftSize = FFT_SIZE;
  sound.analyser.smoothingTimeConstant = 0.55;   // low, so sudden hits stay sudden
  sound.freq = new Uint8Array(sound.analyser.frequencyBinCount);
  sound.prev = new Float32Array(sound.analyser.frequencyBinCount);
  // analyser into a silent gain into speakers: makes sure browser keeps pulling data
  // and mic never play back (no feedback howl)
  const mute = sound.actx.createGain();
  mute.gain.value = 0;
  sound.analyser.connect(mute);
  mute.connect(sound.actx.destination);
}

function stopAll() {
  sound.player.pause();
  if (sound.fileSource) { try { sound.fileSource.disconnect(sound.analyser); } catch (e) {} }
  if (sound.micSource) { try { sound.micSource.disconnect(); } catch (e) {} sound.micSource = null; }
  if (sound.micStream) { sound.micStream.getTracks().forEach((t) => t.stop()); sound.micStream = null; }
  sound.mode = "none";
}

async function useFile(file) {
  stopAll();
  ensureAudio();
  if (sound.fileURL) URL.revokeObjectURL(sound.fileURL);
  sound.fileURL = URL.createObjectURL(file);
  sound.player.src = sound.fileURL;
  sound.player.hidden = false;
  if (!sound.fileSource) {
    sound.fileSource = sound.actx.createMediaElementSource(sound.player);
    sound.fileSource.connect(sound.actx.destination);   // so you can hear it
  }
  sound.fileSource.connect(sound.analyser);             // so worms can hear it
  sound.mode = "file";
  try {
    await sound.player.play();
    say("Playing " + file.name);
  } catch (e) {
    say("Loaded " + file.name + ". Press play above.");
  }
}

async function useMic() {
  stopAll();
  sound.player.hidden = true;
  ensureAudio();
  try {
    sound.micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch (e) {
    say("Mic did not start. Allow it in the browser, and use https or localhost.");
    return;
  }
  sound.micSource = sound.actx.createMediaStreamSource(sound.micStream);
  sound.micSource.connect(sound.analyser);
  sound.mode = "mic";
  say("Listening to the microphone. It is not played back.");
}

function bandAverage(data, range, binHz) {
  const from = Math.max(1, Math.round(range[0] / binHz));
  const to = Math.max(from, Math.round(range[1] / binHz));
  let sum = 0;
  for (let i = from; i <= to; i++) sum += data[i];
  return sum / (to - from + 1) / 255;
}

// Every frame: read the sound, work out how much it JUMPED.
// Bass jump counts most. Jump anywhere else counts less.
// Jump is fast average minus slow average, so a drop after a quiet part is huge
// and the same bass held for a long time is not.
function listen(dt) {
  const s = sound;
  let bass = 0, mid = 0, high = 0, flux = 0;

  if (s.mode !== "none" && s.analyser) {
    s.analyser.getByteFrequencyData(s.freq);
    const binHz = s.actx.sampleRate / FFT_SIZE;
    bass = bandAverage(s.freq, BASS_HZ, binHz);
    mid = bandAverage(s.freq, MID_HZ, binHz);
    high = bandAverage(s.freq, HIGH_HZ, binHz);
    const top = Math.round(12000 / binHz);
    for (let i = 1; i < top; i++) {
      const v = s.freq[i] / 255;
      const up = v - s.prev[i];
      if (up > 0) flux += up;
      s.prev[i] = v;
    }
    flux /= top;
  }

  s.bass = ease(s.bass, bass, 20, dt);
  s.mid = ease(s.mid, mid, 20, dt);
  s.high = ease(s.high, high, 20, dt);
  s.level = (s.bass + s.mid + s.high) / 3;
  s.bassFast = ease(s.bassFast, bass, 12, dt);
  s.bassSlow = ease(s.bassSlow, bass, 0.8, dt);
  s.flux = flux;
  s.fluxAvg = ease(s.fluxAvg, flux, 0.8, dt);

  const sens = settings.sensitivity;
  s.kick = Math.max(0, s.bassFast - s.bassSlow) * BASS_KICK_GAIN * sens;
  s.change = Math.max(0, flux - s.fluxAvg) * CHANGE_KICK_GAIN * 2.3 * sens;
  const impulse = Math.min(1.5, s.kick + s.change * 0.45);

  // excitement jumps up at once, then fades out slowly
  s.excite = Math.max(s.excite * Math.exp(-dt / EXCITE_DECAY), impulse);
  // loud music in general keeps worms a little bit lively
  s.drive = Math.min(1.6, s.excite + 0.15 * s.level * sens);

  s.dropCooldown -= dt;
  if (impulse > 0.85 && s.dropCooldown <= 0) { s.drop = 1; s.dropCooldown = 0.6; }
  s.drop = Math.max(0, s.drop - dt * 1.5);
}

function fakeDrop() {
  sound.excite = 1.5;
  sound.drop = 1;
  sound.dropCooldown = 0.6;
}

// ======================= BRAIN =======================
function touchingWall(x, y) {
  return x < WALL || x > W - WALL || y < WALL || y > H - WALL;
}

function startReverse(w) {
  w.reversing = true;
  w.stateTime = 0;
  w.reverseFor = rand(0.9, 2.2);
  w.longReverse = w.reverseFor > 1.5;
}

function stopReverse(w) {
  w.reversing = false;
  w.stateTime = 0;
  // long reverse or wall bump: turn around with a deep head bend
  if (w.longReverse || Math.random() < 0.5) {
    w.omegaTimer = OMEGA_TIME;
    w.omegaSign = Math.random() < 0.5 ? -1 : 1;
  }
}

// Gentle push toward screen middle so worms do not live on the edge.
// Positive steer turns worm the negative way (tested), so sign is flipped here.
function centerPull(w) {
  const hx = w.pts[0] - w.pts[8], hy = w.pts[1] - w.pts[9];
  const hl = Math.hypot(hx, hy) || 1;
  const cx = W / 2 - w.x, cy = H / 2 - w.y;
  const cl = Math.hypot(cx, cy) || 1;
  const cross = (hx * cy - hy * cx) / (hl * cl);
  const far = clamp(cl / (Math.min(W, H) * 0.5), 0, 1.5);
  return -cross * 0.06 * far;
}

function think(w, dt, drive) {
  w.stateTime += dt;
  const last = (POINTS - 1) * 2;
  const headHit = touchingWall(w.pts[0], w.pts[1]);
  const tailHit = touchingWall(w.pts[last], w.pts[last + 1]);

  if (!w.reversing) {
    // loud change makes startle reversals more likely
    const chance = 0.03 + 0.25 * drive * drive;
    if ((headHit && w.stateTime > 0.6) || Math.random() < chance * dt) startReverse(w);
  } else if ((tailHit && w.stateTime > 0.6) || w.stateTime > w.reverseFor) {
    stopReverse(w);
  }

  w.steerTimer -= dt;
  if (w.steerTimer <= 0) { w.steerTarget = rand(-0.05, 0.05); w.steerTimer = rand(1.5, 4); }
  let target = w.steerTarget;
  if (!w.reversing) target += centerPull(w);
  w.steer = ease(w.steer, target, 4, dt);

  let omega = 0;
  if (w.omegaTimer > 0) {
    w.omegaTimer -= dt;
    omega = w.omegaSign * 0.3 * Math.sin(Math.PI * clamp(1 - w.omegaTimer / OMEGA_TIME, 0, 1));
  }
  w.steerNow = w.steer + omega;
}

function updateWorm(w, dt) {
  const d = Math.min(1.6, sound.drive * w.mood);

  // BIGGER and FASTER when sound change is big. Quick up, slow down.
  const sizeTarget = 1 + d * (settings.grow - 1);
  w.size = ease(w.size, sizeTarget, sizeTarget > w.size ? 14 : 2.2, dt);
  const speedTarget = Math.min(MAX_SPEED_MUL, 1 + d * (settings.speed - 1));
  w.speed = ease(w.speed, speedTarget, speedTarget > w.speed ? 12 : 2.5, dt);
  w.heat = ease(w.heat, d, 8, dt);
  w.baseLen = baseLength();

  think(w, dt, d);

  const steps = Math.max(1, Math.ceil(dt / SUBSTEP));
  const h = dt / steps;
  for (let i = 0; i < steps; i++) {
    updatePhases(w, h, BASE_FREQ * w.speed);
    physicsStep(w, h);
  }

  // keep centre on screen
  w.x = clamp(w.x, 0, W);
  w.y = clamp(w.y, 0, H);
}

function syncWormCount() {
  while (worms.length < settings.count) worms.push(makeWorm(rand(W * 0.15, W * 0.85), rand(H * 0.15, H * 0.85)));
  while (worms.length > settings.count) worms.pop();
}

// ======================= DRAWING =======================
function widthAt(u) {
  // u is 0 at head, 1 at tail. round head, pointy tail
  return (0.4 + 0.6 * Math.pow(Math.sin(Math.PI * (0.08 + 0.84 * u)), 0.5)) * (1 - 0.4 * u * u);
}

function drawWorm(w, lightBg) {
  const maxW = w.baseLen * w.size * 0.07;
  const hue = 185 + 150 * clamp(w.heat / 1.2, 0, 1) + w.hueShift;   // cool teal -> hot magenta
  const lit = lightBg ? 40 : 66;
  const pts = w.pts;

  // soft glow under the body
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalAlpha = 0.08 + 0.1 * clamp(w.heat, 0, 1);
  ctx.strokeStyle = "hsl(" + (hue % 360) + ", 85%, " + lit + "%)";
  ctx.lineWidth = maxW * 2.3;
  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);
  for (let i = 1; i < POINTS; i++) ctx.lineTo(pts[2 * i], pts[2 * i + 1]);
  ctx.stroke();
  ctx.globalAlpha = 1;

  // body, tail first so head sits on top
  for (let i = POINTS - 2; i >= 0; i--) {
    const u = i / (POINTS - 1);
    ctx.strokeStyle = "hsl(" + ((hue + u * 35) % 360) + ", 78%, " + (lit - u * 8) + "%)";
    ctx.lineWidth = maxW * widthAt(u);
    ctx.beginPath();
    ctx.moveTo(pts[2 * i], pts[2 * i + 1]);
    ctx.lineTo(pts[2 * (i + 1)], pts[2 * (i + 1) + 1]);
    ctx.stroke();
  }
}

function draw() {
  const lightBg = isLight(settings.bg);
  ctx.fillStyle = settings.bg;
  if (settings.trails) {
    ctx.globalAlpha = 0.18;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  } else {
    ctx.fillRect(0, 0, W, H);
  }
  if (sound.drop > 0.01) {
    ctx.fillStyle = "hsla(330, 90%, " + (lightBg ? 55 : 60) + "%, " + (sound.drop * 0.12).toFixed(3) + ")";
    ctx.fillRect(0, 0, W, H);
  }
  for (const w of worms) drawWorm(w, lightBg);
}

// ======================= PANEL =======================
function setMeter(id, v) { $(id).style.transform = "scaleX(" + clamp(v, 0, 1).toFixed(3) + ")"; }

function bindRange(id, outId, key, format) {
  const input = $(id);
  const apply = () => { settings[key] = parseFloat(input.value); $(outId).textContent = format(settings[key]); };
  input.addEventListener("input", apply);
  apply();
}

function setBackground(hex) {
  settings.bg = hex;
  $("bgPick").value = hex;
  ctx.fillStyle = hex;
  ctx.fillRect(0, 0, W, H);
}

function wirePanel() {
  $("file").addEventListener("change", (e) => { if (e.target.files[0]) useFile(e.target.files[0]); });
  $("micBtn").addEventListener("click", useMic);
  $("stopBtn").addEventListener("click", () => { stopAll(); say("Stopped."); });
  $("dropBtn").addEventListener("click", fakeDrop);
  canvas.addEventListener("click", fakeDrop);
  sound.player.addEventListener("ended", () => say("Track finished."));

  bindRange("sens", "oSens", "sensitivity", (v) => v.toFixed(1));
  bindRange("count", "oCount", "count", (v) => String(v));
  bindRange("grow", "oGrow", "grow", (v) => v.toFixed(1) + "×");
  bindRange("speed", "oSpeed", "speed", (v) => v.toFixed(1).replace(".0", "") + "×");

  $("trails").addEventListener("change", (e) => { settings.trails = e.target.checked; });
  document.querySelectorAll(".swatch").forEach((b) => b.addEventListener("click", () => setBackground(b.dataset.bg)));
  $("bgPick").addEventListener("input", (e) => setBackground(e.target.value));

  const panel = $("panel"), toggle = $("panelToggle");
  const togglePanel = () => {
    const hide = !panel.classList.contains("hidden");
    panel.classList.toggle("hidden", hide);
    toggle.setAttribute("aria-expanded", String(!hide));
  };
  toggle.addEventListener("click", togglePanel);
  window.addEventListener("keydown", (e) => {
    if ((e.key === "h" || e.key === "H") && e.target.tagName !== "INPUT") togglePanel();
  });
}

// ======================= GO =======================
let lastTime = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  listen(dt);
  syncWormCount();
  for (const w of worms) updateWorm(w, dt);
  draw();

  setMeter("mBass", sound.bass);
  setMeter("mChange", sound.change);
  setMeter("mExcite", sound.excite / 1.5);
  $("hint").classList.toggle("gone", sound.mode !== "none");

  requestAnimationFrame(frame);
}

window.addEventListener("resize", resize);
resize();
wirePanel();
requestAnimationFrame(frame);
