// Listens to a file or the mic and reports bass / mid / high plus three events:
// beat (kick), drop (big bass jump), change (sudden shift in volume or pitch)
const A = { bass: 0, mid: 0, high: 0, vol: 0, beat: false, drop: false, change: false, sens: 1 };
let ctx, analyser, spec, prev, src, stream, player;
let bassFast = 0, bassSlow = 0, bassLong = 0, volSlow = 0, fluxAvg = 0, centSlow = 0;
let tBeat = 0, tDrop = 0, tChange = 0;

async function startAudio() {
  if (!ctx) {
    ctx = new AudioContext();
    analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.5;
    spec = new Uint8Array(analyser.frequencyBinCount);
    prev = new Uint8Array(spec.length);
  }
  await ctx.resume();
  if (player) player.pause();
  if (stream) stream.getTracks().forEach(t => t.stop());
  if (src) src.disconnect();
  analyser.disconnect();
}

async function useFile(file) {
  await startAudio();
  player = new Audio(URL.createObjectURL(file));
  player.loop = true;
  src = ctx.createMediaElementSource(player);
  src.connect(analyser);
  analyser.connect(ctx.destination); // file: you hear it
  player.play();
}

async function useMic() {
  await startAudio();
  stream = await navigator.mediaDevices.getUserMedia(
    { audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  src = ctx.createMediaStreamSource(stream);
  src.connect(analyser); // mic: not sent to speakers, avoids feedback
}

function updateAudio() {
  A.beat = A.drop = A.change = false;
  if (!analyser) return;
  analyser.getByteFrequencyData(spec);
  const hz = ctx.sampleRate / analyser.fftSize;
  const band = (lo, hi) => {
    let s = 0, n = 0;
    for (let i = Math.floor(lo / hz); i <= Math.floor(hi / hz); i++) { s += spec[i]; n++; }
    return s / n / 255;
  };
  A.bass = band(20, 300); A.mid = band(300); A.high = band(2000, 10000); A.vol = band(20, 10000);

  // spectral flux (how much the sound changed) and centroid (how bright it is)
  let flux = 0, cs = 0, ct = 0;
  for (let i = 0; i < spec.length; i++) {
    flux += Math.max(0, spec[i] - prev[i]); cs += i * spec[i]; ct += spec[i]; prev[i] = spec[i];
  }
  flux /= spec.length * 255;
  const cent = ct > 0 ? cs / ct : 0;

  const now = performance.now(), s = A.sens;
  bassFast += (A.bass - bassFast) * 0.3;

  if (A.bass > 0.25 && A.bass > bassSlow * (1 + 0.3 / s) && now - tBeat > 220) { A.beat = true; tBeat = now; }
  if (bassFast > 0.45 && bassFast > bassLong * (1 + 0.6 / s) && now - tDrop > 3000) { A.drop = A.beat = true; tDrop = now; }
  const shifted = A.vol > 0.05 && (Math.abs(cent - centSlow) > centSlow * 0.3 || Math.abs(A.vol - volSlow) > 0.12);
  if (((flux > 0.03 && flux > fluxAvg * (1 + 0.8 / s)) || shifted) && now - tChange > 500) { A.change = true; tChange = now; }

  bassSlow += (A.bass - bassSlow) * 0.03; bassLong += (A.bass - bassLong) * 0.004;
  volSlow += (A.vol - volSlow) * 0.03; fluxAvg += (flux - fluxAvg) * 0.05; centSlow += (cent - centSlow) * 0.02;
}
