# Fieldwork

Fieldwork is a browser-native TypeScript library and a fullscreen laboratory for spatial attention. The laboratory starts with pointer input, a blank canvas and a small **Settings** button. Hold the pointer in one area until a soft field appears, then move it somewhere distant and hold again. The first field fades in place while a new one emerges.

Choose **Synthetic → Alternating attention** to see repeatable relocations, or **Measurement jitter** to study stationary stability. Press **H** to hide or restore the interface. **Escape** also restores it when hidden. The optional fixation scenes, point controls and diagnostics are off at launch.

## Run

Use Node 22.13+ or a newer LTS release.

```sh
npm ci
npm run dev
npm test
npm run profile
npm run build
npm run preview
```

Vite prints the local address. The production site is in `dist/`. Open `dist/Fieldwork.html` directly for pointer, synthetic, and recorded input. Use the served version for webcam input. Serve the project at the origin root, or set Vite’s `base` option for a subdirectory.

## A small component

```tsx
import { useEffect, useState } from 'react'
import { AttentionRuntime, pointerSource } from './attention'
import { AttentionProvider, AttentionRegion } from './attention/react'

export function Example() {
  const [runtime] = useState(() => new AttentionRuntime())
  useEffect(() => {
    runtime.use(pointerSource())
    return () => runtime.destroy()
  }, [runtime])

  return (
    <AttentionProvider runtime={runtime}>
      <AttentionRegion name="summary" className="summary">
        <h2>Overview</h2>
        <button onClick={() => console.log('confirmed')}>Open</button>
      </AttentionRegion>
    </AttentionProvider>
  )
}
```

```css
.summary {
  --attention: 0;
  border-bottom: 2px solid color-mix(in srgb, #4868ed calc(var(--attention) * 100%), #ccd2de);
}
```

The binding also exposes `--memory` and `--peripheral`. Use `useAttentionRegion(ref, id, callback)` for an existing element. Each frame the callback receives a live RegionState. Copy individual values if you need a historical snapshot. `useGaze()` returns the runtime, including `subscribe`, `engine.state`, the region registry, and its timeline. Keep high-frequency visual updates in CSS properties, canvas, or an external motion signal.

## Architecture

| Layer | Entry point | Responsibility |
| --- | --- | --- |
| Inputs | `attention/adapters/` | Pointer, synthetic sequences, replay and WebEyeTrack emit viewport fractions in monotonic session milliseconds. The camera adapter applies calibration before emission. |
| Episode inference | `attention/episodes.ts` | Groups minimally conditioned observations into a pending candidate and one active episode. Estimates centroid, observation dispersion and centroid uncertainty. |
| Visual dynamics | `attention/field-dynamics.ts` | Interpolates rendered centroids and covariance matrices and manages independent field lifecycles. |
| Runtime | `attention/runtime.ts`, `attention/attention-fields.ts` | Shares one animation clock and the existing recording path. `runtime.fields` is opt-in. Imperative subscribers can read current fields through `runtime.fields.dynamics.fields`. Copy values to keep a historical snapshot. |
| Laboratory | `playground/laboratory.tsx`, `playground/renderer.ts` | React manages input, settings and calibration. Canvas 2D paints a cached Gaussian texture with a covariance transform. |
| Region library | `attention/engine.ts`, `attention/spatial.ts`, `attention/react.tsx` | The existing smoothing, fixation memory, region evaluation and React bindings remain reusable. The prior examples remain in the source tree. |

An additional input provider implements `drain(t, emit)`, with optional `start(clock)` and `stop()`. Emit null positions for missing measurements. For delayed sources, `allowedLateness` can specify how long to wait for in-flight observations before declaring silence. The lab uses no registered regions.

### Episode inference and rendering

Distances on both axes are measured in viewport heights. A normalized sample `(x, y)` becomes `(x × width / height, y)`, and covariance entries are in squared heights. Device pixel ratio only affects raster resolution. Recordings with viewport metadata use their original aspect for inference and an aspect-preserving fit for presentation. Older takes use the current viewport.

A candidate needs at least three distinct, spatially coherent observations and enough quality-weighted evidence. Eye state, finite coordinates, head motion and quality gate the raw calibrated samples. Gaps above 210 ms break candidate continuity, and a single sample interval contributes at most 80 ms of evidence. Once active, an episode uses both its centroid and a fixed acquisition anchor for spatial support. A 7.5 vh cap on accumulated drift prevents one episode from following a long sweep. Separate capture and departure radii let ambiguous intermediate points pass without moving the active estimate. Slow sweeps can still produce short episodes when the samples form coherent clusters.

Local support updates a robust centroid and a regularized covariance estimate. Confidence slows centroid adaptation and decreases the footprint contributed by centroid uncertainty. Dispersion adapts more slowly as evidence grows, so a sustained fixation can retain real directional spread without making the field track every variation. The renderer interpolates covariance entries directly and caps the target axis ratio at 1.8. It uses a single cached radial texture and a matrix transform per field. Shared-color source-over compositing is bounded by a 24% layer opacity. This ceiling applies only to the visual layer.

Observation timestamps govern segmentation and statistical timeouts. The camera allows up to 350 ms for an in-flight frame before the episode clock declares silence. Frame time governs visible evolution. A late event that arrives after a presentation step takes effect at delivery. Ordered replay events are applied before rendering the frame, even when multiple observations arrive in one batch. Duplicate and out-of-order timestamps are rejected.

Retirement freezes rendered geometry by default. The field fades independently using its own retirement opacity and decay constant. **Diffuse** adds modest widening on its own time constant. The default retires fields below 0.15% opacity after about 9 seconds from full opacity. The laboratory keeps at most 12 fields, including the active one. Extreme alternation or long custom decay can reach the cap and remove the faintest field early.

### Defaults and controls

| Setting | Default |
| --- | --- |
| Input and scene | Pointer, blank canvas |
| Preset | Covariance, opacity-only retirement |
| Capture and departure radii | 10 vh and 13.5 vh |
| Acquisition and departure evidence | 120 ms and 150 ms |
| Quality threshold and measurement floor | 40% and 2.2 vh |
| Blink tolerance and unsupported timeout | 280 ms and 650 ms |
| Statistical centroid convergence | 320 ms base, slower with confidence |
| Emergence, rendered center, and shape | 180 ms, 900 ms, 1,200 ms |
| Dissipation and optional diffusion convergence | 2,000 ms and 2,600 ms |
| Minimum, maximum and initial target extent (one standard deviation) | 4.6 vh, 14 vh and 9.5 vh |
| Field opacity and colors | 16% peak per field, field `#637973`, background `#edf0ec` |

Evidence thresholds are weighted durations. Convergence and dissipation values are exponential time constants. After one constant, convergence covers about 63% of the remaining difference and decay retains about 37% of its starting value. Effective departure is at least the capture radius, and effective maximum extent is at least the minimum. Numeric settings apply when committed with Enter or by leaving the field.

Use **Gaussian** for isotropic fields, **Covariance** for directional spread, **Diffuse** for retirement broadening, and **Raw point**, **Filtered point**, or **Invisible** as controls. **Reset settings** restores the covariance parameters. **Export settings** saves JSON with the current parameters, scene and diagnostic choices. Changes to inference or dynamics reset the field state and restart synthetic or replay input for comparison. Appearance-only changes take effect in place. Live viewport resize resets the field coordinate epoch and ends a recording at its original dimensions.

### Region-based interaction

The fast path reduces smoothing on large displacements. A time-filtered velocity vector compared with traveled speed estimates movement coherence. Dispersion around an anchor and low speed build fixation. Optional forward prediction scales with coherence and is bounded to 0.018 viewport heights.

Fixations within a neighborhood reinforce a weighted center. Up to eight centers survive with independent exponential decay. Four recent visits in an A–B–A–B pattern produce a relationship that expires when either site goes unvisited. The midpoint between sites receives only the overlapping tails of their distributions. Modes represent recent spatial evidence, not binocular gaze or a measured mental state.

Regions overlap independently. An enclosing parent receives the mass inside its full rectangle, including a nested child. A competitive group divides each sibling’s strength by their total when the total exceeds one. Entry and exit thresholds differ. Brief blinks suspend dwell, prolonged loss clears it. The library produces no activation events.

### Geometry and motion

The runtime reads viewport rectangles in a batch before notifying visual subscribers. Scrolling, layout transitions, and resizing update the coordinate mapping each frame. Screen-space memory stays at its viewport position while content scrolls. It can therefore temporarily emphasize content that moves into an old fixation area. Anchor an attention region to stable geometry and animate a child when applying layout feedback. Regions currently use axis-aligned bounds, including for transformed elements. Geometry reads and region evaluation scale linearly with the mounted registry.

### Camera and calibration

Select **Camera** on localhost or HTTPS. Fieldwork draws unmirrored video frames into a canvas and transfers one frame at a time to its worker. The worker loads WebEyeTrack 0.0.2 and calls the underlying tracker's `initialize` and `step` methods. Using this API avoids the upstream proxy's window-wide click calibration. Its pretrained path works before fitting an affine transform. Coarse accuracy depends on the person, camera and screen geometry.

The upstream model returns one fused, centered `normPog` in the range −0.5…0.5 per axis. We add 0.5 on both axes. The adapter distinguishes absent facial landmarks from closed eyes before interpreting coordinates. The actual webcam client passes video time in seconds, and processing durations in the implementation are differences of `performance.now()` values. Fieldwork timestamps its own captured frames and reports capture-to-result delay in ms. No independent per-eye estimates are inferred.

When the camera is ready, follow the moving center with your eyes. The score lasts 39.6 seconds and fades into the blank laboratory. A successful fit is saved in this browser for the same CSS viewport dimensions. **Settings → Repeat calibration** starts another visit. Resizing clears the active mapping. Leaving the tab cancels the sequence. A rejected fit leaves the previous mapping in place and opens Settings for a repeat. The laboratory ends an active take and suspends field inference throughout calibration.

**Settings → Calibration measurements** shows the most recent fit, exports the complete recording and profile, and refits an exported recording for inspection. A recording stays in memory until replaced or the page closes. The offline entry point writes the same profile JSON to standard output.

```sh
npm run --silent calibration:fit -- fieldwork-calibration.json > refitted-profile.json
```

#### Continuous calibration V1

| Component | Implementation and assumptions |
| --- | --- |
| Score | `attention/calibration/score.ts` samples a fixed itinerary at arbitrary elapsed times. Unequal durations, bowed paths in both directions, irregular rests and four shrink–gap–reappear gestures distinguish timing from spatial offset. The score depends only on elapsed time. |
| Collection | `ContinuousCalibration.tsx` submits the soft form and pulsing center on animation frames. `session.ts` records each submission with its score time, geometry, visibility, movement context and velocity. Viewport size, pixel ratio and the prior affine map are session metadata. |
| Camera clock | The camera tap records raw normalized coordinates before the affine correction, face and eye state, adapter quality, head vector, head motion, video media time (seconds), capture and result times (runtime ms), and available worker processing duration. Quality currently uses the adapter's fixed open-eye prior. Capture time approximates canvas sampling. Frame submission approximates display presentation. Neither is a hardware timestamp. |
| Correspondence | `alignment.ts` uses the last submitted frame at or before the lag-adjusted capture time. A 0–400 ms sweep in 20 ms increments compares clipped displacement vectors over roughly 210 ms of pursuit. This first pass needs no fitted map. A shared affine seed then scores both traversal directions using motion agreement and median spatial residual. |
| Spatial fit | `fit.ts` seeds the existing centered affine solver with medians from settled visits. Three weighted refits use pursuit and stationary samples. Weights depend on quality, head motion, residual size and changes in residual. Dim frames, relocations, the first 300 ms of aligned rests and late results are excluded from the spatial fit. The internal baseline uses the original unweighted affine solver on visit medians from the same recording. |
| Measurement distribution | `statistics.ts` centers observations within individual stationary visits, caps radial outliers and adds a 0.006 viewport-height standard deviation floor. A 3×3 grid shrinks local covariance toward the pooled estimate with 80 pseudo-observations. Cells with fewer than two visits use the pooled estimate. Separate-visit centroid distances estimate repeatability. All covariance entries use squared viewport heights. |
| Timing | Within-visit adjacent residuals estimate lag-one correlation. Median capture spacing times (1 + correlation) / (1 − correlation), bounded to 16–200 ms, estimates the time per independent observation. Relocations report observed departure, first reacquisition and 150 ms of sustained support relative to the first new frame above 5% visibility. Missing evidence yields null. Departure can precede the new form. These are aggregate tracking characteristics. |
| Validation | Three whole movement/rest pairs (segments 5–6, 13–14 and 21–22) are reserved. A 400 ms guard around split boundaries keeps fitting and validation observations separate throughout the sweep. Evaluation includes all eligible held-out rows before residual weighting. Acceptance requires a nondegenerate map, 36 settled measurements, five covered cells, 24 test samples across three segments, motion agreement above 0.30, and held-out median and 90th-percentile errors below 8.5% and 19% of viewport height. The profile records failed criteria. |
| Episode evaluation | `evaluate.ts` replays the same trace twice using recorded delivery and frame times and default lab settings. For held-out rests it counts missing visits, extra on-target IDs and off-target confirmations. It measures time to a new episode near the relocated target and displacement of statistical and rendered centers at intervals of at least 120 ms during settled rests. These are stimulus-based proxies for attention. |

A camera episode starts with local measurement covariance. Mahalanobis gates combine that covariance with the episode's scalar centroid uncertainty. Absolute radii, the acquisition anchor and drift bounds still apply. The episode accumulates quality-weighted evidence with a cap per effective independent sample. Sparse cells accumulate evidence more slowly. Centroid uncertainty falls with effective sample count, capped at 32 to allow ongoing adaptation. Individual measurement dispersion remains finite. Opacity and visual time constants continue to come from the lab configuration. Camera takes carry the inference noise model for replay, and older takes use the generic inference defaults.

The deterministic 1280×800 fixture includes affine skew, correlated noise, a 140 ms response delay, frame gaps, blinks and intermittent gaze away from the stimulus. On 150 held-out observations the fit recovered **140 ms**, with **6.5 px median** and **14.5 px p90** error. The visit-median baseline achieved **5.8 px median**. Median rendered-center displacement was **0.24 px** with calibration and **1.85 px** with the baseline. Both found the held-out relocation, at **480 ms** and **320 ms** respectively. The calibrated run had one extra on-target episode across the three held-out rests. This short synthetic experiment exposes the stability–acquisition tradeoff. It cannot establish accuracy or comfort for a person using a webcam.

The profile assumes similar viewing geometry when reusing the same viewport. Camera or posture changes may require a repeat. Head pose is retained for diagnosis. Local estimates and single-jump validation have limited support in a short session. V1 uses a fixed score, a single apparent pursuit lag and an affine map.

The camera downloads a pinned tracker bundle, pinned BlazeGaze weights, and the upstream MediaPipe face model and WASM runtime. All image processing stays in the browser. To serve the tracker bundle and gaze weights yourself, run `npm run camera:assets` before building. MediaPipe still requires access to its upstream asset hosts. Target a recent Chromium browser with camera permissions, worker graphics support and a WebGL-capable device. Denial, unavailable models, or a stalled worker return to pointer simulation. Switching the input source terminates the worker and stops each media track, including a stream granted after cancellation.

Upstream references: [JavaScript documentation](https://github.com/RedForestAI/WebEyeTrack/blob/main/js/README.md), [released inference source](https://github.com/RedForestAI/WebEyeTrack/blob/5c0a7548df1c70a6739debadd1e16ab795d1b5ee/js/src/WebEyeTrack.ts), [published proxy](https://github.com/RedForestAI/WebEyeTrack/blob/5c0a7548df1c70a6739debadd1e16ab795d1b5ee/js/src/WebEyeTrackProxy.ts), [model weights](https://github.com/RedForestAI/WebEyeTrack/tree/75fbd2f5f784f2eb3a39675a8dcbf1b01c697f1c/js/examples/minimal-example/public/web). WebEyeTrack is MIT-licensed work by Eduardo Davalos and collaborators.

## Recording and diagnostics

Open **Recording and replay** to record, import, export or repeat a take. Live takes exclude gaze over the settings menu by default. The checkbox applies to both episode inference and recording. The raw and filtered diagnostics still expose the adapter and legacy signals. Use **Invisible** with diagnostic overlays disabled to record without field feedback.

Takes stay in memory until replaced or the page closes. Version 1 JSON still uses the existing `samples` array and now can carry a `viewport` object with CSS `width` and `height`. The existing schema, timestamp order and 36,000-sample limit are enforced. Replay starts at the first saved observation. Select **Restart replay** or change inference/dynamics parameters to repeat the same input. **Seek replay** rebuilds the episode and field history in timestamp order before playing from the requested position.

**Diagnostics** overlays calibrated gaze, the legacy filtered position, statistical centroids and dispersion, candidate capture boundaries, or recent observations. The measurements show draw submission and runtime cost, frame and observation rates, sample age, episode counts, acquisition time, episode lifetime and changes in rendered geometry. The stationary synthetic scenario also reports extra episodes. Press **H** to hide the settings, overlays and field contours during a trial.

## Verification and limits

`npm test` exercises the region library, tracker worker and camera lifecycle, as well as stationary isotropic and anisotropic noise, an isolated outlier, local refinement, long sweeps, anisotropic geometry, blinking, tracking loss, independent retirement and 30/60/120 Hz replay with batching and delayed capture. `npm run build` type-checks the app and produces both the served and portable builds.

`npm run profile` measures the legacy pipeline and the new episode/dynamics path in Node. A local run using 30 Hz synthetic observations and a 60 Hz presentation schedule measured approximately 0.001 ms p95 for the new path. A 60-second scored window of measurement jitter produced zero extra episodes and about 0.03 CSS px of rendered-center RMS variation at a 900 px viewport height. Alternating observations took a median 167 ms to confirm after the first candidate sample. In headless Chromium at 1440 × 900 CSS px and device scale 2, the alternating scene measured 16.7 ms p95 frame intervals and about 0.2 ms p95 JavaScript animation callback time. These measurements cover synthetic input. Browser draw submission and callback timings exclude GPU completion and neural inference.

A headless Chromium run with a simulated camera and tracker completed the unattended sequence, exported 2,380 stimulus submissions and 1,891 raw observations, and reproduced the saved profile exactly with the offline fitter. A repeat with constant synthetic gaze returned to Settings with the previous mapping retained. Real webcam accuracy, blink behavior, latency under neural inference and perceived calmness still need physical-camera evaluation. Start with an invisible recording of steady fixation and alternating targets at several distances. Validate calibration on held-out points, then replay the take through Covariance, Gaussian and the point controls. Compare false starts, transition latency and centroid variation before running a live comparison for feedback-induced changes in gaze.
