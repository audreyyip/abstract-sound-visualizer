// Audio analysis using the Web Audio API (no p5.sound needed).
// Produces four values the sketch reads every frame:
//   level      0..1  smoothed loudness, relative to the track's own peak
//   beatPulse  0..1  jumps to 1 on each detected beat, then decays
//   intensity  0..1  slow-moving "how fast / intense is it" (tempo + loudness + spectral flux)
//   change     +1 / -1 / 0  one-shot flag when loudness shifts suddenly vs. the last ~5 s

const Reactive = {
  ctx: null, analyser: null, el: null,
  fileSrc: null, micSrc: null, stream: null,
  mode: 'file',
  sens: 1,
  f: { level: 0, beatPulse: 0, intensity: 0 },

  // internal state
  _bins: null, _prev: null,
  _last: 0, _t0: 0,
  _peak: 0.05, _fluxPeak: 0.003,
  _lvl: 0, _short: 0, _long: 0, _flux: 0, _int: 0, _bassAvg: 0,
  _beats: [], _lastBeat: 0, _lastChange: 0, _pending: 0,

  ensure(el) {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    this.el = el;
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.6;
    this._bins = new Uint8Array(this.analyser.frequencyBinCount);
    this._prev = new Uint8Array(this.analyser.frequencyBinCount);
    this.fileSrc = this.ctx.createMediaElementSource(el);
    this._route();
  },

  _route() {
    if (!this.ctx) return;
    this.analyser.disconnect();
    try { this.fileSrc.disconnect(); } catch (e) {}
    if (this.micSrc) { try { this.micSrc.disconnect(); } catch (e) {} }

    if (this.mode === 'file') {
      this.fileSrc.connect(this.analyser);
      this.analyser.connect(this.ctx.destination); // audible
    } else if (this.micSrc) {
      this.micSrc.connect(this.analyser);          // not audible (avoids feedback)
    }
  },

  useFile(el) {
    this.ensure(el);
    this.mode = 'file';
    this._route();
  },

  async useMic(el) {
    this.ensure(el);
    if (!this.stream) {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.micSrc = this.ctx.createMediaStreamSource(this.stream);
    }
    this.mode = 'mic';
    this._route();
  },

  consumeChange() {
    const p = this._pending;
    this._pending = 0;
    return p;
  },

  update(now) {
    const dt = this._last ? Math.min(now - this._last, 100) : 16;
    this._last = now;
    const ema = (cur, target, tau) => cur + (target - cur) * (1 - Math.exp(-dt / tau));

    let raw = 0, bass = 0, flux = 0;

    if (this.analyser) {
      const b = this._bins, p = this._prev, n = b.length;
      this.analyser.getByteFrequencyData(b);

      let sum = 0, bs = 0;
      for (let i = 0; i < n; i++) {
        sum += b[i];
        const diff = b[i] - p[i];
        if (diff > 0) flux += diff;
        p[i] = b[i];
      }
      for (let i = 1; i <= 6; i++) bs += b[i];   // roughly 43–260 Hz
      raw = sum / n / 255;
      bass = bs / 6 / 255;
      flux = flux / n / 255;
    }

    const silent = raw < 0.005;
    if (!this._t0 && !silent) this._t0 = now;
    if (silent) this._t0 = 0;

    // Loudness, normalised against the track's own recent peak
    this._peak = Math.max(this._peak * Math.pow(0.9995, dt / 16), raw, 0.03);
    const norm = silent ? 0 : Math.min(1, raw / this._peak);
    this._lvl = ema(this._lvl, norm, 120);
    this.f.level = Math.min(1, this._lvl * this.sens);

    // Beat detection: bass jumps above its own running average
    this._bassAvg = ema(this._bassAvg, bass, 1000);
    const beat = !silent && bass > 0.2 &&
                 bass > this._bassAvg * (1 + 0.3 / this.sens) + 0.02 &&
                 now - this._lastBeat > 230;
    if (beat) {
      this._lastBeat = now;
      this._beats.push(now);
      this.f.beatPulse = 1;
    } else {
      this.f.beatPulse *= Math.exp(-dt / 120);
    }
    while (this._beats.length && now - this._beats[0] > 5000) this._beats.shift();

    // Sudden change: short-term loudness vs. ~5 s long-term average
    this._short = ema(this._short, norm, 150);
    this._long = ema(this._long, norm, 5000);
    const warm = this._t0 && now - this._t0 > 1500;
    const diff = this._short - this._long;
    if (warm && Math.abs(diff) > 0.2 / this.sens && now - this._lastChange > 1500) {
      this._pending = Math.sign(diff);
      this._lastChange = now;
      this._long += (this._short - this._long) * 0.6; // avoid immediate re-trigger
    }

    // Intensity: tempo (beats per second) + loudness + spectral flux
    this._fluxPeak = Math.max(this._fluxPeak * Math.pow(0.9995, dt / 16), flux, 0.003);
    this._flux = ema(this._flux, flux / this._fluxPeak, 300);
    const bps = this._beats.length / 5;
    const tempo = Math.max(0, Math.min(1, (bps - 0.8) / 2.7));
    const target = silent ? 0 : Math.min(1, (0.45 * tempo + 0.35 * this._lvl + 0.2 * this._flux) * this.sens);
    this._int = ema(this._int, target, 1200);
    this.f.intensity = this._int;

    return this.f;
  }
};
