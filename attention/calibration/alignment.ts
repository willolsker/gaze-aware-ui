import { clamp, distance, type Point } from '../engine.ts'
import { transformPoint, identity, type Landmark, type Transform } from '../adapters/calibration.ts'
import { captureTime, type CalibrationSession, type CameraReading, type Frame } from './session.ts'
import { reversalTrajectory } from './score.ts'

export const median = (v: number[]) => {
  if (!v.length) return 0
  const s = [...v].sort((a, b) => a - b)
  return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2
}
export function frameAt(frames: Frame[], t: number) {
  let lo = 0, hi = frames.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (frames[mid].t <= t) lo = mid + 1
    else hi = mid
  }
  return frames[lo - 1] as Frame | undefined
}
export const held = (segment: number) => [5, 6, 13, 14, 21, 22].includes(segment)
export const heldFrame = (f: Frame) => f.heldOut ?? held(f.segment)
export function usable(o: CameraReading): o is CameraReading & { point: Point } {
  return o.eye === 'open' && !!o.point && Number.isFinite(o.point.x) && Number.isFinite(o.point.y)
    && o.quality >= .35 && o.received - o.t <= 350
}
function unusableReason(o: CameraReading) {
  if (o.eye !== 'open') return o.eye
  if (!o.point || !Number.isFinite(o.point.x) || !Number.isFinite(o.point.y)) return 'invalid-point'
  if (!(o.quality >= .35)) return 'low-quality'
  return 'late-arrival'
}
export interface Pair extends Landmark { frame: Frame; observation: CameraReading; test: boolean; weight: number }
export type AlignmentTrace = (observation: CameraReading, reason: string | null,
  target?: Frame, current?: Frame, earliest?: Frame, weight?: number) => void
export function align(session: CalibrationSession, lag: number, trace?: AlignmentTrace) {
  const pairs: Pair[] = []
  const last = session.frames.at(-1)
  if (!last) return pairs
  for (const o of session.observations) {
    if (!usable(o)) {
      trace?.(o, unusableReason(o))
      continue
    }
    const t = captureTime(o)
    if (t > last.t) {
      trace?.(o, 'after-final-stimulus')
      continue
    }
    const f = frameAt(session.frames, t - lag), current = frameAt(session.frames, t)
    // Keep the entire possible lag window on one side of the validation boundary.
    const earliest = frameAt(session.frames, t - 400)
    const reason = !f || !current || !earliest ? 'missing-stimulus'
      : heldFrame(earliest) !== heldFrame(current) || heldFrame(f) !== heldFrame(current) ? 'partition-boundary'
      : current.trajectory === reversalTrajectory || earliest.trajectory === reversalTrajectory || f.trajectory === reversalTrajectory ? 'reversal-probe'
      : t - lag - f.t > 150 ? 'stale-stimulus'
      : f.opacity < .85 ? 'low-stimulus-opacity'
      : f.context === 'relocation' ? 'relocation'
      : f.context === 'rest' && f.age < 300 ? 'initial-hold'
      : null
    if (reason || !f) {
      trace?.(o, reason, f, current, earliest)
      continue
    }
    const pair = {
      measured: o.point, target: f, frame: f, observation: o, test: heldFrame(f),
      weight: clamp(o.quality) * (1 - .6 * clamp(o.headMotion ?? 0)) * (f.context === 'rest' ? 1 : .65)
    }
    pairs.push(pair)
    trace?.(o, null, f, current, earliest, pair.weight)
  }
  return pairs
}
export function motionScore(pairs: Pair[], m: Transform = identity) {
  let i = 0, dot = 0, measured = 0, target = 0, count = 0
  for (const b of pairs) {
    while (i + 1 < pairs.length && captureTime(pairs[i + 1].observation) <= captureTime(b.observation) - 210) i++
    const a = pairs[i], dt = captureTime(b.observation) - captureTime(a.observation)
    if (a.test || b.test || dt < 165 || dt > 300 || a.frame.segment !== b.frame.segment ||
      b.frame.context !== 'pursuit') continue
    const p = transformPoint(a.measured, m), q = transformPoint(b.measured, m)
    const dx = q.x - p.x, dy = q.y - p.y, sx = b.target.x - a.target.x, sy = b.target.y - a.target.y
    const w = Math.min(1, .12 / Math.max(.0001, Math.hypot(dx, dy))) ** 2
    dot += w * (dx * sx + dy * sy); measured += w * (dx * dx + dy * dy); target += w * (sx * sx + sy * sy); count++
  }
  return count < 20 ? 0 : dot / Math.sqrt(Math.max(1e-12, measured * target))
}
export function error(p: Pair, m: Transform, aspect: number) { return distance(transformPoint(p.measured, m), p.target, aspect) }
