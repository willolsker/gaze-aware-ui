import type { Observation } from '../engine.ts'
import type { Transform } from '../adapters/calibration.ts'
import type { Stimulus } from './score.ts'

export interface CameraReading extends Observation {
  received: number
  mediaTime: number
  processing?: number
  face?: boolean
  trackerEye?: string
  head: number[]
}
export interface Frame extends Stimulus {
  t: number
  scoreTime: number
  submittedVelocity?: { x: number; y: number } | null
}
export interface CalibrationSession {
  version: 1
  score: 'fieldwork-1'
  started: string
  origin: number
  width: number
  height: number
  pixelRatio: number
  prior: Transform
  frames: Frame[]
  observations: CameraReading[]
}

export function isSession(value: unknown): value is CalibrationSession {
  if (!value || typeof value !== 'object') return false
  const s = value as CalibrationSession
  const finite = Number.isFinite
  return s.version === 1 && s.score === 'fieldwork-1' && finite(s.width) && finite(s.height) &&
    s.width >= 1 && s.height >= 1 &&
    finite(s.pixelRatio) && s.pixelRatio > 0 &&
    Array.isArray(s.prior) && s.prior.length === 6 && s.prior.every(finite) && finite(s.origin) && typeof s.started === 'string' &&
    Array.isArray(s.frames) && s.frames.length <= 40000 && s.frames.length > 0 &&
    s.frames.every((f, i) => f && [f.x, f.y, f.t, f.scoreTime, f.age, f.opacity, f.scale, f.core, f.vx, f.vy].every(finite) &&
      f.opacity >= 0 && f.opacity <= 1 && Number.isInteger(f.segment) && ['rest', 'pursuit', 'relocation'].includes(f.context) &&
      (!i || f.t >= s.frames[i - 1].t)) &&
    Array.isArray(s.observations) && s.observations.length <= 10000 && s.observations.every((o, i) =>
      o && [o.t, o.received, o.quality, o.mediaTime].every(finite) && o.received >= o.t &&
      (!i || o.t > s.observations[i - 1].t && o.received >= s.observations[i - 1].received) &&
      Array.isArray(o.head) && o.head.every(finite) && (o.headMotion === undefined || finite(o.headMotion)) &&
      ['open', 'lost', 'blink'].includes(o.eye) && (o.point === null || !!o.point && finite(o.point.x) && finite(o.point.y)))
}

/** Submission timestamps and capture timestamps share the runtime's monotonic clock. */
export function recordFrame(s: CalibrationSession, stimulus: Stimulus, scoreTime: number, t: number) {
  const previous = s.frames.at(-1)
  const dt = previous ? t - previous.t : 0
  const submittedVelocity = previous && dt > 0 && previous.opacity > 0 && stimulus.opacity > 0
    ? { x: (stimulus.x - previous.x) / dt, y: (stimulus.y - previous.y) / dt } : null
  s.frames.push({ ...stimulus, t, scoreTime, submittedVelocity })
}
