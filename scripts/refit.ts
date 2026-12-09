import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { isSession, shortenFinalHold, type CalibrationSession } from '../attention/calibration/session.ts'
import { fitSession } from '../attention/calibration/fit.ts'
import { replayCalibration } from '../attention/calibration/replay.ts'
import { identity } from '../attention/adapters/calibration.ts'
import { confirmationRates, type ConfirmationRate } from '../attention/episodes.ts'
import { evaluateEpisodes } from '../attention/calibration/evaluate.ts'

const { positionals: [path, ...extra], values } = parseArgs({ allowPositionals: true, options: {
  replay: { type: 'string' }, 'confirmation-rate': { type: 'string' }, 'compare-evidence': { type: 'boolean' },
  'compare-final-hold': { type: 'boolean' },
} })
const variant = values.replay
const rate = values['confirmation-rate'] as ConfirmationRate | undefined
const analysisCount = Number(!!variant) + Number(!!values['compare-evidence']) + Number(!!values['compare-final-hold'])
if (!path || extra.length || analysisCount > 1 || rate !== undefined && (!variant || !confirmationRates.includes(rate)) ||
    variant && !['raw', 'prior', 'stationary', 'calibrated-generic', 'calibrated'].includes(variant)) {
  throw new Error('Pass a Fieldwork recording and one optional analysis: --replay raw|prior|stationary|calibrated-generic|calibrated [--confirmation-rate learned|bounded|generic], --compare-evidence, or --compare-final-hold.')
}
const session: unknown = JSON.parse(await readFile(path, 'utf8'))
if (!isSession(session)) throw new Error('Invalid Fieldwork calibration recording.')
const profile = fitSession(session)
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
