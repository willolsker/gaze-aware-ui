import { AttentionFields } from '../attention-fields.ts'
import { AttentionEngine, type Point } from '../engine.ts'
import { transformPoint, type Transform } from '../adapters/calibration.ts'
import type { AttentionEpisode, ConfirmationRate } from '../episodes.ts'
import { frameAt } from './alignment.ts'
import type { NoiseModel } from './profile.ts'
import type { CalibrationSession } from './session.ts'

function snapshot(episode: AttentionEpisode | null) {
  if (!episode) return null
  const { id, phase, centroid, uncertainty, dispersion, createdAt, confirmedAt, lastSupportedAt, retiredAt,
    departureDetectedAt } = episode
  return { id, phase, centroid: { ...centroid }, uncertainty, dispersion: { ...dispersion },
    createdAt, confirmedAt, lastSupportedAt, retiredAt, departureDetectedAt }
}

export function* replayCalibration(s: CalibrationSession, map: Transform, noise: NoiseModel | null,
  confirmationRate?: ConfirmationRate) {
  let transitions: NonNullable<ReturnType<typeof snapshot>>[] = []
  const lab = new AttentionFields(episode => transitions.push(snapshot(episode)!))
  const settings = s.version === 2 ? s.replay : undefined
  const engine = new AttentionEngine(settings?.engine)
  if (settings) lab.configure(settings.episode, settings.field, -Infinity)
  engine.aspect = lab.aspect = s.width / s.height
  lab.inference.noise = noise
  lab.inference.confirmationRate = confirmationRate ?? settings?.confirmationRate ?? 'learned'
  const allowed = settings?.allowedLateness ?? 350
  // V1 did not record the drain schedule. Its original convention was arrival by frame submission.
  const observations = s.version === 2 ? s.observations.filter(o => o.deliveredAt !== undefined) : s.observations
  const ticks = s.version === 2 ? s.ticks : s.frames.map(f => f.t)
  let next = 0
  let corrected: Point | null = null, correctedAt: number | null = null
  let observationT: number | null = null
  for (const t of ticks) {
    transitions = []
    while (next < observations.length && (observations[next].deliveredAt ?? observations[next].received) <= t) {
      const o = observations[next++], late = o.received - o.t > allowed
      corrected = !late && o.eye === 'open' && o.point ? transformPoint(o.point, map) : null
      correctedAt = corrected ? o.t : null
      observationT = o.t
      const sample = { ...o, t: late ? o.received : o.t, point: corrected, eye: late ? 'lost' as const : o.eye }
      engine.observe(sample)
      lab.observe(sample)
    }
    lab.advance(t, allowed)
    const e = engine.advance(t)
    const active = lab.inference.active
    const frame = frameAt(s.frames, t)
    if (!frame) continue
    const candidate = lab.inference.candidate
    const preview = lab.dynamics.preview
    yield {
      t, frame, corrected, correctedAt, observationT, filtered: e.position, estimate: e.estimate,
      filteredRadius: e.position ? e.radius : null, filteredReliability: e.reliability,
      episode: snapshot(active), candidate: candidate && { ...snapshot(candidate)!,
        evidence: candidate.evidence, confirmationEvidence: candidate.confirmationEvidence, sampleCount: candidate.sampleCount },
      transitions,
      retired: transitions.findLast(episode => episode.phase === 'retired') ?? null,
      confirmed: transitions.findLast(episode => episode.phase === 'active') ?? null,
      preview: preview && { id: preview.episode.id, center: { ...preview.center },
        covariance: { ...preview.covariance }, opacity: preview.opacity },
      fields: lab.dynamics.fields.map(f => ({ id: f.episode.id, center: { ...f.center },
        covariance: { ...f.covariance }, opacity: f.opacity })),
    }
  }
}
