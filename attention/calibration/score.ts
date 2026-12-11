import type { Point } from '../engine.ts'

export type Context = 'rest' | 'pursuit' | 'relocation'
export interface Stimulus extends Point {
  segment: number
  context: Context
  age: number
  opacity: number
  scale: number
  core: number
  vx: number
  vy: number
}
const sites = [
  [.5, .5], [.16, .23], [.83, .76], [.81, .19], [.19, .79], [.51, .18], [.48, .82], [.40, .37],
] as const
// Control points are offsets from each chord's midpoint. Reversed chords share a bow.
const itinerary = [
  [1, 3100, .10, -.08], [2, 0, 0, 0], [3, 2450, -.09, .02], [4, 3400, .08, .09],
  [1, 0, 0, 0], [0, 2800, .10, -.08], [5, 1900, .09, .01], [3, 0, 0, 0],
  [4, 2650, .08, .09], [3, 3000, .08, .09], [6, 0, 0, 0], [0, 2150, -.09, 0],
]
interface Phrase { from: number; to: number; start: number; end: number; context: Context; bx: number; by: number }
const phrases: Phrase[] = []
let end = 0, site = 0
function add(to: number, duration: number, context: Context, bx = 0, by = 0) {
  phrases.push({ from: site, to, start: end, end: end + duration, context, bx, by })
  end += duration
  site = to
}
add(0, 1400, 'rest')
for (const [i, [to, duration, bx, by]] of itinerary.entries()) {
  add(to, duration || 680, duration ? 'pursuit' : 'relocation', bx, by)
  add(to, 950 + (i * 193) % 530, 'rest')
}
export const durationMs = end
const smooth = (x: number) => x * x * (3 - 2 * x)
export function stimulusAt(time: number): Stimulus {
  const t = Math.min(end, Math.max(0, time))
  const segment = phrases.findIndex(p => p.end >= t)
  const p = phrases[segment], age = t - p.start, length = p.end - p.start, u = age / length
  const [ax, ay] = sites[p.from], [bx, by] = sites[p.to]
  const s = smooth(u), ds = 6 * u * (1 - u) / length
  const moving = p.context === 'pursuit', jump = p.context === 'relocation'
  const fraction = moving ? s : jump && u < .5 ? 0 : 1
  const bow = moving ? 4 * s * (1 - s) : 0
  const envelope = jump ? smooth(Math.min(1, Math.max(0, u < .5 ? 1 - u / .38 : (u - .58) / .42))) : 1
  const fade = smooth(Math.min(1, t / 420, (end - t) / 750))
  return {
    segment, context: p.context, age, x: ax + (bx - ax) * fraction + p.bx * bow,
    y: ay + (by - ay) * fraction + p.by * bow, vx: moving ? ds * (bx - ax + 4 * p.bx * (1 - 2 * s)) : 0,
    vy: moving ? ds * (by - ay + 4 * p.by * (1 - 2 * s)) : 0, opacity: envelope * fade, scale: .04 + .96 * envelope,
    core: 2.6 + (p.context === 'rest' ? .38 * Math.sin(age / 260) * Math.min(1, age / 180, (length - age) / 180) : 0)
  }
}

// V1 above remains available for legacy fixtures. V2 recordings retain the actual submitted frames.
export interface CalibrationCondition {
  timeScale: number
  lookaheadMs: number
  strength: number
  elongation: number
  asymmetry: number
  shortFinalHold?: boolean
  reversalProbes?: boolean
  coherentSettling?: boolean
}

export const shortFinalHoldMs = 3500

export const conditions = {
  directional: { timeScale: 1, lookaheadMs: 340, strength: .65, elongation: .32, asymmetry: .25 },
  isotropic: { timeScale: 1, lookaheadMs: 340, strength: 0, elongation: .32, asymmetry: .25 },
  slower: { timeScale: 1.35, lookaheadMs: 340, strength: .65, elongation: .32, asymmetry: .25 },
} satisfies Record<string, CalibrationCondition>

export function validCondition(c: CalibrationCondition | undefined) {
  return !!c && [c.timeScale, c.lookaheadMs, c.strength, c.elongation, c.asymmetry].every(Number.isFinite) &&
    c.timeScale >= 1 && c.timeScale <= 2 && c.lookaheadMs >= 0 && c.lookaheadMs <= 600 &&
    [c.strength, c.elongation, c.asymmetry].every(v => v >= 0 && v <= 1) &&
    [c.shortFinalHold, c.reversalProbes, c.coherentSettling].every(v => v === undefined || typeof v === 'boolean')
}

interface Segment extends Phrase {
  id: number
  heldOut: boolean
  trajectory: string | null
  pass: string | null
  extended: boolean
}
const continuous: Segment[] = []
function append(to: number, length: number, context: 'rest' | 'pursuit', options: Partial<Pick<Segment,
  'bx' | 'by' | 'heldOut' | 'trajectory' | 'pass' | 'extended'>> = {}) {
  const previous = continuous.at(-1)
  const start = previous?.end ?? 0
  continuous.push({
    id: continuous.length, from: previous?.to ?? to, to, context, start, end: start + length,
    bx: 0, by: 0, heldOut: false, trajectory: null, pass: null, extended: false, ...options
  })
}
const hold = (to: number, heldOut = false, length = 2500) => append(to, length, 'rest', { heldOut, extended: length === 9000 })
const move = (to: number, length: number, bx: number, by: number, heldOut = false) =>
  append(to, length, 'pursuit', { bx, by, heldOut })
const repeat = (length: number, pass: string) =>
  append(2, length, 'pursuit', { bx: .06, by: -.16, heldOut: true, trajectory: 'diagonal-bow', pass })

hold(0)
move(1, 2350, .045, -.04)
hold(1)
repeat(4200, 'slow')
hold(2, true)
move(0, 2600, .05, -.035)
hold(0, true)
move(3, 2250, -.015, -.055)
hold(3)
move(4, 3900, .035, .095)
hold(4)
move(1, 2850, -.06, .012, true)
hold(1, true)
repeat(2100, 'fast')
hold(2)
move(5, 3150, .065, -.01)
hold(5)
move(6, 3350, .11, .005)
hold(6)
move(0, 2450, -.075, -.015)
hold(0, true, 9000)

export const continuousDurationMs = continuous.at(-1)!.end
export const reversalTrajectory = 'out-and-back'

// Insert closed excursions at the start of each diagonal. Both return to its exact origin.
const withReversals: Segment[] = []
function appendTimed(segment: Segment, length: number) {
  const start = withReversals.at(-1)?.end ?? 0
  withReversals.push({ ...segment, id: withReversals.length, start, end: start + length })
}
for (const segment of continuous) {
  if (segment.trajectory === 'diagonal-bow') {
    const first = segment.pass === 'slow'
    const speeds = first ? ['slow', 'fast'] : ['fast', 'slow']
    for (const speed of speeds) {
      appendTimed({ ...segment, to: 7, bx: .012, by: -.025, trajectory: reversalTrajectory,
        pass: speed + (first ? '-1' : '-2') }, speed === 'slow' ? 3200 : 2000)
    }
  }
  appendTimed(segment, segment.end - segment.start)
}

function scoreEnd(segments: Segment[], condition: CalibrationCondition) {
  const final = segments.at(-1)!
  return condition.shortFinalHold ? final.start + shortFinalHoldMs : final.end
}

export function continuousScoreDuration(condition: CalibrationCondition) {
  return scoreEnd(condition.reversalProbes ? withReversals : continuous, condition) * condition.timeScale
}

export function continuousScorePlan(condition: CalibrationCondition) {
  const segments = condition.reversalProbes ? withReversals : continuous
  const end = scoreEnd(segments, condition)
  return { sites, haloStops, timeScale: condition.timeScale, durationMs: end * condition.timeScale,
    segments: segments.map(segment => ({ ...segment, end: Math.min(segment.end, end) })) }
}

export interface DirectionalField {
  dx: number
  dy: number
  angle: number
  forward: number
  backward: number
}
export interface ContinuousStimulus extends Stimulus {
  ax: number
  ay: number
  heldOut: boolean
  site: number | null
  trajectory: string | null
  pass: string | null
  extended: boolean
  field: DirectionalField
}

function geometry(time: number, condition: CalibrationCondition) {
  const { timeScale } = condition
  const segments = condition.reversalProbes ? withReversals : continuous
  const end = scoreEnd(segments, condition)
  const t = Math.min(end, Math.max(0, time / timeScale))
  const p = segments.find(p => t < p.end) ?? segments.at(-1)!
  const age = (t - p.start) * timeScale, length = (Math.min(p.end, end) - p.start) * timeScale
  const [x0, y0] = sites[p.from], [x1, y1] = sites[p.to]
  if (p.context === 'rest') return { p, age, length, x: x0, y: y0, vx: 0, vy: 0, ax: 0, ay: 0 }
  const roundTrip = p.trajectory === reversalTrajectory
  const leg = roundTrip ? length / 2 : length
  const returning = roundTrip && age > leg
  const u = (returning ? length - age : age) / leg
  // Quintic easing has zero velocity and acceleration at both endpoints.
  const s = u ** 3 * (10 + u * (-15 + 6 * u)), ds = (returning ? -30 : 30) * (u * (1 - u)) ** 2 / leg
  const dds = 60 * u * (1 - u) * (1 - 2 * u) / leg ** 2
  const bow = 4 * s * (1 - s), dx = x1 - x0 + 4 * p.bx * (1 - 2 * s), dy = y1 - y0 + 4 * p.by * (1 - 2 * s)
  return {
    p, age, length, x: x0 + (x1 - x0) * s + p.bx * bow, y: y0 + (y1 - y0) * s + p.by * bow,
    vx: dx * ds, vy: dy * ds, ax: dx * dds - 8 * p.bx * ds ** 2, ay: dy * dds - 8 * p.by * ds ** 2
  }
}

export function continuousStimulusAt(time: number, condition: CalibrationCondition, aspect: number): ContinuousStimulus {
  const { p, age, length, x, y, vx, vy, ax, ay } = geometry(time, condition)
  const future = geometry(time + condition.lookaheadMs, condition)
  const dx = (future.x - x) * aspect, dy = future.y - y
  const displacement = Math.hypot(dx, dy)
  // At a direction reversal through zero displacement the shape becomes isotropic, so angle is immaterial.
  const bias = condition.strength * -Math.expm1(-displacement / .065)
  const along = 1 + bias * condition.elongation
  return {
    x, y, vx, vy, ax, ay, segment: p.id, context: p.context, age, opacity: 1, scale: 1,
    core: 2.6 + (p.context === 'rest' ? .28 * Math.sin(age / 360) * smooth(Math.min(1, age / 240, (length - age) / 240)) : 0),
    heldOut: p.heldOut, site: p.context === 'rest' ? p.to : null, trajectory: p.trajectory, pass: p.pass,
    extended: p.extended,
    field: { dx, dy, angle: displacement && bias ? Math.atan2(dy, dx) : 0,
      forward: along * (1 + bias * condition.asymmetry), backward: along }
  }
}

/** Stops shared by the rendered halo and deterministic luminance checks. */
export const haloStops = Array.from({ length: 17 }, (_, i) => {
  const r = i / 16, edge = Math.exp(-.5 * 3 ** 2)
  return .38 * (Math.exp(-.5 * (3 * r) ** 2) - edge) / (1 - edge)
})
