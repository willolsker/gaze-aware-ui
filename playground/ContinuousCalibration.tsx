import { useEffect, useRef } from 'react'
import type { CameraSource } from '../attention/adapters/camera'
import { stimulusAt, durationMs } from '../attention/calibration/score'
import { recordFrame, type CalibrationSession } from '../attention/calibration/session'
import { fitSession } from '../attention/calibration/fit'
import type { CalibrationProfile } from '../attention/calibration/profile'

interface Props {
  camera: CameraSource
  clock: () => number
  background: string
  color: string
  finish: (s: CalibrationSession, p: CalibrationProfile) => void
  cancel: () => void
}
function luminance(hex: string) {
  const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
  return .2126 * rgb[0] + .7152 * rgb[1] + .0722 * rgb[2]
}

export function ContinuousCalibration({ camera, clock, color, background, finish, cancel }: Props) {
  const dialog = useRef<HTMLDialogElement>(null), form = useRef<HTMLDivElement>(null), core = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    const origin = clock()
    const s: CalibrationSession = {
      version: 1, score: 'fieldwork-1', started: new Date().toISOString(), origin,
      width: innerWidth, height: innerHeight, pixelRatio: devicePixelRatio, prior: [...camera.transform], frames: [], observations: []
    }
    let cutoff = Infinity, drainTimer = 0
    camera.onReading = o => { if (o.t >= origin && o.t <= cutoff) s.observations.push(o) }
    let id = 0
    function draw() {
      const scoreTime = clock() - origin, f = stimulusAt(scoreTime)
      const node = form.current!
      node.style.left = f.x * 100 + '%'
      node.style.top = f.y * 100 + '%'
      node.style.opacity = String(f.opacity)
      node.style.transform = 'translate(-50%, -50%) scale(' + f.scale + ')'
      core.current!.style.transform = 'scale(' + f.core / 2.6 + ')'
      recordFrame(s, f, scoreTime, clock())
      if (scoreTime < durationMs) id = requestAnimationFrame(draw)
      else {
        cutoff = clock()
        drainTimer = window.setTimeout(() => { camera.onReading = null; finish(s, fitSession(s)) }, camera.allowedLateness)
      }
    }
    const visibility = () => { if (document.hidden) cancel() }
    document.addEventListener('visibilitychange', visibility)
    draw()
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      clearTimeout(drainTimer)
      cancelAnimationFrame(id)
      camera.onReading = null
      el.close()
    }
  }, [camera, clock, finish, cancel])
  const paper = luminance(background), ink = luminance(color)
  const contrast = (Math.max(paper, ink) + .05) / (Math.min(paper, ink) + .05)
  const centerColor = contrast >= 3 ? color : paper > .18 ? '#22362f' : '#e1eae4'
  return <dialog ref={dialog} className="calibration continuous" style={{ background, color: centerColor }} aria-label="Follow the moving light with your eyes" onCancel={cancel}>
    <div ref={form} className="cal-form"><i ref={core} /></div>
  </dialog>
}
