import { evaluateEpisodes } from './evaluate.ts'
import { fitCalibration, identity, transformPoint, type AffineFitTrace, type Landmark, type Transform } from '../adapters/calibration.ts'
import { clamp, type Point } from '../engine.ts'
import { align, error, heldFrame, median, motionScore, type AlignmentTrace, type Pair } from './alignment.ts'
import { characterize, transitions } from './statistics.ts'
import { cellIndex, validNoise, type CalibrationProfile } from './profile.ts'
import { captureTime, type CalibrationSession } from './session.ts'
import { pursuitDiagnostics, recordingDiagnostics, reversalDiagnostics, spatialDiagnostics } from './diagnostics.ts'
import { stationaryWindows, type SettlingTrace } from './settling.ts'
import type { ReplayTrace } from './replay.ts'

function stationaryLandmarks(rows: Pair[]) {
  const visits = Map.groupBy(rows.filter(p => !p.test && p.frame.context === 'rest'), p => p.frame.segment)
  return [...visits.values()].map(group => ({
    segment: group[0].frame.segment, target: { x: group[0].target.x, y: group[0].target.y },
    measured: { x: median(group.map(p => p.measured.x)), y: median(group.map(p => p.measured.y)) }
  }))
}
function reweight(rows: Pair[], m: Transform, aspect: number, trace?: { scale?: number }) {
  const scale = clamp(2.5 * median(rows.filter(p => !p.test).map(p => error(p, m, aspect))), .018, .13)
  if (trace) trace.scale = scale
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

interface Association {
  targetFrame: number | null
  currentFrame: number | null
  earliestFrame: number | null
  assignment: 'training' | 'validation' | null
  weight: number | null
  exclusion: string | null
}
interface LagTrace {
  lagMs: number
  motionScore: number
  movingTrainingCount?: number
  transformedMotionScore?: number
  movingMedianError?: number
  loss?: number
  /** Indexed by recording observation. */
  associations: Association[]
}
interface TransformCandidate {
  kind: 'stationary' | 'initial' | 'robust'
  transform: Transform | null
  weightedSquaredResidual: number | null
  solver: AffineFitTrace | { outcome: 'fewer-than-three-training-visits' }
  inputTransform?: Transform
  scale?: number
  weights?: { observation: number; weight: number }[]
}
type Variant = 'baseline' | 'prior' | 'calibratedGeneric' | 'calibrated'
export interface FitTrace {
  settling: SettlingTrace
  lag: { candidates: LagTrace[]; initialLagMs?: number; selectedLagMs?: number; spatialSeed?: Transform }
  spatial: {
    candidates: TransformCandidate[]
    stationaryLandmarks?: ReturnType<typeof stationaryLandmarks>
    corrected: { observation: number; raw: Point | null; prior: Point | null; stationary: Point | null; fitted: Point | null }[]
  }
  episodes: Partial<Record<Variant, ReplayTrace>>
}

export const emptyFitTrace = (): FitTrace => ({
  settling: { observations: [], visits: {} }, lag: { candidates: [] },
  spatial: { candidates: [], corrected: [] }, episodes: {},
})

function spatialCandidate(trace: FitTrace, kind: TransformCandidate['kind'], transform: Transform | null,
  samples: Landmark[], solver: TransformCandidate['solver'], extra?: Partial<TransformCandidate>) {
  trace.spatial.candidates.push({ ...extra, kind, transform, solver, weightedSquaredResidual: transform ? samples.reduce((sum, row) => {
    const p = transformPoint(row.measured, transform)
    return sum + (row.weight ?? 1) * ((p.x - row.target.x) ** 2 + (p.y - row.target.y) ** 2)
  }, 0) : null })
}

export function fitSession(session: CalibrationSession, { coherentSettling = session.version === 2 &&
  session.condition.coherentSettling === true, trace }: { coherentSettling?: boolean; trace?: FitTrace } = {}): CalibrationProfile {
  const aspect = session.width / session.height
  const windows = stationaryWindows(session, trace?.settling)
  const observationIndex = trace && new Map(session.observations.map((o, i) => [o, i]))
  const frameIndex = trace && new Map(session.frames.map((f, i) => [f, i]))
  const bySegment = new Map(windows.map(w => [w.segment, w]))
  function admitted(p: Pair) {
    if (!coherentSettling || p.test || p.frame.context !== 'rest') return true
    const w = bySegment.get(p.frame.segment)!
    const t = captureTime(p.observation)
    return w.from !== null && w.last !== null && t >= w.from && t <= w.last
  }
  const sweep = Array.from({ length: 21 }, (_, i) => {
    const lag = i * 20
    const associations: Association[] = []
    const capture: AlignmentTrace | undefined = trace && ((o, exclusion, target, current, earliest, weight) => {
      const index = (f: typeof target) => f ? frameIndex!.get(f)! : null
      associations[observationIndex!.get(o)!] = { targetFrame: index(target), currentFrame: index(current),
        earliestFrame: index(earliest), assignment: target ? heldFrame(target) ? 'validation' : 'training' : null,
        weight: weight ?? null, exclusion }
    })
    const rows = align(session, lag, capture).filter(p => {
      const keep = admitted(p)
      if (!keep && trace) associations[observationIndex!.get(p.observation)!].exclusion =
        bySegment.get(p.frame.segment)!.from === null ? 'no-coherent-run' : 'outside-coherent-window'
      return keep
    })
    const score = motionScore(rows)
    const evidence: LagTrace | undefined = trace && { lagMs: lag, motionScore: score, associations }
    if (evidence) trace!.lag.candidates.push(evidence)
    return { lag, rows, score, evidence }
  })
  let best = sweep.reduce((a, b) => b.score > a.score ? b : a)
  const landmarks = stationaryLandmarks(best.rows)
  const baselineTrace = trace && {}
  const baseline = landmarks.length < 3 ? null : fitCalibration(landmarks, baselineTrace)
  const initialTraining = baseline ? [] : best.rows.filter(p => !p.test)
  const initialTrace = trace && {}
  const initial = baseline ? null : fitCalibration(initialTraining, initialTrace)
  let m = baseline ?? initial ?? identity
  if (trace) {
    trace.lag.initialLagMs = best.lag
    trace.lag.spatialSeed = m
    trace.spatial.stationaryLandmarks = landmarks
    spatialCandidate(trace, 'stationary', baseline, landmarks, landmarks.length < 3
      ? { outcome: 'fewer-than-three-training-visits' } : baselineTrace!)
    if (!baseline) spatialCandidate(trace, 'initial', initial, initialTraining, initialTrace!)
  }
  // A common spatial map must explain both directions at the same lag.
  let bestLoss = Infinity
  for (const candidate of sweep) {
    const moving = candidate.rows.filter(p => !p.test && p.frame.context === 'pursuit')
    if (candidate.evidence) candidate.evidence.movingTrainingCount = moving.length
    if (moving.length < 24) continue
    const movingMedianError = median(moving.map(p => error(p, m, aspect)))
    const transformedMotionScore = motionScore(candidate.rows, m)
    const loss = movingMedianError + .018 * (1 - transformedMotionScore)
    if (candidate.evidence) Object.assign(candidate.evidence, { movingMedianError, transformedMotionScore, loss })
    if (loss < bestLoss) { best = candidate; bestLoss = loss }
  }
  if (trace) trace.lag.selectedLagMs = best.lag
  let rows = best.rows, fitted: Transform | null = null
  for (let i = 0; i < 3; i++) {
    const weightTrace: { scale?: number } | undefined = trace && {}
    rows = reweight(best.rows, m, aspect, weightTrace)
    const train = rows.filter(p => !p.test)
    const solverTrace = trace && {}
    fitted = fitCalibration(train, solverTrace)
    if (trace) spatialCandidate(trace, 'robust', fitted, train, solverTrace!, { ...weightTrace, inputTransform: m,
      weights: rows.map(p => ({ observation: observationIndex!.get(p.observation)!, weight: p.weight })) })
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
  const pursuit = session.version === 2 ? pursuitDiagnostics(session, m) : null
  if (trace) trace.spatial.corrected = session.observations.map(({ point }, observation) => ({
    observation, raw: point, prior: point && transformPoint(point, session.prior),
    stationary: point && baseline && transformPoint(point, baseline), fitted: point && transformPoint(point, m),
  }))
  function episodes(variant: Variant, map: Transform, noise: Parameters<typeof evaluateEpisodes>[2]) {
    const replay = trace && (trace.episodes[variant] = { observations: [], decisions: [], ticks: [] })
    return evaluateEpisodes(session, map, noise, undefined, replay)
  }
  return {
    version: 1, started: session.started, width: session.width, height: session.height, issues, accepted: issues.length === 0, transform: m,
    episodeValidation: {
      baseline: baseline ? episodes('baseline', baseline, null) : null,
      prior: episodes('prior', session.prior, session.version === 2 ? session.replay.priorNoise : null),
      calibratedGeneric: episodes('calibratedGeneric', m, null),
      calibrated: episodes('calibrated', m, stats)
    },
    stationaryTransform: baseline,
    diagnostics: { recording: recordingDiagnostics(session), spatial, settling: { applied: coherentSettling, visits: windows },
      pursuit, reversals: reversalDiagnostics(pursuit ?? []) },
    lagMs: best.lag, motionCorrelation: correlation, coverage, validation, ...stats, repeatabilityPx, transitions: session.version === 1 ? transitions(session, m) : null
  }
}
