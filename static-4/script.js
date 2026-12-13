/* =====================================================================
   script.js — vanilla JS: audio input, FFT analysis, music features, UI
   The drawing itself lives in sketch.js (p5.js).
   ===================================================================== */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const tick = () => new Promise(r => setTimeout(r));

/* ---------- 1. Audio input ---------- */
let audio = null, spec = null, ev = null, feat = null, silent = false, rec = null;
const N = 2048, NB = N / 2 + 1;

function setStatus(t, warn) { const s = $('status'); s.textContent = t; s.classList.toggle('warn', !!warn); }

$('file').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  $('gen').disabled = true; $('dl').disabled = true;
  try {
    setStatus('Decoding…');
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const buf = await ac.decodeAudioData(await f.arrayBuffer());
    ac.close();
    const m = new Float32Array(buf.length);
    for (let ch = 0; ch < buf.numberOfChannels; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < m.length; i++) m[i] += d[i] / buf.numberOfChannels;
    }
    $('srcName').textContent = f.name;
    analyse({ samples: m, sampleRate: buf.sampleRate });
  } catch (err) { console.error(err); setStatus('Could not read that file. Try a standard mp3, wav, m4a or ogg.', true); }
});

$('rec').onclick = async () => {
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (e) { setStatus('Microphone permission was denied or unavailable. File upload still works.', true); return; }
  const ctx = new AudioContext(), src = ctx.createMediaStreamSource(stream), mute = ctx.createGain();
  mute.gain.value = 0; mute.connect(ctx.destination);
  const chunks = [];
  const onData = d => {
    chunks.push(d); let s = 0; for (let i = 0; i < d.length; i++) s += d[i] * d[i];
    $('meter').value = clamp(Math.sqrt(s / d.length) * 4, 0, 1);
  };
  let node;
  try {
    const url = URL.createObjectURL(new Blob([`registerProcessor('rec',class extends AudioWorkletProcessor{process(i){if(i[0][0])this.port.postMessage(i[0][0].slice());return true}})`], { type: 'application/javascript' }));
    await ctx.audioWorklet.addModule(url);
    node = new AudioWorkletNode(ctx, 'rec'); node.port.onmessage = e => onData(e.data);
  } catch (e) {
    node = ctx.createScriptProcessor(4096, 1, 1);
    node.onaudioprocess = e => onData(e.inputBuffer.getChannelData(0).slice());
  }
  src.connect(node); node.connect(mute);
  rec = { stream, ctx, node, chunks, sr: ctx.sampleRate };
  $('rec').classList.add('on'); $('rec').disabled = true; $('stop').disabled = false;
  setStatus('Recording…');
};

$('stop').onclick = () => {
  if (!rec) return;
  const { stream, ctx, node, chunks, sr } = rec; rec = null;
  stream.getTracks().forEach(t => t.stop()); node.disconnect(); ctx.close();
  $('rec').classList.remove('on'); $('rec').disabled = false; $('stop').disabled = true; $('meter').value = 0;
  const len = chunks.reduce((a, c) => a + c.length, 0), samples = new Float32Array(len);
  let o = 0; for (const c of chunks) { samples.set(c, o); o += c.length; }
  $('srcName').textContent = 'Microphone recording';
  analyse({ samples, sampleRate: sr });
};

/* ---------- 2. FFT and spectrogram ---------- */
const rev = new Uint16Array(N), cosT = new Float32Array(N / 2), sinT = new Float32Array(N / 2), hann = new Float32Array(N);
for (let i = 0; i < N; i++) {
  let r = 0; for (let b = 0; b < 11; b++) if (i & (1 << b)) r |= 1 << (10 - b);
  rev[i] = r; hann[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
}
for (let i = 0; i < N / 2; i++) { cosT[i] = Math.cos(2 * Math.PI * i / N); sinT[i] = -Math.sin(2 * Math.PI * i / N); }

function fft(re, im) {
  for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= N; size <<= 1) {
    const half = size >> 1, step = N / size;
    for (let s = 0; s < N; s += size) for (let k = 0; k < half; k++) {
      const a = s + k, b = a + half, c = cosT[k * step], d = sinT[k * step];
      const tr = re[b] * c - im[b] * d, ti = re[b] * d + im[b] * c;
      re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
    }
  }
}

async function analyse(a) {
  audio = a; spec = null; feat = null; ev = null; $('gen').disabled = true; $('dl').disabled = true;
  const hop = a.samples.length / 1024 > 14000 ? 2048 : 1024;
  const nF = Math.max(0, Math.floor((a.samples.length - N) / hop) + 1);
  if (nF < 2) { setStatus('That clip is too short to analyse.', true); return; }
  // Raw record: one row of NB normalised magnitudes per frame (kept separate from the grouped data)
  const data = new Float32Array(nF * NB), rms = new Float32Array(nF), re = new Float32Array(N), im = new Float32Array(N);
  for (let t = 0; t < nF; t++) {
    const o = t * hop; let s2 = 0;
    for (let i = 0; i < N; i++) { const x = a.samples[o + i]; s2 += x * x; re[i] = x * hann[i]; im[i] = 0; }
    rms[t] = Math.sqrt(s2 / N);
    fft(re, im);
    for (let k = 0; k < NB; k++) {
      const db = 20 * Math.log10(Math.hypot(re[k], im[k]) / (N / 4) + 1e-9);
      data[t * NB + k] = clamp((db + 90) / 90, 0, 1);
    }
    if (t % 400 === 0) { setStatus(`Analysing spectrum… ${Math.round(100 * t / nF)}%`); await tick(); }
  }
  spec = { data, rms, nF, hop, hopSec: hop / a.sampleRate, dur: a.samples.length / a.sampleRate };
  setStatus('Measuring tempo, mood and structure…'); await tick();
  try { feat = computeFeatures(spec, a.sampleRate); }
  catch (err) { console.error(err); setStatus('Feature analysis failed; using neutral values.', true); feat = neutralFeatures(spec.dur); }
  recompute();
}

/* ---------- 3. Whole-track music features ---------- */
const pctSorted = (s, p) => s[Math.floor(clamp(p) * (s.length - 1))];
const pct = (arr, p) => pctSorted(Float32Array.from(arr).sort(), p);
const meanOf = a => { let s = 0; for (const v of a) s += v; return a.length ? s / a.length : 0; };
const stdOf = a => { const m = meanOf(a); let s = 0; for (const v of a) s += (v - m) * (v - m); return a.length ? Math.sqrt(s / a.length) : 0; };

function neutralFeatures(dur) {
  return { dur, loudDb: -20, loud: 0.5, dynRange: 10, bpm: 110, pulse: 0.3, stability: 0.5, beat: 0.5, dance: 0.5,
    valence: 0.5, mode: 'unknown', key: '–', bright: 0.5, changes: [],
    climax: { start: 0, end: Math.min(dur, 8), center: Math.min(dur, 8) / 2, repeats: 0, occurrences: [], intensity: 0.3, profile: new Array(16).fill(0.5), rhythm: new Array(16).fill(0.5) } };
}

// Autocorrelation (mean removed, unbiased, normalised so lag 0 = 1)
function acorr(x, maxLag) {
  const n = x.length; let m = 0; for (let i = 0; i < n; i++) m += x[i]; m /= n;
  const y = new Float32Array(n); for (let i = 0; i < n; i++) y[i] = x[i] - m;
  const out = new Float32Array(maxLag + 1);
  for (let L = 0; L <= maxLag; L++) { let s = 0; for (let i = 0; i < n - L; i++) s += y[i] * y[i + L]; out[L] = s / Math.max(1, n - L); }
  const z = out[0] || 1; for (let L = 0; L <= maxLag; L++) out[L] /= z;
  return out;
}
// Subtract a moving average and half-wave rectify (turns spectral flux into an onset envelope)
function onsetize(x, w) {
  const n = x.length, out = new Float32Array(n); let s = 0;
  const pre = new Float64Array(n + 1); for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + x[i];
  for (let i = 0; i < n; i++) { const a = Math.max(0, i - w), b = Math.min(n, i + w + 1); s = (pre[b] - pre[a]) / (b - a); out[i] = Math.max(0, x[i] - s); }
  return out;
}
// Best tempo lag in an autocorrelation, weighted toward ~120 BPM (log-Gaussian, 1 octave wide)
function bestLag(ac, lagMin, lagMax, hopSec) {
  let best = -Infinity, bL = lagMin;
  for (let L = lagMin; L <= lagMax; L++) {
    const isPeak = ac[L] >= ac[L - 1] && ac[L] >= (L + 1 < ac.length ? ac[L + 1] : -1);
    const bpm = 60 / (L * hopSec), w = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2));
    const sc = ac[L] * w * (isPeak ? 1 : 0.6);
    if (sc > best) { best = sc; bL = L; }
  }
  const a0 = ac[bL - 1], a1 = ac[bL], a2 = ac[bL + 1] ?? a1, den = a0 - 2 * a1 + a2;
  const lagF = bL + (den ? clamp(0.5 * (a0 - a2) / den, -0.5, 0.5) : 0);
  return { L: bL, lagF, bpm: 60 / (lagF * hopSec), r: ac[bL] };
}

const KEYS = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
function pearson(a, b) { const ma = meanOf(a), mb = meanOf(b); let n = 0, da = 0, db = 0; for (let i = 0; i < a.length; i++) { n += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; } return n / Math.sqrt(da * db || 1); }

function computeFeatures(sp, sr) {
  const { data, nF, hopSec, rms, dur } = sp;
  const binOf = f => clamp(Math.round(f * N / sr), 1, NB - 1), freqOf = k => k * sr / N;

  /* Loudness: gated power-mean of frame RMS, in dBFS */
  const rmsDb = Array.from(rms, v => 20 * Math.log10(v + 1e-9));
  const gated = rmsDb.filter(d => d > -60);
  let loudDb = -90;
  if (gated.length) { let p = 0; for (const d of gated) p += Math.pow(10, d / 10); loudDb = 10 * Math.log10(p / gated.length); }
  const loud = clamp((loudDb + 35) / 27);                  // -35 dBFS → 0 … -8 dBFS → 1
  const gs = Float32Array.from(gated).sort();
  const dynRange = gated.length ? pctSorted(gs, 0.95) - pctSorted(gs, 0.1) : 0;
  sp.rmsDb = rmsDb;

  /* Onset envelopes (spectral flux), full band and bass only */
  const kMax = binOf(8000), kLow = binOf(150);
  const flux = new Float32Array(nF), fluxLow = new Float32Array(nF);
  for (let t = 1; t < nF; t++) {
    let f = 0, fl = 0; const o = t * NB, p = (t - 1) * NB;
    for (let k = 1; k <= kMax; k++) { const d = data[o + k] - data[p + k]; if (d > 0) { f += d; if (k <= kLow) fl += d; } }
    flux[t] = f; fluxLow[t] = fl;
  }
  const w = Math.max(2, Math.round(0.25 / hopSec));
  const onset = onsetize(flux, w), onsetLow = onsetize(fluxLow, w);
  sp.onset = onset;

  /* Tempo (BPM) from autocorrelation of the onset envelope */
  const lagMin = Math.max(2, Math.floor(60 / 200 / hopSec)), lagMax = Math.max(lagMin + 2, Math.min(nF - 2, Math.ceil(60 / 55 / hopSec)));
  const ac = acorr(onset, lagMax);
  const T = bestLag(ac, lagMin, lagMax, hopSec);
  const bpm = T.bpm, pulse = clamp(T.r);

  /* Rhythm stability: tempo measured in 8 s windows, compared with the global tempo */
  const wf = Math.round(8 / hopSec); let stability, locals = [];
  if (nF >= wf * 2 && wf > lagMax * 2) {
    for (let s = 0; s + wf <= nF; s += Math.floor(wf / 2)) {
      const seg = onset.subarray(s, s + wf), a = acorr(seg, lagMax), b = bestLag(a, lagMin, lagMax, hopSec);
      let lb = b.bpm; while (lb > bpm * 1.414) lb /= 2; while (lb < bpm / 1.414) lb *= 2;
      locals.push({ bpm: lb, r: b.r });
    }
    const cv = stdOf(locals.map(l => l.bpm)) / bpm;
    stability = Math.exp(-Math.pow(cv / 0.05, 2)) * (0.6 + 0.4 * clamp(meanOf(locals.map(l => l.r)) / 0.35));
  } else stability = clamp(pulse / 0.4);

  /* Beat strength: how periodic the bass onsets are at the beat lag */
  const acL = acorr(onsetLow, lagMax);
  const beat = clamp(Math.max(0, acL[T.L]) / 0.4);
  const tempoFit = Math.exp(-0.5 * Math.pow((bpm - 118) / 30, 2));
  const danceRaw = clamp(0.3 * clamp(pulse / 0.4) + 0.25 * stability + 0.25 * beat + 0.2 * tempoFit);
  // stretch the top half: strongly rhythmic tracks (raw ≈ 0.75–0.85) now reach 0.9–1 instead of stalling below
  const dance = danceRaw < 0.5 ? danceRaw : clamp(0.5 + (danceRaw - 0.5) * 1.5);

  /* Key / mode (chroma from spectral peaks) and brightness (spectral centroid) */
  const chroma = new Float64Array(12), k0 = binOf(110), k1 = binOf(2500);
  let centSum = 0, centN = 0;
  for (let t = 0; t < nF; t += 2) {
    if (rmsDb[t] < -55) continue;
    const o = t * NB; let num = 0, den = 0;
    for (let k = 1; k < NB; k++) { const lin = Math.pow(10, (data[o + k] * 90 - 90) / 20); num += lin * freqOf(k); den += lin; }
    if (den > 0) { centSum += num / den; centN++; }
    for (let k = k0; k <= k1; k++) {
      const v = data[o + k]; if (v < 0.35 || v < data[o + k - 1] || v < data[o + k + 1]) continue;   // spectral peaks only
      const a0 = data[o + k - 1], a2 = data[o + k + 1], dd = a0 - 2 * v + a2, delta = dd ? clamp(0.5 * (a0 - a2) / dd, -0.5, 0.5) : 0;
      const f = freqOf(k + delta), pc = ((Math.round(12 * Math.log2(f / 440)) + 69) % 12 + 12) % 12;
      chroma[pc] += Math.pow(10, (v * 90 - 90) / 20);
    }
  }
  let bestMaj = -2, bestMin = -2, kMaj = 0, kMin = 0;
  for (let r = 0; r < 12; r++) {
    const rot = Array.from({ length: 12 }, (_, i) => chroma[(i + r) % 12]);
    const pM = pearson(rot, MAJ), pm = pearson(rot, MIN);
    if (pM > bestMaj) { bestMaj = pM; kMaj = r; } if (pm > bestMin) { bestMin = pm; kMin = r; }
  }
  const modeScore = clamp(0.5 + (bestMaj - bestMin) * 2.5);
  const isMajor = bestMaj >= bestMin;
  const key = isMajor ? `${KEYS[kMaj]} major` : `${KEYS[kMin]} minor`;
  const centroid = centN ? centSum / centN : 1000;
  const bright = clamp(Math.log2(centroid / 500) / 3);    // 500 Hz → 0 … 4 kHz → 1
  const tempoN = clamp((bpm - 70) / 90);
  const valence = clamp(0.35 * modeScore + 0.2 * bright + 0.15 * tempoN + 0.15 * dance + 0.15 * loud);

  /* Structure: 16 log bands + energy per block → novelty (significant changes) and self-similarity (climax) */
  const blockSec = Math.max(0.5, dur / 400), bf = Math.max(1, Math.round(blockSec / hopSec)), B = Math.floor(nF / bf), bs = bf * hopSec;
  const NBND = 16, fTop = Math.min(16000, sr / 2 * 0.95), edges = [];
  for (let i = 0; i <= NBND; i++) edges.push(binOf(40 * Math.pow(fTop / 40, i / NBND)));
  const D = NBND + 1, raw = new Float32Array(B * D), en = new Float32Array(B);
  for (let b = 0; b < B; b++) {
    let e = 0;
    for (let t = b * bf; t < (b + 1) * bf; t++) {
      e += rmsDb[t];
      for (let j = 0; j < NBND; j++) { const lo = edges[j], hi = Math.max(lo + 1, edges[j + 1]); let s = 0; for (let k = lo; k < hi; k++) s += data[t * NB + k]; raw[b * D + j] += s / (hi - lo) / bf; }
    }
    en[b] = Math.max(-80, e / bf); raw[b * D + NBND] = en[b];
  }
  let changes = [], climax;
  if (B >= 12) {
    // z-normalise every dimension; energy gets double weight
    const z = new Float32Array(B * D);
    for (let j = 0; j < D; j++) {
      let m = 0, s = 0; for (let b = 0; b < B; b++) m += raw[b * D + j]; m /= B;
      for (let b = 0; b < B; b++) s += (raw[b * D + j] - m) ** 2; s = Math.sqrt(s / B) || 1;
      for (let b = 0; b < B; b++) z[b * D + j] = (raw[b * D + j] - m) / s * (j === NBND ? 2 : 1);
    }
    // Novelty: distance between the mean of the 3 s before and after each block
    const wn = Math.max(2, Math.round(3 / bs)), nov = new Float32Array(B);
    for (let i = wn; i <= B - wn; i++) {
      let d = 0;
      for (let j = 0; j < D; j++) { let a = 0, c = 0; for (let q = 1; q <= wn; q++) { a += z[(i - q) * D + j]; c += z[(i + q - 1) * D + j]; } d += ((a - c) / wn) ** 2; }
      nov[i] = Math.sqrt(d / D);
    }
    const valid = Array.from(nov.subarray(wn, B - wn + 1)), nm = meanOf(valid), ns = stdOf(valid), thr = nm + 0.8 * ns;
    const rad = Math.max(2, Math.round(2 / bs)), minGap = Math.round(4 / bs);
    for (let i = wn; i <= B - wn; i++) {
      let isMax = nov[i] > thr; for (let q = -rad; q <= rad && isMax; q++) if (q && nov[i + q] > nov[i]) isMax = false;
      if (!isMax) continue;
      if (changes.length && i - changes[changes.length - 1].i < minGap) { if (nov[i] > changes[changes.length - 1].v) changes[changes.length - 1] = { i, v: nov[i] }; continue; }
      changes.push({ i, v: nov[i] });
    }
    const vMax = Math.max(1e-6, ...changes.map(c => c.v));
    changes = changes.map(c => ({ t: c.i * bs, s: clamp((c.v - thr) / (vMax - thr + 1e-6) * 0.7 + 0.3) }));

    // Self-similarity of 2 s sequences (cosine on unit vectors)
    const u = new Float32Array(B * D);
    for (let b = 0; b < B; b++) { let n = 0; for (let j = 0; j < D; j++) n += z[b * D + j] ** 2; n = Math.sqrt(n) || 1; for (let j = 0; j < D; j++) u[b * D + j] = z[b * D + j] / n; }
    const L = Math.max(2, Math.round(2 / bs)), M = B - L + 1, sim = new Float32Array(M * M);
    const dot = (a, b) => { let s = 0; for (let j = 0; j < D; j++) s += u[a * D + j] * u[b * D + j]; return s; };
    for (let i = 0; i < M; i++) for (let j = i; j < M; j++) { let s = 0; for (let q = 0; q < L; q++) s += dot(i + q, j + q); sim[i * M + j] = sim[j * M + i] = s / L; }
    const sep = Math.round(4 / bs), samp = [];
    for (let i = 0; i < M; i += 2) for (let j = i + sep; j < M; j += 3) samp.push(sim[i * M + j]);
    const sthr = samp.length ? Math.max(0.45, pct(samp, 0.9)) : 0.8;
    const rep = new Float32Array(M);
    for (let i = 0; i < M; i++) { let c = 0; for (let j = 0; j < M; j++) if (Math.abs(i - j) >= sep && sim[i * M + j] > sthr) c++; rep[i] = c; }
    const repMax = Math.max(1, ...rep), es = Float32Array.from(en).sort(), e5 = pctSorted(es, 0.05), e95 = pctSorted(es, 0.97);
    const sc = new Float32Array(M);
    for (let i = 0; i < M; i++) { let e = 0; for (let q = 0; q < L; q++) e += en[i + q]; sc[i] = 0.55 * clamp((e / L - e5) / (e95 - e5 + 1e-6)) + 0.45 * rep[i] / repMax; }
    const sw = Math.max(1, Math.round(3 / bs)), sm = new Float32Array(M);
    for (let i = 0; i < M; i++) { let s = 0, c = 0; for (let q = -sw; q <= sw; q++) if (i + q >= 0 && i + q < M) { s += sc[i + q]; c++; } sm[i] = s / c; }
    let ci = 0; for (let i = 1; i < M; i++) if (sm[i] > sm[ci]) ci = i;
    let a = ci, b = ci; const lim = Math.round(30 / bs);
    while (a > 0 && sm[a - 1] > sm[ci] * 0.85 && b - a < lim) a--;
    while (b < M - 1 && sm[b + 1] > sm[ci] * 0.85 && b - a < lim) b++;
    while ((b - a + L) * bs < 4 && (a > 0 || b < M - 1)) { if (a > 0) a--; if (b < M - 1) b++; }
    // Where else does the climax pattern occur?
    const occ = []; let last = -1e9;
    for (let j = 0; j < M; j++) if (Math.abs(j - ci) >= sep && sim[ci * M + j] > sthr) { if (j - last > sep) occ.push(j * bs); last = j; }
    // Fingerprint: 16-band spectral profile + 16-step rhythm (one bar of 4 beats)
    const profile = new Array(NBND).fill(0);
    for (let q = a; q < b + L; q++) for (let j = 0; j < NBND; j++) profile[j] += raw[q * D + j];
    const pmn = Math.min(...profile), pmx = Math.max(...profile);
    const rhythm = new Array(16).fill(0), cnt = new Array(16).fill(0), bar = 4 * 60 / bpm / hopSec;
    for (let t = a * bf; t < (b + L) * bf && t < nF; t++) { const st = Math.floor(((t - a * bf) % bar) / bar * 16) % 16; rhythm[st] += onset[t]; cnt[st]++; }
    const rN = rhythm.map((v, i) => v / (cnt[i] || 1)), rmx = Math.max(1e-6, ...rN), rot = rN.indexOf(rmx);
    climax = {
      start: a * bs, end: (b + L) * bs, center: (ci + L / 2) * bs, repeats: occ.length, occurrences: occ,
      intensity: clamp((sm[ci] - meanOf(sm)) / (stdOf(sm) + 1e-6) / 3),
      profile: profile.map(v => (v - pmn) / (pmx - pmn || 1)),
      rhythm: rN.map((_, i) => rN[(i + rot) % 16] / rmx)
    };
  } else {
    let li = 0; for (let b = 1; b < B; b++) if (en[b] > en[li]) li = b;
    climax = { ...neutralFeatures(dur).climax, start: Math.max(0, (li - 2) * bs), end: Math.min(dur, (li + 3) * bs), center: (li + 0.5) * bs };
  }

  return { dur, loudDb, loud, dynRange, bpm, pulse, stability, beat, tempoFit, dance, valence, modeScore,
    mode: isMajor ? 'major' : 'minor', key, bright, centroid, changes, climax };
}

/* ---------- 4. Band events + which band dominates ---------- */
const fromSlider = v => 20 * Math.pow(1000, v / 1000);
const BANDS = ['low', 'mid', 'high'];
let tmr;
['c1', 'c2', 'sens'].forEach(id => $(id).addEventListener('input', () => {
  let v1 = +$('c1').value, v2 = +$('c2').value;
  if (id === 'c1' && v1 > v2 - 20) $('c1').value = v1 = v2 - 20;
  if (id === 'c2' && v2 < v1 + 20) $('c2').value = v2 = v1 + 20;
  $('o1').textContent = Math.round(fromSlider(v1)) + ' Hz'; $('o2').textContent = Math.round(fromSlider(v2)) + ' Hz';
  $('osens').textContent = (+$('sens').value).toFixed(1) + '×';
  clearTimeout(tmr); tmr = setTimeout(recompute, 80);
}));
$('c1').dispatchEvent(new Event('input'));

// Dominant band: per frame, which band is loudest after compensating for music's natural
// high-frequency roll-off (+4.5 dB/octave around 1 kHz), blended with the overall average.
function bandShares(edges, sr) {
  const { data, nF, rmsDb } = spec, comp = new Float32Array(NB);
  for (let k = 1; k < NB; k++) comp[k] = 4.5 * Math.log2(Math.max(20, k * sr / N) / 1000);
  const wins = [0, 0, 0], sums = [0, 0, 0]; let fr = 0;
  for (let t = 0; t < nF; t += 2) {
    if (rmsDb[t] < -55) continue; fr++;
    let best = 0, bv = -1e9;
    for (let b = 0; b < 3; b++) {
      const lo = edges[b], hi = Math.max(lo + 1, edges[b + 1]); let s = 0;
      for (let k = lo; k < hi; k++) s += data[t * NB + k] * 90 - 90 + comp[k];
      s /= (hi - lo); sums[b] += s; if (s > bv) { bv = s; best = b; }
    }
    wins[best]++;
  }
  if (!fr) return { low: 1 / 3, mid: 1 / 3, high: 1 / 3 };
  const avg = sums.map(s => s / fr), mx = Math.max(...avg), ex = avg.map(v => Math.exp((v - mx) / 4)), es = ex.reduce((a, b) => a + b, 0);
  const sh = wins.map((wn, i) => 0.5 * wn / fr + 0.5 * ex[i] / es);
  return { low: sh[0], mid: sh[1], high: sh[2] };
}

function recompute() {
  if (!spec || !feat) return;
  const sr = audio.sampleRate, nF = spec.nF, d = spec.data;
  const f1 = fromSlider(+$('c1').value), f2 = fromSlider(+$('c2').value);
  const bin = f => clamp(Math.round(f * N / sr), 1, NB - 1);
  const edges = [bin(20), bin(f1), bin(f2), Math.min(NB - 1, bin(20000))];
  const narrow = [0, 1, 2].filter(b => edges[b + 1] - edges[b] < 3);
  $('bandinfo').textContent = narrow.length ? 'Warning: a very narrow band may produce few events.' : '';
  $('bandinfo').classList.toggle('warn', narrow.length > 0);
  ev = {}; let raw95 = 0;
  BANDS.forEach((name, b) => {
    const lo = edges[b], hi = Math.max(lo + 1, edges[b + 1]);
    const e = new Float32Array(nF), cnt = new Float32Array(nF), cent = new Float32Array(nF);
    for (let t = 0; t < nF; t++) {
      let s = 0, c = 0, w = 0, wk = 0;
      for (let k = lo; k < hi; k++) { const v = d[t * NB + k]; s += v; if (v > 0.45) c++; w += v * v; wk += v * v * (k - lo); }
      e[t] = s / (hi - lo); cnt[t] = c; cent[t] = w > 0 ? wk / w / (hi - lo) : 0.5;
    }
    raw95 = Math.max(raw95, pct(e, 0.95));
    const p5 = pct(e, 0.05), p95 = pct(e, 0.95), rng = Math.max(1e-4, p95 - p5);
    const n = e.map(v => clamp((v - p5) / rng, 0, 1));
    const thr = pct(n, 0.5) + 0.15 / +$('sens').value;
    const out = []; let cur = null;
    for (let t = 0; t < nF; t++) {
      if (n[t] <= thr) continue;
      if (cur && t - cur.end - 1 <= 2) cur.end = t; else { cur = { start: t, end: t }; out.push(cur); }
    }
    const C = feat.climax;
    ev[name] = out.map(r => {
      let vc = 0, pk = 0, mn = 0, ct = 0, m = r.end - r.start + 1;
      for (let t = r.start; t <= r.end; t++) { vc += cnt[t]; pk = Math.max(pk, n[t]); mn += n[t] / m; ct += cent[t] / m; }
      const t0 = r.start * spec.hopSec;
      return { t: t0, dur: m * spec.hopSec, frames: m, vc, peak: pk, mean: mn, cent: ct, climax: t0 >= C.start && t0 <= C.end };
    });
  });
  silent = raw95 < 0.02;
  const sh = bandShares(edges, sr);
  feat.shares = sh; feat.dominant = Object.keys(sh).reduce((a, b) => sh[a] >= sh[b] ? a : b);
  updateReadout();
  setStatus(`${spec.dur.toFixed(1)} s · ${nF} frames · events: ${ev.low.length} low, ${ev.mid.length} mid, ${ev.high.length} high` + (silent ? ' · audio is silent, nothing to draw' : ''), silent);
  $('gen').disabled = false;
}

/* ---------- 5. Readout + overrides ---------- */
const fmtTime = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function setMetric(id, text, frac) { $('r' + id).textContent = text; const b = $('b' + id); if (b) b.style.width = Math.round(clamp(frac) * 100) + '%'; }

function effectiveFeatures() {
  const f = { ...feat, shares: { ...feat.shares } };
  if ($('danOv').checked) f.dance = +$('danS').value / 100;
  if ($('valOv').checked) f.valence = +$('valS').value / 100;
  if ($('bpmOv').checked) f.bpm = +$('bpmS').value;
  const dsel = $('domSel').value;
  if (dsel !== 'auto') { f.shares = { low: 0.2, mid: 0.2, high: 0.2 }; f.shares[dsel] = 0.6; f.dominant = dsel; }
  return f;
}

function updateReadout() {
  if (!feat) return;
  const f = effectiveFeatures();
  setMetric('Dur', `${fmtTime(f.dur)}  (${f.dur.toFixed(1)} s)`, f.dur / 360);
  setMetric('Loud', `${f.loudDb.toFixed(1)} dBFS`, f.loud);
  setMetric('Bpm', `${Math.round(f.bpm)} BPM${$('bpmOv').checked ? ' (set)' : ''}`, (f.bpm - 60) / 120);
  setMetric('Dance', `${f.dance.toFixed(2)}${$('danOv').checked ? ' (set)' : ''}`, f.dance);
  setMetric('Val', `${f.valence.toFixed(2)}${$('valOv').checked ? ' (set)' : ' (estimate)'}`, f.valence);
  setMetric('Chg', `${f.changes.length} significant change${f.changes.length === 1 ? '' : 's'}`, f.changes.length / 12);
  const C = f.climax;
  setMetric('Clx', `${fmtTime(C.start)}–${fmtTime(C.end)} · heard ${C.repeats + 1}×`, C.intensity);
  setMetric('Key', `${f.key}`, f.modeScore ?? 0.5);
  const sh = f.shares || { low: 0, mid: 0, high: 0 };
  $('rDom').textContent = `${f.dominant || '–'}${$('domSel').value !== 'auto' ? ' (set)' : ''}`;
  ['low', 'mid', 'high'].forEach(b => $('s' + b).style.flexGrow = Math.max(0.02, sh[b]));
  // keep manual sliders near the measured value until the user takes over
  if (!$('danOv').checked) $('danS').value = Math.round(feat.dance * 100);
  if (!$('valOv').checked) $('valS').value = Math.round(feat.valence * 100);
  if (!$('bpmOv').checked) $('bpmS').value = Math.round(feat.bpm);
}
[['danOv', 'danS'], ['valOv', 'valS'], ['bpmOv', 'bpmS']].forEach(([c, s]) => {
  $(c).addEventListener('change', () => { $(s).disabled = !$(c).checked; updateReadout(); });
  $(s).addEventListener('input', updateReadout);
});
$('domSel').addEventListener('change', updateReadout);

/* ---------- 6. Colours ---------- */
const PRESETS = {
  'Kandinsky': ['#2E7DB5', '#E4574A', '#A9D5C0', '#B9A6D6', '#D1246E', '#E3BE72', '#26242E', '#EFE7D3'],
  'My palette': ['#1A3E91', '#8951B6', '#37B7C3', '#85BB4F', '#FFAB5B', '#FF6BBD', '#2A2446', '#EFE7D3']
};
const pids = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'bg'];
function applyPreset() { const p = PRESETS[$('preset').value]; if (p) pids.forEach((id, i) => $(id).value = p[i]); }
$('preset').onchange = applyPreset;
pids.forEach(id => $(id).addEventListener('input', () => $('preset').value = 'Custom'));
applyPreset();
const getPal = () => ({ low: [$('p0').value, $('p1').value], mid: [$('p2').value, $('p3').value], high: [$('p4').value, $('p5').value], mold: $('p6').value, bg: $('bg').value });

/* ---------- 7. View mode + canvas presets ---------- */
const getMode = () => document.querySelector('input[name="mode"]:checked').value;
function syncMode() {
  const tl = getMode() === 'timeline';
  $('tlOpts').hidden = !tl;
}
document.querySelectorAll('input[name="mode"]').forEach(r => r.addEventListener('change', syncMode));
$('dens').addEventListener('input', () => $('odens').textContent = (+$('dens').value).toFixed(2) + '×');
$('wrap').addEventListener('input', () => $('owrap').textContent = $('wrap').value + '%');

// Size: W / H in inches, cm or px + a print resolution. Output pixels = size × dpi.
// Compositions are laid out at 160 "design pixels" per inch and drawn dpi/160× larger (pxScale),
// so the same print size looks the same at any dpi. In px mode, pxScale = 1 (the old behaviour).
const DESIGN_PPI = 160;
const toPx = (v, u, dpi) => u === 'px' ? v : u === 'in' ? v * dpi : v / 2.54 * dpi;
const fromPx = (px, u, dpi) => u === 'px' ? px : u === 'in' ? px / dpi : px / dpi * 2.54;
const fmtU = (v, u) => u === 'px' ? Math.round(v) : +v.toFixed(2);
const getDpi = () => clamp(+$('dpi').value || 300, 72, 1200);
let curUnit = $('unit').value;
function pxSize() {
  const u = $('unit').value, dpi = getDpi();
  return { W: Math.round(toPx(+$('w').value, u, dpi)), H: Math.round(toPx(+$('h').value, u, dpi)), dpi, k: u === 'px' ? 1 : dpi / DESIGN_PPI };
}
function syncSize() {
  const { W, H, dpi } = pxSize(), u = $('unit').value;
  const inch = px => (px / dpi).toFixed(2);
  $('pxInfo').textContent = u === 'px' ? `Prints at ${inch(W)} × ${inch(H)} in at ${dpi} dpi` : `Exports ${W} × ${H} px at ${dpi} dpi`;
}
$('unit').addEventListener('change', () => {
  const u = $('unit').value, dpi = getDpi();
  ['w', 'h'].forEach(id => { $(id).value = fmtU(fromPx(toPx(+$(id).value, curUnit, dpi), u, dpi), u); $(id).step = u === 'px' ? 10 : 0.1; $(id).min = u === 'px' ? 100 : 0.1; });
  curUnit = u; syncSize();
});
['w', 'h', 'dpi'].forEach(id => $(id).addEventListener('input', syncSize));
document.querySelectorAll('[data-size]').forEach(b => b.onclick = () => {
  const [w, h] = b.dataset.size.split('x').map(Number), u = $('unit').value, dpi = getDpi();   // presets are inches
  $('w').value = fmtU(fromPx(w * dpi, u, dpi), u); $('h').value = fmtU(fromPx(h * dpi, u, dpi), u); syncSize();
});
document.querySelectorAll('input[name="mode"]').forEach(r => r.addEventListener('change', syncSize));
const getFillMode = () => document.querySelector('input[name="fillMode"]:checked').value;
syncMode(); syncSize();

/* ---------- 8. Generate + export ---------- */
$('gen').onclick = () => {
  if (!ev || !feat) return;
  const { W, H, dpi, k } = pxSize(), mode = getMode();
  if (!(W >= 100 && H >= 100)) { setStatus('Width and height must be at least 100 px (check the size and dpi).', true); return; }
  if ((W > 8000 || H > 8000) && !confirm(`That is ${W} × ${H} px. Very large canvases may run out of memory or fail to export. Continue?`)) return;
  if (silent) { setStatus('Audio is silent: nothing to draw.', true); return; }
  if (!ev.low.length && !ev.mid.length && !ev.high.length) { setStatus('No events found. Try raising Sensitivity.', true); return; }
  const seed = $('lock').checked && /^\d+$/.test($('seed').value) ? +$('seed').value : crypto.getRandomValues(new Uint32Array(1))[0];
  $('seed').value = seed;
  setStatus('Drawing…'); $('gen').disabled = true;
  setTimeout(() => {
    try {
      const out = Illus.render({
        seed, W, H, mode,
        dens: +$('dens').value, wrapP: +$('wrap').value / 100, mold: $('moldOn').checked,
        musicColour: $('musicCol').checked, pal: getPal(), ev, feat: effectiveFeatures(),
        pxScale: k, transparent: $('transp').checked, fillMode: getFillMode()
      });
      lastDpi = dpi;
      // checkerboard behind the preview so transparency is visible (not part of the export)
      const cv = document.querySelector('#stage canvas');
      if (cv) cv.style.background = $('transp').checked ? 'repeating-conic-gradient(#ddd 0 25%, #fff 0 50%) 0 0 / 20px 20px' : '';
      $('dl').disabled = false;
      setStatus(`${mode === 'timeline' ? `Timeline · ${out.rows} rows × ${out.secPerRow.toFixed(1)} s` : 'Amalgamated'} · ${out.W}×${out.H}px (${(out.W / dpi).toFixed(2)}×${(out.H / dpi).toFixed(2)} in at ${dpi} dpi) · seed ${seed}`);
    } catch (err) { console.error(err); setStatus('Drawing failed: ' + err.message, true); }
    $('gen').disabled = false;
  }, 20);
};
let lastDpi = 300;
$('dl').onclick = () => Illus.save(`kandinsky-${getMode()}-${$('seed').value}`, lastDpi);

})();
