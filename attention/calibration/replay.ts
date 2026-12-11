import { AttentionFields } from '../attention-fields.ts'
import { AttentionEngine, type Point } from '../engine.ts'
import { transformPoint, type Transform } from '../adapters/calibration.ts'
import type { AttentionEpisode, ConfirmationRate, EpisodeDecision } from '../episodes.ts'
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

export interface ReplayTrace {
  observations: {
    adapterTick: number; drainTick: number; inputAt: number; late: boolean; engineAccepted: boolean;
    inferenceAccepted: boolean; corrected: Point | null; filtered: Point | null; estimate: Point | null
  }[]
  decisions: { drainTick: number; decision: EpisodeDecision }[]
  ticks: ReturnType<typeof replayTick>[]
}

function replayTick(t: number, lab: AttentionFields, transitions: NonNullable<ReturnType<typeof snapshot>>[]) {
  const candidate = lab.inference.candidate
  const preview = lab.dynamics.preview
  return {
    t, episode: snapshot(lab.inference.active), candidate: candidate && { ...snapshot(candidate)!,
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

export function* replayCalibration(s: CalibrationSession, map: Transform, noise: NoiseModel | null,
  confirmationRate?: ConfirmationRate, trace?: ReplayTrace) {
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
  let drainTick = 0
  if (trace) lab.inference.onDecision = decision => trace.decisions.push({ drainTick, decision })
  for (const t of ticks) {
    drainTick = t
    transitions = []
    while (next < observations.length && (observations[next].deliveredAt ?? observations[next].received) <= t) {
      const o = observations[next++], late = o.received - o.t > allowed
      corrected = !late && o.eye === 'open' && o.point ? transformPoint(o.point, map) : null
      correctedAt = corrected ? o.t : null
      observationT = o.t
      const sample = { ...o, t: late ? o.received : o.t, point: corrected, eye: late ? 'lost' as const : o.eye }
      const engineAccepted = engine.observe(sample)
      const inferenceAccepted = lab.observe(sample)
      trace?.observations.push({ adapterTick: o.t, drainTick: t, inputAt: sample.t, late, engineAccepted,
        inferenceAccepted, corrected, filtered: engine.state.position, estimate: engine.state.estimate })
    }
    lab.advance(t, allowed)
    const e = engine.advance(t)
    const frame = frameAt(s.frames, t)
    if (!frame && !trace) continue
    const state = replayTick(t, lab, transitions)
    trace?.ticks.push(state)
    if (!frame) continue
    yield {
      ...state, frame, corrected, correctedAt, observationT, filtered: e.position, estimate: e.estimate,
      filteredRadius: e.position ? e.radius : null, filteredReliability: e.reliability,
    }
  }
}
