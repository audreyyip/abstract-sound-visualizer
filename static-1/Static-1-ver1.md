# Audio → Kandinsky Illustration Generator

A browser tool that listens to a song (microphone or uploaded audio file), analyses it with an FFT, and generates a **static** illustration in the spirit of Kandinsky's *Capricious Forms* and *Stars*. The frequency data decides which shapes appear and how big they are. Every click of **Generate** produces a new composition, even from the same audio.

---

## 1. Core idea

| Band | What it represents | Visual language |
|---|---|---|
| **Low** | Bass, kick, sub | Large circles, sporadically placed across the page |
| **Mid** | Vocals, guitars, keys, most melody | Organic Kandinsky-like shapes that sometimes wrap around the low and high marks. Size depends on how many values are grouped and how long the sound lasts |
| **High** | Hi-hats, air, sibilance, sparkle | Clusters of small dots, short lines and tiny curves |

Shapes may overlap. Overlap is part of the look.

---

## 2. Decisions so far

- **Audio input:** microphone *or* file upload
- **FFT bins:** three bands (low / mid / high), cutoffs adjustable with **sliders**
- **Canvas size:** custom **width × height in pixels**
- **Colours:** a Kandinsky preset palette, custom colour pickers per band, and your own custom palette (see §6)
- **Export:** PNG download only
- **Mid-frequency shapes:** random mix of smooth outline-only blobs and blobs with Kandinsky-style inner patterns
- **High clusters:** driven by event duration and how often the sound repeats in the song
- **Long songs:** strongest events drawn prominently, smaller events included and overlapped on top
- **Randomness:** every Generate click uses a fresh random seed
- **Files:** separate `index.html`, `style.css`, `script.js`

---

## 3. Audio analysis pipeline

One pipeline for both inputs so the rest of the code does not care where the audio came from.

### 3.1 Getting the samples

- **File upload:** read the file → `AudioContext.decodeAudioData()` → mix down to mono `Float32Array` of PCM samples.
- **Microphone:** `getUserMedia({ audio: true })` → capture raw samples into a growing `Float32Array` (AudioWorklet preferred, ScriptProcessor as fallback) while the user presses **Record**, until they press **Stop**. A live level meter shows that sound is coming in.

Both paths end with `{ samples, sampleRate }`.

### 3.2 FFT pass (records *all* frequency values)

- Window: **Hann**, `fftSize = 2048`
- Hop size: `1024` samples (about 23 ms at 44.1 kHz)
- For each frame, store the magnitude of every bin (converted to dB, then normalised 0–1)
- Result: a **spectrogram** held in memory, `frames[t][bin]`, stored in a `Float32Array`
- Bin frequency = `bin × sampleRate / fftSize`

A 4-minute track is roughly 10k frames × 1025 bins, about 40 MB. That is fine for a browser. If it ever becomes a problem, raise the hop size to 2048.

The spectrogram is computed **once per audio source** and cached. Moving a band slider or pressing Generate never re-runs the FFT.

### 3.3 Band energy

For each frame and each band, average the normalised magnitudes of the bins inside that band's frequency range. This gives three time series: `low[t]`, `mid[t]`, `high[t]`.

Normalise each series against **its own** loudness range (for example 5th to 95th percentile). Otherwise quiet highs would never show up next to loud bass.

### 3.4 Grouping by duration (events)

For each band, walk through time and group consecutive frames that are above that band's threshold into an **event**.

```
event = {
  band,            // 'low' | 'mid' | 'high'
  startTime,       // seconds
  duration,        // seconds
  frameCount,      // number of frames grouped
  valueCount,      // total bins above threshold across those frames
  peakEnergy,      // 0–1
  meanEnergy       // 0–1
}
```

- **Threshold:** adaptive, e.g. above that band's median plus a margin.
- **Gap tolerance:** merge events separated by 2 frames or fewer, so a flickering sound is not chopped into dust.
- **Minimum length:** ignore events shorter than about 1 frame to remove noise.

The events (not the raw frames) drive the illustration. The full spectrogram is still stored.

### 3.5 Band cutoff sliders

- Two handles on one frequency slider (log scale, 20 Hz – 20 kHz): **low | mid** and **mid | high**.
- Suggested default: **250 Hz** and **4 kHz**.
- The handles cannot cross.
- Moving a handle re-runs §3.3 and §3.4 from the cached spectrogram (fast) and updates a small band readout.

---

## 4. How each band is drawn

All placement uses a **seeded random number generator** (e.g. mulberry32). On each Generate click a new seed is created and shown beside the canvas. The same seed with the same audio and settings reproduces the same picture.

### 4.1 Low → large circles

- One circle per low event. If there are too many, keep the strongest N (cap by canvas area).
- **Radius** scales with `peakEnergy` and, a little, with `duration`, relative to the canvas size.
- **Position:** random across the whole page. Overlap with anything is allowed. Some circles slightly overlap the page edge.
- **Colour:** random pick from the low palette.
- **Style variants (random):**
  - solid flat fill (most common, like the large discs in *Capricious Forms*)
  - concentric rings (like the ringed circles in *Stars*)
  - rare dark "void" circle with a few tiny dots inside (also from *Stars*)

### 4.2 High → small dots, lines and curves in clusters

- **Grouping by repetition:** high events that sound alike (similar dominant frequency region within the high band and similar length) are grouped into one **recurring sound**. Each recurring sound becomes one **cluster** with a random centre on the page. Position is *not* tied to when the sound happens in the song.
- **Number of marks** in a cluster scales with **how many times the sound repeats** across the song (its `repeatCount`).
- **Cluster spread and mark length** scale with **how long the events last** (their average `duration`). Longer high sounds give a wider cluster and longer dashes and curves. Quick, short ticks give a tight cluster of dots.
- Marks are scattered around the cluster centre with a Gaussian spread, so the cluster is dense in the middle and thins out at the edges.
- **Mark types**, mixed per cluster:
  - dots (about 2–8 px at 1000 px canvas width, scaled with canvas size)
  - short straight dashes
  - small curves and arcs
- Marks within one cluster share a loose direction (like the red dash cluster in *Capricious Forms*), with some variation.
- **Colour:** random pick from the high palette.

### 4.3 Mid → organic shapes

- One shape per mid event (merge very small neighbours into one larger shape so the page does not fill with tiny blobs).
- **Size** is driven by how many values are grouped (`valueCount`) and how long the sound lasts (`duration`). A long, rich mid sound makes a big shape. A short blip makes a small one.
- **Two shape families**, picked at random:
  1. **Blob:** a closed smooth curve through points with noisy radii, giving lobes and bumps (like the shape in *Stars*).
  2. **Ribbon / tendril:** a thick path that meanders with a changing width and a rounded or tapering end (like the worm-like forms in *Capricious Forms*).
- **Wrapping (not always):** shapes are placed *after* the low circles and high clusters exist. Each mid shape has a chance (e.g. 60%, tweakable) of picking an existing circle or cluster as an anchor and growing around it, so its outline curves around that group with some spacing. Otherwise it is placed freely.
- **Look (random mix, per shape):**
  - **Smooth:** flat colour fill with a contrasting outline.
  - **Patterned:** the same fill and outline, plus inner decoration clipped inside the shape. Random choice of: inset outline echo, dot field, grid or hatch lines, stripes, small "eye" circles with a ring and centre dot.
- **Colour:** fill from the mid palette, outline from a darker or lighter tone of a palette colour.

### 4.4 Layer order

1. Background
2. Mid shapes (mostly behind)
3. Low circles (some behind, some in front of mid shapes, chosen randomly)
4. High clusters (always on top, so the fine marks stay visible)

### 4.5 Long songs: strong events first, small events layered over

Long songs produce far more events than a page can hold. Instead of throwing the weak ones away, events in every band are ranked and split into two tiers:

- **Major events:** the strongest events, ranked by `peakEnergy × duration` (roughly the top 30%, adjustable). These are drawn at full size and define the composition.
- **Minor events:** everything else, up to a density cap based on canvas area. These are drawn **smaller** (and slightly more transparent) and are **placed overlapping** the major shapes, so they read as texture on top of the main forms rather than competing with them.

Rules:

- The density cap is based on canvas area, so a bigger canvas can hold more shapes.
- Minor mid shapes are scaled down, not removed.
- Minor high marks are folded into the existing clusters where possible.
- Minor low circles are drawn as small circles on or near the large ones.
- If the cap is reached, the weakest minor events are dropped first.

---

## 5. "Different every time"

- A new random seed is made on each Generate click (`crypto.getRandomValues`).
- The seed drives: positions, circle style variants, mid shape family and look, wrap decisions, cluster centres, mark types.
- The audio-derived numbers (how many shapes, how big) stay the same, so the pictures from one song feel related but never identical.

---

## 6. Colours

### 6.1 Controls

- **Palette preset dropdown:** Kandinsky / My palette / Custom
- **Custom pickers:** 2 colour pickers for each band (6 total). Choosing a preset fills the pickers; editing a picker switches the dropdown to Custom.
- **Background colour:** one extra picker (default warm cream, like *Capricious Forms*)

### 6.2 My palette (from your message)

| Band | Colour 1 | Colour 2 |
|---|---|---|
| Low | `#1A3E91` | `#8951B6` |
| Mid | `#37B7C3` | `#85BB4F` |
| High | `#FFAB5B` | `#FF6BBD` |

### 6.3 Kandinsky preset (starting point, eyeballed from the two images, tune by eye)

| Band | Colour 1 | Colour 2 |
|---|---|---|
| Low | `#2E7DB5` (cobalt, *Stars*) | `#E4574A` (coral red, *Capricious Forms*) |
| Mid | `#A9D5C0` (mint) | `#B9A6D6` (lilac) |
| High | `#D1246E` (magenta) | `#E3BE72` (ochre) |

Background default: `#EFE7D3` (cream). Optional extra: a near-black `#0B0B0F` used only for the rare "void" circle.

---

## 7. Interface

```
┌───────────────────────────────────────────────────────────────┐
│  Audio:   [ Upload file ]   [ ● Record ] [ ■ Stop ]  (meter)  │
│  Canvas:  Width [ 1600 ] px   Height [ 2000 ] px              │
│  Bands:   Low|Mid [250 Hz]    Mid|High [4000 Hz]   (sliders)  │
│  Colours: Preset [ Kandinsky ▾ ]  + 6 pickers + background    │
│                                                               │
│                    [ Generate ]   [ Download PNG ]            │
│                                                               │
│                 ┌─────────────────────────┐                   │
│                 │       preview canvas     │   seed: 83920174 │
│                 └─────────────────────────┘                   │
└───────────────────────────────────────────────────────────────┘
```

- Generate is disabled until audio has been analysed.
- A small status line shows: duration, number of frames, number of low / mid / high events.
- The canvas is drawn at the **true pixel size** entered, and shown scaled down by CSS to fit the screen.
- **Download PNG** exports the canvas at full size, filename like `kandinsky-<seed>.png`.

---

## 8. File structure

```
/index.html    markup and controls
/style.css     layout and styling
/script.js     audio input, FFT, band grouping, drawing, export
```

Suggested code sections in `script.js`:

1. Audio input (file, mic, shared `{ samples, sampleRate }`)
2. FFT and spectrogram
3. Band energy and event grouping
4. Seeded random helpers
5. Shape generators: circles, high-frequency marks, blobs, ribbons, inner patterns
6. Composition and layer order
7. UI wiring and PNG export

Drawing can be done with plain Canvas 2D, or with p5.js in `noLoop()` mode if you would rather stay in p5. Canvas 2D is lighter and exports at exact pixel size more easily.

---

## 9. Edge cases to handle

- Microphone permission denied → clear message, file upload still works.
- Silent or very quiet audio → show a "nothing to draw" message instead of a blank canvas.
- Very short clips → allow, but expect very few shapes.
- Very large canvas (e.g. above ~6000 px on a side) → warn about memory and possible export failure.
- Very long audio → cap the number of shapes per band so the picture does not turn solid.
- Unsupported or corrupt file → friendly error.
- Sliders set so a band is very narrow → warn that it may produce few events.

---

## 10. Suggested extras (not requested, optional)

- **Density slider** (more or fewer shapes overall)
- **Wrap chance slider** for mid shapes (default about 60%)
- **Seed field** so a favourite composition can be re-entered and reproduced
- **Sensitivity slider** for the event threshold

---

## 11. Acceptance checklist

- [ ] Uploading an audio file produces a spectrogram without playing the song
- [ ] Recording from the mic and pressing Stop produces the same kind of result
- [ ] Moving the band sliders changes the number and kind of shapes without re-running the FFT
- [ ] Clicking Generate twice on the same audio gives two clearly different compositions
- [ ] Low events show as large circles, high events as clustered dots, lines and curves, mid events as organic shapes
- [ ] A longer or richer mid sound produces a visibly larger shape
- [ ] Some mid shapes wrap around other shapes and some do not
- [ ] Smooth and patterned mid shapes both appear
- [ ] Shapes overlap freely
- [ ] Palette dropdown, custom pickers and background colour all work
- [ ] Custom width and height are respected in the downloaded PNG

---

## 12. Resolved questions

1. **High clusters and time:** clusters are driven by how long an event lasts and how many times it repeats in the song, not by where it sits in time (see §4.2).
2. **Long songs:** the strongest events are drawn prominently, with smaller events also present and overlapped on top (see §4.5).
3. **Kandinsky preset colours:** the current values in §6.3 stay as they are.

No open questions remain.
