# Audio circles: spec and notes

An audio-reactive visual inspired by Capricious Forms by Kandinsky.
Open `index.html` in a browser (Chrome, Edge, Firefox or Safari). No build step or server is required, though the microphone may need `localhost` or https in some browsers. Use p5.js.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Canvas and control panel |
| `style.css` | Panel and page styling |
| `script.js` | Audio analysis, circle behaviour and drawing |
| `ui.js` | Control panel: sliders, toggles, player, drawer |

## Audio source

- Upload an audio file (plays through your speakers and drives the visual).
- Live microphone (analysed only, never played back, to avoid feedback).
- Both are available; choosing one stops the other.

## Data and zones

- FFT size 2048 gives 1024 bins. Bins up to about 12 kHz are used, grouped in fives, which gives roughly 110 circles.
- Zones are set by share of the analysed range: low is the first 25%, mid the next 40%, high the remaining 35%. Change `ZONE_SPLIT` in `script.js` to adjust.
- Higher frequencies are naturally quieter, so each zone has a gain (`ZONES[...].gain`) to even them out. The sensitivity slider scales all of them.

## Colour

Louder means further along the gradient.

| Zone | Quiet | Loud |
| --- | --- | --- |
| Low | `#1A3E91` | `#8951B6` |
| Mid | `#37B7C3` | `#85BB4F` |
| High | `#FFAB5B` | `#FF6BBD` |

## Shape Conditions
Circles appear on beat drops, organic shapes appear with medium frequency bins and morph (different "blobs" extending from main body) according to how loud it gets. High frequency bins appear as small dots and lines within an organic shape or in the surrounding environment, and can cluster together before disappearing.

## Size

Size grows with the average of the shapes's five bins. Low-frequency shapes are the largest, mid are medium and high are the smallest (`ZONES[...].size`). Quiet shapes shrink to small dots.

## Density

Every circle has a fixed random threshold. The louder a zone is overall, the larger the share of its circles that fade in. A loud mid range shows many mid circles, a quiet one shows few.

## Movement (toggle)

- **Pop and Expand:** shapes appear in a cluster explode and expand like fireworks when there is a larger value. a falling value has them shrinking and disappearing.
- **Float:** circles orbit gently around a home position. A rising value nudges them up, a falling value nudges them down, and the nudge fades away.

## Horizontal position (toggle)

- **Spread evenly:** shapes in a zone are spaced across the full width in frequency order.
- **Wander:** each shape picks a new random horizontal and vertical target every few seconds and eases there.

## Look and feel

- Circle style: solid, glow.
- Cell style: Organic and unpreditable shape sizes
- Trails: off or on (the previous frame fades rather than clearing).
- Background: white by default, with presets and a custom colour picker.
- Smoothing: the analyser is smoothed, and values, size, position and visibility all use exponential easing.

## Tweaking

All main constants are at the top of `script.js`: `FFT_SIZE`, `MAX_HZ`, `ZONE_SPLIT`, and the per-zone `y`, `size` and `gain`.

## Control panel

- Side drawer on the left, open by default. `«` or `H` hides it; `»` (bottom left) or `H` brings it back.
- Top: Upload / Use microphone, then a Spotify-style timeline with back 10 s, play/pause and forward 10 s. In mic mode the timeline becomes a live level meter.
- Settings sit in collapsible cards, each mapped to the script's existing controls:
  - Low · Bass circles: chance, lifespan, bounce, size, gain
  - Mid · Mold: gain, plus a live readout of sensor angle, distance, speed, radius and groups
  - High · Dots & lines: placement (spread / wander), pull, spread, drift, lifespan, size, gain
  - Look: circle style (solid / glow), background
  - Analysis: sensitivity, smoothing, low and mid zone share (changing a zone share rebuilds the sim)
- Low, Mid and High cards show a live level meter in their header.
- Sliders: the value pill is the handle. Drag it (Shift for fine), click it to type (maths works: `0.5*2`, `+0.1`, `/2`), drag the label to scrub, arrows to nudge, double-click or ↺ to reset, click the min/max labels to jump. Typed values are kept exact rather than snapped.
- Background: swatches, a hex field (paste `#ff6bbd` or type `fff`) and the native colour picker.
- Settings are remembered in the browser between visits. "Reset all" restores the defaults.
