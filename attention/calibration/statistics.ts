import { clamp, distance } from '../engine.ts'
import { transformPoint, type Transform } from '../adapters/calibration.ts'
import { cellIndex } from './profile.ts'
import { median, usable, type Pair } from './alignment.ts'
import { captureTime, type CalibrationSession } from './session.ts'

export function characterize(rows: Pair[], m: Transform, s: CalibrationSession) {
  const aspect = s.width / s.height
  const stationary = rows.filter(p => !p.test && p.weight > .15 && p.frame.context === 'rest')
  const visits = Map.groupBy(stationary, p => p.frame.segment)
  const residuals: { x: number; y: number; cell: number; visit: number }[] = [], repeats: number[] = []
  const centers = []
  let cross = 0, power = 0
  const intervals: number[] = []
  for (const group of visits.values()) {
    if (group.length < 4) continue
    const points = group.map(p => transformPoint(p.measured, m))
    const center = { x: median(points.map(p => p.x)), y: median(points.map(p => p.y)) }
    const f = group[0].frame
    for (const old of centers) if (distance(old.f, f) < .001) repeats.push(distance(old.center, center, aspect) * s.height)
    centers.push({ f, center })
    const cap = Math.max(.009, 3 * median(points.map(p => distance(p, center, aspect))))
    let prev
    for (const [i, p] of points.entries()) {
      const scale = Math.min(1, cap / Math.max(1e-8, distance(p, center, aspect)))
      const x = (p.x - center.x) * aspect * scale, y = (p.y - center.y) * scale, t = captureTime(group[i].observation)
      residuals.push({ x, y, cell: cellIndex(f.x, f.y), visit: f.segment })
      if (prev && t - prev.t > 0 && t - prev.t < 150) {
        cross += x * prev.x + y * prev.y; power += (x * x + y * y + prev.x ** 2 + prev.y ** 2) / 2
        intervals.push(t - prev.t)
      }
      prev = { x, y, t }
    }
  }
  const covariance = (r: typeof residuals) => {
    let xx = 0, yy = 0, xy = 0
    for (const p of r) { xx += p.x * p.x; xy += p.x * p.y; yy += p.y * p.y }
    const n = Math.max(1, r.length)
    return { xx: xx / n + .006 ** 2, yy: yy / n + .006 ** 2, xy: xy / n }
  }
  const global = covariance(residuals), rho = clamp(cross / Math.max(1e-10, power), 0, .85)
  const independentMs = clamp((median(intervals) || 50) * (1 + rho) / (1 - rho), 16, 200)
  const cells = Array.from({ length: 9 }, (_, i) => {
    const r = residuals.filter(p => p.cell === i), local = covariance(r)
    const w = new Set(r.map(p => p.visit)).size < 2 ? 0 : r.length / (r.length + 80)
    return { xx: global.xx * (1 - w) + local.xx * w, xy: global.xy * (1 - w) + local.xy * w, yy: global.yy * (1 - w) + local.yy * w }
  })
  const support = cells.map((_, i) => new Set(residuals.filter(r => r.cell === i).map(r => r.visit)).size)
  return {
    global, cells, support, temporalCorrelation: rho, independentMs, settledSamples: residuals.length,
    repeatabilityPx: repeats.length ? median(repeats) : null
  }
}

export function transitions(s: CalibrationSession, m: Transform) {
  const jumps = Map.groupBy(s.frames.filter(f => f.context === 'relocation'), f => f.segment)
  const results = []
  for (const frames of jumps.values()) {
    const old = frames[0], on = frames.find(f => f.opacity > .05 && distance(f, old) > .03)
    if (!on) continue
    const aspect = s.width / s.height, radius = Math.min(.08, distance(old, on, aspect) * .3)
    let departureMs: number | null = null, reacquisitionMs: number | null = null, settledMs: number | null = null
    let since: number | null = null, last = -Infinity, lastAtOld = -Infinity, departing: number | null = null
    for (const o of s.observations) {
      if (o.t < old.t - 350 || o.t > on.t + 1050) continue
      if (!usable(o)) { since = departing = null; continue }
      const p = transformPoint(o.point, m)
      if (distance(p, old, aspect) <= radius) {
        lastAtOld = o.t
        departing = null
      } else if (o.t >= old.t && o.t - lastAtOld <= 300 && departureMs === null) {
        if (departing === null || o.t - last > 150) departing = o.t
        else departureMs = departing - on.t
      }
      if (o.t >= on.t && distance(p, on, aspect) <= radius) {
        reacquisitionMs ??= o.t - on.t
        if (since === null || o.t - last > 150) since = o.t
        if (o.t - since >= 150) settledMs ??= o.t - on.t
      } else since = null
      last = o.t
    }
    results.push({ segment: on.segment, departureMs, reacquisitionMs, settledMs })
  }
  return results
}
