/* Audio mold: mid frequencies drive a slime mold, low and high frequencies are fading dots. */

// ---------- Settings ----------
const FFT_SIZE = 2048, MAX_HZ = 12000, GROUP = 5;
const SCALE = 3;                                  // mold buffer is 1/SCALE of the window
const ZONE_SPLIT = { low: 0.25, mid: 0.40 };      // high is the remainder
const ZONES = {
  low:  { size: 50, gain: 1.0, c0: '#1A3E91', c1: '#8951B6' },
  mid:  {           gain: 1.3, c0: '#37B7C3', c1: '#85BB4F' },
  high: { size: 20, gain: 1.9, c0: '#FFAB5B', c1: '#FF6BBD' }
};
// Ranges the audio maps onto. Distances and radius are in mold-buffer pixels.
const MOLD = { angle: [25, 120], dist: [5, 24], radius: [0.8, 2.6], speed: [0.5, 3.2],
               rot: Math.PI / 4, decay: 0.965 };
// A "significant change": short-term loudness (~0.25s) vs. the last ~5s average
const EVENT = { threshold: 0.09, cooldown: 1.5, warmup: 1 };
// Beat tracking for the low/high dots. Each dot gets a fixed phase in the beat cycle,
// so some land on the beat, some on the off-beat (halfway), and some in between.
const BEAT = { rise: 0.03, cooldown: 0.18, minPeriod: 0.25, maxPeriod: 1.2, timeout: 2.5 };
// The big low-percussion dot: only fires on a loud, sharp hit in the bass (kick/floor tom)
const KICK = { maxHz: 150, min: 0.40, rise: 0.30, cooldown: 0.20,   // min = loudness needed (0-1), rise = jump over the recent average
               snap: 0.06, dominance: 1.2,                          // snap = jump since the previous frame, dominance = bass vs. low-mids
               size: 0.26, fadeOut: 0.01, maxAlive: 4 };            // size = radius as a share of the shorter window side

// Hi-hats / high percussion: sudden broadband jump above ~6 kHz -> triangle or jagged line
const HAT = { fromFrac: 0.5,   // start at this fraction of the analysed bins (~6 kHz)
              rise: 0.035,     // flux above its recent average needed to fire (lower = more sensitive)
              cooldown: 0.07,  // minimum seconds between shards
              size: 0.06,      // shard length as a share of the shorter window side
              life: 0.35,      // seconds visible
              maxAlive: 14 };

// ---------- Helpers ----------
const $ = id => document.getElementById(id);
const clamp01 = v => Math.max(0, Math.min(1, v));
const mix = (a, b, t) => a + (b - a) * t;
const hexRGB = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mixRGB = (c0, c1, t) => { const b = hexRGB(c1); return hexRGB(c0).map((v, i) => Math.round(mix(v, b[i], t))); };

// ---------- State ----------
let actx, analyser, mediaSrc, micStream, micSrc;
let freq = new Uint8Array(FFT_SIZE / 2);
let nGroups = 0, zoneOf = [], vals = new Float32Array(0), dots = [];
const zl = { low: 0, mid: 0, high: 0 };           // smoothed zone levels
let levelS = 0, levelL = 0, lastEvent = -99, clockT = 0, bg = '#ffffff';
const beat = { low:  { avg: 0, prev: 0, last: -99, period: 0.5, fresh: false },
               high: { avg: 0, prev: 0, last: -99, period: 0.5, fresh: false } };
let kickAn, kfreq, kEnd = 6, kAvg = 0, kPrev = 0, kLast = -99, kicks = [];
const P = { angle: 75, angleT: 75, dist: 10, radius: 1.5, speed: 1.2, rgb: [55, 183, 195] };

//high hat
let hatPrev = new Float32Array(FFT_SIZE / 2), hatAvg = 0, hatLast = -99, shards = [];
// Mold
let gw, gh, trail, tmp, ax, ay, ah, nAgents, moldCv, moldCtx, img;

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
  buildDots();
}

function draw() {
  const dt = Math.min(deltaTime / 1000, 0.1);
  analyse(dt);
  updateParams();
  background(bg);
  stepMold();
  renderMold();
  drawingContext.imageSmoothingEnabled = true;
  drawingContext.drawImage(moldCv, 0, 0, width, height);
  drawKicks();
  drawDots();
  drawShards(); 
  $('readout').textContent =
    `angle ${P.angle.toFixed(0)}°  dist ${P.dist.toFixed(1)}  r ${P.radius.toFixed(1)}  speed ${P.speed.toFixed(2)}`;
}

// ---------- Frequency groups ----------
function buildGroups(sampleRate) {
  const binHz = sampleRate / FFT_SIZE;
  nGroups = Math.floor(Math.floor(MAX_HZ / binHz) / GROUP);
  const nLow = Math.floor(nGroups * ZONE_SPLIT.low), nMid = Math.floor(nGroups * ZONE_SPLIT.mid);
  zoneOf = Array.from({ length: nGroups }, (_, g) => g < nLow ? 'low' : g < nLow + nMid ? 'mid' : 'high');
  vals = new Float32Array(nGroups);
  buildDots();
}

// Where in the beat cycle (0 = on the beat, 0.5 = off-beat) a dot likes to appear
function pickPhase() {
  const r = Math.random();
  if (r < 0.35) return Math.random() * 0.08;              // on the beat
  if (r < 0.8) return 0.5 + (Math.random() - 0.5) * 0.40; // off-beat
  return Math.random();                                   // anywhere
}

function buildDots() {
  dots = [];
  for (let g = 0; g < nGroups; g++) {
    if (zoneOf[g] === 'mid') continue;            // mid goes to the mold
    dots.push({ g, zone: zoneOf[g], thr: 0.05 + Math.random() * 0.9,
                x: Math.random() * width, y: Math.random() * height,
                a: 0, moved: true, ph: Math.random() * 6.28, phase: pickPhase(), fireAt: -1 });
  }
}

// ---------- Analysis ----------
function analyse(dt) {
  if (analyser) analyser.getByteFrequencyData(freq); else freq.fill(0);
  const S = +$('sens').value;
  const sum = { low: 0, mid: 0, high: 0 }, cnt = { low: 0, mid: 0, high: 0 };
  let total = 0, dense = 0, flux = 0;

  for (let g = 0; g < nGroups; g++) {
    let s = 0;
    for (let k = 0; k < GROUP; k++) s += freq[g * GROUP + k];
    const z = zoneOf[g];
    const target = clamp01((s / GROUP / 255) * ZONES[z].gain * S);
    const prev = vals[g];
    const v = prev + (target - prev) * 0.25;
    vals[g] = v;
    flux += Math.abs(v - prev);
    if (v > 0.35) dense++;
    total += v; sum[z] += v; cnt[z]++;
  }
  for (const z in zl) zl[z] += ((cnt[z] ? sum[z] / cnt[z] : 0) - zl[z]) * 0.12;

  // Sudden change detection: short average vs. ~5s average
  const overall = nGroups ? total / nGroups : 0;
  levelS += (overall - levelS) * (1 - Math.exp(-dt / 0.25));
  levelL += (overall - levelL) * (1 - Math.exp(-dt / 5));
  clockT += dt;
  if (clockT > EVENT.warmup && clockT - lastEvent > EVENT.cooldown &&
      Math.abs(levelS - levelL) > EVENT.threshold) {
    lastEvent = clockT;
    levelL = mix(levelL, levelS, 0.6);            // stop one swing triggering repeatedly
    let a;
    do { a = mix(MOLD.angle[0], MOLD.angle[1], Math.random()); } while (Math.abs(a - P.angleT) < 25);
    P.angleT = a;                                 // held until the next big change
  }

  // Onsets in the low and high zones, used to estimate the beat period
  for (const z of ['low', 'high']) {
    const raw = cnt[z] ? sum[z] / cnt[z] : 0, b = beat[z];
    b.avg += (raw - b.avg) * 0.04;
    if (clockT - b.last > BEAT.cooldown && raw - b.avg > BEAT.rise && raw > b.prev) {
      const gap = clockT - b.last;
      if (gap > BEAT.minPeriod && gap < BEAT.maxPeriod) b.period += (gap - b.period) * 0.3;
      b.last = clockT; b.fresh = true;
    }
    b.prev = raw;
  }

    // Hi-hat / high percussion detection (spectral flux on raw bins)
  const hEnd = nGroups * GROUP, hStart = Math.floor(hEnd * HAT.fromFrac);
  let hf = 0;
  for (let i = hStart; i < hEnd; i++) hf += Math.max(0, freq[i] - hatPrev[i]);
  hf = (hf / 255 / (hEnd - hStart)) * S;
  hatPrev.set(freq);
  hatAvg += (hf - hatAvg) * 0.05;
  if (clockT - hatLast > HAT.cooldown && hf - hatAvg > HAT.rise) {
    hatLast = clockT;
    spawnShard(clamp01(hf * 4));
  }

  // Low percussion: loud AND a sharp jump in the sub-150 Hz bins (fast analyser, little smoothing)
  if (kickAn) {
    kickAn.getByteFrequencyData(kfreq);
    let ks = 0; for (let i = 1; i <= kEnd; i++) ks += kfreq[i];
    const lvl = ks / kEnd / 255;                  // raw level: the sensitivity slider is not applied here, it saturates and hides hits
    let ms = 0; for (let i = kEnd + 1; i <= kEnd + 30; i++) ms += kfreq[i];   // low-mids above the bass
    const mids = ms / 30 / 255;
    if (lvl > KICK.min && lvl - kAvg > KICK.rise && lvl - kPrev > KICK.snap &&
        lvl > mids * KICK.dominance && clockT - kLast > KICK.cooldown) {
      kLast = clockT; spawnKick(lvl);
    }
    kPrev = lvl;
    kAvg += (lvl - kAvg) * (1 - Math.exp(-dt / 0.4));
  }

  // Intensity: how many bins are active, plus how fast they are changing
  const density = nGroups ? dense / nGroups : 0;
  const fl = nGroups ? flux / nGroups : 0;
  P.intensity = clamp01(0.7 * (density / 0.5) + 0.3 * (fl * 10));
}

function updateParams() {
  const loud = clamp01(zl.mid * 1.25);
  P.angle  += (P.angleT - P.angle) * 0.04;
  P.dist   += (mix(MOLD.dist[0], MOLD.dist[1], loud) - P.dist) * 0.08;
  P.radius += (mix(MOLD.radius[0], MOLD.radius[1], loud) - P.radius) * 0.08;
  P.speed  += (mix(MOLD.speed[0], MOLD.speed[1], P.intensity || 0) - P.speed) * 0.05;
  P.rgb = mixRGB(ZONES.mid.c0, ZONES.mid.c1, loud);
}

// ---------- Mold ----------
function initMold() {
  gw = Math.ceil(width / SCALE); gh = Math.ceil(height / SCALE);
  trail = new Float32Array(gw * gh); tmp = new Float32Array(gw * gh);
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

// 3x3 blur plus decay: the trail fades and spreads like the original's background(0, 5)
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

// Trail strength becomes the alpha of the mold colour, so any background works
function renderMold() {
  const dta = img.data, n = gw * gh, [r, g, b] = P.rgb;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    dta[o] = r; dta[o + 1] = g; dta[o + 2] = b;
    dta[o + 3] = Math.min(255, trail[i] * 1.4);
  }
  moldCtx.putImageData(img, 0, 0);
}

// ---------- Low and high dots ----------
function drawDots() {
  const ctx = drawingContext, t = millis() / 1000, style = $('style').value;
  const k = Math.min(width, height) / 900;
  const BLUR_MAX = 0.7;          // overall blur strength (try 0.5 to 1.5)
  const FADE_IN = 0.2;        // higher = pops in faster
  const FADE_OUT = 0.02;       // lower = lingers longer

  for (const d of dots) {
    const z = ZONES[d.zone], v = vals[d.g];
    const f = d.g / vals.length;                 // 0 = lowest freq, 1 = highest
    d.state = d.state || 'idle';

    // --- life cycle ---
    if (d.state === 'idle') {
      d.a = 0;
      const b = beat[d.zone], hot = zl[d.zone] * 1.7 > d.thr && v > 0.15;
      // on a new beat, schedule this dot at its own spot in the beat cycle
      if (b.fresh && d.fireAt < 0 && hot) d.fireAt = b.last + d.phase * b.period;
      // with no beat detected, dots trickle in at random instead
      const beatless = clockT - b.last > BEAT.timeout && hot && Math.random() < 0.03;
      if (beatless || (d.fireAt >= 0 && clockT >= d.fireAt)) {
        d.fireAt = -1;
        d.x = Math.random() * width;                // appear somewhere new
        d.y = Math.random() * height;
        d.peak = clamp01(Math.max(v, zl[d.zone] * 1.2));  // size/colour locked at birth
        d.state = 'in';
      }
    } else if (d.state === 'in') {
      d.a += (1 - d.a) * FADE_IN;
      if (d.a > 0.95) d.state = 'out';
    } else {                                        // 'out'
      d.a -= d.a * FADE_OUT + 0.02;                // linear tail so it ends
      if (d.a < 0.01) { d.state = 'idle'; continue; }
    }
    if (d.a < 0.01) continue;

    const pk = d.peak || v;
    const rad = Math.max(1.5, z.size * pk * k);
    const c = mixRGB(z.c0, z.c1, pk), al = d.a * pk;
    const x = d.x + Math.sin(t * 0.3 + d.ph) * 6, y = d.y + Math.cos(t * 0.25 + d.ph) * 6;
    const col = a => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

    // blur grows as it fades, and more for higher frequencies
    const blur = Math.min(1, (1 - d.a) * (0.3 + 0.7 * f) * BLUR_MAX * 1.5);

    ctx.save();
    if (style === 'translucent') {
      ctx.filter = `blur(${(blur * rad * 0.5).toFixed(1)}px)`;  // not supported in Safari
      ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fillStyle = col(al * 0.25); ctx.fill();
      ctx.strokeStyle = col(al); ctx.lineWidth = 1.5; ctx.stroke();
    } else {
      const outer = rad * (1 + blur * 0.8), inner = rad * (1 - blur);
      const g = ctx.createRadialGradient(x, y, Math.max(0, inner), x, y, outer);
      g.addColorStop(0, col(al));
      g.addColorStop(1, col(0));
      if (style === 'glow') { ctx.shadowColor = col(1); ctx.shadowBlur = rad * 1.6; }
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, outer, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
  beat.low.fresh = beat.high.fresh = false;
}

// ---------- Hi-hat shards ----------
function spawnShard(str) {
  if (shards.length >= HAT.maxAlive) shards.shift();
  const len = Math.min(width, height) * HAT.size * (0.6 + str);
  const rot = Math.random() * Math.PI * 2;
  const triangle = Math.random() < 0.5;
  let pts = [];
  if (triangle) {
    // equilateral-ish triangle with slightly randomised corners
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
      const r = len * (0.5 + Math.random() * 0.25);
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
  } else {
    // zigzag line: points along one axis with random sideways kicks
    const n = 5 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const u = (i / (n - 1) - 0.5) * len * 1.6;
      const side = i === 0 || i === n - 1 ? 0 : (i % 2 ? 1 : -1) * len * (0.15 + Math.random() * 0.2);
      pts.push([u, side]);
    }
  }
  // rotate once at birth
  const cs = Math.cos(rot), sn = Math.sin(rot);
  pts = pts.map(([px, py]) => [px * cs - py * sn, px * sn + py * cs]);
  shards.push({ x: Math.random() * width, y: Math.random() * height,
                born: clockT, str, triangle, pts });
}

function drawShards() {
  const ctx = drawingContext, style = $('style').value;
  for (let i = shards.length - 1; i >= 0; i--) {
    const s = shards[i], age = (clockT - s.born) / HAT.life;
    if (age >= 1) { shards.splice(i, 1); continue; }
    const c = mixRGB(ZONES.high.c0, ZONES.high.c1, s.str);
    const al = Math.pow(1 - age, 1.5) * (0.5 + 0.5 * s.str);
    const col = a => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.lineJoin = 'miter'; ctx.lineCap = 'round';
    if (style === 'glow') { ctx.shadowColor = col(1); ctx.shadowBlur = 12; }
    ctx.beginPath();
    s.pts.forEach(([px, py], j) => j ? ctx.lineTo(px, py) : ctx.moveTo(px, py));
    if (s.triangle) {
      ctx.closePath();
      ctx.fillStyle = col(al * (style === 'translucent' ? 0.25 : 1)); ctx.fill();
    }
    ctx.strokeStyle = col(al); ctx.lineWidth = s.triangle ? 1.5 : 2; ctx.stroke();
    ctx.restore();
  }
}

// ---------- Low percussion dot ----------
function spawnKick(str) {
  kicks.push({ x: width * (0.15 + Math.random() * 0.7), y: height * (0.15 + Math.random() * 0.7),
               str, a: 0, state: 'in' });
  if (kicks.length > KICK.maxAlive) kicks.shift();
}

function drawKicks() {
  const ctx = drawingContext, base = Math.min(width, height) * KICK.size;
  for (let i = kicks.length - 1; i >= 0; i--) {
    const k = kicks[i];
    if (k.state === 'in') { k.a += (1 - k.a) * 0.5; if (k.a > 0.95) k.state = 'out'; }
    else { k.a -= k.a * KICK.fadeOut + 0.006; if (k.a < 0.01) { kicks.splice(i, 1); continue; } }

    // progress: 0 at the start, 1 when fully faded
    k.t = (k.t || 0) + 0.02;
    const grow = 1 - Math.pow(1 - Math.min(k.t, 1), 3);   // ease-out: fast start, slows down

    const c = mixRGB(ZONES.low.c0, ZONES.low.c1, k.str);
    const maxRad = base * (0.6 + 0.4 * k.str);
    const rad = maxRad * (0.50 + 0.70 * grow);             // starts small, expands to maxRad

    ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},${k.a})`;
    ctx.lineWidth = 2 + 4 * k.str * k.a;                   // thicker for strong kicks, thins as it fades
    ctx.beginPath();
    ctx.arc(k.x, k.y, rad, 0, Math.PI * 2);
    ctx.stroke();
  }
}

// ---------- Audio input and controls ----------
function initAudio() {
  if (actx) return;
  actx = new (window.AudioContext || window.webkitAudioContext)();
  analyser = actx.createAnalyser();
  analyser.fftSize = FFT_SIZE;
  analyser.smoothingTimeConstant = 0.8;
  kickAn = actx.createAnalyser();                 // separate, barely-smoothed analyser so drum hits stay sharp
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

  $('file').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    initAudio(); stopMic();
    player.src = URL.createObjectURL(f);
    if (!mediaSrc) {                              // plays through speakers and feeds the analyser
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
      micSrc.connect(analyser); micSrc.connect(kickAn);                   // analysed only, never played back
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
