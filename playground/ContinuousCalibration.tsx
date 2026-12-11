import { useEffect, useRef } from 'react'
import { webEyeTrackVersion, type CameraSource } from '../attention/adapters/camera'
import type { AttentionRuntime } from '../attention/runtime'
import { conditions, continuousStimulusAt, continuousScorePlan, haloStops } from '../attention/calibration/score'
import { captureTime, recordFrame, type CalibrationSession, type ReplaySettings } from '../attention/calibration/session'
import { emptyFitTrace, fitSession } from '../attention/calibration/fit'
import type { CalibrationProfile } from '../attention/calibration/profile'
import { calibrationImplementationVersion, type FullCalibrationSession } from '../attention/calibration/full-session'

interface Props {
  camera: CameraSource
  runtime: AttentionRuntime
  color: string
  shortFinalHold: boolean
  reversalProbes: boolean
  coherentSettling: boolean
  finish: (s: CalibrationSession, p: CalibrationProfile) => void
  cancel: () => void
  publishSession: (session: FullCalibrationSession) => void
  renderConfig: () => unknown
}

const halo = 'radial-gradient(circle closest-side, ' +
  haloStops.map((alpha, i) => `color-mix(in srgb, currentColor ${alpha * 100}%, transparent) ${i * 100 / 16}%`).join(', ') + ')'
const colorChannels = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
function luminance(hex: string) {
  const rgb = colorChannels(hex).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
  return .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2]
}
function palette(color: string) {
  const background = '#1a1a1a'
  const ink = (luminance(color) + .05) / (luminance(background) + .05) >= 2.4 &&
    colorChannels(color).every(v => v >= 0x1a) ? color : '#f7fcf8'
  return { background, ink }
}

export function ContinuousCalibration({ camera, runtime, color, shortFinalHold, reversalProbes, coherentSettling,
  finish, cancel, publishSession, renderConfig }: Props) {
  const dialog = useRef<HTMLDialogElement>(null), form = useRef<HTMLDivElement>(null), core = useRef<HTMLElement>(null)
  const field = useRef<HTMLDivElement>(null), forward = useRef<HTMLElement>(null), backward = useRef<HTMLElement>(null)
  const appearance = palette(color)
  useEffect(() => {
    const el = dialog.current!, node = form.current!, dot = core.current!
    const surround = field.current!, front = forward.current!, back = backward.current!
    const preset = new URLSearchParams(location.search).get('calibration')
    const condition = { ...conditions[preset === 'isotropic' || preset === 'slower' ? preset : 'directional'],
      shortFinalHold, reversalProbes, coherentSettling }
    const lab = runtime.fields!
    const prior = lab.inference.noise
    const replay: ReplaySettings = {
      engine: { ...runtime.engine.config }, episode: { ...lab.inference.config }, field: { ...lab.dynamics.config },
      confirmationRate: lab.inference.confirmationRate,
      allowedLateness: camera.allowedLateness,
      priorNoise: prior ? { global: prior.global, cells: prior.cells, support: prior.support, independentMs: prior.independentMs } : null
    }
    el.showModal()
    const origin = runtime.clock()
    const s: Extract<CalibrationSession, { version: 2 }> = {
      version: 2, score: 'fieldwork-2', started: new Date().toISOString(), origin,
      width: innerWidth, height: innerHeight, pixelRatio: devicePixelRatio, prior: [...camera.transform],
      frames: [], observations: [], ticks: [], condition, replay, appearance: palette(color)
    }
    const runtimeOrigin = runtime.performanceOrigin()
    const capture = camera.startTrace(runtimeOrigin)
    const planned = continuousScorePlan(condition)
    const full: FullCalibrationSession = {
      kind: 'fieldwork-full-calibration', version: 1, calibrationImplementationVersion,
      trackerVersion: webEyeTrackVersion, clock: { unit: 'ms', windowTimeOrigin: performance.timeOrigin, runtimeOrigin },
      outcome: 'interrupted', endedAt: origin, priorProfile: structuredClone(prior),
      recording: s, stimulus: { planned, submissions: [] }, camera: capture.trace,
      live: { renderConfig: renderConfig(), observations: [], ticks: [] }, fitTrace: null, profile: null,
    }
    const stop = runtime.subscribe(() => {
      const { t, raw, position, estimate } = runtime.engine.state
      s.ticks.push(t)
      full.live.ticks.push({ t, raw, filtered: position, estimate,
        inferenceSuspended: lab.suspended, canvasFields: 'suppressed-by-calibration' })
      const submission = full.stimulus.submissions.at(-1)
      if (submission && !submission.layout && el.open) {
        const rect = dot.getBoundingClientRect()
        submission.layout = { measuredAt: runtime.clock(), x: rect.x + rect.width / 2, y: rect.y + rect.height / 2,
          width: rect.width, height: rect.height, pixelRatio: devicePixelRatio }
      }
    })
    runtime.onObservation = row => full.live.observations.push(row)
    let ended = false
    function stopRecording() {
      ended = true
      full.endedAt = performance.now() - runtimeOrigin
      stop()
      capture.stop()
      const indices = new Map(s.observations.map((o, i) => [o.t, i]))
      for (const frame of capture.trace.frames) {
        if (frame.result) frame.result.calibrationObservation = indices.get(frame.adapterTick) ?? null
      }
      runtime.onObservation = null
      camera.onReading = null
    }
    const aspect = s.width / s.height
    let cutoff = Infinity, drainTimer = 0, id = 0
    camera.onReading = o => { if (captureTime(o) >= origin && captureTime(o) <= cutoff) s.observations.push(o) }
    function draw(animationFrameAt?: number) {
      const scoreTime = runtime.clock() - origin, f = continuousStimulusAt(scoreTime, condition, aspect)
      node.style.left = f.x * 100 + '%'
      node.style.top = f.y * 100 + '%'
      dot.style.transform = 'scale(' + f.core / 2.6 + ')'
      if (condition.strength) {
        surround.style.transform = 'rotate(' + f.field.angle + 'rad)'
        front.style.transform = 'scaleX(' + f.field.forward + ')'
        back.style.transform = 'scaleX(' + f.field.backward + ')'
      }
      const t = runtime.clock()
      recordFrame(s, f, scoreTime, t)
      full.stimulus.submissions.push({ recordingFrame: s.frames.length - 1, submittedAt: t, layout: null,
        animationFrameAt: animationFrameAt === undefined ? null : animationFrameAt - runtimeOrigin,
        styles: { left: node.style.left, top: node.style.top, core: dot.style.transform,
          halo: surround.style.transform, forward: front.style.transform, backward: back.style.transform } })
      if (scoreTime < planned.durationMs) id = requestAnimationFrame(draw)
      else {
        cutoff = t
        // Leave the final fixation visible while in-flight results drain.
        drainTimer = window.setTimeout(() => {
          stopRecording()
          full.fitTrace = emptyFitTrace()
          try {
            full.profile = fitSession(s, { trace: full.fitTrace })
          } catch (error) {
            full.outcome = 'fit-error'
            full.error = error instanceof Error ? error.message : String(error)
            publishSession(full)
            cancel()
            return
          }
          full.outcome = full.profile.accepted ? 'accepted' : 'rejected'
          publishSession(full)
          finish(s, full.profile)
        }, camera.allowedLateness)
      }
    }
    const visibility = () => { if (document.hidden) cancel() }
    document.addEventListener('visibilitychange', visibility)
    draw()
    return () => {
      if (!ended) {
        stopRecording()
        publishSession(full)
      }
      document.removeEventListener('visibilitychange', visibility)
      clearTimeout(drainTimer)
      cancelAnimationFrame(id)
      el.close()
    }
  }, [camera, runtime, color, shortFinalHold, reversalProbes, coherentSettling, finish, cancel, publishSession, renderConfig])
  return <dialog ref={dialog} className="calibration continuous" style={{ background: appearance.background, color: appearance.ink }}
    aria-label="Follow the moving light with your eyes" onCancel={cancel}>
    <div ref={form} className="cal-form">
      <div ref={field} className="cal-halo">
        <span ref={forward} style={{ background: halo }} />
        <span ref={backward} style={{ background: halo }} />
      </div>
      <i ref={core} />
    </div>
  </dialog>
}
