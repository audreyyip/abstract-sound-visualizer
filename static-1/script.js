'use strict';
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const LOW_SCALE = 0.45

/* ---------- 1. Audio input ---------- */
let audio = null, spec = null, ev = null, silent = false, rec = null;
const N = 2048, NB = N / 2 + 1;

function setStatus(t, warn) { const s = $('status'); s.textContent = t; s.classList.toggle('warn', !!warn); }

$('file').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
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
    analyse({ samples: m, sampleRate: buf.sampleRate });
  } catch (err) { setStatus('Could not read that file. Try a standard mp3, wav, m4a or ogg.', true); }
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
  audio = a; spec = null; $('gen').disabled = true; $('dl').disabled = true;
  const hop = a.samples.length / 1024 > 14000 ? 2048 : 1024;
  const nF = Math.max(0, Math.floor((a.samples.length - N) / hop) + 1);
  if (nF < 2) { setStatus('That clip is too short to analyse.', true); return; }
  const data = new Float32Array(nF * NB), re = new Float32Array(N), im = new Float32Array(N);
  for (let t = 0; t < nF; t++) {
    const o = t * hop;
    for (let i = 0; i < N; i++) { re[i] = a.samples[o + i] * hann[i]; im[i] = 0; }
    fft(re, im);
    for (let k = 0; k < NB; k++) {
      const db = 20 * Math.log10(Math.hypot(re[k], im[k]) / (N / 4) + 1e-9);
      data[t * NB + k] = clamp((db + 90) / 90, 0, 1);
    }
    if (t % 400 === 0) { setStatus(`Analysing… ${Math.round(100 * t / nF)}%`); await new Promise(r => setTimeout(r)); }
  }
  spec = { data, nF, hop, hopSec: hop / a.sampleRate, dur: a.samples.length / a.sampleRate };
  recompute();
}

/* ---------- 3. Band energy and events ---------- */
const fromSlider = v => 20 * Math.pow(1000, v / 1000);
const pct = (arr, p) => { const s = Float32Array.from(arr).sort(); return s[Math.floor(p * (s.length - 1))]; };
const BANDS = ['low', 'mid', 'high'];
let tmr;
['c1', 'c2', 'sens'].forEach(id => $(id).addEventListener('input', () => {
  let v1 = +$('c1').value, v2 = +$('c2').value;
  if (id === 'c1' && v1 > v2 - 20) $('c1').value = v1 = v2 - 20;
  if (id === 'c2' && v2 < v1 + 20) $('c2').value = v2 = v1 + 20;
  $('o1').textContent = Math.round(fromSlider(v1)) + ' Hz'; $('o2').textContent = Math.round(fromSlider(v2)) + ' Hz';
  clearTimeout(tmr); tmr = setTimeout(recompute, 80);
}));
$('c1').dispatchEvent(new Event('input'));

function recompute() {
  if (!spec) return;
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
    ev[name] = out.map(r => {
      let vc = 0, pk = 0, mn = 0, ct = 0, m = r.end - r.start + 1;
      for (let t = r.start; t <= r.end; t++) { vc += cnt[t]; pk = Math.max(pk, n[t]); mn += n[t] / m; ct += cent[t] / m; }
      return { t: r.start * spec.hopSec, dur: m * spec.hopSec, frames: m, vc, peak: pk, mean: mn, cent: ct };
    });
  });
  silent = raw95 < 0.02;
  setStatus(`${spec.dur.toFixed(1)} s · ${nF} frames · events: ${ev.low.length} low, ${ev.mid.length} mid, ${ev.high.length} high` + (silent ? ' · audio is silent, nothing to draw' : ''), silent);
  $('gen').disabled = false;
}

/* ---------- 4. Seeded random helpers & colour ---------- */
function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const hex2rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const mix = (h, tgt, t) => { const a = hex2rgb(h), b = hex2rgb(tgt); return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',')})`; };

const PRESETS = {
  'Kandinsky': ['#2E7DB5', '#E4574A', '#A9D5C0', '#B9A6D6', '#D1246E', '#E3BE72', '#EFE7D3'],
  'My palette': ['#1A3E91', '#8951B6', '#37B7C3', '#85BB4F', '#FFAB5B', '#FF6BBD', '#EFE7D3']
};
const pids = ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'bg'];
function applyPreset() { const p = PRESETS[$('preset').value]; if (p) pids.forEach((id, i) => $(id).value = p[i]); }
$('preset').onchange = applyPreset;
pids.forEach(id => $(id).addEventListener('input', () => $('preset').value = 'Custom'));
applyPreset();
const getPal = () => ({ low: [$('p0').value, $('p1').value], mid: [$('p2').value, $('p3').value], high: [$('p4').value, $('p5').value], bg: $('bg').value });

/* ---------- 5/6. Composition ---------- */
function smoothClosed(c, pts) {
  const n = pts.length; c.beginPath();
  c.moveTo((pts[n - 1].x + pts[0].x) / 2, (pts[n - 1].y + pts[0].y) / 2);
  for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; c.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2); }
  c.closePath();
}
const split = list => {
  const s = [...list].sort((a, b) => b.peak * b.dur - a.peak * a.dur), k = Math.max(1, Math.ceil(s.length * 0.3));
  return [s.slice(0, k), s.slice(k)];
};

function compose(seed) {
  const R = mulberry32(seed), rr = (a, b) => a + R() * (b - a), ri = (a, b) => Math.floor(rr(a, b + 1)), pick = a => a[Math.floor(R() * a.length)];
  const gauss = () => Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(2 * Math.PI * R());
  const W = +$('w').value, H = +$('h').value, S = Math.sqrt(W * H) / 1000, A = W * H / 1e6, dens = +$('dens').value, wrapP = +$('wrap').value / 100;
  const P = getPal(), cv = $('cv'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d');

  // Low circles
  const circles = [], [lM, lm] = split(ev.low);
  lM.slice(0, Math.ceil(6 * A * dens) + 2).forEach(e => {
    const r = S * (45 + 170 * e.peak + 40 * Math.min(1, e.dur)) * LOW_SCALE * rr(0.8, 1.1), q = R();
    circles.push({ x: rr(-0.03 * W, 1.03 * W), y: rr(-0.03 * H, 1.03 * H), r, col: pick(P.low), style: q < 0.08 ? 'void' : q < 0.3 ? 'rings' : 'flat', back: R() < 0.5, a: 1 });
  });
  const majors = circles.slice();
  lm.slice(0, Math.ceil(20 * A * dens)).forEach(e => {
    const an = majors.length ? pick(majors) : null, r = S * (6 + 28 * e.peak);
    circles.push({ x: an ? an.x + gauss() * an.r * 0.7 : rr(0, W), y: an ? an.y + gauss() * an.r * 0.7 : rr(0, H), r, col: pick(P.low), style: 'flat', back: false, a: 0.8 });
  });

  // High clusters (grouped by dominant frequency region + duration = recurring sounds)
  const groups = {};
  ev.high.forEach(e => { const k = Math.min(3, Math.floor(e.cent * 4)) + '-' + (e.dur < 0.1 ? 0 : e.dur < 0.4 ? 1 : 2); (groups[k] = groups[k] || []).push(e); });
  const gl = Object.values(groups).map(g => ({ n: g.length, dur: g.reduce((a, e) => a + e.dur, 0) / g.length, score: g.reduce((a, e) => a + e.peak * e.dur, 0) })).sort((a, b) => b.score - a.score);
  const gk = Math.max(1, Math.ceil(gl.length * 0.3)), clusters = [];
  const addMarks = (cl, n, k, a) => {
    const f = Math.min(1, cl.dur / 0.6);
    for (let i = 0; i < n; i++) {
      const q = R(), type = q < 0.7 * (1 - f) + 0.1 ? 'dot' : q < 0.7 * (1 - f) + 0.1 + 0.5 * f + 0.15 ? 'dash' : 'curve';
      cl.marks.push({ x: cl.x + gauss() * cl.sig, y: cl.y + gauss() * cl.sig, type, len: cl.len * rr(0.6, 1.4) * k, ang: cl.ang + rr(-0.5, 0.5), sz: S * rr(2, 8) * k, col: cl.col, a, bend: rr(-1, 1) });
    }
  };
  gl.slice(0, gk).slice(0, Math.ceil(10 * A * dens) + 2).forEach(g => {
    const cl = { x: rr(0, W), y: rr(0, H), dur: g.dur, sig: S * (25 + 90 * Math.min(1, g.dur)), len: S * (8 + 45 * Math.min(1, g.dur)), ang: rr(0, Math.PI), col: pick(P.high), marks: [] };
    cl.r = cl.sig * 1.6; addMarks(cl, Math.min(180, Math.ceil((5 + g.n * 2) * dens)), 1, 1); clusters.push(cl);
  });
  gl.slice(gk).forEach(g => { if (clusters.length) addMarks(pick(clusters), Math.min(30, 2 + g.n), 0.7, 0.75); });

  // Mid shapes
  const anchors = [...majors, ...clusters];
  let mid = [...ev.mid].sort((a, b) => a.t - b.t); const merged = [];
  mid.forEach(e => {
    const p = merged[merged.length - 1];
    if (p && e.dur < 0.15 && e.t - (p.t + p.dur) < 0.6) { p.dur = e.t + e.dur - p.t; p.vc += e.vc; p.peak = Math.max(p.peak, e.peak); } else merged.push({ ...e });
  });
  const maxVc = Math.max(1, ...merged.map(e => e.vc)), [mM, mm] = split(merged);
  const shapes = [];
  const mk = (e, minor) => {
    const score = 0.6 * Math.log1p(e.vc) / Math.log1p(maxVc) + 0.4 * Math.min(1, e.dur / 3);
    let size = S * (40 + 260 * score) * (minor ? 0.45 : 1);
    const an = anchors.length && (minor || R() < wrapP) ? pick(anchors) : null, pts = [];
    if (R() < 0.5) {            // blob
      const n = ri(7, 11), gap = S * 14;
      let cx = rr(0, W), cy = rr(0, H);
      if (an) { const a = rr(0, 6.28), off = an.r + size * 0.35; cx = an.x + Math.cos(a) * off; cy = an.y + Math.sin(a) * off; }
      for (let i = 0; i < n; i++) {
        const a = i * 2 * Math.PI / n, r = size * rr(0.6, 1.25); let x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        if (an) { const dx = x - an.x, dy = y - an.y, d = Math.hypot(dx, dy) || 1, m = an.r + gap; if (d < m) { x = an.x + dx / d * m; y = an.y + dy / d * m; } }
        pts.push({ x, y });
      }
    } else {                    // ribbon
      const M = 22, w0 = size * 0.28, L = [], Rt = [];
      let x = rr(0, W), y = rr(0, H), ang = rr(0, 6.28), a0 = rr(0, 6.28), da = rr(1.5, 4) / M * (R() < 0.5 ? 1 : -1), ph = rr(0, 6), cl = [];
      for (let i = 0; i <= M; i++) {
        if (an) { const rad = an.r + S * 14 + w0; cl.push({ x: an.x + Math.cos(a0 + i * da) * rad * rr(0.97, 1.05), y: an.y + Math.sin(a0 + i * da) * rad * rr(0.97, 1.05) }); }
        else { cl.push({ x, y }); ang += rr(-0.55, 0.55); x += Math.cos(ang) * size * 3.2 / M; y += Math.sin(ang) * size * 3.2 / M; }
      }
      cl.forEach((p, i) => {
        const q = cl[Math.min(M, i + 1)], o = cl[Math.max(0, i - 1)], tx = q.x - o.x, ty = q.y - o.y, tl = Math.hypot(tx, ty) || 1;
        let w = w0 * (0.6 + 0.4 * Math.sin(i * 0.5 + ph)); if (i > M * 0.8) w *= 1 - (i - M * 0.8) / (M * 0.2) * 0.75;
        L.push({ x: p.x - ty / tl * w, y: p.y + tx / tl * w }); Rt.push({ x: p.x + ty / tl * w, y: p.y - tx / tl * w });
      });
      pts.push(...L, ...Rt.reverse());
    }
    const fill = pick(P.mid), xs = pts.map(p => p.x), ys = pts.map(p => p.y);
    shapes.push({ pts, fill, line: R() < 0.5 ? mix(fill, '#000000', 0.45) : mix(fill, '#ffffff', 0.55), pat: R() < 0.5 ? pick(['echo', 'dots', 'hatch', 'stripes', 'eyes']) : null, a: minor ? 0.85 : 1,
      bb: { x: Math.min(...xs), y: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) } });
  };
  mM.slice(0, Math.ceil(10 * A * dens) + 2).forEach(e => mk(e, false));
  mm.slice(0, Math.ceil(30 * A * dens)).forEach(e => mk(e, true));

  /* ---------- Render: bg, back circles, mid, front circles, high ---------- */
  c.fillStyle = P.bg; c.fillRect(0, 0, W, H);
  const drawCircle = o => {
    c.globalAlpha = o.a;
    if (o.style === 'void') {
      c.fillStyle = 'o.col'; c.beginPath(); c.arc(o.x, o.y, o.r, 0, 6.28); c.fill();
      c.fillStyle = pick(P.high); for (let i = 0, n = ri(3, 7); i < n; i++) { c.beginPath(); c.arc(o.x + gauss() * o.r * 0.3, o.y + gauss() * o.r * 0.3, S * rr(2, 5), 0, 6.28); c.fill(); }
    } else if (o.style === 'rings') {
      const n = ri(3, 6);
      for (let k = n; k >= 1; k--) { c.fillStyle = k % 2 ? o.col : mix(o.col, '#ffffff', 0.6); c.strokeStyle = mix(o.col, '#000000', 0.4); c.lineWidth = S * 1.5; c.beginPath(); c.arc(o.x, o.y, o.r * k / n, 0, 6.28); c.fill(); c.stroke(); }
    } else { c.fillStyle = o.col; c.beginPath(); c.arc(o.x, o.y, o.r, 0, 6.28); c.fill(); }
    c.globalAlpha = 1;
  };
  circles.filter(o => o.back).forEach(drawCircle);

  shapes.forEach(s => {
    c.globalAlpha = s.a; c.fillStyle = s.fill; c.strokeStyle = s.line; c.lineWidth = S * 3; c.lineJoin = 'round';
    smoothClosed(c, s.pts); c.fill();
    if (s.pat) {
      c.save(); c.clip(); const b = s.bb; c.fillStyle = s.line; c.strokeStyle = s.line;
      if (s.pat === 'echo') { const g = S * 7; c.lineWidth = 2 * (g + S * 2.5); c.stroke(); c.strokeStyle = s.fill; c.lineWidth = 2 * g; c.stroke(); }
      else if (s.pat === 'dots') { const st = S * 14; for (let x = b.x; x < b.x2; x += st) for (let y = b.y; y < b.y2; y += st) { c.beginPath(); c.arc(x + rr(-2, 2) * S, y + rr(-2, 2) * S, S * 2.2, 0, 6.28); c.fill(); } }
      else if (s.pat === 'hatch' || s.pat === 'stripes') {
        const th = s.pat === 'hatch', st = S * (th ? 10 : 22), h = b.y2 - b.y; c.lineWidth = S * (th ? 1.6 : 9); if (!th) c.globalAlpha = s.a * 0.4;
        c.beginPath(); for (let x = b.x - h; x < b.x2; x += st) { c.moveTo(x, b.y2); c.lineTo(x + h, b.y); } c.stroke();
      } else {
        c.lineWidth = S * 2.5;
        for (let i = 0, n = ri(3, 6); i < n; i++) {
          const x = rr(b.x, b.x2), y = rr(b.y, b.y2), r = S * rr(10, 22);
          c.beginPath(); c.arc(x, y, r, 0, 6.28); c.stroke(); c.beginPath(); c.arc(x, y, r * 0.3, 0, 6.28); c.fill();
        }
      }
      c.restore(); c.globalAlpha = s.a; smoothClosed(c, s.pts);
    }
    c.stroke();
  });
  c.globalAlpha = 1;
  circles.filter(o => !o.back).forEach(drawCircle);

  c.lineCap = 'round';
  clusters.forEach(cl => cl.marks.forEach(m => {
    c.globalAlpha = m.a; c.fillStyle = c.strokeStyle = m.col;
    if (m.type === 'dot') { c.beginPath(); c.arc(m.x, m.y, m.sz, 0, 6.28); c.fill(); return; }
    c.lineWidth = Math.max(1, m.sz * 0.6); c.beginPath(); c.moveTo(m.x, m.y);
    const ex = m.x + Math.cos(m.ang) * m.len, ey = m.y + Math.sin(m.ang) * m.len;
    if (m.type === 'dash') c.lineTo(ex, ey); else c.quadraticCurveTo((m.x + ex) / 2 - Math.sin(m.ang) * m.len * m.bend * 0.6, (m.y + ey) / 2 + Math.cos(m.ang) * m.len * m.bend * 0.6, ex, ey);
    c.stroke();
  }));
  c.globalAlpha = 1;
}

/* ---------- 7. UI wiring & export ---------- */
$('gen').onclick = () => {
  if (!ev) return;
  const W = +$('w').value, H = +$('h').value;
  if (!(W >= 100 && H >= 100)) { setStatus('Width and height must be at least 100 px.', true); return; }
  if ((W > 6000 || H > 6000) && !confirm('Very large canvases may run out of memory or fail to export. Continue?')) return;
  if (silent) { setStatus('Audio is silent: nothing to draw.', true); return; }
  if (!ev.low.length && !ev.mid.length && !ev.high.length) { setStatus('No events found. Try raising Sensitivity.', true); return; }
  let seed = $('lock').checked && /^\d+$/.test($('seed').value) ? +$('seed').value : crypto.getRandomValues(new Uint32Array(1))[0];
  $('seed').value = seed;
  compose(seed); $('dl').disabled = false;
};
$('dl').onclick = () => {
  $('cv').toBlob(b => {
    if (!b) { setStatus('Export failed. The canvas may be too large.', true); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `kandinsky-${$('seed').value}.png`; a.click();
  }, 'image/png');
};
