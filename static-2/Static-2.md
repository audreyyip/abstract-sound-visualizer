# Frequency-Based Generative Illustration Tool

## Project brief — v3 (music features, view modes, tempo mold)

### 1. Project concept

Create a tool that generates a **static abstract illustration** from
either live microphone input or an uploaded audio file. The artwork
is inspired by the visual language of Wassily Kandinsky (references:
*Capricious Forms*, *Several Circles* / *Stars*): expressive geometric
forms, organic shapes, circles, lines, curves, and balanced abstract
compositions.

The output is a still image, not an animated audio visualizer. Audio
analysis informs the visual elements, while controlled randomness makes
every generation visually distinct.

**v3 goal:** earlier outputs looked too similar from song to song. v3
pulls more *whole-track* information out of the music (loudness,
tempo, danceability, valence, duration, structure, climax, dominant
band) and lets each one drive a clearly visible part of the image.

### 2. User workflow

1.  Choose an audio source: microphone (Record / Stop) or file upload.
2.  The tool analyses the audio once (FFT + derived music features).
3.  The **"What the music measured"** panel shows duration, loudness,
    tempo, danceability, valence, significant changes, climax, key and
    the dominant band. Danceability, valence, tempo and dominant band
    can be overridden by the user.
4.  Adjust frequency-band crossovers and sensitivity.
5.  Choose a view: **Amalgamated** or **Timeline**.
6.  Set canvas size, density, wrapping, mold on/off and colours.
7.  Select **Generate illustration**. Each click = new seed and a new
    composition from the same analysis (or reuse a seed to reproduce).
8.  Download as PNG.

### 3. Audio analysis

#### 3.1 FFT sampling (unchanged)

-   FFT size 2048, Hann window, hop 1024 samples (2048 for tracks over
    ~5 min). Magnitudes stored in dB, normalised 0–1
    (−90 dB → 0, 0 dB → 1).
-   The full raw record is kept: every frame × every bin, plus each
    frame's RMS level. Grouped events and features are derived from it,
    so mappings can change without reanalysing.

#### 3.2 Time-based grouping (unchanged)

Per band, energy is normalised (5th–95th percentile), thresholded by
the Sensitivity slider, and adjacent frames are joined (gaps ≤ 2
frames). Each event keeps: start time, duration, frame count, number of
strong bins (`vc`), peak, mean, spectral centroid within the band, and
whether it falls inside the climax. Duration and bin count stay
separate attributes.

#### 3.3 Three frequency bands (unchanged)

Low / mid / high with two adjustable crossovers (defaults ≈ 250 Hz and
≈ 4 kHz).

#### 3.4 Whole-track music features (new)

All values are estimated from the audio alone; no external service
(e.g. Spotify's API) is used, so they are approximations of the
Spotify-style definitions.

| Feature | How it is measured | Range |
|---|---|---|
| **Duration** | Sample count ÷ sample rate | seconds |
| **Loudness** | Power-mean of frame RMS in dBFS, ignoring frames below −60 dB | −35 dBFS → 0 … −8 dBFS → 1 |
| **Tempo (BPM)** | Spectral-flux onset envelope → autocorrelation → strongest lag between 55–200 BPM, gently weighted toward 120 BPM | BPM |
| **Danceability** | 30% pulse clarity (how strong the beat periodicity is) + 25% rhythm stability (tempo measured in 8 s windows, compared with the global tempo) + 25% beat strength (periodicity of the bass onsets) + 20% tempo fit (peaks around 118 BPM) | 0–1 |
| **Valence** (estimate) | 35% major vs minor (chroma from spectral peaks correlated with Krumhansl key profiles) + 20% brightness (spectral centroid) + 15% tempo + 15% danceability + 15% loudness | 0–1 |
| **Significant changes** | Track split into ≥ 0.5 s blocks described by 16 log-spaced bands + energy. A novelty curve compares the 3 s before and after each block; peaks above mean + 0.8 σ, at least 4 s apart, count as changes (with a strength) | count + times |
| **Climax** | Self-similarity of 2 s sequences finds how often each passage *repeats*; combined with loudness (55% energy, 45% repetition) and smoothed. The top region (4–30 s) is the climax. Also stores how many times the pattern recurs, a 16-band spectral profile, and a 16-step rhythm (one bar) | start, end, repeats, fingerprint |
| **Dominant band** | Per frame, the loudest band after compensating for music's natural high-frequency roll-off (+4.5 dB/octave), blended with the overall band averages | shares of low / mid / high |
| **Key** | From the same chroma analysis (shown for information) | e.g. "A minor" |

Valence *can* be estimated from the data, so it is calculated
automatically; a manual slider is provided for when the estimate feels
wrong.

### 4. Visual mapping

#### 4.1 Base vocabulary (unchanged)

-   **Low → circles**: large circles placed for separation (best of 7
    random spots), styles flat / concentric rings / dark "void" with
    dots / halo; small satellite circles nearby.
-   **Mid → organic forms**: blobs and ribbons, sometimes wrapping
    around low circles or high clusters; half carry Kandinsky inner
    patterns (echo outline, dots, hatch, stripes, eyes, checks).
-   **High → clusters** of dots, dashes and curves, grouped by register
    and duration (recurring sounds share a cluster).

#### 4.2 Music feature → visual

| Feature | Visual effect |
|---|---|
| **Loudness** | Element size (×0.8 → ×1.25), outline weight, slightly more density |
| **Danceability** | Density (×0.5 → ×1.35); shape vocabulary unlocks progressively: squares and half-discs (≈ 0.3), crescents and rounded triangles (≈ 0.4), triangles (≈ 0.45), spiky organic forms (≈ 0.5), zigzags, crosses, tiny squares, checker patterns and grids (≈ 0.55–0.6); geometric accents (bars, big triangles, checkerboards, nested squares) scale with danceability^1.6; widens the colour range together with valence |
| **Valence** | Colour range = 55% valence + 45% danceability. Below 0.5, every colour's hue is pulled toward one anchor hue (the dominant band's first colour) and desaturated, giving a cohesive, near-monotone tonal palette; the paper is lightly tinted too. Above 0.5, saturation lifts and up to 3 extra hue-shifted colours are added to each band |
| **Duration** | Amalgamated: density only (30 s ≈ ×0.8, 1 min ×1.0, 3 min ×1.45, 5 min ×1.7). Timeline: the length of the timeline (more rows) |
| **Tempo (BPM)** | Mold cell radius (60 BPM → small cells, 180 BPM → large beads) |
| **Significant changes** | Mold complexity: more colonies (= separate mold shapes), wider sensor angle, more random turning (= more branches), more mold steps and agents, more spores (rings, dots, triangles) on the strands. In the timeline they are also drawn as slanted marker lines |
| **Climax** | A unique **climax emblem** (see 4.4); climax events are drawn ~1.3× larger, often patterned, and large climax circles get an outline |
| **Dominant band** | Count multiplier per band (0.4× to 2×). Low-dominant: more circles plus orbiting constellations of small circles. Mid-dominant: more organic shapes. High-dominant: dots, lines and dashes scattered across the whole page plus long Kandinsky lines |

#### 4.3 View modes

-   **Amalgamated** (as before): all shapes layered on one canvas.
    Duration only affects density. The climax emblem sits on a
    rule-of-thirds focal point, with smaller echoes, one for each time
    the climax pattern recurs (max 6).
-   **Timeline**: the song reads left → right, top → bottom like text.
    Each row = *Seconds per row* (default 20 s). With *Extend canvas
    height* on, row height is fixed (17% of width) and the canvas grows
    taller for longer tracks (capped at 16,000 px); with it off, rows are
    squeezed into the chosen height. Each event is drawn at its own time:
    high clusters near the top of the row, mid forms in the middle
    (sustained sounds become ribbons stretched along their real
    duration, wrapping onto the next row), low circles lower down. A
    baseline with 5 s ticks runs under each row; the climax is a tinted
    band with the emblem at its centre; changes are slanted markers; a
    ringed dot marks the end of the track.

#### 4.4 Climax emblem

Generated from the climax's own fingerprint, so it differs per song:

-   **Petals**: n-fold symmetry, n = number of times the climax pattern
    occurs + 2 (3–12). Petal lengths follow the climax's 16-band
    spectral profile.
-   **Rhythm ring**: 16 spokes = 16 sixteenth-notes of one bar; spoke
    length and end-dots follow onset strength at that step (rotated so
    the strongest hit is first).
-   **Centre rings**: three discs sized by the climax's low, mid and
    high energy.

#### 4.5 Tempo mold (static version of `mold.js`)

The physarum logic of `mold.js` (three sensors, steer toward the
strongest trail, ±45° turns, random choice when both sides are
stronger) runs for a fixed number of steps on an off-screen trail grid
with diffusion and decay. Only the final, well-travelled strand
positions are drawn, as separate round cells (one per 2.3 × radius) in
the Mold colour, plus nucleus rings at each colony seed. Amalgamated:
colonies are scattered (the first near the emblem), each confined to a
local area. Timeline: colonies start at significant changes and stay
within their row.

#### 4.6 Composition and layering

Background → (timeline: climax band, baselines) → geometric accents →
back low shapes → mold → mid shapes → front low shapes → climax
emblem(s) → high marks → long lines / change markers / end mark.

### 5. Randomness and repeat generation (unchanged)

Analysis runs once; each Generate uses a fresh 32-bit seed (shown in
the Seed field; tick *Reuse seed* to reproduce). Randomness controls
placement, shape variants, rotation, palette extensions, mold paths and
wrapping, while audio-derived values keep their meaning.

### 6. User controls

-   Audio: upload, Record / Stop with level meter.
-   Measured values with overrides: danceability, valence, tempo
    sliders; dominant band (Auto / Low / Mid / High).
-   Frequency bands: two crossovers, sensitivity.
-   View: Amalgamated / Timeline toggle; seconds per row; extend height.
-   Canvas: width × height (px) with Square / Portrait / Landscape
    presets; density; wrapping probability; tempo mold on/off.
-   Colours: preset (Kandinsky, My palette, Custom); two colours each
    for low / mid / high, plus Mold and Paper; *Let valence &
    danceability shape the palette* (off = exact colours).
-   Seed + reuse, Generate, Download PNG.

### 7. Data model

Raw frames and grouped events as in v2. New whole-track feature
record:

``` json
{
  "dur": 96.0, "loudDb": -16.3, "loud": 0.7,
  "bpm": 123, "pulse": 0.52, "stability": 0.9, "beat": 0.8, "dance": 0.86,
  "valence": 0.8, "key": "C major", "bright": 0.4,
  "changes": [{ "t": 31.0, "s": 0.8 }],
  "climax": { "start": 16, "end": 29, "repeats": 5, "intensity": 0.6,
              "profile": [/* 16 values 0–1 */], "rhythm": [/* 16 values 0–1 */] },
  "shares": { "low": 0.45, "mid": 0.35, "high": 0.2 }, "dominant": "low"
}
```

### 8. Implementation

Browser-based, four files:

-   `index.html` — layout and controls.
-   `style.css` — panel and stage styling.
-   `script.js` — vanilla JS: audio input, FFT, events, music features,
    readout, UI wiring.
-   `sketch.js` — p5.js (global mode, `noLoop`, `pixelDensity(1)`):
    palette shaping, both view modes, shapes, climax emblem, static mold,
    PNG export via `saveCanvas`.

p5.js 1.11.1 loads from the jsDelivr CDN. Open `index.html` through a
local server (e.g. VS Code Live Server) if the browser blocks
microphone access on `file://`.

Fixed from v2: the "void" circle style used the literal string `'o.col'`
as its fill and drew in the wrong colour.

### 9. Decisions so far

-   Browser-based; mic recording (Record / Stop) + file upload; full
    track analysed.
-   Adjustable band crossovers; custom W × H; PNG only.
-   Palettes: Kandinsky preset, "My palette" (Low #1A3E91 / #8951B6,
    Mid #37B7C3 / #85BB4F, High #FFAB5B / #FF6BBD), custom pickers.
-   Mid shapes: mix of plain smooth blobs and blobs with inner patterns;
    wrapping sometimes, not always.
-   High clusters reflect duration and repetition, not time position
    (Amalgamated view).
-   Long songs: strongest events first, smaller events layered over.
-   v3: loudness, danceability, valence, duration, tempo, changes,
    climax and dominant band all drive visuals; two view modes; static
    mold for tempo.

### 10. Open questions (v3)

1.  **Timeline reading direction:** should rows always read left → right,
    or alternate direction each row (boustrophedon) so the line flows
    continuously?
2.  **Timeline height:** is "canvas grows taller for longer songs" right,
    or should long songs keep the chosen size and use more, thinner rows?
3.  **Climax emblem:** keep the flower/rhythm-wheel form, or should the
    climax pattern be expressed differently (e.g. a repeated motif tiled
    in a band, or a larger concentric-circle "sun")?
4.  **Mold colour:** one fixed Mold colour (current), or take its
    colour from the dominant band?
5.  **Low valence:** should monotone palettes also darken (shift toward
    deeper tones), or stay at the same lightness and only lose hue range
    (current)?
6.  **Dominant band strength:** the dominant band currently gets up to
    2× more elements. Should that effect be stronger (e.g. almost only
    circles for bass-heavy songs)?
7.  **Danceability readings:** strongly rhythmic tracks quickly reach
    0.9–1.0. Should the scale be stretched so dance tracks differ more
    from each other?
8.  **Export:** PNG only, or also SVG now that the composition is more
    geometric?
9.  **Reference image:** still pending. Please upload the Kandinsky
    image(s) you mentioned.
