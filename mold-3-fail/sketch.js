/*
Slime Molds (Physarum), sound-reactive version.
Based on the tutorial by Patt Vira and the algorithm by Jeff Jones.
*/

let molds = [];
let num = 4000;
let d;

// Live values read by every Mold each frame
const params = { sensorAngle: 20, sensorDist: 50, r: 2, speed: 1 };
let angleTarget = 20;

const $ = (id) => document.getElementById(id);

function setup() {
  const size = min(560, windowWidth - 48);
  const c = createCanvas(size, size);
  c.parent('stage');
  angleMode(DEGREES);
  d = pixelDensity();

  for (let i = 0; i < num; i++) molds[i] = new Mold();
  setupUI();
}

function draw() {
  background(0, 5);
  loadPixels();

  // 1. Analyse the audio
  const f = Reactive.update(millis());

  // 2. Sudden change in the music -> pick a new sensor angle and glide to it
  const change = Reactive.consumeChange();
  if (change !== 0) {
    let next;
    do { next = random(8, 75); } while (abs(next - angleTarget) < 20);
    angleTarget = next;
  }
  params.sensorAngle = lerp(params.sensorAngle, angleTarget, 0.04);

  // 3. Louder -> wider sensors, quieter -> narrower
  params.sensorDist = lerp(params.sensorDist, map(f.level, 0, 1, 12, 90), 0.08);

  // 4. Radius pulses on every beat
  params.r = 1.2 + f.beatPulse * 3.3;

  // 5. More intense / faster music -> faster molds
  params.speed = lerp(params.speed, map(f.intensity, 0, 1, 0.6, 3.5), 0.05);

  for (let i = 0; i < num; i++) {
    molds[i].update();
    molds[i].display();
  }

  updateReadout(f);
}

function keyPressed() {
  if (key === 's' || key === 'S') {
    if (isLooping()) { updatePixels(); noLoop(); } else { loop(); }
  }
}

function updateReadout(f) {
  const set = (k, v) => { const el = document.querySelector(`[data-k="${k}"]`); if (el) el.textContent = v; };
  set('angle', params.sensorAngle.toFixed(0) + '°');
  set('dist', params.sensorDist.toFixed(0) + ' px');
  set('r', params.r.toFixed(1) + ' px');
  set('speed', params.speed.toFixed(1) + '×');
  set('intensity', Math.round(f.intensity * 100) + '%');
}

function setupUI() {
  const player = $('player');
  const status = $('status');
  const setMode = (mode) => {
    $('btnFile').classList.toggle('on', mode === 'file');
    $('btnMic').classList.toggle('on', mode === 'mic');
    $('fileBox').hidden = mode !== 'file';
    $('micNote').hidden = mode !== 'mic';
  };

  $('file').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    player.src = URL.createObjectURL(file);
    status.textContent = '';
    Reactive.useFile(player);
    player.play().catch(() => {});
  });

  player.addEventListener('play', () => Reactive.useFile(player));

  $('btnFile').addEventListener('click', () => {
    setMode('file');
    Reactive.useFile(player);
    status.textContent = '';
  });

  $('btnMic').addEventListener('click', async () => {
    player.pause();
    try {
      await Reactive.useMic(player);
      setMode('mic');
      status.textContent = '';
      status.classList.remove('err');
    } catch (err) {
      setMode('file');
      status.textContent = 'Microphone access was blocked. Allow it in your browser and try again.';
      status.classList.add('err');
    }
  });

  $('sens').addEventListener('input', (e) => { Reactive.sens = parseFloat(e.target.value); });
}
