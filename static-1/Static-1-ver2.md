# Frequency-Based Generative Illustration Tool

## Project brief and initial requirements

### 1. Project concept

Create a tool that generates a **static abstract illustration** from
either live microphone input or an uploaded audio file. The artwork
should be inspired by the visual language of Wassily Kandinsky:
expressive geometric forms, organic shapes, circles, lines, curves, and
carefully balanced abstract compositions.

The output is a still image, not an animated audio visualizer. Audio
analysis informs the visual elements, while controlled randomness makes
every generation visually distinct.

> Reference artwork: the request mentions an attached Kandinsky
> reference image, but no image was available in the materials I could
> inspect. Add the reference image before finalizing the visual style.

### 2. User workflow

1.  Choose an audio source:
    -   Microphone input
    -   Audio file upload
2.  Record or load the audio.
3.  Analyse the audio using the Fast Fourier Transform (FFT).
4.  Preserve the measured frequency data over time.
5.  Group the data into low-, medium-, and high-frequency bands.
6.  Configure canvas size and frequency-band colours.
7.  Select **Generate illustration**.
8.  Display the resulting static illustration.
9.  Allow the user to generate again from the same audio. Each
    generation should use a new random composition while remaining
    influenced by the same audio analysis.
10. Export or save the illustration (export format and resolution to be
    confirmed).

### 3. Audio analysis

#### 3.1 FFT sampling

Use an FFT-based audio analyser to obtain frequency magnitudes at
successive time intervals. For each analysis frame, retain at least:

-   Timestamp or frame start time
-   Frequency-bin index
-   Frequency in Hz
-   Magnitude or normalized amplitude
-   Analysis window / FFT configuration

Keep the raw FFT measurements separate from the grouped data used for
drawing. This preserves the full analysis record and allows visual
mapping rules to be adjusted without analysing the audio again.

#### 3.2 Time-based grouping

Group measurements over time so that sustained sounds can be
distinguished from short events. The grouping interval, overlap between
analysis windows, and rules for joining adjacent frames need to be
selected.

For each group, useful derived values include:

-   Start and end time
-   Duration
-   Frequency range / band
-   Mean magnitude
-   Peak magnitude
-   Magnitude variation
-   Number of FFT measurements represented

The illustration should respond to both the duration of a sound and the
amount of frequency data grouped together. Avoid treating the number of
FFT bins as equivalent to the duration: they are separate measurements
and should be retained as separate attributes.

#### 3.3 Three frequency bands

Divide the analysed spectrum into three configurable or documented
bands:

  -----------------------------------------------------------------------
  Band                    Intended visual         Main mapping
                          language                
  ----------------------- ----------------------- -----------------------
  Low                     Large circles           Frequency magnitude
                                                  and/or duration
                                                  influence circle size;
                                                  positions are sporadic
                                                  across the canvas

  Medium                  Organic, irregular      Group size and
                          forms                   sustained duration
                                                  influence shape scale;
                                                  forms can sometimes
                                                  wrap around low- or
                                                  high-frequency elements

  High                    Small dots, lines,      Small elements arranged
                          arcs, and curves        in clusters; density
                                                  and scale respond to
                                                  high-frequency activity
  -----------------------------------------------------------------------

The exact frequency boundaries are an open design decision. They may be
fixed defaults initially, with the possibility of user-adjustable
crossover frequencies later.

### 4. Visual generation rules

#### 4.1 Low-frequency elements

-   Generate large circles.
-   Place them sporadically across the canvas rather than on a strict
    grid.
-   Use magnitude and/or duration to determine diameter.
-   Keep most circles visually distinct, with only occasional slight
    overlap.

#### 4.2 Medium-frequency elements

-   Generate organic, irregular shapes inspired by Kandinsky's abstract
    forms.
-   Use the number of grouped measurements and the duration of the
    corresponding sound to influence size.
-   Vary contours, proportions, orientation, and placement.
-   Sometimes allow a medium form to partially surround or wrap around
    other elements, but do not make this a universal rule.
-   Avoid making every medium-frequency event look identical.

#### 4.3 High-frequency elements

-   Generate small dots, short lines, arcs, and curves.
-   Arrange them into local clusters.
-   Use magnitude, duration, and local variation to influence cluster
    density and element size.
-   Keep clusters visually separate from one another where possible.

#### 4.4 Composition and spacing

-   The composition should have a sense of balance, rhythm, and visual
    hierarchy.
-   Shapes may overlap slightly, but the default should be separation
    and legibility.
-   Avoid excessive collisions, tangencies, and edge clipping unless
    deliberately chosen as a style option.
-   Use a mixture of open space and denser clusters.
-   Randomize positions, rotations, shape variations, and some
    grouping/layout decisions.

### 5. Randomness and repeat generation

Every click on **Generate illustration** should produce a new
composition, even when the same audio file and settings are used.

Separate the audio analysis from the composition randomization:

-   Analyse the audio once and retain its FFT data.
-   On each generation, create a new random seed.
-   Use that seed for layout, shape variants, rotation, local
    clustering, and optional wrapping decisions.
-   Keep the audio-derived properties meaningful: a louder or longer
    event should still tend to produce a larger or more prominent visual
    element.
-   Optionally expose a seed field or "recreate this version" feature
    later, so a user can reproduce a particular composition.

Randomness should change the composition, not erase the relationship
between the sound and the artwork.

### 6. User controls

Initial controls requested:

-   **Canvas size:** provide selectable illustration dimensions. Exact
    presets and custom-size support are to be decided.
-   **Frequency colours:** allow users to choose colours for low,
    medium, and high frequency bands.
-   **Generate illustration:** create a new randomized composition from
    the current audio analysis.

Potential later controls, pending confirmation:

-   Background colour
-   Frequency-band boundaries
-   Shape density / amount of detail
-   Degree of overlap
-   Randomness or variation strength
-   Export format and output resolution

### 7. Data model (suggested)

Keep raw measurements and visual groups as separate records.

#### Raw FFT frame

``` json
{
  "timestamp": 1.25,
  "fftSize": 2048,
  "sampleRate": 44100,
  "bins": [
    {
      "binIndex": 12,
      "frequencyHz": 258.4,
      "magnitude": 0.42
    }
  ]
}
```

#### Grouped frequency event

``` json
{
  "band": "medium",
  "startTime": 1.2,
  "endTime": 2.1,
  "duration": 0.9,
  "meanMagnitude": 0.56,
  "peakMagnitude": 0.83,
  "measurementCount": 18
}
```

These are illustrative schemas, not final implementation contracts. The
implementation should retain all FFT-bin measurements rather than
storing only the example bin shown above.

### 8. Suggested implementation architecture

For a browser-based prototype:

-   **Audio input:** browser microphone capture and local audio-file
    decoding.
-   **Analysis:** Web Audio API FFT analyser or an equivalent
    audio-processing implementation.
-   **Data processing:** collect timestamped FFT magnitudes, normalize
    values, divide the spectrum into bands, and group events over time.
-   **Rendering:** draw vector-like shapes on an SVG or Canvas surface.
-   **Random composition:** use a fresh seed for every Generate action,
    while reusing the same analysed audio data.
-   **Export:** render the final composition as a static image, with PNG
    as a sensible initial option.

The exact rendering technology and export requirements should be
confirmed before implementation.

### 9. Open questions

Please answer these to turn the concept into a precise implementation
brief. Short answers are fine; "use your recommendation" is also fine.

#### A. Platform and output

1.  Where should the tool run?
    -   Browser-based website
    -   Desktop application
    -   Embedded in another project
    -   Other
2.  What should the generated illustration export as?
    -   PNG
    -   SVG (scalable vector)
    -   Both PNG and SVG
    -   Other
3.  What canvas sizes do you want?
    -   A few presets (for example, square, portrait, and landscape)
    -   Custom width and height
    -   Both

#### B. Audio analysis

4.  Should the tool analyse the **entire audio track**, or should the
    user be able to select a section of it?

5.  Should microphone input be analysed live and then captured for a
    chosen duration, or should the user press Record and Stop to define
    the recording?

6.  Do you want the low, medium, and high frequency ranges to use
    standard fixed boundaries, or should users be able to adjust the
    three bands?

7.  How should silence or very quiet sections be handled?

    -   Generate very few or no shapes
    -   Always generate a minimum amount of visual content
    -   Use your recommendation

#### C. Visual design

8.  Should the user choose one colour per frequency band, or a palette
    of several colours for each band?

9.  Should the background be selectable, or should it always be a fixed
    colour?

10. How closely should the result follow Kandinsky?

    -   Geometric and relatively structured
    -   Expressive and organic
    -   A balance of both

11. Should shapes be allowed to overlap each other only slightly, or can
    medium-frequency organic forms sometimes visibly surround or
    partially cover other shapes?

12. Should the illustrations have outlines, filled shapes, or a mixture?

#### D. Mapping and randomness

13. For medium-frequency shapes, should duration be the main influence
    on size, with magnitude affecting size secondarily? Or should both
    have equal influence?

14. Should low-frequency circles be positioned entirely randomly, or
    should their positions respond to changes in the audio over time
    (for example, earlier sounds toward the left and later sounds toward
    the right)?

15. When generating a new illustration from the same track, should the
    frequency-derived sizes and number of elements remain broadly
    consistent while positions and shapes change, or should the overall
    density and scale also vary?

16. Should the user be able to save a generated version and reproduce it
    later?

### E. Reference image

17. Please upload the Kandinsky reference image you mentioned. Is there
    a particular painting or visual detail you want the tool to draw
    from?

------------------------------------------------------------------------

## 10. Initial recommended defaults

Unless you prefer otherwise, I recommend:

-   Browser-based application.
-   Microphone recording and audio-file upload.
-   Full-track analysis, with optional section selection later.
-   Three frequency bands with sensible default boundaries.
-   Timestamped raw FFT data retained for every analysis frame.
-   Time-based grouping that preserves duration and magnitude as
    separate attributes.
-   One colour palette per frequency band, with editable colours.
-   Square, portrait, and landscape canvas presets.
-   SVG-based rendering with PNG export.
-   A balanced Kandinsky-inspired style: geometric low-frequency
    circles, organic medium-frequency forms, and clustered
    high-frequency details.
-   Mostly separated shapes, with occasional intentional wrapping.
-   New random seed for each generation, without reanalysing the audio
    unnecessarily.

**Next milestone:** confirm the questions above, then turn this brief
into a finalized technical specification and implementation plan.
