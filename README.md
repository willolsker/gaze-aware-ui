# Fieldwork

A browser-native TypeScript library for continuous gaze interaction, with a React playground for six experiments. Open **Relationship**, choose **Synthetic sequence**, and watch the two sites acquire a connection after four alternating fixations. Enable the diagnostic overlay to see the two contributing fixation centers.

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
| Observations | `attention/adapters/` | Pointer, deterministic scenarios, replay, and WebEyeTrack implement `InputSource`. Coordinates use viewport fractions, timestamps use monotonic session milliseconds. |
| Inference | `attention/engine.ts` | `observe(sample)` accepts asynchronous observations. `advance(t)` evolves memory and handles silent tracking loss. This module has no DOM or React dependency. |
| Geometry | `attention/spatial.ts` | A separable soft distribution is integrated over each rectangle. Each region receives direct strength, residual memory, peripheral mass, confidence, dwell, entry/exit and relationship state. |
| Runtime | `attention/runtime.ts` | One animation clock drains input, solves regions, samples diagnostic history and notifies subscribers. A comparison engine can consume the same observations. |
| React | `attention/react.tsx` | Context, a headless region, a registration hook, and imperative subscriptions. |
| Examples | `playground/` | Surface relief, shared group budget, dwell preview, peripheral annotations, alternating-site comparison, and fixed-anchor layout. |

An additional input provider implements `drain(t, emit)`, with optional `start(clock)` and `stop()`. A hardware adapter can keep the newest completed measurement and drain it on the following frame. Provide an explicit null position for missing or closed-eye observations. Set `engine.aspect` to viewport width divided by height when using the engine independently. Spatial distances and the uncertainty radius use viewport heights.

### Time and attention

The fast path reduces smoothing on large displacements. A time-filtered velocity vector compared with traveled speed estimates movement coherence. Dispersion around an anchor and low speed build fixation. Optional forward prediction scales with coherence and is bounded to 0.018 viewport heights.

Fixations within a neighborhood reinforce a weighted center. Up to eight centers survive with independent exponential decay. Four recent visits in an A–B–A–B pattern produce a relationship that expires when either site goes unvisited. The midpoint between sites receives only the overlapping tails of their distributions. Modes represent recent spatial evidence, not binocular gaze or a measured mental state.

Regions overlap independently. An enclosing parent receives the mass inside its full rectangle, including a nested child. A competitive group divides each sibling’s strength by their total when the total exceeds one. Entry and exit thresholds differ. Brief blinks suspend dwell, prolonged loss clears it. The library produces no activation events.

### Geometry and motion

The runtime reads viewport rectangles in a batch before notifying visual subscribers. Scrolling, layout transitions, and resizing update the coordinate mapping each frame. Screen-space memory stays at its viewport position while content scrolls. It can therefore temporarily emphasize content that moves into an old fixation area. Anchor an attention region to stable geometry and animate a child when applying layout feedback. Regions currently use axis-aligned bounds, including for transformed elements. Geometry reads and region evaluation scale linearly with the mounted registry.

### Camera and calibration

Select **Webcam tracking** on localhost or HTTPS. Fieldwork draws unmirrored video frames into a canvas and transfers one frame at a time to its worker. The worker loads WebEyeTrack 0.0.2 and calls the underlying tracker's `initialize` and `step` methods. Using this API avoids the upstream proxy's window-wide click calibration. Its pretrained path works before fitting an affine transform. Coarse accuracy depends on the person, camera and screen geometry.

The upstream model returns one fused, centered `normPog` in the range −0.5…0.5 per axis. We add 0.5 on both axes. The adapter distinguishes absent facial landmarks from closed eyes before interpreting coordinates. The actual webcam client passes video time in seconds, and processing durations in the implementation are differences of `performance.now()` values. Fieldwork timestamps its own captured frames and reports capture-to-result delay in ms. No independent per-eye estimates are inferred.

The **Offset** procedure takes a median at a known center. **Calibrate** fits a two-dimensional affine map using nine explicit targets. Capture each target with a click or Space while looking at it. An inadequate sample window, excessive dispersion, or a degenerate fit is rejected. **Validate** measures mean error in CSS pixels on four held-out targets without updating the fit. Resizing clears the correction. Calibration fits the output coordinates and lasts for the camera session.

The camera downloads a pinned tracker bundle, pinned BlazeGaze weights, and the upstream MediaPipe face model and WASM runtime. All image processing stays in the browser. To serve the tracker bundle and gaze weights yourself, run `npm run camera:assets` before building. MediaPipe still requires access to its upstream asset hosts. Target a recent Chromium browser with camera permissions, worker graphics support and a WebGL-capable device. Denial, unavailable models, or a stalled worker return to pointer simulation. Switching the input source terminates the worker and stops each media track, including a stream granted after cancellation.

Upstream references: [JavaScript documentation](https://github.com/RedForestAI/WebEyeTrack/blob/main/js/README.md), [released inference source](https://github.com/RedForestAI/WebEyeTrack/blob/5c0a7548df1c70a6739debadd1e16ab795d1b5ee/js/src/WebEyeTrack.ts), [published proxy](https://github.com/RedForestAI/WebEyeTrack/blob/5c0a7548df1c70a6739debadd1e16ab795d1b5ee/js/src/WebEyeTrackProxy.ts), [model weights](https://github.com/RedForestAI/WebEyeTrack/tree/75fbd2f5f784f2eb3a39675a8dcbf1b01c697f1c/js/examples/minimal-example/public/web). WebEyeTrack is MIT-licensed work by Eduardo Davalos and collaborators.

## Instrumentation

The overlay shows the raw observation as a cross, the filtered estimate and heuristic radius in blue, fixation memories as amber rings, and each registered rectangle with its response. **Signal inspector** plots horizontal input, filtered position, fixation and the strongest region response over the last eight seconds. It displays measured input delay and engine-plus-geometry time. **Compare with high smoothing** starts a second engine on identical input. Synthetic or replay input restarts for a synchronized comparison. Live comparison starts with the next observation.

Recordings stay in memory until replaced or the page closes. Export explicitly saves versioned JSON containing normalized measurements and timing. Import validates the schema, order, and size. A take is limited to 36,000 observations. Replay reproduces viewport coordinates and timing. Match the original viewport, scroll position and experiment to reproduce region responses. The timeline, mode list and visit history are bounded. An ordinary click or keyboard activation can pin a dwell preview or reveal an annotation even with tracking off.

## Verification and limits

`npm test` covers jitter suppression, rapid transitions, alternation, eye closure, silent and prolonged loss, delayed observations, head-motion uncertainty, prediction, nested geometry, moving anchors, bounded memory, replay, calibration and 30/144 Hz render schedules. Camera lifecycle tests use controlled streams and a worker double to exercise cancellation, one-frame backpressure and cleanup. The model's accuracy on a physical camera remains unmeasured here.

On the development machine, a Node run with 100 rectangles and 9,000 measured steps took approximately 0.013 ms at p95 for inference plus scalar region evaluation. Run `npm run profile` to repeat. This excludes DOM measurement, canvas painting and neural inference. Read the in-app measurements when assessing a particular browser.

The most informative next experiment is to record the same alternating-site task with a real camera at several target spacings. Compare held-out validation error, spurious midpoint response and relationship detection time across filter settings before tuning the default thresholds.
