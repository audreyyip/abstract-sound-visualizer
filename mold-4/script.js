/* Audio mold: Kandinsky "Capricious Forms" x Physarum (Patt Vira / Jeff Jones)
   low  = circles (pop, float, bloom)     mid = mold     high = dots, lines, dashes */

// ---------- Tweak me ----------
const S = 1;                 // mold sim runs at 1/S resolution (faster)
const NUM = 3000;            // number of mold particles
const MAX_BIN = 559;         // about 12 kHz at 44.1 kHz with FFT 2048
const BANDS = { low: [1, 12], mid: [12, 187], high: [187, MAX_BIN] };
const GAIN = { low: 1, mid: 1.6, high: 2.6 };   // evens out quiet highs
const GRAD = {               // quiet -> loud
  low:  ['#1A3E91', '#8951B6'],
  mid:  ['#37B7C3', '#85BB4F'],
  high: ['#FFAB5B', '#FF6BBD'],
};
const PASTELS = ['#F4C7D4', '#C8B8E0', '#BFE0CF', '#F5DDA6', '#B9CCE9', '#F2B8A2'];
// ------------------------------

let molds = [], pg, SW, SH, marks = [], circles = [], floaters = [], clusters = [];
let actx, analyser, bins, prev, srcNode, audioEl, micStream;
const A = { low: 0, mid: 0, high: 0, loud: 0, slow: 0, lowSlow: 0, flux: 0, speed: 1 };
let ang = 25, angTarget = 25, dist = 30, rad = 2;
let now = 0, lastDrop = 0, lastChange = 0, lastCluster = 0;

const $ = id => document.getElementById(id);
const on = id => $(id).checked;
const grad = (z, t) => lerpColor(color(GRAD[z][0]), color(GRAD[z][1]), constrain(t, 0, 1));
const status = msg => ($('status').textContent = msg);

// ---------- Mold ----------
class Mold {
  constructor() {
    this.x = random(SW);
    this.y = random(SH);
    this.h = random(360);
    this.thr = random();                       // fixed random threshold: density
    this.pastel = color(random(PASTELS));
    this.pastel.setAlpha(45);
  }
  sense(a) {
    const x = (this.x + dist * cos(a) + SW) % SW;
    const y = (this.y + dist * sin(a) + SH) % SH;
    return pg.pixels[4 * (floor(y) * SW + floor(x))] || 0;
  }
  update() {
    if (this.thr > A.mid * 1.4 + 0.1) return false;   // quiet mid = fewer molds
    const r = this.sense(this.h + ang), l = this.sense(this.h - ang), f = this.sense(this.h);
    if (f > l && f > r) { /* keep going */ }
    else if (f < l && f < r) this.h += random() < 0.5 ? 30 : -30;
    else if (l > r) this.h -= 30;
    else if (r > l) this.h += 30;
    this.x = (this.x + cos(this.h) * A.speed + SW) % SW;
    this.y = (this.y + sin(this.h) * A.speed + SH) % SH;
    return true;
  }
}

// ---------- Setup / draw ----------
function setup() {
  createCanvas(windowWidth, windowHeight).parent('stage');
  pixelDensity(1);
  angleMode(DEGREES);
  build();
  wireUI();
}

function build() {
  SW = ceil(width / S); SH = ceil(height / S);
  pg = createGraphics(SW, SH);
  pg.pixelDensity(1);
  pg.background(0);
  molds = Array.from({ length: NUM }, () => new Mold());
  floaters = Array.from({ length: 7 }, () => ({
    hx: random(width * 0.1, width * 0.9), hy: random(height * 0.1, height * 0.9),
    ph: random(360), sp: random(8, 24), base: random(40, 110),
  }));
  newClusters();
}

function windowResized() { resizeCanvas(windowWidth, windowHeight); build(); }

function draw() {
  now = millis() / 1000;
  analyse();

  const bg = color($('bg').value);
  if (on('trails')) { noStroke(); fill(red(bg), green(bg), blue(bg), 22); rect(0, 0, width, height); }
  else background(bg);

  drawMold();
  drawCircles();
  spawnMarks();
  drawMarks();
}

// ---------- Audio ----------
function ensureAudio() {
  if (actx) { actx.resume(); return; }
  actx = new (window.AudioContext || window.webkitAudioContext)();
  analyser = actx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.8;
  bins = new Uint8Array(analyser.frequencyBinCount);
  prev = new Uint8Array(analyser.frequencyBinCount);
}

function stopSources() {
  if (audioEl) audioEl.pause();
  if (srcNode) { srcNode.disconnect(); srcNode = null; }
  if (analyser) analyser.disconnect();
  if (micStream) { micStream.getTracks().forEach(t => t.stop()); micStream = null; }
  $('mic').classList.remove('on');
  $('mic').textContent = 'Use microphone';
}

function band(a, b) {
  let s = 0;
  for (let i = a; i < b; i++) s += bins[i];
  return s / (b - a) / 255;
}

function analyse() {
  const raw = { low: 0, mid: 0, high: 0 };
  let flux = 0;
  if (analyser) {
    analyser.getByteFrequencyData(bins);
    const g = +$('sens').value;
    for (const k in raw) raw[k] = band(...BANDS[k]) * g * GAIN[k];
    for (let i = 1; i < MAX_BIN; i++) flux += max(0, bins[i] - prev[i]);   // spectral flux
    flux /= MAX_BIN * 255;
    prev.set(bins);
  }
  for (const k in raw) A[k] = lerp(A[k], constrain(raw[k], 0, 1), 0.25);
  A.loud = lerp(A.loud, 0.4 * A.low + 0.4 * A.mid + 0.2 * A.high, 0.2);
  A.slow = lerp(A.slow, A.loud, 0.0035);          // ~5 second memory of the loudness
  A.lowSlow = lerp(A.lowSlow, A.low, 0.02);
  A.flux = lerp(A.flux, flux * 10, 0.05);

  // faster and more intense music -> faster molds
  const intensity = constrain(A.loud * 0.8 + A.flux * 0.8, 0, 1);
  A.speed = lerp(A.speed, 0.5 + intensity * 3.2, 0.05);

  // big jump away from the last ~5s: pick a new sensor angle, drift to it, hold it
  if (abs(A.loud - A.slow) > 0.09 && now - lastChange > 1.5) {
    angTarget = random(12, 95);
    lastChange = now;
  }
  ang = lerp(ang, angTarget, 0.01);
  dist = lerp(dist, map(A.loud, 0, 1, 6, 60), 0.06);   // louder = wider sensors
  rad = lerp(rad, 1 + A.mid * 3.5, 0.1);               // mids swell the mold

  if (A.low > A.lowSlow * 1.35 + 0.06 && A.low > 0.25 && now - lastDrop > 0.45) {
    drop(constrain((A.low - A.lowSlow) * 3, 0.25, 1));
  }
}

// ---------- Mold drawing ----------
function drawMold() {
  pg.loadPixels();
  pg.stroke(255);
  pg.strokeWeight(max(1, rad / S * 1.5));
  const body = grad('mid', A.mid);
  body.setAlpha(210);
  const d = max(1.5, rad * 2);
  noStroke();
  for (const m of molds) {
    if (!m.update()) continue;
    pg.point(m.x, m.y);
    fill(m.pastel); ellipse(m.x * S, m.y * S, d * 1.9);   // painting pastels: the trail
    fill(body);     ellipse(m.x * S, m.y * S, d);         // spec gradient: the body
  }
  pg.push(); pg.noStroke(); pg.fill(0, 14); pg.rect(0, 0, SW, SH); pg.pop();
}

// ---------- Bass circles ----------
function drop(s) {
  lastDrop = now;
  const cx = width / 2 + randomGaussian() * width * 0.12;
  const cy = height / 2 + randomGaussian() * height * 0.12;
  if (on('pop')) {
    for (let i = 0; i < floor(6 + s * 10); i++) {
      const a = random(360), R = random(80, 260) * (0.5 + s);
      circles.push({ m: 'pop', x: cx, y: cy, dx: cos(a) * R, dy: sin(a) * R,
        max: random(25, 80) * (0.5 + s), t0: now, life: 1.8, s });
    }
  }
  if (on('bloom')) {
    for (let i = 0; i < (s > 0.6 ? 3 : 2); i++) {
      circles.push({ m: 'bloom', x: random(width * 0.1, width * 0.9), y: random(height * 0.1, height * 0.9),
        max: random(90, 200) * (0.5 + s), t0: now, life: 1, s });
    }
  }
  if (circles.length > 160) circles.splice(0, 30);
}

function drawCircles() {
  noStroke();
  for (let i = circles.length - 1; i >= 0; i--) {
    const c = circles[i], p = (now - c.t0) / c.life;
    if (p >= 1) { circles.splice(i, 1); continue; }
    let x = c.x, y = c.y, r, a;
    if (c.m === 'pop') {                       // burst out, then shrink away
      const e = 1 - pow(1 - p, 3);
      x += c.dx * e; y += c.dy * e;
      r = c.max * (p < 0.35 ? 1 - pow(1 - p / 0.35, 3) : 1 - (p - 0.35) / 0.65);
      a = 210;
    } else {                                   // bloom: grow fast, linger, fade slowly
      r = c.max * (1 - pow(1 - min(1, p * 6), 3));
      a = 170 * (1 - p);
    }
    const col = grad('low', c.s);
    col.setAlpha(a);
    fill(col);
    ellipse(x, y, max(0, r) * 2);
  }
  if (on('float')) {                           // always there, swell with the bass
    const col = grad('low', A.low);
    col.setAlpha(150);
    fill(col);
    for (const f of floaters) {
      ellipse(f.hx + cos(now * f.sp + f.ph) * 40, f.hy + sin(now * f.sp * 1.3 + f.ph) * 30,
        f.base * (0.35 + A.low * 1.5) * 2);
    }
  }
}

// ---------- High marks ----------
function newClusters() {
  clusters = Array.from({ length: 3 }, () => ({ x: random(width), y: random(height) }));
  lastCluster = now;
}

function spawnMarks() {
  const types = ['dots', 'lines'].filter(on);
  if (!types.length) return;
  if (now - lastCluster > 4) newClusters();           // clusters scatter and regroup
  const n = floor(A.high * A.high * 16);
  for (let i = 0; i < n && marks.length < 700; i++) {
    const c = random(clusters), loose = random() < 0.2;
    marks.push({
      t: random(types),
      x: loose ? random(width) : c.x + randomGaussian() * 90,
      y: loose ? random(height) : c.y + randomGaussian() * 90,
      a: random(360), len: random(8, 26), t0: now, life: random(1, 3), s: A.high,
    });
  }
}

function drawMarks() {
  strokeCap(ROUND);
  for (let i = marks.length - 1; i >= 0; i--) {
    const m = marks[i], p = (now - m.t0) / m.life;
    if (p >= 1) { marks.splice(i, 1); continue; }
    const col = grad('high', m.s);
    col.setAlpha(230 * sin(p * 180));
    stroke(col); fill(col);
    const dx = cos(m.a), dy = sin(m.a);
    if (m.t === 'dots') { noStroke(); ellipse(m.x, m.y, 2 + m.len * 0.2); }
    else if (m.t === 'lines') { strokeWeight(1); line(m.x, m.y, m.x + dx * m.len, m.y + dy * m.len); }
    else {
      strokeWeight(2.5);
      for (let k = 0; k < 3; k++) {
        const ox = m.x + dx * k * 8, oy = m.y + dy * k * 8;
        line(ox, oy, ox + dx * 4, oy + dy * 4);
      }
    }
  }
}

// ---------- UI ----------
function wireUI() {
  $('file').onchange = e => {
    const f = e.target.files[0];
    if (!f) return;
    ensureAudio(); stopSources();
    audioEl = new Audio(URL.createObjectURL(f));
    audioEl.loop = true;
    srcNode = actx.createMediaElementSource(audioEl);
    srcNode.connect(analyser);
    analyser.connect(actx.destination);          // file plays through speakers
    audioEl.play();
    status('Playing ' + f.name);
  };

  $('mic').onclick = async () => {
    if (micStream) { stopSources(); status('Mic off.'); return; }
    try {
      ensureAudio();
      const st = await navigator.mediaDevices.getUserMedia({ audio: true });
      stopSources();
      micStream = st;
      srcNode = actx.createMediaStreamSource(st);
      srcNode.connect(analyser);                 // analysed only, never played back
      $('mic').classList.add('on');
      $('mic').textContent = 'Stop microphone';
      status('Listening to the mic.');
    } catch (err) {
      status('Mic blocked. Allow access, and use localhost or https.');
    }
  };
}

function keyPressed() {
  if (key === 'h' || key === 'H') $('panel').classList.toggle('hidden');
}
