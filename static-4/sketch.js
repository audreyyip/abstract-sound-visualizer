/* =====================================================================
   sketch.js — p5.js renderer (global mode, static: noLoop)
   Illus.render(params) draws one composition; Illus.save(name) exports PNG.
   ===================================================================== */
let cnv;

function setup() {
  pixelDensity(1);                       // exported PNG = exact pixel size chosen
  cnv = createCanvas(900, 900);
  cnv.parent('stage');
  noLoop();
  background('#EFE7D3');
  noStroke(); fill(38, 36, 46, 90);
  textAlign(CENTER, CENTER); textSize(15);
  text('Load audio, then Generate illustration', width / 2, height / 2);
}
function draw() {}

const Illus = (() => {
  'use strict';
  const TAU = Math.PI * 2;
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const smooth = (v, a, b) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

  /* ---------- seeded random ---------- */
  function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  /* ---------- colour helpers ---------- */
  const hex2rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const rgb2hex = c => '#' + c.map(v => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
  const mixHex = (a, b, t) => { const x = hex2rgb(a), y = hex2rgb(b); return rgb2hex(x.map((v, i) => v + (y[i] - v) * t)); };
  function hex2hsl(h) {
    const [r, g, b] = hex2rgb(h).map(v => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
    if (mx === mn) return [0, 0, l];
    const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    let hh = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [hh * 60, s, l];
  }
  function hsl2hex(hh, s, l) {
    hh = ((hh % 360) + 360) % 360; s = clamp(s); l = clamp(l);
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((hh / 60) % 2 - 1)), m = l - c / 2;
    const [r, g, b] = hh < 60 ? [c, x, 0] : hh < 120 ? [x, c, 0] : hh < 180 ? [0, c, x] : hh < 240 ? [0, x, c] : hh < 300 ? [x, 0, c] : [c, 0, x];
    return rgb2hex([r + m, g + m, b + m].map(v => v * 255));
  }
  const lerpHue = (a, b, t) => { const d = ((b - a + 540) % 360) - 180; return a + d * t; };
  const C = (hex, a = 1) => { const c = color(hex); c.setAlpha(255 * a); return c; };

  /* Valence + danceability → colour range.
     Low range: every hue is pulled toward one anchor hue (cohesive, near-monotone, tonal).
     High range: saturation lifts and extra hue-rotated colours join each band. */
  function buildPalette(base, F, on, R) {
    const dom = F.dominant || 'mid';
    const out = { low: [...base.low], mid: [...base.mid], high: [...base.high], bg: base.bg, range: 0.5 };
    let ink = base.mold;                                  // the 7th swatch is now the ink colour (lines, baselines, motif)
    if (on) {
      const cr = clamp(0.55 * F.valence + 0.45 * F.dance); out.range = cr;
      const anchor = hex2hsl(base[dom][0]);
      const tf = hex => {
        let [h, s, l] = hex2hsl(hex);
        // low valence: ONLY the hue range narrows (hues pulled toward one anchor); saturation, lightness and paper stay as chosen
        if (cr < 0.5) { const p = (0.5 - cr) / 0.5; h = lerpHue(h, anchor[0], Math.min(1, p * 1.7)); }
        else { const e = (cr - 0.5) / 0.5; s = Math.min(1, s * (1 + 0.3 * e) + 0.05 * e); }
        return hsl2hex(h, s, l);
      };
      ['low', 'mid', 'high'].forEach(b => { out[b] = out[b].map(tf); });
      ink = tf(ink);
      if (cr > 0.5) {
        const e = (cr - 0.5) / 0.5, add = Math.round(e * 2.6);
        ['low', 'mid', 'high'].forEach(b => {
          for (let i = 0; i < add; i++) {
            const [h, s, l] = hex2hsl(out[b][Math.floor(R() * out[b].length)]);
            out[b].push(hsl2hex(h + (R() < 0.5 ? -1 : 1) * (35 + R() * 120), Math.max(s, 0.55 + 0.3 * e), clamp(l + (R() - 0.5) * 0.2, 0.3, 0.72)));
          }
        });
      }
    }
      // mold colour comes from the dominant band: the deeper of that band's two colours, so the cells read on paper
    const pair = out[dom].slice(0, 2);
    out.mold = pair.reduce((a, b) => hex2hsl(b)[2] < hex2hsl(a)[2] ? b : a);
    out.all = [...out.low, ...out.mid, ...out.high];
    out.ink = ink;
    return out;
  }

  /* ---------- static mold (physarum, after mold.js) ----------
     Agents sense a trail map with three sensors (left / front / right), steer toward
     the strongest trail, deposit, and the map diffuses + decays. The final strand
     positions are drawn as round cells. BPM → cell radius; significant changes →
     more colonies, wider sensor angle and random turns (= more branches). */
  function growMold(o, R) {
    const g = o.cell, gw = Math.ceil(o.W / g), gh = Math.ceil(o.H / g);
    let trail = new Float32Array(gw * gh), tmp = new Float32Array(gw * gh);
    const ag = [];
    o.seeds.forEach(s => { for (let i = 0; i < o.perSeed; i++) { const a = R() * TAU, d = R() * s.spread; ag.push({ x: s.x + Math.cos(a) * d, y: s.y + Math.sin(a) * d, h: R() * TAU, b: s.b }); } });
    const sense = (x, y) => { const ix = (x / g) | 0, iy = (y / g) | 0; return ix < 0 || iy < 0 || ix >= gw || iy >= gh ? -1 : trail[iy * gw + ix]; };
    const pts = [], recStart = Math.floor(o.steps * 0.4), sa = o.sensorAngle, ra = o.rotAngle, sd = o.sensorDist, sp = o.speed;
    for (let step = 0; step < o.steps; step++) {
      const rec = step >= recStart && step % o.recEvery === 0;
      for (const a of ag) {
        const f = sense(a.x + Math.cos(a.h) * sd, a.y + Math.sin(a.h) * sd);
        const l = sense(a.x + Math.cos(a.h - sa) * sd, a.y + Math.sin(a.h - sa) * sd);
        const r = sense(a.x + Math.cos(a.h + sa) * sd, a.y + Math.sin(a.h + sa) * sd);
        if (f > l && f > r) { /* keep heading */ }
        else if (f < l && f < r) a.h += R() < 0.5 ? ra : -ra;
        else if (l > r) a.h -= ra;
        else if (r > l) a.h += ra;
        if (R() < o.turnRand) a.h += (R() - 0.5) * ra * 2.5;
        let nx = a.x + Math.cos(a.h) * sp, ny = a.y + Math.sin(a.h) * sp; const b = a.b;
        if (nx < b.x || nx > b.x + b.w || ny < b.y || ny > b.y + b.h) { a.h = R() * TAU; nx = clamp(nx, b.x, b.x + b.w); ny = clamp(ny, b.y, b.y + b.h); }
        a.x = nx; a.y = ny;
        const ix = (nx / g) | 0, iy = (ny / g) | 0; if (ix >= 0 && iy >= 0 && ix < gw && iy < gh) trail[iy * gw + ix] += 1;
        if (rec) pts.push(a.x, a.y, sense(a.x, a.y));
      }
      if (step % 2 === 1) {                // diffuse (3×3 mean) + decay
        for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
          let s = 0, c = 0;
          for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= gh) continue; for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= gw) continue; s += trail[yy * gw + xx]; c++; } }
          tmp[y * gw + x] = s / c * 0.86;
        }
        [trail, tmp] = [tmp, trail];
      }
    }
    return pts;
  }

  /* ---------- drawing primitives ---------- */
  function smoothPath(ctx, pts) {
    const n = pts.length; ctx.beginPath();
    ctx.moveTo((pts[n - 1].x + pts[0].x) / 2, (pts[n - 1].y + pts[0].y) / 2);
    for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; ctx.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2); }
    ctx.closePath();
  }
  function polyPath(ctx, pts) { ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath(); }

  /* ================================================================== */
  function render(P) {
    const R = mulberry32(P.seed);
    const rr = (a, b) => a + R() * (b - a), ri = (a, b) => Math.floor(rr(a, b + 1)), pick = a => a[Math.floor(R() * a.length)];
    const gauss = () => Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(TAU * R());
    const wpick = items => { const tot = items.reduce((s, it) => s + it[1], 0); let q = R() * tot; for (const it of items) { q -= it[1]; if (q <= 0) return it[0]; } return items[0][0]; };
    const F = P.feat, ev = P.ev, timeline = P.mode === 'timeline';

    /* ---- geometry ---- */
    // K = output pixels per design pixel. Layout is computed in design pixels (160 per inch, the scale the
    // compositions were tuned at) and drawn K× larger, so a 7×10 in print looks the same at 150 or 300 dpi.
    const K = P.pxScale || 1;
    let W = P.W, H = P.H, TL = null;
    if (timeline) {
      // The page size is fixed and the song is spread over it. The page shape sets the number of rows
      // (each row ≈ 0.17 × the inner width tall, as in Succession); seconds per row = duration ÷ rows,
      // so a long song packs more seconds into each row and a short song fewer (never under ~4 s per row).
      const m = Math.round(W * 0.06), iw = W - 2 * m, ih = H - 2 * m;
      const rows = Math.max(1, Math.min(Math.round(ih / (iw * 0.17)), Math.ceil(F.dur / 4)));
      const rowH = ih / rows;
      TL = { m, rows, rowH, iw, sec: F.dur / rows };
      TL.tick = TL.sec <= 12 ? 1 : TL.sec <= 40 ? 5 : 10;      // tick spacing (s) follows the row length
      TL.row = t => Math.min(rows - 1, Math.max(0, Math.floor(t / TL.sec)));
      TL.x = t => m + ((t - TL.row(t) * TL.sec) / TL.sec) * TL.iw;
      TL.y = t => m + TL.row(t) * rowH;
    }
    resizeCanvas(W, H);
    const ctx = drawingContext;
    const S = timeline ? TL.rowH / 170 : Math.sqrt(W * H) / 1000, A = W * H / (K * K * 1e6);

    /* ---- music → visual modifiers ---- */
    const dance = F.dance, loud = F.loud, sh = F.shares || { low: 1 / 3, mid: 1 / 3, high: 1 / 3 };
    const bias = {}; ['low', 'mid', 'high'].forEach(b => bias[b] = clamp(0.25 + 3.2 * sh[b], 0.25, 3.0));
    const durF = clamp(0.55 + 0.45 * Math.log2(1 + F.dur / 60), 0.5, 1.9);       // amalgamated only
    const loudScale = 0.8 + 0.45 * loud;
    const dens = P.dens * (0.5 + 0.85 * dance) * (0.8 + 0.3 * loud) * (timeline ? 1 : durF);
    const lw = S * (1.6 + 2.6 * loud);                                           // outline weight
    const pal = buildPalette(P.pal, F, P.musicColour, R);
    const Cx = F.climax;
    const CLX = 1.6;                                   // climax shapes are drawn this much larger

    // shape vocabularies unlock with danceability
    const lowKinds = [['circle', 1], ['square', smooth(dance, 0.3, 0.6) * 0.45], ['semi', smooth(dance, 0.25, 0.55) * 0.35], ['tri', smooth(dance, 0.45, 0.75) * 0.35]];
    const midKinds = [['blob', 1], ['ribbon', 0.9], ['crescent', smooth(dance, 0.3, 0.6) * 0.45], ['otri', smooth(dance, 0.4, 0.65) * 0.55], ['spiky', smooth(dance, 0.5, 0.78) * 1.1]];
    const highKinds = f => [['dot', 0.7 * (1 - f) + 0.1], ['dash', 0.5 * f + 0.15], ['curve', 0.35], ['cross', smooth(dance, 0.35, 0.6) * 0.3], ['tri', smooth(dance, 0.4, 0.7) * 0.3], ['zig', smooth(dance, 0.5, 0.8) * 0.45], ['sq', smooth(dance, 0.55, 0.85) * 0.25]];

    const lowShapes = [], midShapes = [], marks = [], accents = [], emblems = [], decor = [];

    /* ---- shape factories ---- */
    const lowShape = (x, y, r, e, extra = {}) => {
      const kind = wpick(lowKinds), q = R();
      return { x, y, r, kind, col: pick(pal.low), rot: rr(0, TAU), style: q < 0.08 ? 'void' : q < 0.3 ? 'rings' : (bias.low > 1.2 && q < 0.45) ? 'halo' : 'flat', back: R() < 0.5, a: 1, ...extra };
    };
    const midPts = (kind, cx, cy, size, an) => {
      const pts = []; let poly = false;
      if (kind === 'blob' || kind === 'spiky' || kind === 'otri') {
        const n = kind === 'spiky' ? ri(9, 15) * 2 : kind === 'otri' ? 6 : ri(7, 11), rot = rr(0, TAU), gap = S * 14;
        for (let i = 0; i < n; i++) {
          const a = rot + i * TAU / n;
          let r = kind === 'spiky' ? size * (i % 2 ? rr(0.35, 0.6) : rr(0.95, 1.5)) : kind === 'otri' ? size * (i % 2 ? rr(0.55, 0.7) : rr(1.0, 1.2)) : size * rr(0.6, 1.25);
          let x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
          if (an) { const dx = x - an.x, dy = y - an.y, d = Math.hypot(dx, dy) || 1, m = an.r + gap; if (d < m) { x = an.x + dx / d * m; y = an.y + dy / d * m; } }
          pts.push({ x, y });
        }
        poly = kind === 'spiky' && R() < 0.6;
      } else if (kind === 'crescent') {
        // lune between an outer half-circle and a smaller, offset inner one
        const a0 = rr(0, TAU), off = size * rr(0.3, 0.5), n = 18;
        const dx = Math.cos(a0) * off, dy = Math.sin(a0) * off;
        for (let i = 0; i <= n; i++) { const a = a0 + Math.PI / 2 + i / n * Math.PI; pts.push({ x: cx + Math.cos(a) * size, y: cy + Math.sin(a) * size }); }
        for (let i = n; i >= 0; i--) { const a = a0 + Math.PI / 2 + i / n * Math.PI; pts.push({ x: cx - dx + Math.cos(a) * size * 0.72, y: cy - dy + Math.sin(a) * size * 0.72 }); }
      }
      return { pts, poly };
    };
    const ribbonPts = (x, y, size, an, len, straightAng) => {
      const M = 22, w0 = size * 0.28, L = [], Rt = [], cl = [];
      let ang = straightAng ?? rr(0, TAU); const a0 = rr(0, TAU), da = rr(1.5, 4) / M * (R() < 0.5 ? 1 : -1), ph = rr(0, 6);
      for (let i = 0; i <= M; i++) {
        if (an) { const rad = an.r + S * 14 + w0; cl.push({ x: an.x + Math.cos(a0 + i * da) * rad * rr(0.97, 1.05), y: an.y + Math.sin(a0 + i * da) * rad * rr(0.97, 1.05) }); }
        else { cl.push({ x, y }); ang += straightAng !== undefined ? rr(-0.25, 0.25) - (ang - straightAng) * 0.3 : rr(-0.55, 0.55); x += Math.cos(ang) * (len ?? size * 3.2) / M; y += Math.sin(ang) * (len ?? size * 3.2) / M; }
      }
      cl.forEach((p, i) => {
        const q = cl[Math.min(M, i + 1)], o = cl[Math.max(0, i - 1)], tx = q.x - o.x, ty = q.y - o.y, tl = Math.hypot(tx, ty) || 1;
        let w = w0 * (0.6 + 0.4 * Math.sin(i * 0.5 + ph)); if (i > M * 0.8) w *= 1 - (i - M * 0.8) / (M * 0.2) * 0.75;
        L.push({ x: p.x - ty / tl * w, y: p.y + tx / tl * w }); Rt.push({ x: p.x + ty / tl * w, y: p.y - tx / tl * w });
      });
      return [...L, ...Rt.reverse()];
    };
    const finishMid = (pts, poly, minor, climax) => {
      const fill = pick(pal.mid), xs = pts.map(p => p.x), ys = pts.map(p => p.y);
      midShapes.push({ pts, poly, fill, line: R() < 0.5 ? mixHex(fill, '#000000', 0.45) : mixHex(fill, '#ffffff', 0.55),
        pat: (climax && R() < 0.7) || R() < 0.45 ? pick(['echo', 'dots', 'hatch', 'stripes', 'eyes', ...(dance > 0.6 ? ['checks'] : [])]) : null,
        a: minor ? 0.85 : 1, bb: { x: Math.min(...xs), y: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) } });
    };
    const addMark = (x, y, f, k, col, a, ang, len) => {
      marks.push({ x, y, type: wpick(highKinds(f)), len: len * rr(0.6, 1.4) * k, ang: ang + rr(-0.5, 0.5), sz: S * rr(2, 8) * k, col, a, bend: rr(-1, 1) });
    };
    const addAccent = (x, y, sz) => {
      const kind = wpick([['bars', 1], ['bigtri', 0.8], ['checker', smooth(dance, 0.55, 0.8)], ['squares', smooth(dance, 0.45, 0.75)], ['grid', smooth(dance, 0.6, 0.9) * 0.6]]);
      accents.push({ x, y, sz, kind, rot: rr(-0.6, 0.6), cols: [pick(pal.all), pick(pal.all), pick(pal.all)], n: ri(3, 6) });
    };

    /* ================= AMALGAMATED ================= */
    if (!timeline) {
      const split = list => { const s = [...list].sort((a, b) => b.peak * b.dur - a.peak * a.dur), k = Math.max(K, Math.ceil(s.length * 0.3)); return [s.slice(0, k), s.slice(k)]; };
      const take = (arr, n) => { const out = []; if (!arr.length) return out; for (let i = 0; i < n; i++) out.push(arr[i % arr.length]); return out; };

      // Low → circles (and with dance, squares / half-discs / triangles), placed for separation
      const [lM, lm] = split(ev.low);
      const nMaj = Math.min(lM.length * 2, Math.ceil(3.2 * A * dens * bias.low) + 2);
      take(lM, nMaj).forEach(e => {
        const r = S * (45 + 170 * e.peak + 40 * Math.min(1, e.dur)) * 0.45 * loudScale * rr(0.8, 1.1) * (e.climax ? CLX : 1);
        let best = null, bd = -Infinity;
        for (let k = 0; k < 7; k++) {
          const x = rr(-0.03 * W, 1.03 * W), y = rr(-0.03 * H, 1.03 * H);
          let d = 1e9; lowShapes.forEach(o => { d = Math.min(d, Math.hypot(o.x - x, o.y - y) - o.r - r); });
          if (d > bd) { bd = d; best = { x, y }; }
        }
        lowShapes.push(lowShape(best.x, best.y, r, e, { major: true, climax: e.climax }));
      });
      const majors = lowShapes.slice();
      take(lm, Math.min(lm.length * 2, Math.ceil(8 * A * dens * bias.low))).forEach(e => {
        const an = majors.length ? pick(majors) : null, r = S * (6 + 28 * e.peak) * loudScale;
        lowShapes.push({ ...lowShape(an ? an.x + gauss() * an.r * 0.8 : rr(0, W), an ? an.y + gauss() * an.r * 0.8 : rr(0, H), r, e), style: 'flat', back: false, a: 0.8 });
      });
      // low-dominant: constellations of small circles orbiting some majors
      if (bias.low > 1.15) majors.forEach(o => {
        if (R() > (bias.low - 1) * 0.9) return;
        const n = ri(5, 12), rad = o.r * rr(1.25, 1.7), a0 = rr(0, TAU), sz = S * rr(5, 14);
        for (let i = 0; i < n; i++) { const a = a0 + i / n * TAU * rr(0.55, 1); lowShapes.push({ x: o.x + Math.cos(a) * rad, y: o.y + Math.sin(a) * rad, r: sz * rr(0.6, 1.3), kind: 'circle', col: pick(pal.low), style: 'flat', back: false, a: 0.9 }); }
      });

      // High → clusters grouped by register + duration (recurring sounds)
      const groups = {};
      ev.high.forEach(e => { const k = Math.min(3, Math.floor(e.cent * 4)) + '-' + (e.dur < 0.1 ? 0 : e.dur < 0.4 ? 1 : 2); (groups[k] = groups[k] || []).push(e); });
      const gl = Object.values(groups).map(g => ({ n: g.length, dur: g.reduce((a, e) => a + e.dur, 0) / g.length, score: g.reduce((a, e) => a + e.peak * e.dur, 0) })).sort((a, b) => b.score - a.score);
      const gk = Math.max(K, Math.ceil(gl.length * 0.3)), clusters = [];
      const nCl = Math.max(K, Math.ceil(10 * A * dens * bias.high * 0.6) + 1);
      take(gl.slice(0, gk), Math.min(nCl, gk * 2)).forEach(g => {
        const f = Math.min(1, g.dur / 0.6);
        const cl = { x: rr(0, W), y: rr(0, H), sig: S * (25 + 90 * Math.min(1, g.dur)), len: S * (8 + 45 * Math.min(1, g.dur)), ang: rr(0, Math.PI), col: pick(pal.high) };
        cl.r = cl.sig * 1.6; clusters.push(cl);
        const n = Math.min(220, Math.ceil((5 + g.n * 2) * dens * bias.high));
        for (let i = 0; i < n; i++) addMark(cl.x + gauss() * cl.sig, cl.y + gauss() * cl.sig, f, 1, R() < 0.8 ? cl.col : pick(pal.high), 1, cl.ang, cl.len);
      });
      gl.slice(gk).forEach(g => { if (!clusters.length) return; const cl = pick(clusters); for (let i = 0, n = Math.min(30, 2 + g.n); i < n; i++) addMark(cl.x + gauss() * cl.sig, cl.y + gauss() * cl.sig, Math.min(1, g.dur / 0.6), 0.7, cl.col, 0.75, cl.ang, cl.len); });
      // high-dominant: dots / dashes / lines scattered across the whole page
      const nScatter = Math.round(Math.max(0, bias.high - 0.75) * 170 * A * P.dens * (0.5 + dance));
      for (let i = 0; i < nScatter; i++) addMark(rr(0, W), rr(0, H), R(), rr(0.5, 1), pick(pal.high), rr(0.6, 1), rr(0, TAU), S * rr(10, 40));
      if (bias.high > 1.1) for (let i = 0, n = ri(2, 2 + Math.round(bias.high * 3)); i < n; i++)
        decor.push({ kind: 'longline', x: rr(0, W), y: rr(0, H), ang: rr(0, Math.PI), len: Math.min(W, H) * rr(0.3, 0.8), col: pick([...pal.high, pal.ink]) });

      // Mid → organic shapes (and with dance, crescents / rounded triangles / spiky forms)
      const anchors = [...majors, ...clusters];
      const mid = [...ev.mid].sort((a, b) => a.t - b.t), merged = [];
      mid.forEach(e => { const p = merged[merged.length - 1]; if (p && e.dur < 0.15 && e.t - (p.t + p.dur) < 0.6) { p.dur = e.t + e.dur - p.t; p.vc += e.vc; p.peak = Math.max(p.peak, e.peak); p.climax = p.climax || e.climax; } else merged.push({ ...e }); });
      const maxVc = Math.max(K, ...merged.map(e => e.vc)), [mM, mm] = split(merged);
      const mk = (e, minor) => {
        const score = 0.6 * Math.log1p(e.vc) / Math.log1p(maxVc) + 0.4 * Math.min(1, e.dur / 3);
        const size = S * (40 + 260 * score) * (minor ? 0.45 : 1) * loudScale * (e.climax ? CLX : 1);
        const an = anchors.length && (minor || R() < P.wrapP) ? pick(anchors) : null, kind = wpick(midKinds);
        let cx = rr(0, W), cy = rr(0, H);
        if (an) { const a = rr(0, TAU), off = an.r + size * 0.35; cx = an.x + Math.cos(a) * off; cy = an.y + Math.sin(a) * off; }
        if (kind === 'ribbon') finishMid(ribbonPts(rr(0, W), rr(0, H), size, an), false, minor, e.climax);
        else { const { pts, poly } = midPts(kind, cx, cy, size, kind === 'blob' ? an : null); finishMid(pts, poly, minor, e.climax); }
      };
      take(mM, Math.min(mM.length * 2, Math.ceil(5.5 * A * dens * bias.mid) + 2)).forEach(e => mk(e, false));
      take(mm, Math.min(mm.length * 2, Math.ceil(16 * A * dens * bias.mid))).forEach(e => mk(e, true));

      // Danceability accents (bars, triangles, checkers, nested squares)
      for (let i = 0, n = Math.round(Math.pow(dance, 1.6) * 7 * A * P.dens) + (dance > 0.6 ? 1 : 0); i < n; i++) addAccent(rr(0.05, 0.95) * W, rr(0.05, 0.95) * H, S * rr(40, 120) * loudScale);

      // Climax: ONE recursive motif at a rule-of-thirds focal point (repeats are shown by its branch count),
      // sitting on a speckled dot field like the red stipple cloud in Capricious Forms
      const foci = [[1 / 3, 1 / 3], [2 / 3, 1 / 3], [1 / 3, 2 / 3], [2 / 3, 2 / 3], [0.5, 0.45]], fp = pick(foci);
      const cx = fp[0] * W + gauss() * W * 0.03, cy = fp[1] * H + gauss() * H * 0.03, mn = Math.min(W, H);
      const ht = mn * (0.34 + 0.14 * Cx.intensity) * loudScale;
      emblems.push({ x: cx, y: cy + ht * 0.5, size: ht, rot: rr(-0.3, 0.3), cx, cy });
      const sig = mn * (0.15 + 0.06 * Cx.intensity) * loudScale;
      decor.push({ kind: 'speckle', x: cx, y: cy, sig, col: pick(pal.high), n: Math.round(clamp(sig * sig / (S * S * 55) * (0.6 + 0.8 * Cx.intensity), 150, 3000)) });
    }

    /* ================= TIMELINE ================= */
    else {
      const { rowH, m } = TL, iw = TL.iw, secPx = iw / TL.sec;
      const keep = (e, b, rank) => e.climax || rank < 0.12 || R() < clamp(dens * bias[b] * 0.3, 0.06, 0.9);
      const rankOf = list => { const s = [...list].sort((a, b) => b.peak * b.dur - a.peak * a.dur); const mp = new Map(); s.forEach((e, i) => mp.set(e, i / Math.max(K, s.length))); return mp; };

      // every shape stays inside its own row (between the row top and its baseline), as in Succession
      const rowTop = r => m + r * rowH + rowH * 0.04, rowBot = r => m + r * rowH + rowH * 0.83;
      const fitRow = (pts, r, squashOnly) => {
        const top = rowTop(r), bot = rowBot(r), room = bot - top;
        let y0 = Infinity, y1 = -Infinity, x0 = Infinity, x1 = -Infinity;
        pts.forEach(p => { y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); });
        const h = y1 - y0, cyy = (y0 + y1) / 2, cxx = (x0 + x1) / 2;
        if (h > room) { const k = room / h; pts.forEach(p => { p.y = cyy + (p.y - cyy) * k; if (!squashOnly) p.x = cxx + (p.x - cxx) * k; }); y0 = cyy - room / 2; y1 = cyy + room / 2; }
        const dy = y0 < top ? top - y0 : y1 > bot ? bot - y1 : 0;
        if (dy) pts.forEach(p => { p.y += dy; });
        return pts;
      };

      // row baselines + ticks, climax highlight, change marks
      for (let r = 0; r < TL.rows; r++) {
        const y0 = m + r * rowH, end = Math.min(TL.sec, F.dur - r * TL.sec);
        decor.push({ kind: 'baseline', x: m, y: y0 + rowH * 0.86, len: end * secPx });
      }
      // climax: a textured field (dots / stripes / speckle) behind the climax seconds — no tinted box;
      // the texture fades in and out with the climax envelope so it has no hard edges
      const fieldKind = pick(['dots', 'stripes', 'speckle']), fieldCol = pick(pal[F.dominant || 'mid']);
      for (let t = Cx.start; t < Cx.end;) {
        const r = TL.row(t), segEnd = Math.min(Cx.end, (r + 1) * TL.sec);
        decor.push({ kind: 'climaxfield', field: fieldKind, x: TL.x(t), t0: t, w: (segEnd - t) * secPx, top: rowTop(r), bot: rowBot(r), col: fieldCol, secPx });
        t = segEnd + 1e-6;
      }
      F.changes.forEach(c => decor.push({ kind: 'change', x: TL.x(c.t), y: TL.y(c.t), h: rowH, s: c.s, ang: rr(-0.35, 0.35) }));

      const lr = rankOf(ev.low);
      ev.low.forEach(e => {
        if (!keep(e, 'low', lr.get(e))) return;
        const t = e.t + e.dur / 2, row = TL.row(t), top = rowTop(row), bot = rowBot(row);
        let r = rowH * (0.04 + 0.15 * e.peak * (0.6 + 0.4 * Math.min(1, e.dur))) * loudScale * (e.climax ? CLX : 1);
        r = Math.min(r, (bot - top) / 2.8);                       // 1.35× halo / triangle tips still fit the row
        const pad = r * 1.4, y = clamp(TL.y(t) + rowH * rr(0.42, 0.68), top + pad, bot - pad);
        const o = lowShape(TL.x(t), y, r, e, { major: r > rowH * 0.12, climax: e.climax });
        lowShapes.push(o);
        if (bias.low > 1.15) for (let i = 0, n = Math.round((bias.low - 1) * 4 * R()); i < n; i++) {
          const sr = r * rr(0.12, 0.3);
          lowShapes.push({ x: o.x + gauss() * r * 1.4, y: clamp(o.y + gauss() * r * 0.8, top + sr, bot - sr), r: sr, kind: 'circle', col: pick(pal.low), style: 'flat', back: false, a: 0.9 });
        }
      });
      const mr = rankOf(ev.mid), maxVc = Math.max(K, ...ev.mid.map(e => e.vc));
      ev.mid.forEach(e => {
        if (!keep(e, 'mid', mr.get(e))) return;
        const score = 0.6 * Math.log1p(e.vc) / Math.log1p(maxVc) + 0.4 * Math.min(1, e.dur / 3);
        const size = rowH * (0.08 + 0.22 * score) * loudScale * (e.climax ? CLX : 1);
        const len = e.dur * secPx, x0 = TL.x(e.t), y0 = TL.y(e.t) + rowH * rr(0.3, 0.6), row = TL.row(e.t);
        if (len > size * 1.6) {                     // sustained sound → ribbon stretched along time
          const room = TL.m + iw - x0, L1 = Math.min(len, room);
          finishMid(fitRow(ribbonPts(x0, y0, size * 0.9, null, L1, 0), row, true), false, false, e.climax);
          // a sound still ringing at the end of a row continues at the start of the next row (like a line of text)
          if (len > room + 1 && row < TL.rows - 1) finishMid(fitRow(ribbonPts(TL.m, y0 + rowH, size * 0.9, null, Math.min(iw, len - room), 0), row + 1, true), false, true, e.climax);
        } else {
          const kind = wpick(midKinds.filter(k => k[0] !== 'ribbon'));
          const { pts, poly } = midPts(kind, x0 + len / 2, y0, size, null); finishMid(fitRow(pts, row, false), poly, false, e.climax);
        }
      });
      const hr = rankOf(ev.high);
      ev.high.forEach(e => {
        if (!keep(e, 'high', hr.get(e))) return;
        const f = Math.min(1, e.dur / 0.6), x = TL.x(e.t + e.dur / 2), y = TL.y(e.t) + rowH * rr(0.15, 0.42);
        const sig = rowH * 0.05 + e.dur * secPx * 0.35, col = pick(pal.high), ang = rr(0, Math.PI);
        const n = clamp(Math.round((3 + 7 * e.peak + 6 * f) * bias.high * dens * 0.5), 2, 30);
        for (let i = 0; i < n; i++) addMark(x + gauss() * sig, y + gauss() * sig * 0.6, f, 0.75, col, 1, ang, rowH * (0.04 + 0.12 * f));
      });
      // high-dominant: extra dots / dashes along every row
      const nScatter = Math.round(Math.max(0, bias.high - 0.75) * 90 * TL.rows * P.dens * (0.5 + dance));
      for (let i = 0; i < nScatter; i++) { const t = rr(0, F.dur); addMark(TL.x(t), TL.y(t) + rowH * rr(0.08, 0.85), R(), 0.6, pick(pal.high), rr(0.6, 1), rr(0, TAU), rowH * 0.08); }
      // dance accents along the timeline
      for (let i = 0, n = Math.round(Math.pow(dance, 1.6) * 2.2 * TL.rows * P.dens); i < n; i++) { const t = rr(0, F.dur); addAccent(TL.x(t), TL.y(t) + rowH * rr(0.3, 0.7), rowH * rr(0.12, 0.25)); }
      // climax emblem on the timeline
      const er = TL.row(Cx.center), ex = TL.x(Cx.center);
      emblems.push({ x: ex, y: rowBot(er), size: (rowBot(er) - rowTop(er)) * 0.97, rot: 0, cx: ex, cy: (rowTop(er) + rowBot(er)) / 2 });
      decor.push({ kind: 'end', x: TL.x(F.dur - 1e-3), y: TL.y(F.dur - 1e-3) + rowH * 0.86, r: S * 7 });
    }

    /* ---------- mold seeds ---------- */
    let moldPts = [], moldSeeds = [], cellR = 0;
    if (P.mold) {
      const ch = Math.min(12, F.changes.length), bpm = clamp(F.bpm, 50, 200);
      cellR = S * (1.2 + 4.3 * clamp((bpm - 60) / 120));
      const cell = Math.max(3, Math.round(4 * S));
      if (!timeline) {
        const colonies = 1 + Math.ceil(ch / 2), span = Math.min(W, H) * (0.28 + 0.04 * ch);
        for (let i = 0; i < Math.min(7, colonies); i++) {
          const x = i === 0 && emblems[0] ? emblems[0].cx + gauss() * W * 0.1 : rr(0.12, 0.88) * W, y = i === 0 && emblems[0] ? emblems[0].cy + gauss() * H * 0.1 : rr(0.12, 0.88) * H;
          moldSeeds.push({ x, y, spread: span * 0.15, b: { x: Math.max(0, x - span), y: Math.max(0, y - span), w: Math.min(W, x + span) - Math.max(0, x - span), h: Math.min(H, y + span) - Math.max(0, y - span) } });
        }
      } else {
        const ts = [0, ...F.changes.map(c => c.t)];
        if (ts.length < TL.rows) for (let r = 1; r < TL.rows; r += 2) ts.push(r * TL.sec + TL.sec * R());
        ts.forEach(t => { const y0 = TL.y(t); moldSeeds.push({ x: TL.x(t), y: y0 + TL.rowH * 0.6, spread: TL.rowH * 0.15, b: { x: Math.max(0, TL.x(t) - TL.iw * 0.18), y: y0 + TL.rowH * 0.1, w: TL.iw * 0.36, h: TL.rowH * 0.85 } }); });
      }
      const total = Math.min(timeline ? 2600 : 1800, 300 + 110 * ch), sp = cell * 0.8;
      moldPts = growMold({ W, H, cell, seeds: moldSeeds, perSeed: Math.max(40, Math.round(total / moldSeeds.length)), steps: 150 + 12 * ch,
        sensorAngle: (22 + 1.5 * ch) * Math.PI / 180, rotAngle: Math.PI / 4, sensorDist: cell * 7, speed: sp,
        turnRand: 0.015 + 0.03 * ch, recEvery: Math.max(1, Math.round(cellR * 1.25 / sp)) }, R);
    }

    /* ---- fill mode: 'filled' | 'outline' | 'mixed' (decided once per shape) ---- */
    const fm = P.fillMode || 'filled';
    const isOL = o => (o.ol ??= fm === 'outline' ? true : fm === 'mixed' ? R() < 0.5 : false);
    const olW = Math.max(K, lw * 0.75);

    /* ================= RENDER ================= */
    if (P.transparent) clear(); else background(pal.bg);
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';

    // climax texture (timeline): density / size follows a sine envelope over the climax, so edges dissolve
    const env = t => Math.pow(Math.sin(Math.PI * clamp((t - Cx.start) / Math.max(1e-3, Cx.end - Cx.start))), 0.6);
    decor.filter(d => d.kind === 'climaxfield').forEach(d => {
      const tAt = x => d.t0 + (x - d.x) / d.secPx, h = d.bot - d.top;
      if (d.field === 'dots') {
        noStroke(); fill(C(d.col, 0.7)); const g = S * 9;
        for (let x = d.x + g / 2; x < d.x + d.w; x += g) { const v = env(tAt(x)); if (v < 0.05) continue;
          for (let y = d.top + g / 2; y < d.bot; y += g) circle(x, y, S * 3.6 * (0.3 + 0.7 * v)); }
      } else if (d.field === 'stripes') {
        stroke(C(d.col, 0.55)); strokeWeight(Math.max(K, S * 1.6)); const g = S * 7.5;
        for (let y = d.top + g / 2; y < d.bot; y += g) {          // ragged starts / ends → no hard rectangle
          let a = d.x, b = d.x + d.w;
          while (a < b && env(tAt(a)) < rr(0.05, 0.55)) a += S * 3;
          while (b > a && env(tAt(b)) < rr(0.05, 0.55)) b -= S * 3;
          if (b - a > S * 4) line(a, y, b, y);
        }
      } else {
        noStroke(); fill(C(d.col, 0.85));
        for (let i = 0, n = Math.round(d.w * h / (S * S * 40)); i < n; i++) {
          const x = d.x + R() * d.w; if (R() > env(tAt(x))) continue;
          circle(x, d.top + R() * h, S * rr(1.4, 3.6));
        }
      }
    });
    decor.filter(d => d.kind === 'baseline').forEach(d => {
      stroke(C(pal.ink, 0.55)); strokeWeight(Math.max(K, S * 1.2)); line(d.x, d.y, d.x + d.len, d.y);
      const tk = TL.iw / TL.sec * TL.tick;
      for (let x = 0; x <= d.len + 0.5; x += tk) { const big = Math.round(x / tk) % 2 === 0; line(d.x + x, d.y - S * (big ? 6 : 3), d.x + x, d.y + S * (big ? 6 : 3)); }
    });

    // accents sit low in the stack
    accents.forEach(a => {
      push(); translate(a.x, a.y); rotate(a.rot);
      if (isOL(a)) {
        noFill(); stroke(C(a.cols[0], 0.95)); strokeWeight(olW);
        if (a.kind === 'bars') for (let i = 0; i < a.n; i++) { stroke(a.cols[i % 3]); rect(-a.sz / 2, -a.sz / 2 + i * a.sz / a.n, a.sz * rr(0.6, 1.2), a.sz / a.n * 0.45); }
        else if (a.kind === 'bigtri') triangle(0, -a.sz * 0.6, a.sz * 0.55, a.sz * 0.4, -a.sz * 0.55, a.sz * 0.4);
        else if (a.kind === 'squares') for (let i = a.n; i >= 1; i--) { stroke(i % 2 ? a.cols[0] : a.cols[1]); const q = a.sz * i / a.n; rect(-q / 2, -q / 2, q, q); }
        else { strokeWeight(Math.max(K, lw * 0.4)); for (let i = 0; i <= a.n; i++) { const p = -a.sz / 2 + i * a.sz / a.n; line(p, -a.sz / 2, p, a.sz / 2); line(-a.sz / 2, p, a.sz / 2, p); } }
      }
      else if (a.kind === 'bars') { noStroke(); for (let i = 0; i < a.n; i++) { fill(C(a.cols[i % 3], 0.9)); rect(-a.sz / 2, -a.sz / 2 + i * a.sz / a.n, a.sz * rr(0.6, 1.2), a.sz / a.n * 0.45); } }
      else if (a.kind === 'bigtri') { fill(C(a.cols[0], 0.85)); stroke(pal.ink); strokeWeight(lw * 0.6); triangle(0, -a.sz * 0.6, a.sz * 0.55, a.sz * 0.4, -a.sz * 0.55, a.sz * 0.4); }
      else if (a.kind === 'checker') { noStroke(); const g = a.n, c = a.sz / g; for (let i = 0; i < g; i++) for (let j = 0; j < g; j++) { fill((i + j) % 2 ? a.cols[0] : pal.bg); rect(-a.sz / 2 + i * c, -a.sz / 2 + j * c, c, c); } noFill(); stroke(pal.ink); strokeWeight(lw * 0.5); rect(-a.sz / 2, -a.sz / 2, a.sz, a.sz); }
      else if (a.kind === 'squares') { strokeWeight(lw * 0.5); stroke(pal.ink); for (let i = a.n; i >= 1; i--) { fill(i % 2 ? a.cols[0] : a.cols[1]); const s = a.sz * i / a.n; rect(-s / 2, -s / 2, s, s); } }
      else { noFill(); stroke(C(a.cols[0], 0.9)); strokeWeight(Math.max(K, lw * 0.4)); for (let i = 0; i <= a.n; i++) { const p = -a.sz / 2 + i * a.sz / a.n; line(p, -a.sz / 2, p, a.sz / 2); line(-a.sz / 2, p, a.sz / 2, p); } }
      pop();
    });

    const drawLow = o => {
      push(); translate(o.x, o.y); rotate(o.rot || 0);
      const col = o.col, dark = mixHex(col, '#000000', 0.4), lite = mixHex(col, '#ffffff', 0.6);
      const body = (rad) => {
        if (o.kind === 'square') rect(-rad * 0.9, -rad * 0.9, rad * 1.8, rad * 1.8);
        else if (o.kind === 'semi') { arc(0, 0, rad * 2, rad * 2, 0, Math.PI, PIE); }
        else if (o.kind === 'tri') triangle(0, -rad * 1.1, rad * 0.95, rad * 0.55, -rad * 0.95, rad * 0.55);
        else circle(0, 0, rad * 2);
      };
      if (isOL(o)) {                                            // outline version of every style
        noFill(); strokeWeight(olW); stroke(C(o.style === 'void' ? dark : col, o.a)); body(o.r);
        if (o.style === 'rings') { const n = ri(3, 6); for (let k = n - 1; k >= 1; k--) { stroke(C(k % 2 ? col : dark, o.a)); body(o.r * k / n); } }
        else if (o.style === 'halo') { stroke(C(lite, o.a)); body(o.r * 1.35); }
        else if (o.style === 'void') { noStroke(); fill(pick(pal.high)); for (let i = 0, n = ri(3, 7); i < n; i++) circle(gauss() * o.r * 0.3, gauss() * o.r * 0.3, S * rr(4, 10)); }
      } else if (o.style === 'void') {
        noStroke(); fill(C(mixHex(col, '#000000', 0.55), o.a)); body(o.r);
        fill(pick(pal.high)); for (let i = 0, n = ri(3, 7); i < n; i++) circle(gauss() * o.r * 0.3, gauss() * o.r * 0.3, S * rr(4, 10));
      } else if (o.style === 'rings') {
        const n = ri(3, 6); stroke(dark); strokeWeight(S * 1.5);
        for (let k = n; k >= 1; k--) { fill(C(k % 2 ? col : lite, o.a)); body(o.r * k / n); }
      } else if (o.style === 'halo') {
        noStroke(); fill(C(lite, 0.55 * o.a)); body(o.r * 1.35); fill(C(col, o.a)); body(o.r);
        fill(C(dark, o.a)); circle(o.r * 0.25, -o.r * 0.2, o.r * 0.35);
      } else { noStroke(); fill(C(col, o.a)); body(o.r); }
      if (o.climax && o.major) { noFill(); stroke(C(pal.ink, 0.8)); strokeWeight(lw * 0.6); body(o.r * 1.12); }
      pop();
    };
    lowShapes.filter(o => o.back).forEach(drawLow);

    // mold
    if (moldPts.length) {
      const vs = []; for (let i = 2; i < moldPts.length; i += 3) vs.push(moldPts[i]); vs.sort((a, b) => a - b);
      const thr = vs[Math.floor(vs.length * 0.45)] || 0, vmax = vs[Math.floor(vs.length * 0.98)] || 1;
      // one cell per (2.3 × radius) grid square → discrete beads, like the cells in mold.js
      const gs = cellR * 2.3, taken = new Set();
      const moldOL = fm === 'outline';
      ctx.fillStyle = ctx.strokeStyle = C(pal.mold, 0.92).toString(); ctx.lineWidth = Math.max(K, cellR * 0.35); ctx.beginPath();
      for (let i = 0; i < moldPts.length; i += 3) {
        const v = moldPts[i + 2]; if (v < thr) continue;
        const x = moldPts[i], y = moldPts[i + 1], key = Math.floor(x / gs) + ',' + Math.floor(y / gs);
        if (taken.has(key)) continue; taken.add(key);
        const r = cellR * (0.7 + 0.3 * clamp(v / vmax));
        ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU);
      }
      if (moldOL) ctx.stroke(); else ctx.fill();
      // nuclei at colony seeds + spores: more changes → more shapes
      moldSeeds.forEach(s => { stroke(pal.mold); strokeWeight(lw * 0.6); fill(pal.bg); circle(s.x, s.y, cellR * 6); noStroke(); fill(pal.mold); circle(s.x, s.y, cellR * 2.4); });
      const nSp = 3 * Math.min(12, F.changes.length) + 2;
      for (let i = 0; i < nSp; i++) {
        const j = 3 * Math.floor(R() * moldPts.length / 3), x = moldPts[j], y = moldPts[j + 1]; if (moldPts[j + 2] < thr) continue;
        const k = R(), s = cellR * rr(2, 4);
        if (k < 0.45) { noFill(); stroke(pal.mold); strokeWeight(Math.max(K, cellR * 0.5)); circle(x, y, s * 2); }
        else if (k < 0.75) { noStroke(); fill(pick(pal.all)); circle(x, y, s * 1.6); }
        else { noStroke(); fill(pal.mold); push(); translate(x, y); rotate(rr(0, TAU)); triangle(0, -s, s * 0.9, s * 0.6, -s * 0.9, s * 0.6); pop(); }
      }
    }

    // mid shapes
    midShapes.forEach(s => {
      const ol = isOL(s);
      if (ol && s.pat === 'echo') s.pat = null;                 // echo needs a fill to cut into
      ctx.globalAlpha = s.a; fill(s.fill); stroke(ol ? s.fill : s.line); strokeWeight(lw);
      const path = () => (s.poly ? polyPath : smoothPath)(ctx, s.pts);
      path(); if (!ol) ctx.fill();
      if (s.pat) {
        ctx.save(); ctx.clip(); const b = s.bb; fill(s.line); stroke(s.line);
        if (s.pat === 'echo') { const g = S * 7; ctx.lineWidth = 2 * (g + S * 2.5); ctx.stroke(); ctx.strokeStyle = s.fill; ctx.lineWidth = 2 * g; ctx.stroke(); }
        else if (s.pat === 'dots') { noStroke(); const st = S * 14; for (let x = b.x; x < b.x2; x += st) for (let y = b.y; y < b.y2; y += st) circle(x + rr(-2, 2) * S, y + rr(-2, 2) * S, S * 4.4); }
        else if (s.pat === 'checks') { noStroke(); const st = S * 16; let i = 0; for (let x = b.x; x < b.x2; x += st, i++) { let j = 0; for (let y = b.y; y < b.y2; y += st, j++) if ((i + j) % 2) rect(x, y, st, st); } }
        else if (s.pat === 'hatch' || s.pat === 'stripes') {
          const th = s.pat === 'hatch', st = S * (th ? 10 : 22), h = b.y2 - b.y; strokeWeight(S * (th ? 1.6 : 9)); if (!th) ctx.globalAlpha = s.a * 0.4;
          for (let x = b.x - h; x < b.x2; x += st) line(x, b.y2, x + h, b.y);
        } else {
          strokeWeight(S * 2.5);
          for (let i = 0, n = ri(3, 6); i < n; i++) { const x = rr(b.x, b.x2), y = rr(b.y, b.y2), r = S * rr(10, 22); noFill(); circle(x, y, r * 2); fill(s.line); circle(x, y, r * 0.6); }
        }
        ctx.restore(); ctx.globalAlpha = s.a; stroke(ol ? s.fill : s.line); strokeWeight(lw); path();
      }
      ctx.stroke(); ctx.globalAlpha = 1;
    });

    lowShapes.filter(o => !o.back).forEach(drawLow);

    // climax motif — recursive branches, after the compound-inflorescence studies:
    //   • primary branches = number of times the chorus / climax pattern repeats (2–9)
    //   • branches recurse until there are ≥ 16 tips; the tips read in order as one bar of 16 sixteenth-notes
    //     (more tips → the bar repeats). Tip dot size = onset strength at that step; strong steps are
    //     filled in colour (downbeats in a low colour), weak steps are small open dots
    //   • primary branch length follows the climax's 16-band spectral profile
    const nRep = clamp(Math.round(Cx.repeats), 2, 9), prof = Cx.profile, rhy = Cx.rhythm;
    const rhythmDot = (x, y, k, base) => {
      const v = rhy[k % 16], strong = v > 0.45;
      stroke(pal.ink); strokeWeight(Math.max(K, base * 0.14));
      if (strong) { fill(k % 4 === 0 ? pal.low[0] : pal.high[k % pal.high.length]); circle(x, y, base * (1.1 + 2.4 * v)); }
      else { fill(pal.bg); circle(x, y, base * (0.6 + 1.2 * v)); }
    };
    const drawBranches = e => {
      const H0 = e.size, depth = Math.min(4, Math.max(K, Math.ceil(Math.log2(16 / nRep))));
      const stem = H0 * 0.28, fan = Math.min(Math.PI * 1.15, 0.55 + 0.3 * nRep), shrink = 0.68;
      let geo = 0; for (let j = 0; j <= depth; j++) geo += Math.pow(shrink, j);
      const segs = [], leaves = [], nodes = [];
      const grow = (p, ang, len, d, spread) => {
        const q = { x: p.x + Math.sin(ang) * len, y: p.y - Math.cos(ang) * len };
        segs.push({ a: p, b: q, d, bend: rr(-0.16, 0.16) });
        if (d >= depth) { leaves.push(q); return; }
        nodes.push({ ...q, d });
        const s = spread * rr(0.55, 0.7);
        [-1, 1].forEach(k => grow(q, ang + k * spread * 0.5 + rr(-0.05, 0.05), len * shrink * rr(0.92, 1.08), d + 1, s));
      };
      const top = { x: H0 * rr(-0.03, 0.03), y: -stem };
      segs.push({ a: { x: 0, y: 0 }, b: top, d: -1, bend: rr(-0.08, 0.08) });
      for (let i = 0; i < nRep; i++) {
        const ang = nRep === 1 ? 0 : -fan / 2 + fan * i / (nRep - 1);
        const L = (H0 - stem) * 0.92 / geo * (0.75 + 0.5 * prof[(i * 5) % 16]);
        grow(top, ang + rr(-0.05, 0.05), L, 0, Math.max(0.35, fan / nRep * 1.5));
      }
      push(); translate(e.x, e.y); rotate(e.rot || 0);
      noFill(); stroke(pal.ink);
      segs.forEach(s => {
        strokeWeight(Math.max(S * 1.3, H0 * 0.011 * (1 - 0.17 * Math.max(0, s.d))));
        const mx = (s.a.x + s.b.x) / 2, my = (s.a.y + s.b.y) / 2, dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
        beginShape(); vertex(s.a.x, s.a.y); quadraticVertex(mx - dy * s.bend, my + dx * s.bend, s.b.x, s.b.y); endShape();
      });
      // a flower at the fork (dichasium), small knots at the other joints
      noStroke(); fill(pal.ink); nodes.forEach(p => circle(p.x, p.y, H0 * 0.014 * (1 - 0.2 * p.d)));
      stroke(pal.ink); strokeWeight(Math.max(K, H0 * 0.006)); fill(pick(pal.mid)); circle(top.x, top.y, H0 * 0.07);
      leaves.forEach((p, k) => rhythmDot(p.x, p.y, k, Math.max(S * 3, H0 * 0.026)));
      pop();
    };
    // climax speckle (amalgamated): stipple cloud of dots and tiny strokes around the climax motif
    decor.filter(d => d.kind === 'speckle').forEach(d => {
      for (let i = 0; i < d.n; i++) {
        const x = d.x + gauss() * d.sig, y = d.y + gauss() * d.sig * 0.9;
        if (R() < 0.72) { noStroke(); fill(C(d.col, 0.9)); circle(x, y, S * rr(2, 4.4)); }
        else { stroke(C(d.col, 0.9)); strokeWeight(Math.max(K, S * 1.4)); const a = rr(0, TAU), l = S * rr(3, 7); line(x, y, x + Math.cos(a) * l, y + Math.sin(a) * l); }
      }
    });
    emblems.forEach(drawBranches);

    // high marks
    marks.forEach(m => {
      ctx.globalAlpha = m.a; fill(m.col); stroke(m.col); strokeWeight(Math.max(K, m.sz * 0.6));
      const ex = m.x + Math.cos(m.ang) * m.len, ey = m.y + Math.sin(m.ang) * m.len;
      const ol = (m.type === 'dot' || m.type === 'tri' || m.type === 'sq') && isOL(m);
      if (ol) { noFill(); strokeWeight(Math.max(K, m.sz * 0.35)); }
      if (m.type === 'dot') { if (!ol) noStroke(); circle(m.x, m.y, m.sz * 2); }
      else if (m.type === 'dash') line(m.x, m.y, ex, ey);
      else if (m.type === 'cross') { const d = m.len * 0.35; line(m.x - d, m.y - d, m.x + d, m.y + d); line(m.x - d, m.y + d, m.x + d, m.y - d); }
      else if (m.type === 'tri') { if (!ol) noStroke(); push(); translate(m.x, m.y); rotate(m.ang); triangle(0, -m.sz * 1.4, m.sz * 1.2, m.sz, -m.sz * 1.2, m.sz); pop(); }
      else if (m.type === 'sq') { if (!ol) noStroke(); push(); translate(m.x, m.y); rotate(m.ang); rect(-m.sz, -m.sz, m.sz * 2, m.sz * 2); pop(); }
      else if (m.type === 'zig') { noFill(); beginShape(); const k = 5; for (let i = 0; i <= k; i++) { const t = i / k, o = (i % 2 ? 1 : -1) * m.len * 0.18; vertex(m.x + (ex - m.x) * t - Math.sin(m.ang) * o, m.y + (ey - m.y) * t + Math.cos(m.ang) * o); } endShape(); }
      else { noFill(); beginShape(); vertex(m.x, m.y); quadraticVertex((m.x + ex) / 2 - Math.sin(m.ang) * m.len * m.bend * 0.6, (m.y + ey) / 2 + Math.cos(m.ang) * m.len * m.bend * 0.6, ex, ey); endShape(); }
      ctx.globalAlpha = 1;
    });

    // top decor: long lines, change markers, end of track
    decor.forEach(d => {
      if (d.kind === 'longline') { stroke(C(d.col, 0.85)); strokeWeight(Math.max(K, S * 1.4)); line(d.x, d.y, d.x + Math.cos(d.ang) * d.len, d.y + Math.sin(d.ang) * d.len); }
      else if (d.kind === 'change') {
        // slanted line ending in a circle; circle size = strength of the change. The circle sits inside the row.
        const top = d.y + TL.rowH * 0.05, bot = d.y + TL.rowH * 0.95, dx = Math.tan(d.ang) * (bot - top) / 2;
        const r = S * (3 + 8 * d.s), col = C(pal.ink, 0.35 + 0.5 * d.s);
        const xAt = y => d.x - dx + 2 * dx * (y - top) / (bot - top);
        stroke(col); strokeWeight(Math.max(K, S * (1 + 2.5 * d.s))); line(d.x - dx, top, xAt(bot - 2 * r), bot - 2 * r);
        noStroke(); fill(col); circle(xAt(bot - r), bot - r, r * 2);
      } else if (d.kind === 'end') { noStroke(); fill(pal.ink); circle(d.x, d.y, d.r * 2); noFill(); stroke(pal.ink); strokeWeight(S * 1.2); circle(d.x, d.y, d.r * 4); }
    });

    return { W, H, rows: TL && TL.rows, secPerRow: TL && TL.sec };
  }

  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  // Saves the canvas as PNG. With dpi, a pHYs chunk is written after IHDR so layout apps place it at print size.
  function save(name, dpi) {
    cnv.elt.toBlob(async blob => {
      let out = blob;
      if (dpi) {
        const src = new Uint8Array(await blob.arrayBuffer()), ppm = Math.round(dpi / 0.0254);
        const ch = new Uint8Array(21), dv = new DataView(ch.buffer);
        dv.setUint32(0, 9); ch.set([112, 72, 89, 115], 4); dv.setUint32(8, ppm); dv.setUint32(12, ppm); ch[16] = 1;
        dv.setUint32(17, crc32(ch.subarray(4, 17)));
        out = new Blob([src.subarray(0, 33), ch, src.subarray(33)], { type: 'image/png' });   // 8 signature + 25 IHDR
      }
      const a = document.createElement('a'); a.href = URL.createObjectURL(out); a.download = name + '.png';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }, 'image/png');
  }
  return { render, save };
})();
