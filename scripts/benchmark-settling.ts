import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { settledFrom } from '../attention/calibration/settling.ts'
import { median } from '../attention/calibration/alignment.ts'

type Row = [number, number | null, number | null, number | null, number | null]
interface Trial { session: string; width: number; height: number; rows: Row[] }

const csvReader = fileURLToPath(new URL('./labvanced-grid.py', import.meta.url))
const data = execFileSync('python3', [csvReader, process.argv[2] ?? 'research/labvanced-data'],
  { encoding: 'utf8', maxBuffer: 32 * 1024 ** 2 })
const trials = data.trim().split('\n').map(line => {
  const { session, width, height, rows }: Trial = JSON.parse(line)
  const eligible = rows.filter(([t]) => t >= 300)
  const samples = eligible.map(([t, x, y, q]) => ({ t,
    point: x !== null && y !== null && q !== null && q >= .35 ? { x: x / width, y: y / height } : null }))
  return { session, from: settledFrom(samples, width / height),
    usable: eligible.filter((_, i) => samples[i].point !== null) }
})
const detected = trials.filter(t => t.from !== null)
if (!detected.length) throw new Error('No coherent runs in paired exports.')
const fixedMs = median(detected.map(t => t.from!))
const starts = (trial: typeof detected[number]) => [300, fixedMs, trial.from!]
const scored = detected.flatMap(trial => {
  const observations = starts(trial).map(t => {
    const first = trial.usable.find(row => row[0] >= t)
    return first && first[0] - t <= 100 ? first[4] : null
  })
  return observations.every(d => d !== null) ? [observations as number[]] : []
})
const onTarget = (i: number) => scored.filter(distances => distances[i] <= 60).length
console.log(JSON.stringify({ sessions: new Set(trials.map(t => t.session)).size,
  visibleGridTrials: trials.length, coherentRuns: detected.length, matchedReferenceTrials: scored.length,
  referenceRadiusPx: 60, fixed300: { onTarget: onTarget(0) },
  matchedWait: { ms: fixedMs, onTarget: onTarget(1) }, coherent: { onTarget: onTarget(2) } }, null, 2))
