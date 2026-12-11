import { clamp, distance, type Point } from '../engine.ts'
import { frameAt, heldFrame, median, usable } from './alignment.ts'
import { captureTime, type CalibrationSession, type CameraReading } from './session.ts'

interface HoldSample { t: number; point: Point | null }
interface SettlingVisitTrace {
  midpoint?: number
  center?: Point
  radius?: number
  outcome?: 'too-few-samples' | 'short-tail' | 'confirmed' | 'no-coherent-run'
  steps: { t: number; distance: number | null; runCount: number; runStart: number | null }[]
}
export interface SettlingTrace {
  observations: { captureAt: number; segment: number | null; reason: string | null }[]
  visits: Record<number, SettlingVisitTrace>
}

/** Offline onset estimate. A biased tracker can settle far from the displayed target. */
export function settledFrom(samples: HoldSample[], aspect: number, trace?: SettlingVisitTrace): number | null {
  if (samples.length < 4) {
    if (trace) trace.outcome = 'too-few-samples'
    return null
  }
  const midpoint = (samples[0].t + samples.at(-1)!.t) / 2
  if (trace) trace.midpoint = midpoint
  const tail = samples.filter((s): s is { t: number; point: Point } => s.t >= midpoint && s.point !== null)
  if (tail.length < 4 || tail.at(-1)!.t - tail[0].t < 150) {
    if (trace) trace.outcome = 'short-tail'
    return null
  }
  const center = { x: median(tail.map(s => s.point.x)), y: median(tail.map(s => s.point.y)) }
  const radius = clamp(2.5 * median(tail.map(s => distance(s.point, center, aspect))), .035, .08)
  if (trace) Object.assign(trace, { center, radius })
  let start = 0, count = 0, last = -Infinity
  for (const { t, point } of samples) {
    const residual = point ? distance(point, center, aspect) : null
    if (residual === null || residual > radius) {
      count = 0
      trace?.steps.push({ t, distance: residual, runCount: 0, runStart: null })
      continue
    }
    if (t - last > 100) count = 0
    if (!count) start = t
    count++
    trace?.steps.push({ t, distance: residual, runCount: count, runStart: start })
    if (count >= 4 && t - start >= 150) {
      if (trace) trace.outcome = 'confirmed'
      return t
    }
    last = t
  }
  if (trace) trace.outcome = 'no-coherent-run'
  return null
}

export function stationaryWindows(session: CalibrationSession, trace?: SettlingTrace) {
  const visits = Map.groupBy(session.frames.filter(f => f.context === 'rest'), f => f.segment)
  const samples = new Map([...visits.keys()].map(segment => [segment, [] as HoldSample[]]))
  const report = (o: CameraReading, segment: number | null, reason: string | null) =>
    trace?.observations.push({ captureAt: captureTime(o), segment, reason })
  for (const [i, o] of session.observations.entries()) {
    const t = captureTime(o)
    if (t > session.frames.at(-1)!.t) {
      if (trace) for (let j = i; j < session.observations.length; j++) report(session.observations[j], null, 'after-final-stimulus')
      break
    }
    const f = frameAt(session.frames, t)
    if (f?.context !== 'rest' || f.age < 300) {
      report(o, f?.segment ?? null, f?.context === 'rest' ? 'initial-hold' : 'outside-hold')
      continue
    }
    const fresh = t - f.t <= 150
    const point = fresh && usable(o) ? o.point : null
    report(o, f.segment, point ? null : fresh ? 'unusable-observation' : 'stale-stimulus')
    samples.get(f.segment)!.push({ t, point })
  }
  return [...visits].map(([segment, frames]) => {
    const first = frames[0], group = samples.get(segment)!
    const details = trace && (trace.visits[segment] = { steps: [] })
    const from = settledFrom(group, session.width / session.height, details)
    return { segment, heldOut: heldFrame(first), from, last: group.at(-1)?.t ?? null,
      confirmedAgeMs: from === null ? null : from - first.t + first.age,
      eligible: group.filter(s => s.point).length,
      retained: from === null ? 0 : group.filter(s => s.t >= from && s.point).length }
  })
}
