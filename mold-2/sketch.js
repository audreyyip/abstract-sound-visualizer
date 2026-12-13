/* Mold visualizer: slime mold (Physarum) that reacts to music.
   Base: Patt Vira's slime mold tutorial.
   Each mold species has its own trail grid. Trails diffuse and fade, then get
   drawn small and smoothed up to full size, which gives the soft fuzzy edges. */

const G = 4;          // screen pixels per grid cell
const NUM = 9000;     // number of molds
// species: 0 cream, 1 teal, 2 crimson, 3 yellow-green
const COL = [[244, 240, 226], [78, 150, 142], [196, 52, 92], [184, 192, 72]];
// bloom colours: halo, middle ring, core (from mold-sketch.png)
const RAMP = { 1: [[217, 215, 250], [127, 120, 196], [70, 68, 122]],
               2: [[224, 248, 252], [138, 188, 200], [98, 138, 148]] };

let cols, rows, trail, tmp, dark, kind, img, molds, blooms = [];
let pulse = 0, grow = 0, bg = [217, 207, 174];

function setup() {
  createCanvas(windowWidth, windowHeight);
  pixelDensity(1);
  initField();

  document.getElementById('file').onchange = e => e.target.files[0] && useFile(e.target.files[0]);
  document.getElementById('mic').onclick = () => useMic().catch(() => alert('Microphone access was blocked.'));
  document.getElementById('bg').oninput = e => {
    const h = e.target.value;
    bg = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  };
  document.getElementById('sens').oninput = e => A.sens = +e.target.value;
}

function initField() {
  cols = ceil(width / G); rows = ceil(height / G);
  const grid = () => new Float32Array(cols * rows);
  trail = [grid(), grid(), grid(), grid()];
  tmp = [grid(), grid(), grid(), grid()];
  dark = grid(); kind = new Uint8Array(cols * rows);
  img = createImage(cols, rows);
  molds = [];
  const mix = [0, 1, 1, 2, 3, 1];
  for (let i = 0; i < NUM; i++) molds.push(new Mold(mix[i % mix.length]));
  blooms = [];
}

function windowResized() { resizeCanvas(windowWidth, windowHeight); initField(); }
function keyPressed() { if (key === 'h') document.getElementById('panel').classList.toggle('hidden'); }

function draw() {
  updateAudio();
  react();

  // how much each species leaves behind depends on a frequency band
  const dep = [0.4 + A.mid * 1.5, 0.5 + A.bass * 2, 0.25 + A.high * 3, 0.3 + (A.mid + A.high) * 1.2]
    .map(v => v * (1 + 2 * pulse + 3 * grow));
  const speed = pulse + A.bass;
  const dist = 5 + 4 * grow + 2 * pulse;
  for (const m of molds) m.update(speed, dist, dep[m.sp]);

  const decay = 0.92 + 0.05 * grow; // on a drop, colonies stick around and spread
  for (let s = 0; s < 4; s++) { diffuse(trail[s], tmp[s], decay); [trail[s], tmp[s]] = [tmp[s], trail[s]]; }

  drawBlooms();
  render();
  image(img, 0, 0, cols * G, rows * G);
}

function react() {
  pulse *= 0.9;
  grow *= 0.985;

  if (A.beat) {
    pulse = 1;
    for (let i = 0; i < 2; i++) addBloom(random(cols), random(rows), random(3, 8), 2, 50);
  }
  if (A.drop) {
    grow = 1;
    const big = min(cols, rows);
    addBloom(random(cols * 0.35, cols * 0.65), random(rows * 0.35, rows * 0.65), big * random(0.22, 0.32), 1, 260);
    for (let i = 0; i < 2; i++) addBloom(random(cols), random(rows), big * random(0.1, 0.18), 1, 220);
  }
  if (A.change) {
    for (const m of molds) if (random() < 0.7) m.heading += random(-0.75, 0.75) * PI;
  }
}

// spread each cell into its neighbours, then fade
function diffuse(t, out, decay) {
  for (let y = 1; y < rows - 1; y++) {
    for (let x = 1; x < cols - 1; x++) {
      const i = y * cols + x;
      const avg = (t[i - cols - 1] + t[i - cols] + t[i - cols + 1] + t[i - 1] + t[i] + t[i + 1]
                 + t[i + cols - 1] + t[i + cols] + t[i + cols + 1]) / 9;
      out[i] = (t[i] * 0.4 + avg * 0.6) * decay;
    }
  }
}

function addBloom(x, y, max, k, life) {
  blooms.push({ x, y, max, kind: k, life, age: 0, ph: random(TWO_PI) });
}

// blooms grow fast, hold, then shrink. Wobbly outline so they look organic.
function drawBlooms() {
  dark.fill(0); kind.fill(0);
  for (let n = blooms.length - 1; n >= 0; n--) {
    const b = blooms[n];
    if (++b.age >= b.life) { blooms.splice(n, 1); continue; }
    const t = b.age / b.life;
    const R = b.max * (t < 0.12 ? sin((t / 0.12) * HALF_PI) : pow(1 - (t - 0.12) / 0.88, 1.5));
    const reach = R * 1.7;
    for (let y = max(0, floor(b.y - reach)); y < min(rows, ceil(b.y + reach)); y++) {
      for (let x = max(0, floor(b.x - reach)); x < min(cols, ceil(b.x + reach)); x++) {
        const dx = x - b.x, dy = y - b.y, a = atan2(dy, dx);
        const rr = R * (1 + 0.18 * sin(3 * a + b.ph) + 0.1 * sin(5 * a - 2 * b.ph));
        const v = 1 - sqrt(dx * dx + dy * dy) / (rr * 1.6 + 0.001);
        const i = y * cols + x;
        if (v > dark[i]) { dark[i] = v; kind[i] = b.kind; }
      }
    }
  }
}

const sm = x => { x = x < 0 ? 0 : x > 1 ? 1 : x; return x * x * (3 - 2 * x); };

function render() {
  img.loadPixels();
  const px = img.pixels, gain = 1.6 * (1 + 0.8 * pulse);
  for (let i = 0; i < cols * rows; i++) {
    let r = bg[0], g = bg[1], b = bg[2];

    for (let s = 0; s < 4; s++) {
      const v = trail[s][i] * gain;
      if (v < 0.03) continue;
      const body = sm(v / 0.6), alpha = sm(v / 0.15), c = COL[s];
      const halo = 0.55 * (1 - body); // pale fuzzy rim around each colony
      r += (c[0] + (255 - c[0]) * halo - r) * alpha;
      g += (c[1] + (255 - c[1]) * halo - g) * alpha;
      b += (c[2] + (255 - c[2]) * halo - b) * alpha;
    }

    const d = dark[i];
    if (d > 0) {
      const ramp = RAMP[kind[i]], steps = [sm(d / 0.12) * 0.9, sm((d - 0.25) / 0.1), sm((d - 0.45) / 0.1)];
      for (let k = 0; k < 3; k++) {
        r += (ramp[k][0] - r) * steps[k]; g += (ramp[k][1] - g) * steps[k]; b += (ramp[k][2] - b) * steps[k];
      }
    }

    const grain = 1 + (Math.random() - 0.5) * 0.12; // speckle
    px[4 * i] = r * grain; px[4 * i + 1] = g * grain; px[4 * i + 2] = b * grain; px[4 * i + 3] = 255;
  }
  img.updatePixels();
}
