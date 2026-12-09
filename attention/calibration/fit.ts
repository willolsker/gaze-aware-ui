import { evaluateEpisodes } from './evaluate.ts'
import { fitCalibration, identity, transformPoint, type Transform } from '../adapters/calibration.ts'
import { clamp } from '../engine.ts'
import { align, error, median, motionScore, type Pair } from './alignment.ts'
import { characterize, transitions } from './statistics.ts'
import { cellIndex, validNoise, type CalibrationProfile } from './profile.ts'
import { captureTime, type CalibrationSession } from './session.ts'
import { pursuitDiagnostics, recordingDiagnostics, spatialDiagnostics } from './diagnostics.ts'

function stationaryBaseline(rows: Pair[]) {
  const visits = Map.groupBy(rows.filter(p => !p.test && p.frame.context === 'rest'), p => p.frame.segment)
  return visits.size < 3 ? null : fitCalibration([...visits.values()].map(group => ({
    target: group[0].target, measured: { x: median(group.map(p => p.measured.x)), y: median(group.map(p => p.measured.y)) }
  })))
}
function reweight(rows: Pair[], m: Transform, aspect: number) {
  const scale = clamp(2.5 * median(rows.filter(p => !p.test).map(p => error(p, m, aspect))), .018, .13)
  let previous: Pair | undefined
  return rows.map(p => {
    let motion = 1
    if (previous && previous.frame.segment === p.frame.segment && captureTime(p.observation) - captureTime(previous.observation) < 160) {
      const a = transformPoint(previous.measured, m), b = transformPoint(p.measured, m)
      const dx = b.x - a.x - (p.target.x - previous.target.x), dy = b.y - a.y - (p.target.y - previous.target.y)
      motion = 1 / (1 + (Math.hypot(dx * aspect, dy) / scale) ** 2)
    }
    previous = p
    return { ...p, weight: p.weight * motion / (1 + (error(p, m, aspect) / scale) ** 2) ** 2 }
  })
}
export function fitSession(session: CalibrationSession): CalibrationProfile {
  const aspect = session.width / session.height
  const sweep = Array.from({ length: 21 }, (_, i) => {
    const lag = i * 20, rows = align(session, lag)
    return { lag, rows, score: motionScore(rows) }
  })
  let best = sweep.reduce((a, b) => b.score > a.score ? b : a)
  const baseline = stationaryBaseline(best.rows)
  let m = baseline ?? fitCalibration(best.rows.filter(p => !p.test)) ?? identity
  // A common spatial map must explain both directions at the same lag.
  let bestLoss = Infinity
  for (const candidate of sweep) {
    const moving = candidate.rows.filter(p => !p.test && p.frame.context === 'pursuit')
    if (moving.length < 24) continue
    const loss = median(moving.map(p => error(p, m, aspect))) + .018 * (1 - motionScore(candidate.rows, m))
    if (loss < bestLoss) { best = candidate; bestLoss = loss }
  }
  let rows = best.rows, fitted: Transform | null = null
  for (let i = 0; i < 3; i++) {
    rows = reweight(best.rows, m, aspect)
    fitted = fitCalibration(rows.filter(p => !p.test))
    if (!fitted) break
    m = fitted
  }
  const test = rows.filter(p => p.test), errors = test.map(p => error(p, m, aspect) * session.height).sort((a, b) => a - b)
  const coverage = new Set(rows.filter(p => !p.test && p.weight > .15).map(p => cellIndex(p.target.x, p.target.y))).size / 9
  const stats = characterize(rows, m, session)
  const correlation = motionScore(best.rows, m)
  const segments = [...Map.groupBy(test, p => p.frame.segment)].map(([segment, list]) => ({
    segment, context: list[0].frame.context, count: list.length,
    medianPx: median(list.map(p => error(p, m, aspect) * session.height)),
  }))
  const validation = {
    count: test.length, medianPx: test.length ? median(errors) : null,
    p90Px: test.length ? errors[Math.floor(test.length * .9)] : null,
    baselineMedianPx: baseline && test.length ? median(test.map(p => error(p, baseline, aspect) * session.height)) : null,
    rawMedianPx: test.length ? median(test.map(p => error(p, identity, aspect) * session.height)) : null,
    priorMedianPx: test.length ? median(test.map(p => error(p, session.prior, aspect) * session.height)) : null,
    medianOfSegmentMediansPx: segments.length ? median(segments.map(s => s.medianPx)) : null,
    visitsAndSegments: segments,
  }
  const issues: string[] = []
  if (!fitted || Math.abs(m[0] * m[4] - m[1] * m[3]) <= .015) issues.push('Degenerate spatial fit')
  if (!validNoise(stats) || stats.settledSamples < 36) issues.push('Insufficient settled observations')
  if (coverage < .55) issues.push('Limited spatial coverage')
  if (test.length < 24 || new Set(test.map(p => p.frame.segment)).size < 3) issues.push('Limited validation coverage')
  if (correlation <= .30) issues.push('Weak pursuit correspondence')
  if (validation.medianPx === null || validation.medianPx >= .085 * session.height ||
    validation.p90Px === null || validation.p90Px >= .19 * session.height) issues.push('High or unavailable held-out error')
  const spatial = spatialDiagnostics(session, rows, m)
  const repeatShifts = spatial.targets.flatMap(target => target.repeated.flatMap(repeat => {
    const shift = repeat.calibratedShiftPx
    return shift ? [Math.hypot(shift.x, shift.y)] : []
  }))
  const repeatabilityPx = session.version === 1 ? stats.repeatabilityPx : repeatShifts.length ? median(repeatShifts) : null
  return {
    version: 1, started: session.started, width: session.width, height: session.height, issues, accepted: issues.length === 0, transform: m,
    episodeValidation: {
      baseline: baseline ? evaluateEpisodes(session, baseline, null) : null,
      prior: evaluateEpisodes(session, session.prior, session.version === 2 ? session.replay.priorNoise : null),
      calibratedGeneric: evaluateEpisodes(session, m, null),
      calibrated: evaluateEpisodes(session, m, stats)
    },
    stationaryTransform: baseline,
    diagnostics: { recording: recordingDiagnostics(session), spatial,
      pursuit: session.version === 2 ? pursuitDiagnostics(session, m) : null },
    lagMs: best.lag, motionCorrelation: correlation, coverage, validation, ...stats, repeatabilityPx, transitions: session.version === 1 ? transitions(session, m) : null
  }
}
