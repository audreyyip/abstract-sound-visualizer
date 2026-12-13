# Frequency-Based Generative Illustration Tool

## Project brief — v3.1 (music features, view modes, tempo mold, recursive climax motif)

### 1. Project concept

Create a tool that generates a **static abstract illustration** from
either live microphone input or an uploaded audio file. The artwork
is inspired by the visual language of Wassily Kandinsky (references:
*Capricious Forms* for composition and shape behaviour, *Succession*
for the timeline view): expressive geometric forms, organic shapes,
circles, lines, curves, and balanced abstract compositions.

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

#### 3.4 Whole-track music features

All values are estimated from the audio alone; no external service
(e.g. Spotify's API) is used, so they are approximations of the
Spotify-style definitions.

| Feature | How it is measured | Range |
|---|---|---|
| **Duration** | Sample count ÷ sample rate | seconds |
| **Loudness** | Power-mean of frame RMS in dBFS, ignoring frames below −60 dB | −35 dBFS → 0 … −8 dBFS → 1 |
| **Tempo (BPM)** | Spectral-flux onset envelope → autocorrelation → strongest lag between 55–200 BPM, gently weighted toward 120 BPM | BPM |
| **Danceability** | 30% pulse clarity + 25% rhythm stability + 25% beat strength + 20% tempo fit (peaks around 118 BPM) | 0–1 |
| **Valence** (estimate) | 35% major vs minor + 20% brightness + 15% tempo + 15% danceability + 15% loudness | 0–1 |
| **Significant changes** | Novelty curve over ≥ 0.5 s blocks (16 log bands + energy), 3 s before vs after; peaks above mean + 0.8 σ, ≥ 4 s apart | count + times |
| **Climax** | Self-similarity of 2 s sequences (repetition) combined with loudness (55% energy, 45% repetition), smoothed; top region 4–30 s. Also stores how many times the pattern recurs, a 16-band spectral profile, and a 16-step rhythm (one bar) | start, end, repeats, fingerprint |
| **Dominant band** | Per frame, the loudest band after +4.5 dB/octave roll-off compensation, blended with overall band averages | shares of low / mid / high |
| **Key** | From the chroma analysis (shown for information) | e.g. "A minor" |

### 4. Visual mapping

#### 4.1 Base vocabulary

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
| **Danceability** | Density (×0.5 → ×1.35); shape vocabulary unlocks progressively (squares, half-discs, crescents, rounded triangles, triangles, spiky forms, zigzags, crosses, checkers, grids); geometric accents scale with danceability^1.6; widens the colour range with valence |
| **Valence** | Colour range = 55% valence + 45% danceability. Below 0.5 → near-monotone tonal palette around one anchor hue; above 0.5 → more saturation and up to 3 extra hue-shifted colours per band |
| **Duration** | Amalgamated: density only. Timeline: number of rows |
| **Tempo (BPM)** | Mold cell radius |
| **Significant changes** | Mold complexity (colonies, branching, spores). Timeline only: drawn as slanted "tuning-fork" markers (line + arc; arc size = strength of the change) |
| **Climax** | One recursive **climax motif** (see 4.4) plus a climax texture: a stipple cloud around the motif (amalgamated) or a dot / stripe / speckle field behind the climax seconds (timeline). Climax events are drawn 1.6× larger, often patterned, and in the timeline every climax event is kept |
| **Dominant band** | Count multiplier per band (0.4× to 2×) plus low constellations / high scatter and long lines |

#### 4.3 View modes

-   **Amalgamated**: all shapes layered on one canvas. Duration only
    affects density. One climax motif sits on a rule-of-thirds focal
    point over a stipple cloud (after the red stippled area in
    *Capricious Forms*). No echo copies — repetition is expressed by the
    motif's branch count.
-   **Timeline** (after *Succession*): the song reads left → right, top
    → bottom like text. Each row = *Seconds per row* (default 20 s).
    Every shape is fitted inside its own row (between the row top and
    its baseline), so nothing crosses into another bar. Sustained mid
    sounds become ribbons along their real duration; a sound still
    ringing at the end of a row continues at the start of the next row.
    Baselines with 5 s ticks, change markers, end mark. The climax is a
    textured field (dots, stripes or speckle) whose density fades in and
    out with the climax envelope — no tinted box — with the motif at the
    climax centre.

#### 4.4 Climax motif (recursive, replaces the flower emblem)

References: compound inflorescences (dichasium / umbel) and recursive
overlapping circles. Chosen per seed (60% branches / 40% circles), or
forced with `climaxStyle: 'branches' | 'circles'`.

-   **Count**: primary branches (or child circles) = number of times
    the climax / chorus pattern repeats (clamped 2–9).
-   **Recursion**: each branch forks in two (circles nest n children)
    until there are at least 16 tips.
-   **Rhythm on the tips**: tips read in order as one bar of 16
    sixteenth-notes (more tips → the bar repeats). Dot size = onset
    strength at that step; strong steps filled in colour (downbeats in
    the first low colour), weak steps small open or ink dots.
-   **Spectral profile** sets each primary branch's length.
-   Removed: the 16-spoke rhythm ring, the petals, and the
    semi-transparent wash behind the emblem.

#### 4.5 Tempo mold (static version of `mold.js`)

Physarum agents on an off-screen trail grid with diffusion and decay;
final strand positions drawn as round cells in the Mold colour, plus
nucleus rings at colony seeds. Amalgamated: colonies scattered (the
first near the climax motif). Timeline: colonies start at significant
changes and stay within their row.

#### 4.6 Composition and layering

Background → (timeline: climax field, baselines) → geometric accents →
back low shapes → mold → mid shapes → front low shapes → (amalgamated:
climax stipple) → climax motif → high marks → long lines / change
markers / end mark.

### 5. Randomness and repeat generation (unchanged)

Analysis runs once; each Generate uses a fresh 32-bit seed (Seed field;
*Reuse seed* to reproduce). Randomness controls placement, shape
variants, rotation, palette extensions, mold paths, wrapping and climax
motif style, while audio-derived values keep their meaning.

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
    danceability shape the palette*.
-   Seed + reuse, Generate, Download PNG.
-   Optional renderer param (not yet in the UI): `climaxStyle`.

### 7. Data model

Raw frames and grouped events as in v2. Whole-track feature record:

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

Browser-based, four files: `index.html`, `style.css`, `script.js`
(audio, FFT, events, features, UI) and `sketch.js` (p5.js global mode,
`noLoop`, `pixelDensity(1)`: palette, both views, shapes, climax motif,
mold, PNG export). p5.js 1.11.1 from jsDelivr. Use a local server if
the browser blocks the microphone on `file://`.

### 9. Decisions so far

-   Browser-based; mic recording (Record / Stop) + file upload; full
    track analysed.
-   Adjustable band crossovers; custom W × H; PNG only.
-   Palettes: Kandinsky preset, "My palette" (Low #1A3E91 / #8951B6,
    Mid #37B7C3 / #85BB4F, High #FFAB5B / #FF6BBD), custom pickers.
-   Mid shapes: mix of plain and patterned blobs; wrapping sometimes.
-   High clusters reflect duration and repetition (Amalgamated view).
-   v3: all music features drive visuals; two view modes; static mold.
-   v3.1: climax = one recursive motif (branches = chorus repeats,
    rhythm on the tips), no echo copies, no translucent wash, no tinted
    climax box (texture field instead); climax shapes 1.6× larger;
    timeline shapes confined to their own row.

### 10. Open questions

1.  Timeline reading direction: always left → right, or alternate rows?
2.  Timeline height: grow taller for long songs, or thinner rows?
3.  Mold colour: fixed, or from the dominant band?
4.  Low valence: also darken, or only narrow the hue range?
5.  Dominant band strength: stronger than 2×?
6.  Danceability: stretch the scale for strongly rhythmic tracks?
7.  Still to build from the original answers: physical sizes (inches /
    cm at 300 dpi), transparent-background export, outline / filled /
    mixed toggle, one colour per band.
