// LIFE RUG
// Game of Life that listens to music.
// Grug rules: keep it small, keep it in one place, no clever.
//
//  - Each row of the screen is one slice of pitch. Top = high, bottom = low.
//  - Loud slice  -> plants new living cells in that row.
//  - Bass drop   -> cells swell big AND a burst of new life appears.
//  - Music change (spectral flux) -> sprinkle of new cells, life speeds up.
//  - Colour: deep blue (low) -> purple -> peach (high).

const CELL = 12;            // size of one chunky pixel
const SEED_RATE = 0.2;      // how much loud pitches plant new life
const FMIN = 40, FMAX = 12000;

let cols, rows, cur, next, glow;
let rowLo = [], rowHi = [], rowEnergy = [], rowColor = [];

// audio
let ctx, analyser, spec, prevSpec;
let player, fileSource, micStream, micSource;

// music numbers (all 0..1)
let bassNow = 0, bassSmooth = 0, bassAvg = 0, level = 0, fluxAvg = 0;
let swell = 0;        // 1 on a bass drop, fades to 0
let stepBoost = 0;    // life runs faster after a music change
let stepAcc = 0;
let lastDrop = -100;
let dropThreshold = 20;

// ---------- p5 ----------

function setup() {
  createCanvas(windowWidth, windowHeight);
  noStroke();
  rectMode(CENTER);
  buildGrid();
  hookUpButtons();
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
  buildGrid();
}

function draw() {
  listen();
  plantLifeFromFrequencies();

  stepAcc += 0.12 + level * 0.5 + stepBoost * 0.6;
  stepBoost *= 0.95;
  while (stepAcc >= 1) {
    stepLife();
    stepAcc -= 1;
  }

  swell *= 0.92;
  bassSmooth = lerp(bassSmooth, bassNow, 0.4);

  // background gets a faint blue flash on a drop
  background(8 + swell * 20, 6 + swell * 10, 26 + swell * 50);

  // cells get bigger with bass, and a lot bigger on a drop
  const grow = 1 + bassSmooth * 0.35 + swell * 1.2;

  for (let y = 0; y < rows; y++) {
    const c = rowColor[y];
    const bright = 0.45 + 0.55 * min(1, rowEnergy[y] * 1.6);
    for (let x = 0; x < cols; x++) {
      const i = y * cols + x;
      if (cur[i]) glow[i] = 1;
      else glow[i] *= 0.88;
      const g = glow[i];
      if (g < 0.03) continue;

      fill(c[0] * bright, c[1] * bright, c[2] * bright, g * 255);
      const size = CELL * 0.8 * (0.6 + 0.4 * g) * grow;
      rect(x * CELL + CELL / 2, y * CELL + CELL / 2, size, size);
    }
  }
}

// ---------- the grid ----------

function buildGrid() {
  cols = ceil(width / CELL);
  rows = ceil(height / CELL);
  cur = new Uint8Array(cols * rows);
  next = new Uint8Array(cols * rows);
  glow = new Float32Array(cols * rows);
  rowEnergy = new Array(rows).fill(0);

  // one colour per row: deep blue (bottom) -> purple -> peach (top)
  const low = [30, 25, 160], mid = [150, 70, 205], high = [255, 195, 150];
  rowColor = [];
  for (let y = 0; y < rows; y++) {
    const t = 1 - y / (rows - 1);
    rowColor.push(t < 0.5 ? mixRGB(low, mid, t * 2) : mixRGB(mid, high, (t - 0.5) * 2));
  }

  mapRowsToFrequencies();
  seedBlobsEverywhere(30);
}

function mixRGB(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function setCell(x, y) {
  x = (x + cols) % cols;
  y = (y + rows) % rows;
  cur[y * cols + x] = 1;
}

function seedBlob(cx, cy, size, density) {
  for (let dy = 0; dy < size; dy++) {
    for (let dx = 0; dx < size; dx++) {
      if (random() < density) setCell(cx + dx, cy + dy);
    }
  }
}

function seedBlobsEverywhere(count) {
  for (let k = 0; k < count; k++) {
    seedBlob(floor(random(cols)), floor(random(rows)), 3, 0.6);
  }
}

// plain Conway rules, edges wrap around
function stepLife() {
  let alive = 0;
  for (let y = 0; y < rows; y++) {
    const up = ((y + rows - 1) % rows) * cols;
    const mid = y * cols;
    const down = ((y + 1) % rows) * cols;
    for (let x = 0; x < cols; x++) {
      const l = (x + cols - 1) % cols;
      const r = (x + 1) % cols;
      const n = cur[up + l] + cur[up + x] + cur[up + r]
              + cur[mid + l] + cur[mid + r]
              + cur[down + l] + cur[down + x] + cur[down + r];
      const live = (n === 3 || (n === 2 && cur[mid + x])) ? 1 : 0;
      next[mid + x] = live;
      alive += live;
    }
  }
  [cur, next] = [next, cur];

  // life died out? plant some. too crowded? thin it.
  if (alive < cols * rows * 0.01) seedBlobsEverywhere(8);
  if (alive > cols * rows * 0.45) {
    for (let i = 0; i < cur.length; i++) if (random() < 0.3) cur[i] = 0;
  }
}

// ---------- audio -> life ----------

function plantLifeFromFrequencies() {
  for (let y = 0; y < rows; y++) {
    const e = rowEnergy[y];
    if (random() < e * e * SEED_RATE) {
      seedBlob(floor(random(cols)), y, 2 + floor(random(2)), 0.7);
    }
  }
}

function bassDrop() {
  swell = 1;                                  // cells swell right now
  lastDrop = frameCount;
  stepBoost = 1;

  // burst of new life: blobs, mostly near the bottom (low pitch)
  for (let k = 0; k < 60; k++) {
    const y = floor(rows * (1 - pow(random(), 2)));
    seedBlob(floor(random(cols)), y, 3 + floor(random(3)), 0.7);
  }
  // plus a solid-ish disc from the middle
  const cx = floor(cols / 2), cy = floor(rows / 2), r = floor(rows / 6);
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy < r * r && random() < 0.7) setCell(cx + dx, cy + dy);
    }
  }
}

function musicChanged() {
  stepBoost = max(stepBoost, 0.7);
  for (let k = 0; k < 25; k++) {
    seedBlob(floor(random(cols)), floor(random(rows)), 2, 0.8);
  }
}

function listen() {
  if (!analyser) return;
  analyser.getByteFrequencyData(spec);

  bassNow = bandAverage(40, 160);
  const mids = bandAverage(160, 2000);
  const highs = bandAverage(2000, 10000);
  level = (bassNow + mids + highs) / 3;

  // how much did the spectrum jump since last frame?
  let flux = 0;
  for (let i = 0; i < spec.length; i++) flux += max(0, spec[i] - prevSpec[i]);
  flux /= spec.length * 255;
  prevSpec.set(spec);

  // each row = a slice of pitch
  for (let y = 0; y < rows; y++) {
    let sum = 0;
    for (let b = rowLo[y]; b < rowHi[y]; b++) sum += spec[b];
    rowEnergy[y] = lerp(rowEnergy[y], sum / (rowHi[y] - rowLo[y]) / 255, 0.5);
  }

  // bass drop = bass jumps well above its recent average
  if (bassNow > bassAvg * dropThreshold && bassNow > 0.3 && frameCount - lastDrop > 12) {
    bassDrop();
  } else if (flux > fluxAvg * 1.8 && flux > 0.02) {
    musicChanged();
  }
  bassAvg = lerp(bassAvg, bassNow, 0.03);
  fluxAvg = lerp(fluxAvg, flux, 0.05);
}

function binOf(hz) {
  return floor(hz / (ctx.sampleRate / analyser.fftSize));
}

function bandAverage(loHz, hiHz) {
  const lo = binOf(loHz);
  const hi = max(lo + 1, binOf(hiHz));
  let sum = 0;
  for (let b = lo; b < hi; b++) sum += spec[b];
  return sum / (hi - lo) / 255;
}

// row 0 (top) = high pitch, last row (bottom) = low pitch, log scale
function mapRowsToFrequencies() {
  if (!analyser) return;
  const hzAt = (t) => FMIN * pow(FMAX / FMIN, t);
  for (let y = 0; y < rows; y++) {
    const lo = binOf(hzAt(1 - (y + 1) / rows));
    rowLo[y] = lo;
    rowHi[y] = max(lo + 1, binOf(hzAt(1 - y / rows)));
  }
}

// ---------- audio plumbing (buttons) ----------

function startAudio() {
  if (ctx) {
    if (ctx.state === 'suspended') ctx.resume();
    return;
  }
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.3;   // low = reacts fast
  spec = new Uint8Array(analyser.frequencyBinCount);
  prevSpec = new Uint8Array(analyser.frequencyBinCount);
  mapRowsToFrequencies();
}

function say(text) {
  document.getElementById('status').textContent = text;
}

function stopMic() {
  if (!micStream) return;
  micStream.getTracks().forEach((t) => t.stop());
  micSource.disconnect();
  micStream = null;
  document.getElementById('mic').classList.remove('on');
  document.getElementById('mic').textContent = 'Use microphone';
}

function hookUpButtons() {
  player = document.getElementById('player');
  const micButton = document.getElementById('mic');

  document.getElementById('file').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    startAudio();
    stopMic();
    if (!fileSource) {
      fileSource = ctx.createMediaElementSource(player);
      fileSource.connect(analyser);
      fileSource.connect(ctx.destination);   // so you can hear it
    }
    player.src = URL.createObjectURL(file);
    player.play();
    say('Playing: ' + file.name);
  });

  micButton.addEventListener('click', async () => {
    if (micStream) { stopMic(); say('Mic off.'); return; }
    startAudio();
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      });
    } catch (err) {
      say('Could not use the mic. Allow microphone access and try again.');
      return;
    }
    player.pause();
    micSource = ctx.createMediaStreamSource(micStream);
    micSource.connect(analyser);             // NOT to speakers, no feedback
    micButton.classList.add('on');
    micButton.textContent = 'Stop microphone';
    say('Listening to the mic.');
  });

  // pressing play on the audio bar turns the mic off
  player.addEventListener('play', () => { startAudio(); stopMic(); });

  document.getElementById('sens').addEventListener('input', (e) => {
    dropThreshold = parseFloat(e.target.value);
  });
}

function keyPressed() {
  if (key === 'h' || key === 'H') document.getElementById('ui').classList.toggle('hidden');
}
