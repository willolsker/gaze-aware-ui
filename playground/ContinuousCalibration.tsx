import { useEffect, useRef } from 'react'
import type { CameraSource } from '../attention/adapters/camera'
import type { AttentionRuntime } from '../attention/runtime'
import { conditions, continuousStimulusAt, continuousScoreDuration, haloStops } from '../attention/calibration/score'
import { captureTime, recordFrame, type CalibrationSession, type ReplaySettings } from '../attention/calibration/session'
import { fitSession } from '../attention/calibration/fit'
import type { CalibrationProfile } from '../attention/calibration/profile'

interface Props {
  camera: CameraSource
  runtime: AttentionRuntime
  color: string
  shortFinalHold: boolean
  finish: (s: CalibrationSession, p: CalibrationProfile) => void
  cancel: () => void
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

export function ContinuousCalibration({ camera, runtime, color, shortFinalHold, finish, cancel }: Props) {
  const dialog = useRef<HTMLDialogElement>(null), form = useRef<HTMLDivElement>(null), core = useRef<HTMLElement>(null)
  const field = useRef<HTMLDivElement>(null), forward = useRef<HTMLElement>(null), backward = useRef<HTMLElement>(null)
  const appearance = palette(color)
  useEffect(() => {
    const el = dialog.current!, node = form.current!, dot = core.current!
    const surround = field.current!, front = forward.current!, back = backward.current!
    const preset = new URLSearchParams(location.search).get('calibration')
    const condition = { ...conditions[preset === 'isotropic' || preset === 'slower' ? preset : 'directional'], shortFinalHold }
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
    const stop = runtime.subscribe(() => s.ticks.push(runtime.engine.state.t))
    const duration = continuousScoreDuration(condition)
    const aspect = s.width / s.height
    let cutoff = Infinity, drainTimer = 0, id = 0
    camera.onReading = o => { if (captureTime(o) >= origin && captureTime(o) <= cutoff) s.observations.push(o) }
    function draw() {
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
      if (scoreTime < duration) id = requestAnimationFrame(draw)
      else {
        cutoff = t
        // Leave the final fixation visible while in-flight results drain.
        drainTimer = window.setTimeout(() => {
          stop()
          camera.onReading = null
          finish(s, fitSession(s))
        }, camera.allowedLateness)
      }
    }
    const visibility = () => { if (document.hidden) cancel() }
    document.addEventListener('visibilitychange', visibility)
    draw()
    return () => {
      stop()
      document.removeEventListener('visibilitychange', visibility)
      clearTimeout(drainTimer)
      cancelAnimationFrame(id)
      camera.onReading = null
      el.close()
    }
  }, [camera, runtime, color, shortFinalHold, finish, cancel])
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
