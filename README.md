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

A replacement candidate keeps its evidence through the active episode's timeout if its own support is still fresh. **Dim on sustained departure** lowers the active field's opacity after repeated valid observations outside its departure boundary, and renewed support restores it. **Show provisional field** enables a faint preview once a candidate has coherent observations, with continuous opacity when it confirms.

**Confirmation rate** defaults to **Learned**. **Bounded** gives confirmation evidence a floor of half the quality-weighted observation interval. **Generic** uses the generic confirmation clock. Both alternatives retain the calibrated spatial gates and noise statistics when a profile is available.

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

The model returns one fused, centered `normPog`. The adapter adds 0.5 on both axes and records the pre-affine point along with face presence, categorical eye state, head vector and head motion. Adapter quality is a fixed prior for valid open-eye readings. The worker does not expose a continuous openness or independent per-eye gaze estimate in this recording.

When the camera is ready, follow the moving center with your eyes. Calibration takes about 63 seconds. A successful fit is saved in this browser for the same CSS viewport dimensions. **Settings → Repeat calibration** starts another run. Resizing clears the active mapping and leaving the tab cancels the run. A rejected fit retains the previous map. Field inference is suspended during calibration so the stimulus remains the only feedback.

#### Calibration conditions

| URL query | Score |
| --- | --- |
| Default or `?calibration=directional` | Continuous movement with the forward-biased halo |
| `?calibration=reversals` | Directional score with two slow and two fast out-and-back excursions |
| `?calibration=isotropic` | Same coordinates and timing with a round halo |
| `?calibration=slower` | Same directional score and coordinates with all segments 1.35× as long |

`attention/calibration/score.ts` contains the condition parameters and score. Lookahead in milliseconds, directional strength, elongation and forward asymmetry can be adjusted independently. Set strength to zero to disable anisotropy. The default lookahead is 340 ms. The slower condition keeps the lookahead fixed in wall-clock time, so its slower motion produces a weaker bias where anticipated displacement decreases.

The center remains visible from the first frame through the final hold. Quintic easing joins bowed movements to exact rests with zero boundary velocity and acceleration. The score visits the center three times and revisits two peripheral sites. Ordinary holds last 2.5 s and the final central hold lasts 9 s. Enable **Short final hold** before repeating calibration to use a 3.5 s final hold and a 57.7 s score at normal speed. The repeated diagonal bow has the same eased trajectory on its 4.2 s and 2.1 s passes. Each rest has its own segment/visit ID, with a separate site ID for grouping repeated coordinates. The two bow passes have a common trajectory ID and separate pass IDs.

In **Settings → Calibration measurements**, enable **Add slow and fast reversals** before selecting Camera or repeating calibration. The dot retraces a short bowed path at two speeds. The second visit presents the speeds in reverse order. The four excursions add 10.4 seconds at normal speed. Their captures are reserved for timing diagnostics and excluded from the primary spatial fit and validation.

For each speed, `diagnostics.reversals` estimates an offset on the first excursion and applies it unchanged to the second. The loss compares gaze and submitted-target displacements over roughly 210 ms, averaging the outward and return legs' median errors in CSS pixels. A constant gaze offset cancels in this calculation. The report compares repeat motion error at zero and at the first-pass offset, and reports position error, signed along- and cross-path residuals, and the second pass's independently estimated offset. Each sweep uses the same captures across offsets. The 3%-of-minimum span describes the width of the loss minimum. A boundary-reaching minimum, weak motion correspondence or missing directional evidence yields an unresolved estimate. These offsets are diagnostics of apparent lag.

**Require stable gaze before fitting each hold** enables an independent experiment. After the 300 ms guard, the fitter estimates the visit's eventual gaze location from its later half. It admits training samples starting when at least four readings have stayed nearby for 150 ms, breaking the run on an unusable reading or a gap over 100 ms. The radius is 2.5 times the later median deviation, bounded between 3.5% and 8% of viewport height. A visit without a qualifying run supplies no stationary training observations. Held-out errors still include the original eligible samples. A stable off-target gaze can qualify, so held-out target error remains the accuracy check.

The halo uses a centered Gaussian falloff that goes smoothly from the center outward along every ray. The two halves share the same cross-axis scale. Longitudinal scale grows with lookahead displacement and can grow further in the forward half. The shape becomes round as the displacement goes to zero, including sustained holds, and starts to extend just before departure. The browser transforms a pair of clipped gradients and a single gently pulsing dot. The ink is brighter than the paper to give the dot the luminance maximum. Light lab backgrounds are muted during calibration to keep the core visible. The halo transforms never enter the target coordinates.

#### Recording and report

**Settings → Calibration measurements** shows the most recent fit, exports the recording and profile, and refits existing recordings. Recordings stay in memory until replaced or the page closes. Recording V2 stores the condition, palette, viewport, previous map and noise model, and the replay settings. V1 recordings still import. The offline fitter reproduces the report from a recording and can stream per-tick replay as JSON Lines.

```sh
npm run --silent calibration:fit -- fieldwork-calibration.json > refitted-profile.json
npm run --silent calibration:fit -- fieldwork-calibration.json --replay calibrated > replay.jsonl
npm run --silent calibration:fit -- fieldwork-calibration.json --compare-evidence
npm run --silent calibration:fit -- fieldwork-calibration.json --compare-final-hold
npm run --silent calibration:fit -- fieldwork-calibration.json --compare-settling
```

Replay variants are `raw`, `prior`, `stationary`, `calibrated-generic` and `calibrated`. Join replay `observationT` to the original observation's `t`. The recording stores the tracker point once. Replay reconstructs the calibrated observation, filter position and prediction, filter reliability and radius, episode state and uncertainty, and field centers, covariance and opacity. Episode inference consumes the corrected observations directly, alongside the separate display filter. The report is a counterfactual from a clean reset with no attention feedback. It models the configured field dynamics, with rendered opacity reported before the lab renderer’s display-mode and styling choices.

Use `--confirmation-rate learned|bounded|generic` with `--replay` to override the recorded setting. `--compare-evidence` runs all three rates on the same calibrated observations and noise model. `--compare-final-hold` trims an existing full V2 recording to the shorter final hold and compares fits, segment medians, final-visit acquisition and drift windows.

`--compare-settling` refits the same recording with both stationary rules. Use `fixedHoldMedianPx` and `fixedHoldP90Px` to compare the resulting maps on identical held-out stationary captures. Each fit also reports its own lag, validation, missed visits and off-target confirmations.

With the local Labvanced paired dataset and Python 3 installed, run `npm run --silent calibration:benchmark-settling`. This joins the published paired CSVs to the original grid trial metadata by session and trial IDs. For each visible hold, it measures EyeLink distance to the target at the first eligible webcam reading after 300 ms, after a fixed wait equal to the median detected settling time, and after that visit's coherent run. The three counts share a denominator restricted to visits with a run and a paired reference available within 100 ms of each cutoff. The webcam gate is 0.35 and the reference radius is 60 px. These trials used jumping grid targets and the published paired timestamps.

All runtime times are monotonic milliseconds. `sampledAt` approximates capture with the start of the canvas copy. The original adapter observation timestamp `t` still drives the live algorithms and is preserved for replay. Inference start/end use the worker clock translated onto the runtime clock. `received` is the worker result arrival and `deliveredAt` is the runtime drain tick. `mediaTime` is a separate video playback clock in seconds. Stimulus timestamps record browser style submission, which approximates presentation. Camera exposure and physical display scanout are unmeasured. V1 uses its original observation timestamp for capture alignment and arrival-by-frame as a replay approximation.

| Diagnostic | How to read it |
| --- | --- |
| Spatial distortion | Compare raw, prior and calibrated median and p90 errors and signed centroid residuals on each settled visit. Use the held-out labels when judging generalization. Distances are Euclidean CSS pixels. |
| Repeatability and drift | Visit dispersion is RMS distance from the visit median point. Same-site centroid shifts are signed pixel vectors from an earlier visit to a later visit and include the elapsed time and visit IDs. Compare those shifts with within-visit dispersion and the incoming approach chords. |
| Extended fixation | One-second windows start at stimulus arrival. Compare early and late median residual vectors for settling and drift. Adjacent steps at capture gaps up to 150 ms characterize short-term variation. Usable and total counts and median quality show dropouts or changes during the hold. |
| Head-pose sensitivity | Pearson coefficients pair signed pixel residuals with each available head component or head motion after centering within each settled visit. The extended-fixation correlation is also reported separately. Use the counts and treat these as exploratory, since time, posture and serial correlation can confound them. |
| Pursuit timing | Each held-out pass uses a fixed set of captures across the −240 to +400 ms diagnostic sweep. Positive offsets represent gaze trailing the stimulus. Compare median error, normalized displacement correlation, median directional cosine, and signed along- and cross-motion residuals, including low/high speed bins. The training lag sweep remains 0–400 ms and sets the alignment for the affine fit. A diagnostic optimum may include anticipation, pursuit behavior, tracker latency and display/capture timing. |
| Downstream processing | Compare previous-episode support, detected departure, retirement, confirmation of the first on-target episode, and acquisition across corrected, filtered, inferred and rendered estimates. Measurements use a 0.10 viewport-height radius. Inference and point estimates require support within 250 ms for acquisition. Rendered acquisition requires active field opacity of at least 0.02. Rendered persistence covers the active field. Retired fields have separate visible durations, with tails still visible at the end flagged. Check tracker-supported missed visits alongside the acquisition medians. |
| Unavailable metrics | Null denotes unavailable error, lag, correlation, acquisition or departure. Counts and previous-target support help distinguish insufficient input from missed acquisition. V2 relocation metrics are null because the stimulus never jumps. |

The spatial validation uses the same eligible observations and submitted targets at the selected alignment for every map. The stationary baseline is itself an affine fit to training-visit medians. Earlier reports called it simply “baseline,” which could make its error look like raw tracker accuracy. The report now gives raw and prior errors separately. It also rejects associations after the final submitted stimulus frame. V2 holds out complete visits and both repeated passes, with a 400 ms partition guard for the training lag sweep. The affine solver, covariance estimator and acceptance cutoffs are unchanged. Earlier episode validation changed both map and noise model in a single comparison. Compare `baseline` with `calibratedGeneric` to isolate the map, then `calibratedGeneric` with `calibrated` to isolate the learned noise model. `prior` represents the setup active before this run.

Run repeated, counterbalanced isotropic and directional takes with the same camera and viewport to learn whether the cue changes apparent lead or stationary repeatability. Compare the native and slower scores to test velocity dependence. If same-site shifts track head pose, replicate with stable head position and then with a controlled posture change in a separate experiment. If spatial residuals are small but replay shows slow or missed acquisition, use the same recording for the map and noise comparisons before changing thresholds. Independent gaze and presentation timing would be needed to separate tracker latency from human pursuit conclusively.

The camera downloads a pinned tracker bundle, pinned BlazeGaze weights, and the upstream MediaPipe face model and WASM runtime. All image processing stays in the browser. To serve the tracker bundle and gaze weights yourself, run `npm run camera:assets` before building. MediaPipe still requires access to its upstream asset hosts. Target a recent Chromium browser with camera permissions, worker graphics support and a WebGL-capable device. Denial, unavailable models, or a stalled worker return to pointer simulation. Switching the input source terminates the worker and stops each media track, including a stream granted after cancellation.

Upstream references: [JavaScript documentation](https://github.com/RedForestAI/WebEyeTrack/blob/main/js/README.md), [released inference source](https://github.com/RedForestAI/WebEyeTrack/blob/5c0a7548df1c70a6739debadd1e16ab795d1b5ee/js/src/WebEyeTrack.ts), [published proxy](https://github.com/RedForestAI/WebEyeTrack/blob/5c0a7548df1c70a6739debadd1e16ab795d1b5ee/js/src/WebEyeTrackProxy.ts), [model weights](https://github.com/RedForestAI/WebEyeTrack/tree/75fbd2f5f784f2eb3a39675a8dcbf1b01c697f1c/js/examples/minimal-example/public/web). WebEyeTrack is MIT-licensed work by Eduardo Davalos and collaborators.

#### Full calibration sessions

Choose **Settings → Calibration measurements → Export full session** after a calibration. The latest session stays available while the page is open, including rejected and interrupted runs. **Export profile** and **Export calibration recording** retain their existing formats. The full JSON includes facial landmarks and pose data. The camera frames and the SDK's eye crop are omitted.

```sh
npm run --silent calibration:fit -- fieldwork-full-session.json --verify-full-session
npm run --silent calibration:fit -- fieldwork-full-session.json --replay calibrated
```

Verification refits and replays the embedded `recording` using the identified calibration implementation. It compares the regenerated profile and trace against the originals, including lag and affine outputs, assignments, weights, episode decisions, transitions and field dynamics. It reports exact agreement separately from agreement within floating-point tolerance (absolute `1e-10` plus relative `1e-12`). Discrete decisions must agree. Interrupted runs can contain only partial inputs. A thrown fit is exported with its error and the trace collected before the exception. Runs without a completed fit have no original result for verification.

| Section | Contents |
| --- | --- |
| `recording` and `priorProfile` | Original V2 fit and replay inputs, including viewport and DPR, prior transform, configuration, condition, palette, observations and drain ticks. Includes the complete previously applied profile when present. |
| `camera` | Frames sent to WebEyeTrack during calibration and the drain window, including invalid and late results. `calibrationObservation` identifies the corresponding V2 observation by index. Null denotes a result outside the fitting input window. A frame with no result was still in flight at the end or encountered an error. Frames skipped by the existing sampling loop have no tracker result. |
| `stimulus` | The piecewise score plan and CSS styles submitted for each draw. The optional DOM measurement provides the laid-out core center and size in viewport CSS pixels at a runtime tick while the submission was still current. Fitting uses the unrounded V2 targets and submission times. |
| `fitTrace.settling` and `fitTrace.lag` | Settling decisions and coherent-run evaluations, both objectives in the 21-offset training sweep, and indexed target associations, partitions, exclusions and starting weights at each offset. |
| `fitTrace.spatial` | Stationary visit medians, attempted affine maps, solver outcomes, weighted squared residuals in normalized coordinates, robust reweighting rounds and per-observation mapped positions. |
| `live` and `fitTrace.episodes` | Live prior-map observations and filter output while the dialog suppresses live attention fields. Each episode validation variant records corrected and filtered coordinates, effective scores and thresholds, decisions, transitions, and the field centers, covariance and opacity evaluated before canvas styling. |

Timing in the full session uses monotonic runtime milliseconds. The adapter tick, canvas-copy start, inference start and completion, result arrival, drain tick, stimulus style submission and DOM measurement each identify a distinct event. Canvas-copy start (`sampledAt`) remains the fitting algorithm's capture proxy. Browser video callbacks can supply a capture time and compositor submission time alongside the estimated display time. A camera row links to video callback metadata by exact `mediaTime` equality when a match exists. That timestamp alone cannot establish which compositor frame the canvas copied. Sensor exposure and physical stimulus display times are unavailable. `mediaTime` stays in video seconds. The tracker timestamp, tracker durations and native worker clock readings retain their original values alongside the translated event times.

WebEyeTrack 0.0.2 exposes gaze, landmarks, pose, blendshapes and processing durations. Its published result has no per-observation gaze confidence or hardware capture timestamp. Fieldwork's adapter quality (0.83 for normalized open-eye results) is a separate value. The raw result preserves tracker fields when present, with an explicit flag for the image-valued `eyePatch` omission. Finite numbers retain their round-trip precision in JSON. The `$fieldwork` encoding preserves negative zero, non-finite numbers, undefined values and numeric typed arrays. The offline command decodes these values automatically. [Published WebEyeTrack 0.0.2 result type](https://cdn.jsdelivr.net/npm/webeyetrack@0.0.2/dist/types.d.ts)

## Recording and diagnostics

Open **Recording and replay** to record, import, export or repeat a take. Live takes exclude gaze over the settings menu by default. The checkbox applies to both episode inference and recording. The raw and filtered diagnostics still expose the adapter and legacy signals. Use **Invisible** with diagnostic overlays disabled to record without field feedback.

Takes stay in memory until replaced or the page closes. Version 1 JSON still uses the existing `samples` array and now can carry a `viewport` object with CSS `width` and `height`. The existing schema, timestamp order and 36,000-sample limit are enforced. Replay starts at the first saved observation. Select **Restart replay** or change inference/dynamics parameters to repeat the same input. **Seek replay** rebuilds the episode and field history in timestamp order before playing from the requested position.

**Diagnostics** overlays calibrated gaze, the legacy filtered position, statistical centroids and dispersion, candidate capture boundaries, or recent observations. The measurements show draw submission and runtime cost, frame and observation rates, sample age, episode counts, acquisition time, episode lifetime and changes in rendered geometry. The stationary synthetic scenario also reports extra episodes. Press **H** to hide the settings, overlays and field contours during a trial.

## Verification and limits

`npm test` exercises the region library, tracker worker and camera lifecycle, as well as stationary isotropic and anisotropic noise, an isolated outlier, local refinement, long sweeps, anisotropic geometry, blinking, tracking loss, independent retirement and 30/60/120 Hz replay with batching and delayed capture. `npm run build` type-checks the app and produces both the served and portable builds.

`npm run profile` measures the legacy pipeline and the new episode/dynamics path in Node. A local run using 30 Hz synthetic observations and a 60 Hz presentation schedule measured approximately 0.001 ms p95 for the new path. A 60-second scored window of measurement jitter produced zero extra episodes and about 0.03 CSS px of rendered-center RMS variation at a 900 px viewport height. Alternating observations took a median 167 ms to confirm after the first candidate sample. In headless Chromium at 1440 × 900 CSS px and device scale 2, the alternating scene measured 16.7 ms p95 frame intervals and about 0.2 ms p95 JavaScript animation callback time. These measurements cover synthetic input. Browser draw submission and callback timings exclude GPU completion and neural inference.

The deterministic calibration fixture exercises known affine distortion, positive and negative apparent lag, frame gaps, blinks, pose-correlated noise, export/refit equivalence and downstream replay. Hardware capture timing, real pursuit behavior, comfort and webcam accuracy still require a physical-camera run.
