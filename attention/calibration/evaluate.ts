import { AttentionFields } from '../attention-fields.ts'
import { distance, type Point } from '../engine.ts'
import { transformPoint, type Transform } from '../adapters/calibration.ts'
import { held, median, usable } from './alignment.ts'
import type { NoiseModel } from './profile.ts'
import type { CalibrationSession } from './session.ts'

/** Replay at recorded result delivery and render times. Score only held-out rests. */
export function evaluateEpisodes(s: CalibrationSession, map: Transform, noise: NoiseModel | null) {
  const lab = new AttentionFields()
  lab.aspect = s.width / s.height
  lab.inference.noise = noise
  let next = 0, lastConfirmed = 0, offTargetConfirmations = 0
  const jumps = new Map<number, { onset: number; arrival: number | null }>()
  let jumpStart

  const visits = new Map<number, { start: number; first: number | null; ids: Set<number>; prior?: { id: number; t: number; center: Point; ink: Point } }>()
  const shifts: number[] = [], inkShifts: number[] = [], delays: number[] = []
  for (const f of s.frames) {
    while (next < s.observations.length && s.observations[next].received <= f.t) {
      const o = s.observations[next++]
      lab.observe({ ...o, t: o.received - o.t > 350 ? o.received : o.t, point: usable(o) ? transformPoint(o.point, map) : null })
    }
    lab.advance(f.t, 350)
    if (f.context === 'relocation' && held(f.segment)) {
      if (jumpStart?.segment !== f.segment) jumpStart = f
      if (f.opacity > .05 && distance(f, jumpStart) > .03 && !jumps.has(f.segment)) {
        jumps.set(f.segment, { onset: f.t, arrival: null })
      }
    }
    const episode = lab.inference.active, field = lab.dynamics.fields.at(-1)
    const newConfirmation = lastConfirmed !== lab.inference.confirmed
    lastConfirmed = lab.inference.confirmed
    const target = { x: f.x * lab.aspect, y: f.y }
    const supported = episode && f.t - episode.lastSupportedAt <= 250 && distance(target, episode.centroid) <= .10
    const jump = jumps.get(f.context === 'relocation' ? f.segment : f.segment - 1)
    if (jump && supported && episode.confirmedAt! >= jump.onset) jump.arrival ??= f.t
    if (!held(f.segment) || f.context !== 'rest') continue
    if (newConfirmation && !supported) offTargetConfirmations++
    let v = visits.get(f.segment)
    if (!v) { v = { start: f.t, first: null, ids: new Set() }; visits.set(f.segment, v) }
    if (!supported || !field) continue
    v.first ??= f.t
    v.ids.add(episode.id)
    if (f.age < 300) continue
    if (v.prior && v.prior.id === episode.id) {
      if (f.t - v.prior.t < 120) continue
      shifts.push(distance(episode.centroid, v.prior.center) * s.height)
      inkShifts.push(distance(field.center, v.prior.ink) * s.height)
    }
    v.prior = { id: episode.id, t: f.t, center: { ...episode.centroid }, ink: { ...field.center } }
  }
  let missed = 0, extra = 0
  for (const v of visits.values()) {
    if (v.first === null) missed++
    else delays.push(v.first - v.start)
    extra += Math.max(0, v.ids.size - 1)
  }
  const relocationDelays = [...jumps.values()].flatMap(j => j.arrival === null ? [] : [j.arrival - j.onset])
  const missedJumps = jumps.size - relocationDelays.length
  return {
    heldOutVisits: visits.size, missedVisits: missed, extraOnTargetEpisodes: extra, offTargetConfirmations,
    medianRestAcquisitionMs: delays.length ? median(delays) : null, missedJumps,
    relocationDelaysMs: relocationDelays, medianCentroidShiftPx: shifts.length ? median(shifts) : null,
    medianRenderedShiftPx: inkShifts.length ? median(inkShifts) : null
  }
}
