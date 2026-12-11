import {cellIndex,type NoiseModel} from './calibration/profile.ts'
import { approach, clamp, type Observation, type Point } from './engine.ts'

/** Coordinates are viewport heights on both axes. Covariances use squared heights. */
export interface Covariance2D { xx: number; xy: number; yy: number }

export interface AttentionEpisode {
  id: number
  phase: 'candidate' | 'active' | 'retired'
  centroid: Point
  dispersion: Covariance2D
  uncertainty: number
  quality: number
  confidence: number
  sampleCount: number
  createdAt: number
  confirmedAt: number | null
  lastSupportedAt: number
  retiredAt: number | null
  departureDetectedAt?: number | null
}

export const confirmationRates = ['learned', 'bounded', 'generic'] as const
export type ConfirmationRate = typeof confirmationRates[number]

export interface EpisodeConfig {
  capture: number
  departure: number
  confirmation: number
  departureDelay: number
  quality: number
  blinkTolerance: number
  trackingTimeout: number
  noiseFloor: number
  adaptation: number
}

export const episodeDefaults: EpisodeConfig = {
  capture: .10, departure: .135, confirmation: 120, departureDelay: 150,
  quality: .40, blinkTolerance: 280, trackingTimeout: 650, noiseFloor: .022, adaptation: 320,
}

interface Estimate extends AttentionEpisode {
  anchor: Point
  independentCount: number
  evidence: number
  confirmationEvidence: number
}

const sampleGap = 210
const maxEvidenceStep = 80
const maxDrift = .075
const departureEvidenceMs = 90

export interface EpisodeDecision {
  t: number
  kind: string
  [detail: string]: unknown
}

export class EpisodeInference {
  active: Estimate | null = null
  candidate: Estimate | null = null
  lastObservation = -Infinity
  confirmed = 0
  acquisition = 0
  lastLifetime = 0
  private unavailableSince = Infinity
  private serial = 0
  private through = -Infinity
  private outsideSupport: { last: number; count: number; duration: number } | null = null

  noise: NoiseModel | null = null
  confirmationRate: ConfirmationRate = 'learned'
  config: EpisodeConfig
  onDecision?: (decision: EpisodeDecision) => void
  private changed: (episode: AttentionEpisode, t: number) => void

  constructor(config = { ...episodeDefaults }, changed: (episode: AttentionEpisode, t: number) => void = () => {}) {
    this.config = config
    this.changed = changed
  }

  get candidateSupportDeadline() {
    return this.candidate ? this.candidate.lastSupportedAt + sampleGap : null
  }

  reset(at = -Infinity) {
    this.active = this.candidate = null
    this.lastObservation = this.through = at
    this.unavailableSince = Infinity
    this.outsideSupport = null
    this.confirmed = this.acquisition = this.lastLifetime = 0
  }

  private retire(t: number) {
    const episode = this.active
    if (!episode) return
    this.active = null
    this.outsideSupport = null
    episode.phase = 'retired'
    episode.retiredAt = t
    this.lastLifetime = t - episode.confirmedAt!
    this.changed(episode, t)
  }

  advance(t: number) {
    if (!Number.isFinite(t) || t <= this.through) return
    this.through = t
    const candidateDeadline = this.candidateSupportDeadline
    if (candidateDeadline !== null && t > candidateDeadline) {
      this.onDecision?.({ t, kind: 'candidate-expired', id: this.candidate!.id, deadline: candidateDeadline })
      this.candidate = null
    }
    if (this.active) {
      const expires = Math.min(this.active.lastSupportedAt + this.config.trackingTimeout,
        this.unavailableSince + this.config.blinkTolerance)
      // The candidate has its own support window and can outlive the old episode.
      if (t >= expires) {
        this.onDecision?.({ t, kind: 'active-expired', id: this.active.id, expires,
          trackingDeadline: this.active.lastSupportedAt + this.config.trackingTimeout,
          blinkDeadline: this.unavailableSince + this.config.blinkTolerance })
        this.retire(expires)
      }
    }
  }

  observe(observation: Observation, aspect: number) {
    const { t, eye, point } = observation
    if (!Number.isFinite(t) || t < 0 || t <= this.lastObservation || t < this.through) {
      this.onDecision?.({ t, kind: 'rejected-timestamp', lastObservation: this.lastObservation, through: this.through })
      return false
    }
    this.advance(t)
    this.lastObservation = t
    const quality = Number.isFinite(observation.quality)
      ? clamp(observation.quality) * (1 - .7 * clamp(observation.headMotion || 0)) : 0
    const x = (point?.x ?? NaN) * aspect
    const y = point?.y ?? NaN
    // Affine calibration may extrapolate slightly beyond the visible viewport.
    const outside = !point || point.x < -.35 || point.x > 1.35 || y < -.35 || y > 1.35
    if (outside || eye !== 'open' || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(quality) ||
        quality < this.config.quality) {
      this.onDecision?.({ t, kind: 'rejected-observation', x, y, outside, eye, quality,
        minimumQuality: this.config.quality, discardedCandidate: this.candidate?.id ?? null })
      this.candidate = null
      this.outsideSupport = null
      if (eye === 'blink') this.unavailableSince = Math.min(this.unavailableSince, t)
      return true
    }
    this.unavailableSince = Infinity
    const { active, candidate, config } = this
    const noise=this.noise
    const cell=cellIndex(x/aspect,y)
    const measurement=noise?.cells[cell]
    const support=noise?.support?.[cell]
    const reliability = support === 0 ? .85 : support === 1 ? .93 : 1
    this.onDecision?.({ t, kind: 'observation', x, y, quality, minimumQuality: config.quality, cell,
      measurement, support, reliability, active: active?.id ?? null, candidate: candidate?.id ?? null })
    const supports=(episode:Estimate, sigma:number)=>{
      if(!measurement)return true
      const floor=.009**2+episode.uncertainty
      const xx=measurement.xx+floor, yy=measurement.yy+floor, xy=measurement.xy
      const dx=x-episode.centroid.x, dy=y-episode.centroid.y
      const score = yy*dx*dx-2*xy*dx*dy+xx*dy*dy, limit = sigma*sigma*(xx*yy-xy*xy)
      this.onDecision?.({ t, kind: 'covariance-gate', id: episode.id, sigma, score, limit })
      return score <= limit
    }
    if (active) {
      const distance = Math.hypot(x - active.centroid.x, y - active.centroid.y)
      const anchored = Math.hypot(x - active.anchor.x, y - active.anchor.y)
      this.onDecision?.({ t, kind: 'active-gates', id: active.id, distance, anchored,
        captureRadius: config.capture, captureAnchorRadius: config.capture + maxDrift,
        departureRadius: Math.max(config.capture, config.departure), departureAnchorRadius: Math.max(config.capture, config.departure) + maxDrift })
      if (distance <= config.capture && supports(active,3.2) && anchored <= config.capture + maxDrift) {
        this.outsideSupport = null
        active.departureDetectedAt = null
        this.update(active, x, y, quality*reliability, t, measurement)
        this.onDecision?.({ t, kind: 'active-supported', id: active.id, discardedCandidate: candidate?.id ?? null })
        this.candidate = null
        this.changed(active, t)
        return true
      }
      const departureRadius = Math.max(config.capture, config.departure)
      const ambiguous = supports(active,4.3) && distance < departureRadius && anchored < departureRadius + maxDrift
      if (ambiguous) {
        this.outsideSupport = null
        this.onDecision?.({ t, kind: 'ambiguous-departure', id: active.id, blocksCandidateCreation: !candidate })
        if (!candidate) return true
      } else {
        const outside = this.outsideSupport
        if (!outside || t - outside.last > sampleGap) {
          this.outsideSupport = { last: t, count: 1, duration: 0 }
        } else {
          outside.duration += Math.min(t - outside.last, maxEvidenceStep)
          outside.last = t
          outside.count++
          if (outside.count >= 3 && outside.duration >= departureEvidenceMs) active.departureDetectedAt ??= t
        }
        this.onDecision?.({ t, kind: 'departure-evidence', id: active.id, ...this.outsideSupport,
          requiredCount: 3, requiredDuration: departureEvidenceMs, detectedAt: active.departureDetectedAt })
      }
    }
    const radius = config.capture * .8
    if (this.onDecision && candidate) this.onDecision({ t, kind: 'candidate-gates', id: candidate.id, radius,
      distance: Math.hypot(x - candidate.centroid.x, y - candidate.centroid.y),
      anchored: Math.hypot(x - candidate.anchor.x, y - candidate.anchor.y) })
    if (candidate && supports(candidate,3.5) && Math.hypot(x - candidate.centroid.x, y - candidate.centroid.y) <= radius &&
        Math.hypot(x - candidate.anchor.x, y - candidate.anchor.y) <= radius) {
      this.update(candidate, x, y, quality*reliability, t, measurement)
    } else {
      const variance = config.noiseFloor ** 2
      this.candidate = {
        id: ++this.serial, phase: 'candidate', centroid: { x, y }, anchor: { x, y },
        dispersion: measurement ? {...measurement} : { xx: variance, xy: 0, yy: variance },
        independentCount:1, uncertainty: measurement ? (measurement.xx+measurement.yy)/2 : variance * 4,
        confidence: 0, quality, evidence: 0, confirmationEvidence: 0, sampleCount: 1,
        createdAt: t, confirmedAt: null, lastSupportedAt: t, retiredAt: null, departureDetectedAt: null,
      }
      if (this.onDecision) {
        const required = active ? Math.max(config.confirmation, config.departureDelay) : config.confirmation
        this.onDecision({ t, kind: candidate ? 'candidate-replaced' : 'candidate-created', id: this.candidate.id,
          discardedCandidate: candidate?.id ?? null, sampleCount: 1, minimumCount: 3, evidence: 0, required,
          rejection: required > 0 ? ['sample-count', 'confirmation-evidence'] : ['sample-count'] })
      }
      return true
    }
    const required = active ? Math.max(config.confirmation, config.departureDelay) : config.confirmation
    this.onDecision?.({ t, kind: 'confirmation-gate', id: candidate.id, evidence: candidate.confirmationEvidence,
      sampleCount: candidate.sampleCount, minimumCount: 3, required,
      rejection: [...(candidate.sampleCount >= 3 ? [] : ['sample-count']),
        ...(candidate.confirmationEvidence >= required ? [] : ['confirmation-evidence'])] })
    if (candidate.sampleCount >= 3 && candidate.confirmationEvidence >= required) {
      this.retire(t)
      this.candidate = null
      this.active = candidate
      candidate.phase = 'active'
      candidate.confirmedAt = t
      this.acquisition = t - candidate.createdAt
      this.confirmed++
      this.changed(candidate, t)
    }
    return true
  }

  private update(episode: Estimate, x: number, y: number, quality: number, t: number, measurement?:Covariance2D) {
    const dt = Math.min(t - episode.lastSupportedAt, maxEvidenceStep)
    const independent=this.noise ? Math.min(1, dt/this.noise.independentMs) : 1
    // At most 55 ms of confirmation evidence per independent camera measurement.
    const genericEvidence = dt * (.55 + .45 * quality)
    const evidence = this.noise ? Math.min(dt, 55 * independent) * quality : genericEvidence
    episode.independentCount+=independent*quality
    episode.evidence += evidence
    episode.sampleCount++
    episode.lastSupportedAt = t
    const confirmed = episode.phase === 'active'
    if (!confirmed) {
      const confirmationEvidence = this.confirmationRate === 'generic' ? genericEvidence
        : this.confirmationRate === 'bounded' && this.noise ? Math.max(evidence, .5 * dt * quality) : evidence
      episode.confirmationEvidence += confirmationEvidence
      this.onDecision?.({ t, kind: 'confirmation-evidence', id: episode.id, dt, quality, independent,
        evidence, genericEvidence, confirmationEvidence, rate: this.confirmationRate })
    }
    const { adaptation, capture, noiseFloor } = this.config
    const dx = x - episode.centroid.x, dy = y - episode.centroid.y
    const distance = Math.hypot(dx, dy)
    const influence = Math.min(1, capture * .65 / Math.max(distance, 1e-9))
    const alpha = confirmed
      ? -Math.expm1(-evidence / (adaptation * (1 + 2 * episode.confidence)))
      : 1 / episode.sampleCount
    const center = episode.centroid
    center.x += dx * influence * alpha
    center.y += dy * influence * alpha
    if (confirmed) {
      const ax = center.x - episode.anchor.x, ay = center.y - episode.anchor.y
      const bound = Math.min(1, maxDrift / Math.max(Math.hypot(ax, ay), 1e-9))
      center.x = episode.anchor.x + ax * bound
      center.y = episode.anchor.y + ay * bound
    }
    // Sustained evidence makes dispersion less sensitive to the tracker’s slow noise beats.
    const dispersionTime = 900 + Math.min(episode.evidence, 16000) * .85
    const beta = -Math.expm1(-evidence / dispersionTime)
    const variance = noiseFloor ** 2
    const cov = episode.dispersion
    const residual = influence ** 2 * (1 - alpha)
    const prior = measurement ? .25 : 0
    const observed = (1 - prior) * residual
    cov.xx += beta * ((measurement ? prior*measurement.xx : variance) + observed * dx * dx - cov.xx)
    cov.xy += beta * (prior*(measurement?.xy??0)+observed * dx * dy - cov.xy)
    cov.yy += beta * ((measurement ? prior*measurement.yy : variance) + observed * dy * dy - cov.yy)
    episode.quality = approach(episode.quality, quality, dt, 600)
    episode.confidence = -Math.expm1(-episode.evidence / 850)
    const effectiveCount = Math.min(episode.independentCount, 32) * Math.max(.35, episode.quality)
    episode.uncertainty = this.noise
      ? (cov.xx + cov.yy) / (2 * effectiveCount)
      : variance * (1 + 2 * (1 - episode.quality) + 4 * (1 - episode.confidence))
  }
}
