import { distance, type Point } from '../engine.ts'
import type { ConfirmationRate } from '../episodes.ts'
import type { Transform } from '../adapters/calibration.ts'
import { heldFrame, median } from './alignment.ts'
import type { NoiseModel } from './profile.ts'
import type { CalibrationSession, Frame } from './session.ts'
import { replayCalibration, type ReplayTrace } from './replay.ts'

const radius = .10 // viewport heights, shared across replay stages
const freshness = 250
const visibleOpacity = .02
const names = ['corrected', 'filtered', 'inference', 'rendered'] as const
type Stage = typeof names[number]
type Signals = Record<Stage, Point | null>
const stages = <T,>(make: (stage: Stage) => T) => Object.fromEntries(names.map(k => [k, make(k)])) as Record<Stage, T>
const summary = (a: number[]) => a.length ? median(a) : null

interface Visit {
  frame: Frame
  start: number
  approaches: Frame[]
  previousRest: Frame | undefined
  startMove: number | null
  departed: Record<Stage, number | null>
  acquired: Record<Stage, number | null>
  atOld: Set<Stage>
  ids: Set<number>
  oldEpisodeId: number | null
  oldLastSupport: number | null
  oldDepartureDetected: number | null
  oldRetired: number | null
  firstOnTargetConfirmation: number | null
  previewAcquired: number | null
}
export function evaluateEpisodes(s: CalibrationSession, map: Transform, noise: NoiseModel | null,
  confirmationRate?: ConfirmationRate, trace?: ReplayTrace) {
  const aspect = s.width / s.height
  const first = [...Map.groupBy(s.frames, f => f.segment).values()].map(frames => frames[0])
  const visits = first.flatMap((frame, i): Visit[] => {
    if (frame.context !== 'rest' || !heldFrame(frame)) return []
    const previous = first.slice(0, i).findLastIndex(f => f.context === 'rest')
    const previousRest = first[previous]
    const approaches = first.slice(previous + 1, i), approach = approaches[0]
    return [{
      frame, start: frame.t - frame.age, approaches, previousRest,
      startMove: approach?.context === 'pursuit' ? approach.t - approach.age : null,
      departed: stages(() => null), acquired: stages(() => null), atOld: new Set(), ids: new Set(),
      oldEpisodeId: null, oldLastSupport: null, oldDepartureDetected: null, oldRetired: null,
      firstOnTargetConfirmation: null, previewAcquired: null,
    }]
  })
  const restById = new Map(visits.map(v => [v.frame.segment, v]))
  const approachById = new Map(visits.flatMap(v => v.approaches.map(f => [f.segment, v] as const)))
  const outgoingById = new Map(visits.filter(v => v.previousRest).map(v => [v.previousRest!.segment, v]))
  const shifts: number[] = [], inkShifts: number[] = []
  let prior: { id: number; segment: number; t: number; center: Point; ink: Point } | undefined
  const restMotion = stages(() => ({ shifts: [] as number[], last: undefined as { point: Point; t: number; segment: number } | undefined }))
  let offTargetConfirmations = 0, priorTick: number | null = null
  const jumps = new Map<number, { start: number; acquisition: number | null }>()
  let jumpOrigin: Frame | undefined
  const timeline: { id: number; phase: 'confirmed' | 'retired'; observationMs: number; replayMs: number }[] = []
  const persistence = stages(() => ({ visibleMs: 0, staleMs: 0, staleAgainstNewEvidenceMs: 0 }))
  const retiredFields = { visibleMs: 0, awayFromNewEvidenceMs: 0 }
  const tails = new Map<number, { id: number; retirementMs: number; visibleMs: number }>()
  const visibleRetiredIds = new Set<number>()
  let previewVisibleMs = 0
  for (const r of replayCalibration(s, map, noise, confirmationRate, trace)) {
    const { frame: f, t, episode, fields } = r
    if (t > s.frames.at(-1)!.t) {
      if (trace) continue
      break
    }
    for (const event of r.transitions) {
      if (event.phase === 'retired') {
        const retirementMs = event.retiredAt! - s.origin
        timeline.push({ id: event.id, phase: 'retired', observationMs: retirementMs, replayMs: t - s.origin })
        tails.set(event.id, { id: event.id, retirementMs, visibleMs: 0 })
      } else {
        timeline.push({ id: event.id, phase: 'confirmed', observationMs: event.confirmedAt! - s.origin, replayMs: t - s.origin })
      }
    }
    const dt = priorTick === null ? 0 : Math.min(150, t - priorTick)
    priorTick = t
    const target = { x: f.x * aspect, y: f.y }
    const project = (p: Point | null) => p && { x: p.x * aspect, y: p.y }
    const corrected = project(r.corrected), filtered = project(r.filtered)
    const fresh = r.correctedAt !== null && t - r.correctedAt <= freshness
    const episodeFresh = episode !== null && t - episode.lastSupportedAt <= freshness
    const activeInk = fields.find(field => field.id === episode?.id)
    const rendered = activeInk && activeInk.opacity >= visibleOpacity ? activeInk.center : null
    const preview = r.preview && r.preview.opacity >= visibleOpacity ? r.preview.center : null
    const signals: Signals = { corrected: fresh ? corrected : null, filtered: fresh ? filtered : null,
      inference: episodeFresh ? episode.centroid : null, rendered }

    for (const stage of names) {
      const stats = persistence[stage]
      const present = stage === 'corrected' ? corrected : stage === 'filtered' ? filtered
        : stage === 'rendered' ? rendered : episode?.centroid
      if (!present) continue
      stats.visibleMs += dt
      const stale = stage === 'inference' || stage === 'rendered' ? !episodeFresh : !fresh
      if (stale) stats.staleMs += dt
      if (fresh && corrected && distance(present, corrected) > radius)
        stats.staleAgainstNewEvidenceMs += dt
    }
    visibleRetiredIds.clear()
    let tailAway = false
    for (const field of fields) {
      if (field.id === episode?.id || field.opacity < visibleOpacity) continue
      visibleRetiredIds.add(field.id)
      const tail = tails.get(field.id)
      if (tail) tail.visibleMs += dt
      if (fresh && corrected && distance(field.center, corrected) > radius) tailAway = true
    }
    if (visibleRetiredIds.size) retiredFields.visibleMs += dt
    if (tailAway) retiredFields.awayFromNewEvidenceMs += dt
    if (preview) previewVisibleMs += dt

    if (f.context === 'relocation' && heldFrame(f)) {
      if (jumpOrigin?.segment !== f.segment) jumpOrigin = f
      if (f.opacity > .05 && distance(f, jumpOrigin) > .03 && !jumps.has(f.segment)) {
        jumps.set(f.segment, { start: t, acquisition: null })
      }
    }
    const jump = jumps.get(f.context === 'relocation' ? f.segment : f.segment - 1)
    if (jump && episodeFresh && episode.confirmedAt! >= jump.start && distance(target, episode.centroid) <= radius) {
      jump.acquisition ??= t - jump.start
    }

    const outgoing = outgoingById.get(f.segment)
    if (outgoing && (outgoing.startMove === null || t >= outgoing.startMove - 350)) {
      for (const stage of names) {
        const point = signals[stage]
        if (point && distance(point, target) <= radius) outgoing.atOld.add(stage)
      }
      if (episodeFresh && distance(episode.centroid, target) <= radius) {
        outgoing.oldEpisodeId = episode.id
        outgoing.oldLastSupport = episode.lastSupportedAt
      }
    }
    const visit = restById.get(f.segment)
    const entering = approachById.get(f.segment) ?? visit
    if (entering?.startMove !== null && entering?.startMove !== undefined && entering.previousRest) {
      const old = { x: entering.previousRest.x * aspect, y: entering.previousRest.y }
      for (const stage of names) {
        const point = signals[stage]
        if (entering.atOld.has(stage) && point && distance(point, old) > radius)
          entering.departed[stage] ??= t - entering.startMove
      }
      const oldEpisode = episode?.id === entering.oldEpisodeId ? episode
        : r.transitions.find(event => event.phase === 'retired' && event.id === entering.oldEpisodeId)
      if (oldEpisode) {
        entering.oldLastSupport = oldEpisode.lastSupportedAt
        entering.oldDepartureDetected ??= oldEpisode.departureDetectedAt ?? null
        entering.oldRetired = oldEpisode.retiredAt
      }
    }
    if (!visit) continue
    if (preview && distance(preview, target) <= radius) visit.previewAcquired ??= Math.max(0, t - visit.start)
    for (const stage of names) {
      const point = signals[stage]
      if (!point || distance(point, target) > radius) continue
      visit.acquired[stage] ??= Math.max(0, t - visit.start)
      if (f.age < 300) continue
      const motion = restMotion[stage], previous = motion.last
      if (previous?.segment === f.segment && t - previous.t < 120) continue
      if (previous?.segment === f.segment && t - previous.t <= 270) motion.shifts.push(distance(point, previous.point) * s.height)
      motion.last = { point, segment: f.segment, t }
    }
    const supported = episodeFresh && distance(target, episode.centroid) <= radius
    offTargetConfirmations += r.transitions.filter(event => event.phase === 'active' && distance(target, event.centroid) > radius).length
    if (!supported) continue
    visit.firstOnTargetConfirmation ??= episode.confirmedAt
    visit.ids.add(episode.id)
    if (f.age < 300 || !activeInk) continue
    if (prior?.id === episode.id && prior.segment === f.segment) {
      if (t - prior.t < 120) continue
      shifts.push(distance(episode.centroid, prior.center) * s.height)
      inkShifts.push(distance(activeInk.center, prior.ink) * s.height)
    }
    prior = { id: episode.id, segment: f.segment, t, center: episode.centroid, ink: activeInk.center }
  }
  const delays = (stage: Stage) => visits.flatMap(v => v.acquired[stage] === null ? [] : [v.acquired[stage]])
  return {
    heldOutVisits: visits.length, missedVisits: visits.length - delays('inference').length,
    trackerSupportedMissedVisits: visits.filter(v => v.acquired.inference === null && v.acquired.corrected !== null).length,
    extraOnTargetEpisodes: visits.reduce((n, v) => n + Math.max(0, v.ids.size - 1), 0), offTargetConfirmations,
    medianRestAcquisitionMs: summary(delays('inference')),
    medianCentroidShiftPx: summary(shifts), medianRenderedShiftPx: summary(inkShifts),
    continuousVisits: visits.map(v => ({ visitId: v.frame.segment, startMs: v.start - s.origin,
      movementStartMs: v.startMove === null ? null : v.startMove - s.origin,
      confirmedEpisodes: [...v.ids], previousTargetSupported: [...v.atOld],
      previousEpisodeId: v.oldEpisodeId,
      previousLastSupportMsFromMotionStart: v.oldLastSupport === null || v.startMove === null ? null : v.oldLastSupport - v.startMove,
      previousDepartureDetectedMsFromMotionStart: v.oldDepartureDetected === null || v.startMove === null ? null : v.oldDepartureDetected - v.startMove,
      previousRetiredMsFromMotionStart: v.oldRetired === null || v.startMove === null ? null : v.oldRetired - v.startMove,
      previousRetiredFieldVisibleMs: v.oldEpisodeId === null ? null : tails.get(v.oldEpisodeId)?.visibleMs ?? null,
      confirmationMsOfFirstOnTargetEpisodeFromHoldStart: v.firstOnTargetConfirmation === null ? null : v.firstOnTargetConfirmation - v.start,
      previewVisibleMsFromHoldStart: v.previewAcquired,
      departureMsFromMotionStart: v.departed, acquisitionMsFromHoldStart: v.acquired })),
    medianAcquisitionByStageMs: stages(stage => summary(delays(stage))),
    medianOnTargetShiftByStagePx: stages(stage => summary(restMotion[stage].shifts)),
    missedJumps: s.version === 1 ? [...jumps.values()].filter(j => j.acquisition === null).length : null,
    relocationDelaysMs: s.version === 1 ? [...jumps.values()].flatMap(j => j.acquisition === null ? [] : [j.acquisition]) : null,
    persistence,
    retiredFields: { ...retiredFields, episodes: [...tails.values()].map(tail => ({
      ...tail, visibleAtEnd: visibleRetiredIds.has(tail.id),
    })) },
    previewVisibleMs,
    timeline,
  }
}
