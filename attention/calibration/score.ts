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
  [.5, .5], [.16, .23], [.83, .76], [.81, .19], [.19, .79], [.51, .18], [.48, .82],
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
