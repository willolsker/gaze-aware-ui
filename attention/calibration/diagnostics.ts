import { identity, transformPoint, type Transform } from '../adapters/calibration.ts'
import type { Point } from '../engine.ts'
import { frameAt, heldFrame, median, usable, type Pair } from './alignment.ts'
import { captureTime, type CalibrationSession } from './session.ts'
import { reversalTrajectory } from './score.ts'

const medianOrNull = (values: number[]) => values.length ? median(values) : null
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length
const center = (points: Point[]) => ({ x: median(points.map(p => p.x)), y: median(points.map(p => p.y)) })
const difference = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y })
const length = (p: Point) => Math.hypot(p.x, p.y)
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y
const pixels = (s: CalibrationSession, p: Point) => ({ x: p.x * s.width, y: p.y * s.height })
function describe(points: Point[]) {
  if (!points.length) return null
  const error = points.map(length).sort((a, b) => a - b)
  const centroid = center(points)
  return { centroidResidualPx: centroid, centroidErrorPx: length(centroid), medianErrorPx: median(error),
    p90ErrorPx: error[Math.floor(error.length * .9)],
    dispersionRmsPx: Math.sqrt(mean(points.map(p => length(difference(p, centroid)) ** 2))) }
}

function pearson(xs: number[], ys: number[]) {
  if (xs.length < 8) return null
  const x = mean(xs), y = mean(ys)
  let xx = 0, yy = 0, xy = 0
  for (const [i, v] of xs.entries()) {
    const dx = v - x, dy = ys[i] - y
    xx += dx ** 2; yy += dy ** 2; xy += dx * dy
  }
  return xx > 1e-12 && yy > 1e-12 ? xy / Math.sqrt(xx * yy) : null
}

export function spatialDiagnostics(s: CalibrationSession, rows: Pair[], map: Transform) {
  const restFrames = Map.groupBy(s.frames.filter(f => f.context === 'rest'), f => f.segment)
  const settled = Map.groupBy(rows.filter(p => p.frame.context === 'rest'), p => p.frame.segment)
  const comparisons = { raw: identity, prior: s.prior, calibrated: map }
  const visits = [...restFrames].map(([visitId, frames]) => {
    const first = frames[0], t = first.t - first.age, previous = s.frames.find(f => f.segment === visitId - 1)
    const group = settled.get(visitId) ?? []
    return {
      visitId, site: first.site ?? null, target: { x: first.x, y: first.y },
      startMs: t - s.origin, heldOut: heldFrame(first), extended: first.extended ?? false,
      approachChordPx: previous?.context === 'pursuit' ? pixels(s, difference(first, previous)) : null,
      count: group.length,
      raw: describe(group.map(p => pixels(s, difference(p.measured, p.target)))),
      prior: describe(group.map(p => pixels(s, difference(transformPoint(p.measured, s.prior), p.target)))),
      calibrated: describe(group.map(p => pixels(s, difference(transformPoint(p.measured, map), p.target))))
    }
  })
  const targets = [...Map.groupBy(visits, v => v.site ?? `${v.target.x.toFixed(5)},${v.target.y.toFixed(5)}`)].map(([site, group]) => {
    const repeated = group.flatMap((first, i) => group.slice(i + 1).map(second => {
      const shift = (key: 'raw' | 'prior' | 'calibrated') => {
        const a = first[key], b = second[key]
        return a && b ? difference(b.centroidResidualPx, a.centroidResidualPx) : null
      }
      return { from: first.visitId, to: second.visitId, elapsedMs: second.startMs - first.startMs,
        rawShiftPx: shift('raw'), priorShiftPx: shift('prior'), calibratedShiftPx: shift('calibrated') }
    }))
    return { site, target: group[0].target, visits: group.map(v => v.visitId), repeated }
  })
  const extended = s.frames.find(f => f.extended)
  const fixation = extended ? (() => {
    const start = extended.t - extended.age
    const samples = s.observations.filter(o => captureTime(o) >= extended.t && captureTime(o) <= s.frames.at(-1)!.t)
    const bins = Map.groupBy(samples, o => Math.floor((captureTime(o) - start) / 1000))
    return {
      visitId: extended.segment,
      windows: [...bins].map(([second, all]) => {
        const good = all.filter(usable)
        const raw = good.map(o => pixels(s, difference(o.point, extended)))
        const corrected = good.map(o => pixels(s, difference(transformPoint(o.point, map), extended)))
        const steps = (points: Point[]) => medianOrNull(points.slice(1).flatMap((p, i) =>
          captureTime(good[i + 1]) - captureTime(good[i]) <= 150 ? [length(difference(p, points[i]))] : []))
        return { second, observations: all.length, usable: good.length, medianQuality: medianOrNull(all.map(o => o.quality)),
          raw: describe(raw), calibrated: describe(corrected),
          rawAdjacentStepMedianPx: steps(raw), calibratedAdjacentStepMedianPx: steps(corrected) }
      })
    }
  })() : null

  // Center pose and gaze within each visit to avoid correlations caused by different target locations.
  function pose(groups: Pair[][], m: Transform) {
    const features = ['head[0]', 'head[1]', 'head[2]', 'headMotion']
    return features.map((feature, i) => {
      const xs: number[] = [], ys: number[] = [], zs: number[] = []
      for (const group of groups) {
        const data = group.flatMap(p => {
          const z = i === 3 ? p.observation.headMotion : p.observation.head[i]
          return z === undefined ? [] : [{ z, residual: pixels(s, difference(transformPoint(p.measured, m), p.target)) }]
        })
        if (data.length < 4) continue
        const mx = mean(data.map(p => p.residual.x)), my = mean(data.map(p => p.residual.y)), mz = mean(data.map(p => p.z))
        for (const p of data) {
          xs.push(p.residual.x - mx); ys.push(p.residual.y - my); zs.push(p.z - mz)
        }
      }
      return { feature, count: zs.length, rX: pearson(zs, xs), rY: pearson(zs, ys) }
    })
  }
  const poseByMap = (groups: Pair[][]) => Object.fromEntries(Object.entries(comparisons).map(([key, m]) => [key, pose(groups, m)]))
  return { visits, targets, fixation, pose: poseByMap([...settled.values()]),
    fixationPose: extended ? poseByMap([settled.get(extended.segment) ?? []]) : null }
}

const offsets = Array.from({ length: 17 }, (_, i) => -240 + 40 * i)

/** Each offset uses the same captures within a pass, including both endpoints of every motion interval. */
export function pursuitDiagnostics(s: CalibrationSession, m: Transform) {
  const passes = Map.groupBy(s.frames.filter(f => f.trajectory && f.pass), f => f.segment)
  return [...passes.values()].map(frames => {
    const first = frames[0]
    const samples = s.observations.filter(usable).flatMap(o => {
      const t = captureTime(o)
      if (t - offsets.at(-1)! < first.t || t - offsets[0] > frames.at(-1)!.t) return []
      const targets = offsets.map(lag => t - lag)
      const aligned = targets.map(t => frameAt(s.frames, t))
      if (!aligned.every((f, i) => f && f.segment === first.segment && targets[i] - f.t <= 150)) return []
      const available = aligned.filter(f => f !== undefined)
      return [{ t, aligned: available, raw: pixels(s, o.point), corrected: pixels(s, transformPoint(o.point, m)) }]
    })
    const intervals: { a: number; b: number }[] = []
    let a = 0
    for (let b = 1; b < samples.length; b++) {
      if (samples[b].t - samples[b - 1].t > 150) a = b
      while (a + 1 < b && samples[a + 1].t <= samples[b].t - 210) a++
      const dt = samples[b].t - samples[a].t
      if (dt >= 165 && dt <= 300) intervals.push({ a, b })
    }
    const zero = offsets.indexOf(0)
    // Assign motion intervals to legs once, before trying offsets. All probes move right on the outward leg.
    const byLeg = Map.groupBy(intervals, ({ a, b }) => {
      const dx = (samples[b].aligned[zero].x - samples[a].aligned[zero].x) * s.width
      return dx > 1 ? 'out' : dx < -1 ? 'back' : 'turn'
    })
    const out = byLeg.get('out') ?? [], back = byLeg.get('back') ?? []
    const sweep = offsets.map((lagMs, i) => {
      const summarize = (key: 'raw' | 'corrected') => {
        let cross = 0, gazePower = 0, stimulusPower = 0
        const cosines: number[] = [], along: number[] = [], across: number[] = [], speeds: number[] = []
        const errors = samples.map(p => {
          const f = p.aligned[i], residual = difference(p[key], pixels(s, f))
          const v = f.submittedVelocity ?? { x: f.vx, y: f.vy }
          const velocity = pixels(s, { x: v.x * 1000, y: v.y * 1000 })
          const speed = length(velocity)
          if (speed >= 10) {
            speeds.push(speed)
            along.push(dot(residual, velocity) / speed)
            across.push((velocity.x * residual.y - velocity.y * residual.x) / speed)
          }
          return length(residual)
        })
        for (const { a, b } of intervals) {
          const gaze = difference(samples[b][key], samples[a][key])
          const stimulus = pixels(s, difference(samples[b].aligned[i], samples[a].aligned[i]))
          const gg = dot(gaze, gaze), ss = dot(stimulus, stimulus), gs = dot(gaze, stimulus)
          cross += gs; gazePower += gg; stimulusPower += ss
          if (gg > 1e-8 && ss > 1e-8) cosines.push(gs / Math.sqrt(gg * ss))
        }
        const speedSplit = medianOrNull(speeds)
        return { medianErrorPx: medianOrNull(errors),
          motionCorrelation: cosines.length >= 5 ? cross / Math.sqrt(gazePower * stimulusPower) : null,
          medianDirectionCosine: cosines.length >= 5 ? median(cosines) : null,
          medianAlongPx: medianOrNull(along), medianAcrossPx: medianOrNull(across), medianSpeedPxPerSecond: speedSplit,
          medianAlongBelowSplitPx: medianOrNull(along.filter((_, j) => speeds[j] < speedSplit!)),
          medianAlongAtOrAboveSplitPx: medianOrNull(along.filter((_, j) => speeds[j] >= speedSplit!))
        }
      }
      const legLoss = (leg: typeof intervals) => median(leg.map(({ a, b }) => {
        const measured = difference(samples[b].corrected, samples[a].corrected)
        const target = pixels(s, difference(samples[b].aligned[i], samples[a].aligned[i]))
        return length(difference(measured, target))
      }))
      const displacementErrorPx = first.trajectory === reversalTrajectory && out.length >= 3 && back.length >= 3
        ? (legLoss(out) + legLoss(back)) / 2 : null
      return { lagMs, raw: summarize('raw'), calibrated: summarize('corrected'), displacementErrorPx }
    })
    const best = sweep.filter(row => row.calibrated.medianErrorPx !== null)
      .sort((a, b) => a.calibrated.medianErrorPx! - b.calibrated.medianErrorPx!)[0]
    return { segment: first.segment, trajectory: first.trajectory, pass: first.pass, heldOut: heldFrame(first),
      samples: samples.length, motionIntervals: intervals.length, lowestMedianErrorLagMs: best?.lagMs ?? null, sweep }
  })
}

/** Select on the first excursion at each speed, then score that exact offset on the second. */
export function reversalDiagnostics(passes: ReturnType<typeof pursuitDiagnostics>) {
  const probes = passes.filter(p => p.trajectory === reversalTrajectory && p.heldOut)
  if (!probes.length) return []
  function optimum(pass: typeof probes[number] | undefined) {
    const sweep = pass?.sweep.filter(r => r.displacementErrorPx !== null) ?? []
    if (!sweep.length) return { lagMs: null, nearMinSpanMs: null }
    const best = sweep.reduce((a, b) => a.displacementErrorPx! <= b.displacementErrorPx! ? a : b)
    const near = sweep.filter(r => r.displacementErrorPx! <= best.displacementErrorPx! * 1.03 + 1e-8)
    // A flat curve or a search-boundary minimum gives no resolved offset.
    const resolved = (best.calibrated.motionCorrelation ?? 0) > .30 &&
      near[0].lagMs > offsets[0] && near.at(-1)!.lagMs < offsets.at(-1)!
    return { lagMs: resolved ? best.lagMs : null, nearMinSpanMs: near.at(-1)!.lagMs - near[0].lagMs }
  }
  return ['slow', 'fast'].map(speed => {
    const first = probes.find(p => p.pass === speed + '-1'), second = probes.find(p => p.pass === speed + '-2')
    const estimate = optimum(first), repeat = optimum(second)
    const locked = second?.sweep.find(r => r.lagMs === estimate.lagMs), zero = second?.sweep.find(r => r.lagMs === 0)
    return { speed, estimate, repeat,
      repeatDifferenceMs: estimate.lagMs === null || repeat.lagMs === null ? null : repeat.lagMs - estimate.lagMs,
      repeatZeroErrorPx: zero?.displacementErrorPx ?? null, repeatLockedErrorPx: locked?.displacementErrorPx ?? null,
      repeatPositionAtZero: zero?.calibrated ?? null, repeatPositionAtLockedLag: locked?.calibrated ?? null }
  })
}

export function recordingDiagnostics(s: CalibrationSession) {
  const observations = s.observations
  const deltas = (get: (o: typeof observations[number]) => number | undefined) =>
    medianOrNull(observations.flatMap(o => { const value = get(o); return value === undefined ? [] : [value] }))
  return {
    observations: observations.length, usable: observations.filter(usable).length,
    blinks: observations.filter(o => o.eye === 'blink').length, lost: observations.filter(o => o.eye === 'lost').length,
    withHeadVector: observations.filter(o => o.head.length >= 3).length,
    medianSampleToResultMs: deltas(o => o.received - captureTime(o)),
    medianResultToDrainMs: deltas(o => o.deliveredAt === undefined ? undefined : o.deliveredAt - o.received),
    medianInferenceWallMs: deltas(o => o.inferenceStartedAt === undefined || o.inferenceFinishedAt === undefined
      ? undefined : o.inferenceFinishedAt - o.inferenceStartedAt),
  }
}
