/* Audio circles
   Each circle represents 5 consecutive FFT bins. See README.md for the full spec. */

// ---------- Configuration ----------
const FFT_SIZE = 2048;          // 1024 bins
const BINS_PER_CIRCLE = 5;
const MAX_HZ = 12000;           // ignore the (mostly silent) top of the spectrum
const SMOOTHING = 0.8;          // analyser smoothing (0-1)

// Share of the analysed range given to each zone (by circle index)
const ZONE_SPLIT = { low: 0.25, mid: 0.65 };   // low < 25%, mid < 65%, high = rest

const ZONES = {
  low:  { colors: ['#1A3E91', '#8951B6'], y: 0.78, size: 0.090, gain: 1.0 },
  mid:  { colors: ['#37B7C3', '#85BB4F'], y: 0.50, size: 0.055, gain: 1.3 },
  high: { colors: ['#FFAB5B', '#FF6BBD'], y: 0.22, size: 0.030, gain: 1.9 }
};

const settings = {
  movement: 'rise',      // 'rise' | 'float'
  xMode: 'even',         // 'even' | 'random'
  style: 'solid',        // 'solid' | 'translucent' | 'glow'
  trails: 'off',         // 'off' | 'on'
  bg: '#ffffff',
  sensitivity: 1
};

// ---------- Helpers ----------
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const hexToRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);   // frame-rate independent easing

function gradientColor(colors, t) {
  const a = hexToRgb(colors[0]), b = hexToRgb(colors[1]);
  return a.map((v, i) => Math.round(lerp(v, b[i], clamp(t))));
}

// ---------- Elements ----------
const canvas = document.getElementById('stage');
const ctx2d = canvas.getContext('2d');
const player = document.getElementById('player');
const hint = document.getElementById('hint');
const micBtn = document.getElementById('mic');

let W = 0, H = 0, dpr = 1;

function resize() {
  dpr = window.devicePixelRatio || 1;
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  fillBackground(1);
}
window.addEventListener('resize', resize);

// ---------- Audio ----------
let audioCtx, analyser, freqData, fileNode, micNode, micStream;
let mode = null; // 'file' | 'mic'

function ensureAudio() {
  if (audioCtx) {
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return;
  }
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = FFT_SIZE;
  analyser.smoothingTimeConstant = SMOOTHING;
  freqData = new Uint8Array(analyser.frequencyBinCount);
  buildCircles();
}

function route(newMode) {
  analyser.disconnect();
  if (newMode === 'file') analyser.connect(audioCtx.destination); // mic is never routed to speakers (feedback)
  mode = newMode;
}

document.getElementById('file').addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file) return;
  ensureAudio();
  stopMic();
  player.src = URL.createObjectURL(file);
  if (!fileNode) {
    fileNode = audioCtx.createMediaElementSource(player);
    fileNode.connect(analyser);
  }
  route('file');
  player.play().catch(() => {});
  hint.classList.add('hidden');
});

player.addEventListener('play', () => { if (audioCtx) audioCtx.resume(); });

micBtn.addEventListener('click', async () => {
  if (micStream) { stopMic(); return; }
  try {
    ensureAudio();
    micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    player.pause();
    micNode = audioCtx.createMediaStreamSource(micStream);
    micNode.connect(analyser);
    route('mic');
    micBtn.setAttribute('aria-pressed', 'true');
    micBtn.textContent = 'Stop microphone';
    hint.classList.add('hidden');
  } catch (err) {
    hint.textContent = 'Microphone access was blocked. Allow it in your browser, then try again.';
    hint.classList.remove('hidden');
  }
});

function stopMic() {
  if (!micStream) return;
  micStream.getTracks().forEach(t => t.stop());
  micNode && micNode.disconnect();
  micStream = micNode = null;
  micBtn.setAttribute('aria-pressed', 'false');
  micBtn.textContent = 'Use microphone';
  if (mode === 'mic') mode = null;
}

// ---------- Circles ----------
let circles = [];
const zoneState = { low: 0, mid: 0, high: 0 };   // smoothed loudness per zone (0-1)

function buildCircles() {
  const nyquist = audioCtx.sampleRate / 2;
  const usableBins = Math.min(analyser.frequencyBinCount, Math.round(MAX_HZ / nyquist * analyser.frequencyBinCount));
  const count = Math.floor(usableBins / BINS_PER_CIRCLE);
  circles = [];
  const zoneCounts = { low: 0, mid: 0, high: 0 };
  for (let i = 0; i < count; i++) {
    const f = i / count;
    const zone = f < ZONE_SPLIT.low ? 'low' : f < ZONE_SPLIT.mid ? 'mid' : 'high';
    circles.push({
      i, zone, zi: zoneCounts[zone]++,
      v: 0, prevV: 0, nudge: 0, r: 0, alpha: 0,
      x: Math.random() * W, y: ZONES[zone].y * H,
      offY: Math.random() * 2 - 1,          // lets circles settle across zone borders
      thr: Math.random(),                   // density threshold
      phase: Math.random() * Math.PI * 2,
      wanderX: Math.random(), nextWander: 0
    });
  }
  circles.forEach(c => { c.zn = zoneCounts[c.zone]; });
}

function update(dt, t) {
  const sums = { low: 0, mid: 0, high: 0 }, ns = { low: 0, mid: 0, high: 0 };

  if (analyser && mode) analyser.getByteFrequencyData(freqData);
  const live = analyser && mode;

  for (const c of circles) {
    const z = ZONES[c.zone];
    let target = 0;
    if (live) {
      let s = 0;
      for (let k = 0; k < BINS_PER_CIRCLE; k++) s += freqData[c.i * BINS_PER_CIRCLE + k];
      target = clamp((s / BINS_PER_CIRCLE / 255) * z.gain * settings.sensitivity);
      target = Math.pow(target, 1.4);   // keep quiet noise small, let peaks stand out
    }
    c.prevV = c.v;
    c.v += (target - c.v) * ease(8, dt);
    sums[c.zone] += c.v; ns[c.zone]++;

    // ----- size: louder = bigger; low = large, high = small
    const base = z.size * Math.min(W, H);
    const targetR = base * (0.12 + c.v * 1.1);
    c.r += (targetR - c.r) * ease(6, dt);

    // ----- x position
    let tx;
    const spread = c.zn > 1 ? c.zi / (c.zn - 1) : 0.5;
    if (settings.xMode === 'even') {
      tx = (0.04 + 0.92 * spread) * W;
    } else {
      if (t > c.nextWander) { c.wanderX = Math.random(); c.nextWander = t + 3 + Math.random() * 5; }
      tx = (0.04 + 0.92 * c.wanderX) * W;
    }

    // ----- y position
    let ty;
    if (settings.movement === 'rise') {
      // value pushes the circle up, silence lets it sink; range extends past the zone for soft overlap
      ty = z.y * H - (c.v - 0.35) * H * 0.55 + c.offY * H * 0.05;
      tx += Math.sin(t * 0.5 + c.phase) * W * 0.012;
    } else {
      // float: orbit gently around a home point; rising values nudge up, falling values nudge down
      c.nudge += (c.v - c.prevV) * 9;
      c.nudge *= Math.exp(-dt * 1.2);
      c.nudge = clamp(c.nudge, -1, 1);
      ty = z.y * H + c.offY * H * 0.1 - c.nudge * H * 0.2 - c.v * H * 0.06
           + Math.cos(t * 0.35 + c.phase) * H * 0.04;
      tx += Math.sin(t * 0.3 + c.phase * 2) * W * 0.035;
    }
    const rate = settings.movement === 'rise' ? 3 : 1.6;
    c.x += (tx - c.x) * ease(rate, dt);
    c.y += (ty - c.y) * ease(rate, dt);
  }

  // ----- density: a louder zone shows more of its circles
  for (const k in zoneState) {
    const avg = ns[k] ? sums[k] / ns[k] : 0;
    zoneState[k] += (avg - zoneState[k]) * ease(3, dt);
  }
  for (const c of circles) {
    const visibleShare = clamp(0.05 + zoneState[c.zone] * 3.2);
    const goal = c.thr < visibleShare ? 1 : 0;
    c.alpha += (goal - c.alpha) * ease(3, dt);
  }
}

// ---------- Drawing ----------
function fillBackground(alpha) {
  ctx2d.globalAlpha = alpha;
  ctx2d.shadowBlur = 0;
  ctx2d.fillStyle = settings.bg;
  ctx2d.fillRect(0, 0, W, H);
  ctx2d.globalAlpha = 1;
}

function draw() {
  fillBackground(settings.trails === 'on' ? 0.09 : 1);

  for (const c of circles) {
    if (c.alpha < 0.02 || c.r < 0.5) continue;
    const z = ZONES[c.zone];
    const [r, g, b] = gradientColor(z.colors, c.v * 1.4);

    ctx2d.beginPath();
    ctx2d.arc(c.x, c.y, c.r, 0, Math.PI * 2);

    if (settings.style === 'solid') {
      ctx2d.globalAlpha = c.alpha;
      ctx2d.fillStyle = `rgb(${r},${g},${b})`;
      ctx2d.fill();
    } else if (settings.style === 'translucent') {
      ctx2d.globalAlpha = c.alpha * 0.5;
      ctx2d.fillStyle = `rgb(${r},${g},${b})`;
      ctx2d.fill();
      ctx2d.globalAlpha = c.alpha * 0.9;
      ctx2d.strokeStyle = `rgb(${r},${g},${b})`;
      ctx2d.lineWidth = 1.5;
      ctx2d.stroke();
    } else {
      ctx2d.globalAlpha = c.alpha;
      ctx2d.shadowColor = `rgb(${r},${g},${b})`;
      ctx2d.shadowBlur = Math.max(8, c.r * 0.9);
      const grad = ctx2d.createRadialGradient(c.x, c.y, 0, c.x, c.y, c.r);
      grad.addColorStop(0, `rgba(${r},${g},${b},1)`);
      grad.addColorStop(1, `rgba(${r},${g},${b},0.55)`);
      ctx2d.fillStyle = grad;
      ctx2d.fill();
      ctx2d.shadowBlur = 0;
    }
  }
  ctx2d.globalAlpha = 1;
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  update(dt, now / 1000);
  draw();
  requestAnimationFrame(frame);
}

// ---------- Controls ----------
document.querySelectorAll('.seg').forEach(group => {
  group.addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    group.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
    settings[group.dataset.setting] = btn.dataset.value;
    if (group.dataset.setting === 'trails') fillBackground(1);
  });
});

function setBackground(hex) {
  settings.bg = hex;
  document.body.style.background = hex;
  document.getElementById('bgPicker').value = hex;
  document.querySelectorAll('.swatch').forEach(s => s.classList.toggle('active', s.dataset.bg === hex));
  const [r, g, b] = hexToRgb(hex);
  hint.style.color = (r * 299 + g * 587 + b * 114) / 1000 > 140 ? '#6b7085' : '#c3c6d6';
  fillBackground(1);
}
document.querySelectorAll('.swatch').forEach(s => s.addEventListener('click', () => setBackground(s.dataset.bg)));
document.getElementById('bgPicker').addEventListener('input', e => setBackground(e.target.value));

document.getElementById('sens').addEventListener('input', e => { settings.sensitivity = parseFloat(e.target.value); });

const panel = document.getElementById('panel');
const panelToggle = document.getElementById('panelToggle');
panelToggle.addEventListener('click', () => {
  const collapsed = panel.classList.toggle('collapsed');
  panelToggle.setAttribute('aria-expanded', String(!collapsed));
});

// ---------- Start ----------
resize();
setBackground('#ffffff');
// Circles need the sample rate; build a default set so the page isn't empty before audio starts.
(function bootstrap() {
  const fakeBins = FFT_SIZE / 2, nyquist = 22050;
  const usable = Math.round(MAX_HZ / nyquist * fakeBins);
  const count = Math.floor(usable / BINS_PER_CIRCLE);
  const zoneCounts = { low: 0, mid: 0, high: 0 };
  for (let i = 0; i < count; i++) {
    const f = i / count;
    const zone = f < ZONE_SPLIT.low ? 'low' : f < ZONE_SPLIT.mid ? 'mid' : 'high';
    circles.push({ i, zone, zi: zoneCounts[zone]++, v: 0, prevV: 0, nudge: 0, r: 0, alpha: 0,
      x: Math.random() * W, y: ZONES[zone].y * H, offY: Math.random() * 2 - 1, thr: Math.random(),
      phase: Math.random() * Math.PI * 2, wanderX: Math.random(), nextWander: 0 });
  }
  circles.forEach(c => { c.zn = zoneCounts[c.zone]; });
})();
requestAnimationFrame(frame);
