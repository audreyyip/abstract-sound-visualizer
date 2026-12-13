/* Audio mold. Mids drive a slime mold drawn as contour lines.
   Kicks, lows and highs seed cellular automaton holes INSIDE the mold.
   The mold wraps around each hole, which makes the concentric rings. */

// ---------- Settings ----------
const FFT_SIZE = 2048, MAX_HZ = 12000, GROUP = 5;
const SCALE = 2;                                   // mold grid is 1/SCALE of the window (use 3 if slow)
const SENS = 1;                                    // overall sensitivity
const ZONE_SPLIT = { low: 0.25, mid: 0.40 };       // high is the remainder
const ZONES = {
  low:  { gain: 1.0, c0: '#1A3E91', c1: '#8951B6' },
  mid:  { gain: 1.3, c0: '#37B7C3', c1: '#85BB4F' },
  high: { gain: 1.9, c0: '#FFAB5B', c1: '#FF6BBD' }
};
const COLOR_ORDER = ['mid', 'low', 'high'];        // index used by the zone grid

// Mold ranges the audio maps onto (grid pixels)
const MOLD = { angle: [25, 120], dist: [5, 24], radius: [0.8, 2.6], speed: [0.5, 3.2],
               rot: Math.PI / 4, decay: 0.965 };
const EVENT = { threshold: 0.09, cooldown: 1.5, warmup: 1 };   // big loudness change -> new mold angle
const BEAT = { rise: 0.03, cooldown: 0.18, minPeriod: 0.25, maxPeriod: 1.2, timeout: 2.5 };
const KICK = { maxHz: 150, min: 0.40, rise: 0.30, cooldown: 0.20, snap: 0.06, dominance: 1.2 };

// Contour lines
const BANDS = 6;                                   // contour levels across the trail strength
const LINE_W = 0.22;                               // line thickness (0 to 0.5)

// Cellular automaton holes. r = radius as a share of the shorter side.
// spread = chance a hole cell grows into each neighbour (low = jagged).
const CELLS = {
  kick: { zone: 1, r: [0.05, 0.09],   spread: 0.92, life: 6 },
  low:  { zone: 1, r: [0.025, 0.05],  spread: 0.90, life: 5 },
  high: { zone: 2, r: [0.006, 0.015], spread: 0.55, life: 3 }
};
const GROW_STEPS = 2;                              // CA steps per frame
const MOLD_MIN = 10;                               // holes only grow where the trail is above this
const SEED_MIN = 60;                               // holes only start where the trail is above this
const HALO = 5;                                    // zone colour reaches this far past the hole (grid px)
const TINT_EXTRA = 1.5;                            // colour outlives the hole by this many seconds

// ---------- Helpers ----------
const $ = id => document.getElementById(id);
const clamp01 = v => Math.max(0, Math.min(1, v));
const mix = (a, b, t) => a + (b - a) * t;
const hexRGB = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mixRGB = (c0, c1, t) => { const b = hexRGB(c1); return hexRGB(c0).map((v, i) => Math.round(mix(v, b[i], t))); };
const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];

// ---------- State ----------
let actx, analyser, kickAn, mediaSrc, micStream, micSrc;
let freq = new Uint8Array(FFT_SIZE / 2), kfreq, kEnd = 6;
let nGroups = 0, zoneOf = [], vals = new Float32Array(0);
const zl = { low: 0, mid: 0, high: 0 };            // smoothed zone levels
let levelS = 0, levelL = 0, lastEvent = -99, clockT = 0, bg = '#ffffff';
const beat = { low:  { avg: 0, prev: 0, last: -99, period: 0.5 },
               high: { avg: 0, prev: 0, last: -99, period: 0.5 } };
let kAvg = 0, kPrev = 0, kLast = -99;
const P = { angle: 75, angleT: 75, dist: 10, radius: 1.5, speed: 1.2, intensity: 0, rgb: [55, 183, 195] };

let gw, gh, trail, tmp, ax, ay, ah, nAgents, moldCv, moldCtx, img;
let holeUntil, tintUntil, zone;                    // CA grids: hole end time, colour end time, zone index
let front = [];                                    // CA cells that can still grow this step
let later = [];                                    // seeds scheduled to land on the beat

// ---------- p5 ----------
function setup() {
  pixelDensity(1);
  createCanvas(windowWidth, windowHeight);
  buildGroups(44100);
  initMold();
  wireControls();
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  initMold();
}

function draw() {
  const dt = Math.min(deltaTime / 1000, 0.1);
  analyse(dt);
  detectKick(dt);
  runScheduled();
  updateParams();
  background(bg);
  for (let k = 0; k < GROW_STEPS; k++) stepHoles();
  stepMold();
  renderMold();
  drawingContext.imageSmoothingEnabled = true;
  drawingContext.drawImage(moldCv, 0, 0, width, height);
}

// ---------- Frequency groups ----------
function buildGroups(sampleRate) {
  const binHz = sampleRate / FFT_SIZE;
  nGroups = Math.floor(Math.floor(MAX_HZ / binHz) / GROUP);
  const nLow = Math.floor(nGroups * ZONE_SPLIT.low), nMid = Math.floor(nGroups * ZONE_SPLIT.mid);
  zoneOf = Array.from({ length: nGroups }, (_, g) => g < nLow ? 'low' : g < nLow + nMid ? 'mid' : 'high');
  vals = new Float32Array(nGroups);
}

// ---------- Analysis ----------
function analyse(dt) {
  if (analyser) analyser.getByteFrequencyData(freq); else freq.fill(0);
  const sum = { low: 0, mid: 0, high: 0 }, cnt = { low: 0, mid: 0, high: 0 };
  let total = 0, dense = 0, flux = 0;

  for (let g = 0; g < nGroups; g++) {
    let s = 0;
    for (let k = 0; k < GROUP; k++) s += freq[g * GROUP + k];
    const z = zoneOf[g];
    const target = clamp01((s / GROUP / 255) * ZONES[z].gain * SENS);
    const prev = vals[g], v = prev + (target - prev) * 0.25;
    vals[g] = v;
    flux += Math.abs(v - prev);
    if (v > 0.35) dense++;
    total += v; sum[z] += v; cnt[z]++;
  }
  for (const z in zl) zl[z] += ((cnt[z] ? sum[z] / cnt[z] : 0) - zl[z]) * 0.12;

  // Big change in overall loudness: pick a new mold turning angle
  const overall = nGroups ? total / nGroups : 0;
  levelS += (overall - levelS) * (1 - Math.exp(-dt / 0.25));
  levelL += (overall - levelL) * (1 - Math.exp(-dt / 5));
  clockT += dt;
  if (clockT > EVENT.warmup && clockT - lastEvent > EVENT.cooldown &&
      Math.abs(levelS - levelL) > EVENT.threshold) {
    lastEvent = clockT;
    levelL = mix(levelL, levelS, 0.6);
    let a;
    do { a = mix(MOLD.angle[0], MOLD.angle[1], Math.random()); } while (Math.abs(a - P.angleT) < 25);
    P.angleT = a;
  }

  // Beats in the low and high zones seed holes. No beat for a while: seeds trickle in.
  for (const z of ['low', 'high']) {
    const raw = cnt[z] ? sum[z] / cnt[z] : 0, b = beat[z];
    b.avg += (raw - b.avg) * 0.04;
    if (clockT - b.last > BEAT.cooldown && raw - b.avg > BEAT.rise && raw > b.prev) {
      const gap = clockT - b.last;
      if (gap > BEAT.minPeriod && gap < BEAT.maxPeriod) b.period += (gap - b.period) * 0.3;
      b.last = clockT;
      scheduleSeeds(z);
    }
    b.prev = raw;
    if (clockT - b.last > BEAT.timeout && Math.random() < zl[z] * 0.04) seed(z, zl[z] * 1.7);
  }

  P.intensity = clamp01(0.7 * ((nGroups ? dense / nGroups : 0) / 0.5) + 0.3 * ((nGroups ? flux / nGroups : 0) * 10));
}

// Average level of raw kick-analyser bins a..b
const bins = (a, b) => { let s = 0; for (let i = a; i <= b; i++) s += kfreq[i]; return s / (b - a + 1) / 255; };

// Loud, sharp hit in the bass: one big hole
function detectKick(dt) {
  if (!kickAn) return;
  kickAn.getByteFrequencyData(kfreq);
  const lvl = bins(1, kEnd), mids = bins(kEnd + 1, kEnd + 30);
  if (lvl > KICK.min && lvl - kAvg > KICK.rise && lvl - kPrev > KICK.snap &&
      lvl > mids * KICK.dominance && clockT - kLast > KICK.cooldown) {
    kLast = clockT;
    seed('kick', lvl);
  }
  kPrev = lvl;
  kAvg += (lvl - kAvg) * (1 - Math.exp(-dt / 0.4));
}

function updateParams() {
  const loud = clamp01(zl.mid * 1.25);
  P.angle  += (P.angleT - P.angle) * 0.04;
  P.dist   += (mix(MOLD.dist[0], MOLD.dist[1], loud) - P.dist) * 0.08;
  P.radius += (mix(MOLD.radius[0], MOLD.radius[1], loud) - P.radius) * 0.08;
  P.speed  += (mix(MOLD.speed[0], MOLD.speed[1], P.intensity) - P.speed) * 0.05;
  P.rgb = mixRGB(ZONES.mid.c0, ZONES.mid.c1, loud);
}

// ---------- Seeds ----------
// Where in the beat cycle (0 = on the beat, 0.5 = off-beat) a seed likes to land
function pickPhase() {
  const r = Math.random();
  if (r < 0.35) return Math.random() * 0.08;
  if (r < 0.8) return 0.5 + (Math.random() - 0.5) * 0.40;
  return Math.random();
}

function scheduleSeeds(z) {
  const n = z === 'low' ? 1 + Math.floor(zl.low * 3) : 2 + Math.floor(zl.high * 6);
  for (let i = 0; i < n; i++)
    later.push({ at: clockT + pickPhase() * beat[z].period, kind: z, str: clamp01(zl[z] * 1.7) });
}

function runScheduled() {
  for (let i = later.length - 1; i >= 0; i--) {
    if (later[i].at > clockT) continue;
    seed(later[i].kind, later[i].str);
    later.splice(i, 1);
  }
}

// Start a hole on a spot the mold already covers (agents only walk on mold)
function seed(kind, str) {
  const c = CELLS[kind], r = mix(c.r[0], c.r[1], clamp01(str)) * Math.min(gw, gh);
  let x = 0, y = 0;
  for (let t = 0; t < 10; t++) {
    const a = (Math.random() * nAgents) | 0;
    x = ax[a] | 0; y = ay[a] | 0;
    if (trail[y * gw + x] > SEED_MIN) break;
  }
  const until = clockT + c.life, i = y * gw + x;
  paintZone(x, y, r + HALO, c.zone, until + TINT_EXTRA);
  holeUntil[i] = until;
  front.push({ i, e: r, spread: c.spread, until });
}

// Mark which zone colour the contour lines near a seed should use
function paintZone(cx, cy, r, id, until) {
  const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(gw - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(gh - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++)
      if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) { zone[y * gw + x] = id; tintUntil[y * gw + x] = until; }
}

// ---------- Cellular automaton ----------
// Each front cell tries to grow a hole into every neighbour that is on the mold.
// Growth costs energy (1 straight, 1.4 diagonal) and stops when the energy runs out.
// The chance to grow makes the edge jagged. Hole cells empty the mold until they expire.
function stepHoles() {
  const next = [];
  for (const c of front) {
    const x = c.i % gw, y = (c.i / gw) | 0;
    for (const [dx, dy] of NEIGHBOURS) {
      const nx = x + dx, ny = y + dy, cost = dx && dy ? 1.4 : 1;
      if (nx < 0 || ny < 0 || nx >= gw || ny >= gh || c.e < cost) continue;
      const j = ny * gw + nx;
      if (holeUntil[j] > clockT || trail[j] < MOLD_MIN || Math.random() > c.spread) continue;
      holeUntil[j] = c.until;
      next.push({ i: j, e: c.e - cost, spread: c.spread, until: c.until });
    }
  }
  front = next;
}

// ---------- Mold ----------
function initMold() {
  gw = Math.ceil(width / SCALE); gh = Math.ceil(height / SCALE);
  trail = new Float32Array(gw * gh); tmp = new Float32Array(gw * gh);
  holeUntil = new Float32Array(gw * gh); tintUntil = new Float32Array(gw * gh);
  zone = new Uint8Array(gw * gh);
  front = []; later = [];
  nAgents = Math.max(2000, Math.min(9000, Math.floor(gw * gh / 50)));
  ax = new Float32Array(nAgents); ay = new Float32Array(nAgents); ah = new Float32Array(nAgents);
  for (let i = 0; i < nAgents; i++) {
    ax[i] = Math.random() * gw; ay[i] = Math.random() * gh; ah[i] = Math.random() * Math.PI * 2;
  }
  moldCv = document.createElement('canvas'); moldCv.width = gw; moldCv.height = gh;
  moldCtx = moldCv.getContext('2d');
  img = moldCtx.createImageData(gw, gh);
}

function sense(x, y, a, d) {
  let sx = (x + d * Math.cos(a)) % gw; if (sx < 0) sx += gw;
  let sy = (y + d * Math.sin(a)) % gh; if (sy < 0) sy += gh;
  return trail[(sy | 0) * gw + (sx | 0)];
}

function stepMold() {
  const sa = P.angle * Math.PI / 180, sp = P.speed, d = P.dist, rot = MOLD.rot;
  const ri = Math.max(0, Math.round(P.radius) - 1);
  for (let i = 0; i < nAgents; i++) {
    let h = ah[i];
    const x = (ax[i] + Math.cos(h) * sp + gw) % gw;
    const y = (ay[i] + Math.sin(h) * sp + gh) % gh;
    const r = sense(x, y, h + sa, d), l = sense(x, y, h - sa, d), f = sense(x, y, h, d);
    if (f > l && f > r) { /* keep going */ }
    else if (f < l && f < r) h += Math.random() < 0.5 ? rot : -rot;
    else if (l > r) h -= rot;
    else if (r > l) h += rot;
    ax[i] = x; ay[i] = y; ah[i] = h;
    const cx = x | 0, cy = y | 0;
    for (let dy = -ri; dy <= ri; dy++) {
      const row = ((cy + dy + gh) % gh) * gw;
      for (let dx = -ri; dx <= ri; dx++) trail[row + (cx + dx + gw) % gw] = 255;
    }
  }
  diffuse();
}

// 3x3 blur plus decay
function diffuse() {
  for (let y = 0; y < gh; y++) {
    const row = y * gw;
    for (let x = 0; x < gw; x++) {
      const xl = x === 0 ? gw - 1 : x - 1, xr = x === gw - 1 ? 0 : x + 1;
      tmp[row + x] = (trail[row + xl] + trail[row + x] + trail[row + xr]) / 3;
    }
  }
  for (let y = 0; y < gh; y++) {
    const up = (y === 0 ? gh - 1 : y - 1) * gw, row = y * gw, dn = (y === gh - 1 ? 0 : y + 1) * gw;
    for (let x = 0; x < gw; x++) {
      const v = (tmp[up + x] + tmp[row + x] + tmp[dn + x]) / 3;
      trail[row + x] = (v * 0.7 + trail[row + x] * 0.3) * MOLD.decay;
    }
  }
}

// Empty the holes, then draw a thin line wherever trail strength crosses a contour level
function renderMold() {
  const px = img.data, n = gw * gh;
  const colors = [P.rgb, ...['low', 'high'].map(z => mixRGB(ZONES[z].c0, ZONES[z].c1, clamp01(zl[z] * 1.5)))];
  for (let i = 0; i < n; i++) {
    if (holeUntil[i] > clockT) trail[i] = 0;
    const v = trail[i] / 255, f = v * BANDS;
    const line = v < 0.03 ? 0 : clamp01(1 - Math.abs(f - Math.round(f)) / LINE_W) * Math.min(1, v * 4);
    const c = colors[tintUntil[i] > clockT ? zone[i] : 0], o = i * 4;
    px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = line * 255;
  }
  moldCtx.putImageData(img, 0, 0);
}

// ---------- Audio input and controls ----------
function initAudio() {
  if (actx) return;
  actx = new (window.AudioContext || window.webkitAudioContext)();
  analyser = actx.createAnalyser();
  analyser.fftSize = FFT_SIZE;
  analyser.smoothingTimeConstant = 0.8;
  kickAn = actx.createAnalyser();                  // barely smoothed, so drum hits stay sharp
  kickAn.fftSize = FFT_SIZE;
  kickAn.smoothingTimeConstant = 0.1;
  kfreq = new Uint8Array(kickAn.frequencyBinCount);
  kEnd = Math.max(2, Math.round(KICK.maxHz / (actx.sampleRate / FFT_SIZE)));
  freq = new Uint8Array(analyser.frequencyBinCount);
  buildGroups(actx.sampleRate);
}

function stopMic() {
  if (micStream) micStream.getTracks().forEach(t => t.stop());
  if (micSrc) micSrc.disconnect();
  micStream = micSrc = null;
  $('mic').textContent = 'Use microphone';
}

function wireControls() {
  const player = $('player');
  bg = $('bg').value || bg;

  $('file').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    initAudio(); stopMic();
    player.src = URL.createObjectURL(f);
    if (!mediaSrc) {                               // plays through speakers and feeds both analysers
      mediaSrc = actx.createMediaElementSource(player);
      mediaSrc.connect(analyser); mediaSrc.connect(kickAn); mediaSrc.connect(actx.destination);
    }
    actx.resume(); player.play();
    $('status').textContent = `Playing: ${f.name}`;
  });

  $('mic').addEventListener('click', async () => {
    initAudio();
    if (micStream) { stopMic(); $('status').textContent = 'Microphone off.'; return; }
    player.pause();
    try {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micSrc = actx.createMediaStreamSource(micStream);
      micSrc.connect(analyser); micSrc.connect(kickAn);   // analysed only, never played back
      actx.resume();
      $('mic').textContent = 'Stop microphone';
      $('status').textContent = 'Listening to the microphone.';
    } catch (err) {
      $('status').textContent = 'Microphone unavailable: ' + err.message + ' (may need localhost or https).';
    }
  });

  $('bg').addEventListener('input', e => bg = e.target.value);
  document.querySelectorAll('.swatch').forEach(s =>
    s.addEventListener('click', () => { bg = s.dataset.c; $('bg').value = bg; }));
  window.addEventListener('keydown', e => { if (e.key === 'h' || e.key === 'H') $('panel').classList.toggle('hidden'); });
}
