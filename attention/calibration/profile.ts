import type { pursuitDiagnostics, recordingDiagnostics, reversalDiagnostics, spatialDiagnostics } from './diagnostics.ts'
import type { stationaryWindows } from './settling.ts'
import type { evaluateEpisodes } from './evaluate.ts'
import type { Transform } from '../adapters/calibration.ts'
import type { Covariance2D } from '../episodes.ts'
export interface NoiseModel {
  global: Covariance2D
  cells: Covariance2D[]
  support?: number[]
  independentMs: number
}
export interface CalibrationProfile extends NoiseModel {
  version: 1
  started: string
  width: number
  height: number
  transform: Transform
  accepted: boolean
  issues: string[]
  lagMs: number
  motionCorrelation: number
  temporalCorrelation: number
  validation: { count: number; medianPx: number | null; p90Px: number | null; baselineMedianPx: number | null;
    rawMedianPx: number | null; priorMedianPx: number | null;
    medianOfSegmentMediansPx?: number | null;
    visitsAndSegments: { segment: number; context: string; count: number; medianPx?: number }[] }
  episodeValidation: { baseline: ReturnType<typeof evaluateEpisodes> | null; prior: ReturnType<typeof evaluateEpisodes>;
    calibratedGeneric: ReturnType<typeof evaluateEpisodes>; calibrated: ReturnType<typeof evaluateEpisodes> }
  stationaryTransform: Transform | null
  diagnostics: { recording: ReturnType<typeof recordingDiagnostics>; spatial: ReturnType<typeof spatialDiagnostics>;
    settling?: { applied: boolean; visits: ReturnType<typeof stationaryWindows> }; reversals?: ReturnType<typeof reversalDiagnostics>;
    pursuit: ReturnType<typeof pursuitDiagnostics> | null }
  coverage: number
  settledSamples: number
  repeatabilityPx: number | null
  transitions: { segment: number; departureMs: number | null; reacquisitionMs: number | null; settledMs: number | null }[] | null
}
export const cellIndex = (x: number, y: number) => Math.min(2, Math.max(0, Math.floor(x * 3))) + 3 * Math.min(2, Math.max(0, Math.floor(y * 3)))
export function validNoise(n: NoiseModel | undefined): n is NoiseModel {
  const cov = (c: Covariance2D) => c && [c.xx, c.xy, c.yy].every(Number.isFinite) && c.xx > 0 && c.yy > 0 &&
    c.xx <= 1 && c.yy <= 1 && c.xx * c.yy > c.xy * c.xy
  return !!n && (n.support === undefined || Array.isArray(n.support) && n.support.length === 9 && n.support.every(v => Number.isFinite(v) && v >= 0)) && cov(n.global) && Array.isArray(n.cells) && n.cells.length === 9 && n.cells.every(cov) &&
    Number.isFinite(n.independentMs) && n.independentMs >= 16 && n.independentMs <= 200
}
