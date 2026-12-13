/* ui.js — the control panel.
   Every control writes into the global S object; script.js reads S every frame.

   Slider behaviour (Figma / Font Gauntlet / Spotify mash-up):
   - the value pill is the handle: drag it (Shift = fine), click it to type
   - typing accepts maths: 0.5*2, +0.1, *2, /2
   - drag a slider's name sideways to scrub it, like Figma's number fields
   - arrows nudge (Shift ×10, Alt ÷10), Home/End jump, Enter types
   - double-click the track or press ↺ to reset; click 0 / 1 under the track to jump there */

const S = window.S = {};
const DEFAULTS = {};
const controls = [];          // every control's reset(), for "Reset all"
const STORE = 'audio-circles-settings-v2';

let saved = {};
try { saved = JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { saved = {}; }
let saveTimer;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { localStorage.setItem(STORE, JSON.stringify(S)); } catch (e) {} }, 200);
}

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const isTyping = (el) => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);

/* Turn typed text into a number. "+0.1", "*2" and "/2" act on the current value. */
function readNumber(text, current) {
  let t = String(text).trim().replace(/,/g, '.').replace(/[×x]/g, '*').replace(/%$/, '/100');
  if (!t) return NaN;
  if (/^[+*/]/.test(t)) t = current + t;
  if (!/^[\d+\-*/().\s]+$/.test(t)) return NaN;   // digits and maths only
  try {
    const v = Function('"use strict"; return (' + t + ')')();
    return Number.isFinite(v) ? v : NaN;
  } catch (e) { return NaN; }
}

/* Re-check every "data-show-when" element (e.g. trail fade only shows when trails are on). */
function refreshDependents() {
  $$('[data-show-when]').forEach(el => {
    const [k, v] = el.dataset.showWhen.split('=');
    el.hidden = String(S[k]) !== v;
  });
}
function changed() { saveSettings(); refreshDependents(); }

/* ---------- Slider ---------- */
function initSlider(host) {
  const d = host.dataset;
  const key = d.key, min = +d.min, max = +d.max, step = +d.step || 0.01;
  const def = +d.value, unit = d.unit || '', percent = d.format === 'percent';
  const dec = (String(step).split('.')[1] || '').length;
  DEFAULTS[key] = def;

  const fmt = (v) => {
    if (percent) return Math.round(v * 100) + '%';
    const onStep = Math.abs(Math.round(v / step) * step - v) < 1e-9;
    return (onStep ? v.toFixed(dec) : String(+v.toFixed(3))) + unit;
  };

  host.classList.add('sl');
  host.innerHTML = `
    <div class="sl-head">
      <span class="sl-label" title="Drag sideways to adjust">${d.label}</span>
      <button class="sl-reset" type="button" title="Reset to ${fmt(def)}" aria-label="Reset ${d.label}">↺</button>
    </div>
    <div class="sl-track" role="slider" tabindex="0" aria-label="${d.label}"
         aria-valuemin="${min}" aria-valuemax="${max}">
      <div class="sl-fill"></div>
      <button class="sl-thumb" type="button" tabindex="-1" title="Drag, or click to type"><span></span></button>
    </div>
    <div class="sl-ends">
      <button type="button" tabindex="-1" title="Set to minimum">${fmt(min)}</button>
      <button type="button" tabindex="-1" title="Set to maximum">${fmt(max)}</button>
    </div>`;

  const track = $('.sl-track', host), thumb = $('.sl-thumb', host), text = $('span', thumb);
  const label = $('.sl-label', host);
  let editing = false;

  function set(v, snap = step) {
    if (!Number.isFinite(v)) return;
    if (snap) v = Math.round((v - min) / snap) * snap + min;
    v = clamp(+v.toFixed(6), min, max);
    S[key] = v;
    host.style.setProperty('--p', ((v - min) / (max - min)) * 100);
    if (!editing) text.textContent = fmt(v);
    track.setAttribute('aria-valuenow', v);
    track.setAttribute('aria-valuetext', fmt(v));
    host.classList.toggle('changed', Math.abs(v - def) > step / 2);
    changed();
  }
  const reset = () => set(def);
  controls.push(reset);

  // Track + pill: click track to jump, drag pill relatively, click pill to type
  track.addEventListener('pointerdown', (e) => {
    if (editing || e.button !== 0) return;
    e.preventDefault();
    track.focus();
    const rect = track.getBoundingClientRect();
    const onThumb = thumb.contains(e.target);
    const startX = e.clientX, startV = S[key];
    let moved = false;
    const fromX = (x) => min + ((x - rect.left) / rect.width) * (max - min);

    if (!onThumb) { set(fromX(e.clientX)); moved = true; }
    host.classList.add('dragging');
    track.setPointerCapture(e.pointerId);

    const move = (ev) => {
      if (!moved && Math.abs(ev.clientX - startX) < 3) return;
      moved = true;
      const fine = ev.shiftKey ? 0.1 : 1;
      if (onThumb || ev.shiftKey) set(startV + ((ev.clientX - startX) / rect.width) * (max - min) * fine, step * fine);
      else set(fromX(ev.clientX));
    };
    const up = () => {
      track.removeEventListener('pointermove', move);
      track.removeEventListener('pointerup', up);
      track.removeEventListener('pointercancel', up);
      host.classList.remove('dragging');
      if (onThumb && !moved) startEdit();
    };
    track.addEventListener('pointermove', move);
    track.addEventListener('pointerup', up);
    track.addEventListener('pointercancel', up);
  });
  track.addEventListener('dblclick', (e) => { if (!thumb.contains(e.target)) reset(); });

  track.addEventListener('keydown', (e) => {
    const big = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
    const keys = {
      ArrowRight: S[key] + step * big, ArrowUp: S[key] + step * big,
      ArrowLeft: S[key] - step * big, ArrowDown: S[key] - step * big,
      PageUp: S[key] + step * 10, PageDown: S[key] - step * 10, Home: min, End: max,
    };
    if (e.key in keys) { e.preventDefault(); set(keys[e.key], e.altKey ? step / 10 : step); }
    else if (e.key === 'Enter' || (e.key.length === 1 && /[\d.+\-*/]/.test(e.key))) {
      e.preventDefault();
      startEdit(e.key === 'Enter' ? null : e.key);   // start typing straight away
    }
  });

  // Type a value into the pill
  function startEdit(firstChar) {
    editing = true;
    host.classList.add('editing');
    const input = document.createElement('input');
    input.className = 'sl-input';
    input.inputMode = 'decimal';
    input.setAttribute('aria-label', d.label + ' value');
    input.value = firstChar != null ? firstChar : (percent ? Math.round(S[key] * 100) + '%' : String(S[key]));
    thumb.replaceChildren(input);
    input.focus();
    if (firstChar == null) input.select();

    let closed = false;
    const finish = (commit) => {
      if (closed) return;
      closed = true;
      editing = false;
      host.classList.remove('editing');
      if (commit) {
        let v = readNumber(input.value, percent ? S[key] * 100 : S[key]);
        // percent sliders: "30", "30%" and "0.3" all mean 30%
        if (percent && Number.isFinite(v) && !input.value.includes('%') && Math.abs(v) > 1) v /= 100;
        if (Number.isFinite(v)) set(v, 0);       // typed values are kept exact, not snapped
        else { host.classList.add('invalid'); setTimeout(() => host.classList.remove('invalid'), 600); }
      }
      thumb.replaceChildren(text);
      text.textContent = fmt(S[key]);
      track.focus();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const cur = readNumber(input.value, S[key]);
        const base = Number.isFinite(cur) ? (percent ? cur / 100 : cur) : S[key];
        const nv = clamp(base + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1), min, max);
        set(nv);
        input.value = percent ? Math.round(nv * 100) + '%' : String(+nv.toFixed(6));
      }
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  // Drag the label to scrub (Figma style)
  label.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    label.setPointerCapture(e.pointerId);
    const startX = e.clientX, startV = S[key];
    host.classList.add('dragging');
    document.body.style.cursor = 'ew-resize';
    const move = (ev) => {
      const fine = ev.shiftKey ? 0.1 : 1;
      set(startV + ((ev.clientX - startX) / 220) * (max - min) * fine, step * fine);
    };
    const up = () => {
      label.removeEventListener('pointermove', move);
      label.removeEventListener('pointerup', up);
      host.classList.remove('dragging');
      document.body.style.cursor = '';
    };
    label.addEventListener('pointermove', move);
    label.addEventListener('pointerup', up);
  });

  $('.sl-reset', host).addEventListener('click', reset);
  const [minBtn, maxBtn] = $$('.sl-ends button', host);
  minBtn.addEventListener('click', () => set(min));
  maxBtn.addEventListener('click', () => set(max));

  S[key] = def;
  set(Number.isFinite(saved[key]) ? saved[key] : def, 0);
}

/* ---------- Segmented control ---------- */
function initSeg(seg) {
  const key = seg.dataset.key, def = seg.dataset.value;
  const buttons = $$('button', seg);
  const set = (v) => {
    S[key] = v;
    buttons.forEach(b => b.setAttribute('aria-pressed', b.dataset.v === v));
    changed();
  };
  buttons.forEach(b => b.addEventListener('click', () => set(b.dataset.v)));
  controls.push(() => set(def));
  set(buttons.some(b => b.dataset.v === saved[key]) ? saved[key] : def);
}

/* ---------- Switch ---------- */
function initSwitch(sw) {
  const key = sw.dataset.key, def = sw.dataset.value === 'true';
  const set = (v) => { S[key] = v; sw.setAttribute('aria-checked', v); changed(); };
  sw.addEventListener('click', () => set(!S[key]));
  controls.push(() => set(def));
  set(typeof saved[key] === 'boolean' ? saved[key] : def);
}

/* ---------- Colour: swatches + hex field + native picker ---------- */
function initColor(field) {
  const key = field.dataset.key, def = field.dataset.value.toUpperCase();
  const swatches = $$('.swatch', field);
  const picker = $('input[type="color"]', field), hex = $('.hex', field), box = $('.hex-field', field);
  swatches.forEach(s => s.style.setProperty('--c', s.dataset.color));

  const normalise = (txt) => {
    let t = String(txt).trim().replace(/^#/, '');
    if (/^[0-9a-f]{3}$/i.test(t)) t = t.split('').map(c => c + c).join('');
    return /^[0-9a-f]{6}$/i.test(t) ? '#' + t.toUpperCase() : null;
  };
  const set = (c) => {
    S[key] = c;
    picker.value = c.toLowerCase();
    if (document.activeElement !== hex) hex.value = c.slice(1);
    swatches.forEach(s => s.setAttribute('aria-pressed', s.dataset.color.toUpperCase() === c));
    box.classList.remove('invalid');
    changed();
  };

  swatches.forEach(s => s.addEventListener('click', () => set(s.dataset.color.toUpperCase())));
  picker.addEventListener('input', () => set(picker.value.toUpperCase()));
  hex.addEventListener('input', () => {              // live preview while typing a valid code
    const c = normalise(hex.value);
    if (c) set(c);
  });
  hex.addEventListener('paste', (e) => {             // pasting "#ff6bbd" works too
    e.preventDefault();
    const c = normalise((e.clipboardData || window.clipboardData).getData('text'));
    if (c) { hex.value = c.slice(1); set(c); }
  });
  const commit = () => {
    const c = normalise(hex.value);
    if (c) { set(c); hex.value = c.slice(1); }
    else { box.classList.add('invalid'); hex.value = S[key].slice(1); setTimeout(() => box.classList.remove('invalid'), 600); }
  };
  hex.addEventListener('blur', commit);
  hex.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { commit(); hex.blur(); }
    if (e.key === 'Escape') { hex.value = S[key].slice(1); hex.blur(); }
  });

  controls.push(() => set(def));
  set(normalise(saved[key]) || def);
}

$$('.slider').forEach(initSlider);
$$('.seg').forEach(initSeg);
$$('.switch').forEach(initSwitch);
$$('.color-field').forEach(initColor);
refreshDependents();

$('#resetAll').addEventListener('click', () => controls.forEach(reset => reset()));

/* ---------- Source + player ---------- */
const audio = AV.audio;
const statusEl = $('#status');
const say = (msg) => { statusEl.textContent = msg; };
const fmtTime = (t) => !isFinite(t) ? '00:00'
  : String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(Math.floor(t % 60)).padStart(2, '0');

function setMode(mode) {
  document.body.dataset.mode = mode;
  const mic = mode === 'mic';
  $('#micBtn').setAttribute('aria-pressed', mic);
  $('#micLabel').textContent = mic ? 'Stop microphone' : 'Use microphone';
  ['#back', '#play', '#fwd'].forEach(id => { $(id).disabled = mode !== 'file'; });
  if (mic) { $('#tNow').textContent = 'Live'; $('#tDur').textContent = ''; $('#trackName').textContent = 'Microphone'; }
}

$('#uploadBtn').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#file').click(); }
});
$('#file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    await AV.loadFile(file);
    setMode('file');
    $('#trackName').textContent = file.name.replace(/\.[^.]+$/, '');
    say('');
  } catch (err) {
    say("Couldn't play that file. Try an mp3, wav or m4a.");
  }
});

$('#micBtn').addEventListener('click', async () => {
  if (AV.mode === 'mic') {
    AV.stopMic();
    setMode(AV.mode);
    $('#trackName').textContent = AV.mode === 'file' ? $('#trackName').dataset.name || '' : '';
    say('');
    return;
  }
  $('#trackName').dataset.name = AV.mode === 'file' ? $('#trackName').textContent : '';
  try {
    await AV.useMic();
    setMode('mic');
    say('Listening. The mic is analysed only, never played back.');
  } catch (err) {
    say('Microphone blocked. Allow access, or open the page from localhost or https.');
  }
});

$('#play').addEventListener('click', () => AV.toggle());
$('#back').addEventListener('click', () => AV.skip(-10));
$('#fwd').addEventListener('click', () => AV.skip(10));
const syncPlay = () => {
  const playing = !audio.paused;
  $('#play').classList.toggle('playing', playing);
  $('#play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
};
audio.addEventListener('play', syncPlay);
audio.addEventListener('pause', syncPlay);
audio.addEventListener('ended', syncPlay);

// Timeline scrubbing (Spotify style: bar thickens and the knob appears on hover)
const scrub = $('#scrub');
scrub.addEventListener('pointerdown', (e) => {
  if (AV.mode !== 'file' || !isFinite(audio.duration)) return;
  e.preventDefault();
  scrub.setPointerCapture(e.pointerId);
  scrub.classList.add('dragging');
  const rect = scrub.getBoundingClientRect();
  const seekTo = (x) => AV.seek(clamp((x - rect.left) / rect.width, 0, 1) * audio.duration);
  seekTo(e.clientX);
  const move = (ev) => seekTo(ev.clientX);
  const up = () => {
    scrub.removeEventListener('pointermove', move);
    scrub.removeEventListener('pointerup', up);
    scrub.classList.remove('dragging');
  };
  scrub.addEventListener('pointermove', move);
  scrub.addEventListener('pointerup', up);
});
scrub.addEventListener('keydown', (e) => {
  if (AV.mode !== 'file') return;
  if (e.key === 'ArrowRight') { e.preventDefault(); AV.skip(5); }
  if (e.key === 'ArrowLeft') { e.preventDefault(); AV.skip(-5); }
});

// Live readouts: timeline, mic level, per-zone meters in the card headers
const cards = { low: $('.card[data-zone="low"]'), mid: $('.card[data-zone="mid"]'), high: $('.card[data-zone="high"]') };
(function tick() {
  if (AV.mode === 'file') {
    const p = isFinite(audio.duration) && audio.duration ? (audio.currentTime / audio.duration) * 100 : 0;
    scrub.style.setProperty('--p', p);
    scrub.setAttribute('aria-valuemax', Math.round(audio.duration || 0));
    scrub.setAttribute('aria-valuenow', Math.round(audio.currentTime));
    $('#tNow').textContent = fmtTime(audio.currentTime);
    $('#tDur').textContent = fmtTime(audio.duration);
  } else if (AV.mode === 'mic') {
    const L = AV.levels;
    scrub.style.setProperty('--p', Math.min(100, ((L.low + L.mid + L.high) / 3) * 160));
  } else {
    scrub.style.setProperty('--p', 0);
  }
  for (const z in cards) cards[z].style.setProperty('--lvl', Math.min(1, AV.levels[z] * 1.4).toFixed(3));
  requestAnimationFrame(tick);
})();

/* ---------- Drawer open / close ---------- */
const panel = $('#panel'), openBtn = $('#openPanel');
function setPanel(open, focus = true) {
  document.body.classList.toggle('panel-closed', !open);
  panel.inert = !open;
  openBtn.hidden = open;
  if (!open) closeTips();
  if (focus) (open ? $('#closePanel') : openBtn).focus();
}
$('#closePanel').addEventListener('click', () => setPanel(false));
openBtn.addEventListener('click', () => setPanel(true));

/* ---------- Tips popover ---------- */
const tips = $('#tips'), infoBtn = $('#infoBtn');
function closeTips() { tips.hidden = true; infoBtn.setAttribute('aria-expanded', 'false'); }
infoBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  tips.hidden = !tips.hidden;
  infoBtn.setAttribute('aria-expanded', String(!tips.hidden));
});
document.addEventListener('click', (e) => { if (!tips.hidden && !tips.contains(e.target)) closeTips(); });

/* ---------- Global shortcuts ---------- */
document.addEventListener('keydown', (e) => {
  if (isTyping(e.target) || e.metaKey || e.ctrlKey) return;
  if (e.key === 'Escape' && !tips.hidden) { closeTips(); infoBtn.focus(); return; }
  if (e.key === 'h' || e.key === 'H') {
    e.preventDefault();
    setPanel(document.body.classList.contains('panel-closed'));
  }
  if (e.key === ' ' && (e.target === document.body || e.target.tagName === 'CANVAS' || e.target.tagName === 'MAIN')) {
    e.preventDefault();
    AV.toggle();
  }
});
