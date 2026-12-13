// Colour = pitch (5 bands, low -> high), size = volume, shapes fade out over time.

const PALETTE_HEX = ['#1c3f94', '#8a52b5', '#38b6c5', '#f493c9', '#f5c89d'];
const NUM_BANDS = 16;        // more bands = smoother pitch gradient
const MIN_HZ = 40;
const MAX_HZ = 12000;
const THRESHOLD = 100;       // how loud a band must be to get a shape on a beat
const MAX_SHAPES = 300;

let palette = [];
let bands = [];
let beat;
let fft, song, mic;
let activeSource = null; // 'file' or 'mic'
let shapes = [];

function pitchColor(t) {
  const n = palette.length - 1;
  const i = min(floor(t * n), n - 1);
  return lerpColor(palette[i], palette[i + 1], t * n - i);
}

function setup() {
  const stage = document.getElementById('stage');
  const c = createCanvas(stage.clientWidth, stage.clientHeight);
  c.parent('stage');
  noStroke();

  fft = new p5.FFT(0.6, 1024);
  mic = new p5.AudioIn();

  palette = PALETTE_HEX.map(h => color(h));

// log-spaced bands, because pitch is perceived logarithmically
for (let i = 0; i < NUM_BANDS; i++) {
  bands.push({
    range: [
      MIN_HZ * pow(MAX_HZ / MIN_HZ, i / NUM_BANDS),
      MIN_HZ * pow(MAX_HZ / MIN_HZ, (i + 1) / NUM_BANDS),
    ],
    t: i / (NUM_BANDS - 1),            // 0 = lowest pitch, 1 = highest
    gain: lerp(1, 1.7, i / (NUM_BANDS - 1)), // boost quieter highs
  });
}

// beat detector on the kick/bass range
beat = new p5.PeakDetect(40, 150, 0.25, 20);

  document.getElementById('fileInput').addEventListener('change', onFile);
  document.getElementById('micBtn').addEventListener('click', onMic);
  document.getElementById('playBtn').addEventListener('click', onPlayPause);
}

function draw() {
  background(255);
  if (!activeSource) return;

  fft.analyze();
  const sensitivity = parseFloat(document.getElementById('sensitivity').value);
  const fadeSpeed = parseFloat(document.getElementById('fade').value);
  const now = millis();
  
    // 1. Spawn on each detected beat: one shape per loud pitch band
 // 1. Continuous spawning + Beat Boost
  beat.update(fft);
  const isBeat = beat.isDetected;

  bands.forEach(band => {
    const energy = fft.getEnergy(band.range[0], band.range[1]) * band.gain * sensitivity;
    
    // Lower threshold when not on beat, or spawn regularly
    if (energy > THRESHOLD * 0.6) {
      // Scale maxSize up significantly during a detected beat
      const beatMultiplier = isBeat ? 1.8 : 1.0;
      const maxSize = min(width * 0.18, height * 0.3) * beatMultiplier;
      
      // Control spawn frequency so it doesn't flood the canvas
      if (random(1) < (isBeat ? 0.8 : 0.25)) {
        shapes.push({
          x: random(width * 0.05, width * 0.95),
          y: map(band.t, 0, 1, height * 0.9, height * 0.1) + random(-height * 0.03, height * 0.03),
          size: map(constrain(energy, THRESHOLD * 0.6, 255), THRESHOLD * 0.6, 255, 15, maxSize),
          col: pitchColor(band.t),
          alpha: isBeat ? 255 : 180, // Slightly softer transparency off-beat
        });
        if (shapes.length > MAX_SHAPES) shapes.shift();
      }
    }
  });

  // 2. Update + draw (loop backwards so removing items is safe)
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    s.alpha -= fadeSpeed;
    s.size *= 0.997;
    if (s.alpha <= 0) {
      shapes.splice(i, 1);
      continue;
    }
    const c = color(red(s.col), green(s.col), blue(s.col), s.alpha);
    fill(c);
    circle(s.x, s.y, s.size);
  }
}

function setStatus(text) {
  document.getElementById('status').textContent = text;
}

function onFile(e) {
  const file = e.target.files[0];
  if (!file) return;
  userStartAudio();

  if (song) song.stop();
  mic.stop();
  setStatus('Loading ' + file.name + '…');

  song = loadSound(URL.createObjectURL(file), () => {
    fft.setInput(song);
    activeSource = 'file';
    shapes = [];
    const btn = document.getElementById('playBtn');
    btn.disabled = false;
    btn.textContent = 'Play';
    setStatus(file.name);
  }, () => setStatus('Could not load that file.'));
}

function onMic() {
  userStartAudio();
  if (song && song.isPlaying()) song.pause();
  mic.start(() => {
    fft.setInput(mic);
    activeSource = 'mic';
    shapes = [];
    const btn = document.getElementById('playBtn');
    btn.disabled = true;
    btn.textContent = 'Play';
    setStatus('Listening to microphone');
  }, () => setStatus('Microphone access was blocked.'));
}

function onPlayPause() {
  if (!song || activeSource !== 'file') return;
  const btn = document.getElementById('playBtn');
  if (song.isPlaying()) {
    song.pause();
    btn.textContent = 'Play';
  } else {
    song.play();
    btn.textContent = 'Pause';
  }
}

function windowResized() {
  const stage = document.getElementById('stage');
  resizeCanvas(stage.clientWidth, stage.clientHeight);
}
