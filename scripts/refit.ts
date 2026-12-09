import { readFile } from 'node:fs/promises'
import { isSession } from '../attention/calibration/session.ts'
import { fitSession } from '../attention/calibration/fit.ts'
import { replayCalibration } from '../attention/calibration/replay.ts'
import { identity } from '../attention/adapters/calibration.ts'

const [path, replayFlag, variant] = process.argv.slice(2)
if (!path || replayFlag && (replayFlag !== '--replay' || !['raw', 'prior', 'stationary', 'calibrated-generic', 'calibrated'].includes(variant))) {
  throw new Error('Pass a Fieldwork recording and optionally --replay raw|prior|stationary|calibrated-generic|calibrated.')
}
const session: unknown = JSON.parse(await readFile(path, 'utf8'))
if (!isSession(session)) throw new Error('Invalid Fieldwork calibration recording.')
const profile = fitSession(session)
if (replayFlag) {
  const priorNoise = session.version === 2 ? session.replay.priorNoise : null
  const map = variant === 'raw' ? identity : variant === 'prior' ? session.prior
    : variant === 'stationary' ? profile.stationaryTransform : profile.transform
  if (!map) throw new Error('Stationary affine baseline unavailable for this recording.')
  const noise = variant === 'prior' ? priorNoise : variant === 'calibrated' ? profile : null
  for (const frame of replayCalibration(session, map, noise)) {
    if (!process.stdout.write(JSON.stringify(frame) + '\n')) {
      await new Promise<void>(resolve => process.stdout.once('drain', resolve))
    }
  }
} else {
  console.log(JSON.stringify(profile, null, 2))
}
