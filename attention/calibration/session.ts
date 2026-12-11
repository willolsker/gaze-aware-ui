import type { Config, Observation } from '../engine.ts'
import type { Transform } from '../adapters/calibration.ts'
import { shortFinalHoldMs, validCondition, type CalibrationCondition, type ContinuousStimulus, type Stimulus } from './score.ts'
import { confirmationRates, type ConfirmationRate, type EpisodeConfig } from '../episodes.ts'
import type { FieldConfig } from '../field-dynamics.ts'
import { validNoise, type NoiseModel } from './profile.ts'

export interface CameraReading extends Observation {
  received: number
  mediaTime: number
  sampledAt?: number
  inferenceStartedAt?: number
  inferenceFinishedAt?: number
  deliveredAt?: number
  processing?: number
  face?: boolean
  trackerEye?: string
  head: number[]
}
export interface Frame extends Stimulus, Partial<Omit<ContinuousStimulus, keyof Stimulus>> {
  t: number
  scoreTime: number
  submittedVelocity?: { x: number; y: number } | null
}
interface Recording {
  started: string
  origin: number
  width: number
  height: number
  pixelRatio: number
  prior: Transform
  frames: Frame[]
  observations: CameraReading[]
}

export interface ReplaySettings {
  engine: Config
  episode: EpisodeConfig
  field: FieldConfig
  allowedLateness: number
  priorNoise: NoiseModel | null
  confirmationRate?: ConfirmationRate
}
export type CalibrationSession = Recording & (
  { version: 1; score: 'fieldwork-1' } |
  { version: 2; score: 'fieldwork-2'; condition: CalibrationCondition; replay: ReplaySettings; ticks: number[];
    appearance: { background: string; ink: string } }
)

export const captureTime = (o: CameraReading) => o.sampledAt ?? o.t

/** Keep the recorded timings and observations through the shorter final hold. */
export function shortenFinalHold(s: CalibrationSession): CalibrationSession {
  const final = s.frames.at(-1)!
  if (s.version !== 2 || !final.extended || final.age <= shortFinalHoldMs * s.condition.timeScale) {
    throw new Error('Final-hold comparison needs a V2 recording with the full final hold.')
  }
  const end = final.scoreTime - final.age + shortFinalHoldMs * s.condition.timeScale
  const frames = s.frames.filter(frame => frame.scoreTime <= end)
  const cutoff = frames.at(-1)!.t
  return { ...s, condition: { ...s.condition, shortFinalHold: true }, frames,
    observations: s.observations.filter(o => captureTime(o) <= cutoff),
    ticks: s.ticks.filter(t => t <= cutoff + s.replay.allowedLateness),
  }
}

function config(value: unknown, numbers: string[], flags: string[] = []) {
  if (!value || typeof value !== 'object') return false
  const c = value as Record<string, unknown>
  return numbers.every(k => typeof c[k] === 'number' && Number.isFinite(c[k]) && c[k] >= 0) &&
    flags.every(k => typeof c[k] === 'boolean')
}

export function isSession(value: unknown): value is CalibrationSession {
  if (!value || typeof value !== 'object') return false
  const s = value as CalibrationSession
  const finite = Number.isFinite
  const v2 = s.version === 2
  if (v2) {
    if (s.score !== 'fieldwork-2' || !validCondition(s.condition) || !s.replay ||
        !config(s.replay.engine, ['smoothing', 'persistence'], ['prediction']) ||
        !config(s.replay.episode, ['capture', 'departure', 'confirmation', 'departureDelay', 'quality',
          'blinkTolerance', 'trackingTimeout', 'noiseFloor', 'adaptation']) ||
        !(s.replay.confirmationRate === undefined || confirmationRates.includes(s.replay.confirmationRate)) ||
        !config(s.replay.field, ['emergence', 'centroid', 'covariance', 'dissipation', 'minExtent', 'maxExtent',
          'initialExtent', 'maxOpacity', 'diffusion', 'diffusionTime'], ['isotropic']) ||
        ![s.replay.field.departureDimming, s.replay.field.provisionalField].every(v => v === undefined || typeof v === 'boolean') ||
        ![s.replay.field.emergence, s.replay.field.centroid, s.replay.field.covariance,
          s.replay.field.dissipation, s.replay.field.diffusionTime, s.replay.episode.adaptation].every(n => n > 0) ||
        !finite(s.replay.allowedLateness) || s.replay.allowedLateness < 0 ||
        !(s.replay.priorNoise === null || validNoise(s.replay.priorNoise)) ||
        !Array.isArray(s.ticks) || s.ticks.length > 40000 || !s.ticks.every((t, i) => finite(t) && (!i || t > s.ticks[i - 1])) ||
        !s.appearance || ![s.appearance.background, s.appearance.ink].every(c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c))) return false
  } else if (s.version !== 1 || s.score !== 'fieldwork-1') return false
  return finite(s.width) && finite(s.height) &&
    s.width >= 1 && s.height >= 1 &&
    finite(s.pixelRatio) && s.pixelRatio > 0 &&
    Array.isArray(s.prior) && s.prior.length === 6 && s.prior.every(finite) && finite(s.origin) && typeof s.started === 'string' &&
    Array.isArray(s.frames) && s.frames.length <= 40000 && s.frames.length > 0 &&
    s.frames.every((f, i) => f && [f.x, f.y, f.t, f.scoreTime, f.age, f.opacity, f.scale, f.core, f.vx, f.vy].every(finite) &&
      f.opacity >= 0 && f.opacity <= 1 && Number.isInteger(f.segment) && ['rest', 'pursuit', 'relocation'].includes(f.context) &&
      (f.submittedVelocity == null || finite(f.submittedVelocity.x) && finite(f.submittedVelocity.y)) &&
      (!v2 || !!f.field && [f.ax, f.ay, f.field.dx, f.field.dy, f.field.angle, f.field.forward, f.field.backward].every(finite) &&
        f.field.forward >= 1 && f.field.backward >= 1 && f.context !== 'relocation' && f.opacity === 1 &&
        typeof f.heldOut === 'boolean' && typeof f.extended === 'boolean' &&
        (f.context === 'rest' ? Number.isInteger(f.site) : f.site === null) &&
        (f.trajectory === null && f.pass === null || typeof f.trajectory === 'string' && typeof f.pass === 'string')) &&
      (!i || f.t >= s.frames[i - 1].t)) &&
    Array.isArray(s.observations) && s.observations.length <= 10000 && s.observations.every((o, i) =>
      o && [o.t, o.received, o.quality, o.mediaTime].every(finite) && o.received >= o.t &&
      (!i || o.t > s.observations[i - 1].t && o.received >= s.observations[i - 1].received) &&
      [o.sampledAt, o.deliveredAt, o.inferenceStartedAt, o.inferenceFinishedAt, o.processing].every(n => n === undefined || finite(n)) &&
      (o.sampledAt === undefined || o.sampledAt >= o.t && o.sampledAt <= o.received) &&
      (o.deliveredAt === undefined || o.deliveredAt >= o.received) &&
      (!i || captureTime(o) > captureTime(s.observations[i - 1])) &&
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
