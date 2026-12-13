let song;
let fft;
let w;
let button;

function preload() {
  song = loadSound("Psychic Chasms (Anoraak Remix).mp3");
}

function setup() {
  createCanvas(800, 600);
  colorMode(HSB);
  angleMode(DEGREES);
  button = createButton("toggle");
  button.mousePressed(toggleSong);
  song.play();

  // Set smoothing to 0, 256 bins
  fft = new p5.FFT(0.9, 64);
  w = width / 64;
}

let hasStarted = false;

function toggleSong() {
  if (song.isPlaying()) {
    song.pause();
  } else if (!hasStarted) {
    song.play(0, 1, 1, 90); // first press: start at 30s
    hasStarted = true;
  } else {
    song.play();            // later presses: resume where paused
  }
}

let shapes = [];
const THRESHOLD = 100; // how loud a band must be to spawn a shape

function draw() {
  background(10);
  fft.analyze();

  const low  = fft.getEnergy('bass');
  const mid  = fft.getEnergy('mid');
  const high = fft.getEnergy('treble');

  // 1. SPAWN: one new shape per band, only when it's loud enough
  if (low > THRESHOLD) {
    shapes.push({
      type: 'circle',
      x: random(width), y: random(map(high, 0, 200, 100, height / 3)),
      size: map(low, 0, 100, 10, 50),
      col: [80, 200, 255],
      alpha: 255,
    });
  }
  if (mid > THRESHOLD) {
    shapes.push({
      type: 'rect',
      x: random(width), y: random(map(mid, 100, 200, 0, height / 3*2)),
      size: map(mid, 100, 200, 20, 100),
      col: [map(mid, 100, 200, 100, 255), 200, 40],
      alpha: 255,
    });
  }
  if (high > THRESHOLD) {
    shapes.push({
      type: 'circle',
      x: random(width), y: random(map(low, 200, 300, 0, height)),
      size: map(high, 200, 300, 100, 200),
      col: [0, 255, 255],
      alpha: 255,
    });
  }

  // 2. UPDATE + DRAW: loop backwards so removing items is safe
  noStroke();
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    s.alpha -= 30; // fade speed

    if (s.alpha <= 0) {
      shapes.splice(i, 1); // remove dead shapes
      continue;
    }

    fill(s.col[0], s.col[1], s.col[2], s.alpha);
    if (s.type === 'circle') {
      circle(s.x, s.y, s.size);
    } else {
      rectMode(CENTER);
      rect(s.x, s.y, s.size, s.size);
    }
  }
}