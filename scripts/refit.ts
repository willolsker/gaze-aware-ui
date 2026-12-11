import { readFile } from 'node:fs/promises'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { isSession, shortenFinalHold, type CalibrationSession } from '../attention/calibration/session.ts'
import { fitSession } from '../attention/calibration/fit.ts'
import { replayCalibration } from '../attention/calibration/replay.ts'
import { identity } from '../attention/adapters/calibration.ts'
import { confirmationRates, type ConfirmationRate } from '../attention/episodes.ts'
import { evaluateEpisodes } from '../attention/calibration/evaluate.ts'
import { align, error, median } from '../attention/calibration/alignment.ts'
import { decodeFullSession, isFullSession, replayFullSession } from '../attention/calibration/full-session.ts'

const { positionals: [path, ...extra], values } = parseArgs({ allowPositionals: true, options: {
  replay: { type: 'string' }, 'confirmation-rate': { type: 'string' }, 'compare-evidence': { type: 'boolean' },
  'compare-final-hold': { type: 'boolean' }, 'compare-settling': { type: 'boolean' },
  'verify-full-session': { type: 'boolean' },
} })
const variant = values.replay
const rate = values['confirmation-rate'] as ConfirmationRate | undefined
const analysisCount = [variant, values['compare-evidence'], values['compare-final-hold'], values['compare-settling'],
  values['verify-full-session']].filter(Boolean).length
if (!path || extra.length || analysisCount > 1 || rate !== undefined && (!variant || !confirmationRates.includes(rate)) ||
    variant && !['raw', 'prior', 'stationary', 'calibrated-generic', 'calibrated'].includes(variant)) {
  throw new Error('Pass a Fieldwork recording and one optional analysis: --replay raw|prior|stationary|calibrated-generic|calibrated [--confirmation-rate learned|bounded|generic], --compare-evidence, --compare-settling, --compare-final-hold, or --verify-full-session.')
}
const input = JSON.parse(await readFile(path, 'utf8'))
const full = input?.kind === 'fieldwork-full-calibration' ? decodeFullSession(input) : null
if (full !== null && !isFullSession(full)) throw new Error('Invalid Fieldwork full session.')
if (values['verify-full-session']) {
  if (!full) throw new Error('Verification needs an Export full session JSON file.')
  if (!full.profile || !full.fitTrace) throw new Error('The session ended before a fit and episode validation completed.')
  const expected = { profile: full.profile, fitTrace: full.fitTrace }
  const actual = replayFullSession(full)
  const exact = isDeepStrictEqual(actual, expected)
  if (!exact) {
    const mismatch = firstMismatch(actual, expected, '')
    if (mismatch) throw new Error('Offline replay differs at ' + mismatch)
  }
  console.log(JSON.stringify({ verified: true, exact, outcome: full.outcome, lagMs: actual.profile.lagMs,
    observations: full.recording.observations.length, episodeVariants: Object.keys(actual.fitTrace.episodes) }, null, 2))
  process.exit(0)
}
const session: unknown = full?.recording ?? input
if (!isSession(session)) throw new Error('Invalid Fieldwork calibration recording.')
const profile = fitSession(session, values['compare-settling'] ? { coherentSettling: false } : {})
if (variant) {
  const priorNoise = session.version === 2 ? session.replay.priorNoise : null
  const map = variant === 'raw' ? identity : variant === 'prior' ? session.prior
    : variant === 'stationary' ? profile.stationaryTransform : profile.transform
  if (!map) throw new Error('Stationary affine baseline unavailable for this recording.')
  const noise = variant === 'prior' ? priorNoise : variant === 'calibrated' ? profile : null
  for (const frame of replayCalibration(session, map, noise, rate)) {
    if (!process.stdout.write(JSON.stringify(frame) + '\n')) {
      await new Promise<void>(resolve => process.stdout.once('drain', resolve))
    }
  }
} else if (values['compare-evidence']) {
  const reports = confirmationRates.map(rate => ({ rate,
    ...summarizeEpisodes(evaluateEpisodes(session, profile.transform, profile, rate)),
  }))
  console.log(JSON.stringify({ independentMs: profile.independentMs, reports }, null, 2))
} else if (values['compare-settling']) {
  const coherent = fitSession(session, { coherentSettling: true })
  // Fixed capture/target pairs even when refitting changes the selected pursuit lag.
  const check = align(session, 0).filter(p => p.test && p.frame.context === 'rest')
  const summarize = (p: typeof profile) => {
    const px = check.map(row => error(row, p.transform, session.width / session.height) * session.height).sort((a, b) => a - b)
    return { accepted: p.accepted, issues: p.issues, lagMs: p.lagMs, settledSamples: p.settledSamples,
      fixedHoldMedianPx: px.length ? median(px) : null, fixedHoldP90Px: px[Math.floor(.9 * px.length)] ?? null,
      fullValidation: p.validation, missedVisits: p.episodeValidation.calibrated.missedVisits,
      offTargetConfirmations: p.episodeValidation.calibrated.offTargetConfirmations }
  }
  console.log(JSON.stringify({ heldOutRestCaptures: check.length, fixedGuard: summarize(profile),
    coherent: summarize(coherent), visits: coherent.diagnostics.settling!.visits }, null, 2))
} else if (values['compare-final-hold']) {
  const short = shortenFinalHold(session)
  const refit = fitSession(short)
  const summarize = (s: CalibrationSession, p: typeof profile) => ({
    durationMs: s.frames.at(-1)!.scoreTime, accepted: p.accepted, issues: p.issues, lagMs: p.lagMs,
    transform: p.transform, independentMs: p.independentMs, settledSamples: p.settledSamples,
    validation: p.validation, finalVisit: p.episodeValidation.calibrated.continuousVisits.at(-1),
    fixationWindows: p.diagnostics.spatial.fixation?.windows ?? [],
  })
  console.log(JSON.stringify({ recorded: summarize(session, profile), shortened: summarize(short, refit) }, null, 2))
} else {
  console.log(JSON.stringify(profile, null, 2))
}

function summarizeEpisodes(report: ReturnType<typeof evaluateEpisodes>) {
  const { heldOutVisits, missedVisits, trackerSupportedMissedVisits, extraOnTargetEpisodes, offTargetConfirmations,
    medianAcquisitionByStageMs, medianOnTargetShiftByStagePx, persistence, retiredFields, continuousVisits } = report
  return { heldOutVisits, missedVisits, trackerSupportedMissedVisits, extraOnTargetEpisodes, offTargetConfirmations,
    medianAcquisitionByStageMs, medianOnTargetShiftByStagePx, persistence,
    retiredFields: { visibleMs: retiredFields.visibleMs, awayFromNewEvidenceMs: retiredFields.awayFromNewEvidenceMs },
    continuousVisits,
  }
}

// Browser and Node math implementations can differ by a few ulps.
function firstMismatch(a: unknown, b: unknown, path: string): string | null {
  if (Object.is(a, b)) return null
  if (typeof a === 'number' && typeof b === 'number' && Number.isFinite(a) && Number.isFinite(b) &&
      Math.abs(a - b) <= 1e-10 + 1e-12 * Math.max(Math.abs(a), Math.abs(b))) return null
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' ||
      Array.isArray(a) !== Array.isArray(b)) return path
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return path
  for (const key of keys) {
    const child = path ? path + '.' + key : key
    if (!Object.hasOwn(b, key)) return child
    const mismatch = firstMismatch(a[key as keyof typeof a], b[key as keyof typeof b], child)
    if (mismatch !== null) return mismatch
  }
  return null
}
