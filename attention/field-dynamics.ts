import { approach, clamp, type Point } from './engine.ts'
import type { AttentionEpisode, Covariance2D } from './episodes.ts'

export interface FieldConfig {
  emergence: number
  centroid: number
  covariance: number
  dissipation: number
  minExtent: number
  maxExtent: number
  initialExtent: number
  maxOpacity: number
  isotropic: boolean
  diffusion: number
  diffusionTime: number
  departureDimming?: boolean
  provisionalField?: boolean
}

export const fieldDefaults: FieldConfig = {
  emergence: 180, centroid: 900, covariance: 1200, dissipation: 2000,
  minExtent: .046, maxExtent: .14, initialExtent: .095, maxOpacity: .16,
  isotropic: false, diffusion: 0, diffusionTime: 2600,
  departureDimming: true, provisionalField: false,
}

export interface RenderedAttentionField {
  episode: AttentionEpisode
  center: Point
  covariance: Covariance2D
  opacity: number
}

interface Field extends RenderedAttentionField {
  target: Covariance2D
  targetCenter: Point
  retirementOpacity: number
  retirementTime: number
  retirementCovariance: Covariance2D
  dissipation: number
  diffusion: number
  diffusionTime: number
}

const limit = 12
const negligible = .0015
const previewDelay = 90
const previewOpacity = .25

function targetCovariance(out: Covariance2D, episode: AttentionEpisode, cfg: FieldConfig) {
  const { xx, xy, yy } = episode.dispersion
  const mean = (xx + yy) / 2 + episode.uncertainty + cfg.minExtent ** 2
  const spread = Math.hypot((xx - yy) / 2, xy)
  const low = cfg.minExtent ** 2, high = Math.max(cfg.minExtent, cfg.maxExtent) ** 2
  const major = clamp(mean + spread, low, high)
  const minor = clamp(mean - spread, Math.max(low, major / 3.24), major)
  const middle = cfg.isotropic ? clamp(mean, low, high) : (major + minor) / 2
  const scale = cfg.isotropic || spread < 1e-12 ? 0 : (major - minor) / (2 * spread)
  out.xx = middle + (xx - yy) / 2 * scale
  out.yy = middle - (xx - yy) / 2 * scale
  out.xy = xy * scale
}

export class FieldDynamics {
  readonly fields: Field[] = []
  private active: Field | null = null
  private time: number | null = null
  private dimmed = false
  private previewSupported = false
  preview: RenderedAttentionField | null = null

  config: FieldConfig

  constructor(config = { ...fieldDefaults }) {
    this.config = config
  }

  reset() {
    this.fields.length = 0
    this.active = null
    this.time = null
    this.dimmed = this.previewSupported = false
    this.preview = null
  }

  feedback(candidate: AttentionEpisode | null, departed: boolean, t: number) {
    const dimmed = departed && !!this.config.departureDimming
    const supported = this.config.provisionalField && candidate && candidate.sampleCount >= 3 &&
      candidate.lastSupportedAt - candidate.createdAt >= previewDelay
    if (dimmed !== this.dimmed || this.preview || supported) this.advance(t)
    this.dimmed = dimmed
    this.previewSupported = !!supported
    if (supported && this.preview?.episode.id !== candidate.id) {
      const covariance = { ...candidate.dispersion }
      targetCovariance(covariance, candidate, this.config)
      this.preview = { episode: candidate, center: { ...candidate.centroid }, covariance, opacity: 0 }
    }
  }

  update(episode: AttentionEpisode, t: number) {
    this.advance(t)
    if (episode.phase === 'retired' && this.active?.episode.id === episode.id) {
      const field = this.active
      field.retirementTime = this.time!
      field.retirementOpacity = field.opacity
      field.dissipation = this.config.dissipation
      field.diffusion = this.config.diffusion
      field.diffusionTime = this.config.diffusionTime
      Object.assign(field.retirementCovariance, field.covariance)
      this.active = null
      this.dimmed = false
    } else if (episode.phase === 'active') {
      if (!this.active) {
        if (this.fields.length >= limit) {
          let faintest = 0
          for (let i = 1; i < this.fields.length; i++)
            if (this.fields[i].opacity < this.fields[faintest].opacity) faintest = i
          this.fields.splice(faintest, 1)
        }
        const variance = clamp(this.config.initialExtent, this.config.minExtent,
          Math.max(this.config.minExtent, this.config.maxExtent)) ** 2
        const preview = this.preview?.episode.id === episode.id ? this.preview : null
        const covariance = preview?.covariance ?? { xx: variance, xy: 0, yy: variance }
        this.active = {
          episode, center: preview?.center ?? { ...episode.centroid }, covariance,
          opacity: preview?.opacity ?? 0, target: { ...covariance },
          targetCenter: { ...episode.centroid },
          retirementTime: 0, retirementOpacity: 0, retirementCovariance: { ...covariance },
          dissipation: 0, diffusion: 0, diffusionTime: 0,
        }
        if (preview) this.preview = null
        this.fields.push(this.active)
      }
      Object.assign(this.active.targetCenter, episode.centroid)
      targetCovariance(this.active.target, episode, this.config)
    }
  }

  advance(t: number) {
    const dt = this.time === null ? 0 : t - this.time
    if (dt < 0) return
    this.time = t
    const cfg = this.config
    if (this.preview) {
      const preview = this.preview
      if (this.previewSupported) {
        preview.center.x = approach(preview.center.x, preview.episode.centroid.x, dt, 90)
        preview.center.y = approach(preview.center.y, preview.episode.centroid.y, dt, 90)
        preview.opacity = approach(preview.opacity, cfg.maxOpacity * previewOpacity, dt, 90)
      } else {
        preview.opacity = approach(preview.opacity, 0, dt, 75)
        if (preview.opacity < negligible) this.preview = null
      }
    }
    for (let i = this.fields.length - 1; i >= 0; i--) {
      const field = this.fields[i]
      const cov = field.covariance
      if (field === this.active) {
        const point = field.targetCenter
        field.center.x = approach(field.center.x, point.x, dt, cfg.centroid)
        field.center.y = approach(field.center.y, point.y, dt, cfg.centroid)
        cov.xx = approach(cov.xx, field.target.xx, dt, cfg.covariance)
        cov.xy = approach(cov.xy, field.target.xy, dt, cfg.covariance)
        cov.yy = approach(cov.yy, field.target.yy, dt, cfg.covariance)
        field.opacity = approach(field.opacity, cfg.maxOpacity * (this.dimmed ? .55 : 1), dt,
          this.dimmed ? 100 : cfg.emergence)
      } else {
        const age = t - field.retirementTime
        field.opacity = field.retirementOpacity * Math.exp(-age / field.dissipation)
        if (field.opacity < negligible) {
          this.fields.splice(i, 1)
        } else if (field.diffusion) {
          const growth = field.diffusion ** 2 * -Math.expm1(-age / field.diffusionTime)
          cov.xx = field.retirementCovariance.xx + growth
          cov.yy = field.retirementCovariance.yy + growth
        }
      }
    }
  }
}
