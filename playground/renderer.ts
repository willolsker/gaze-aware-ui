import type { AttentionRuntime } from '../attention/runtime'
import type { Covariance2D } from '../attention/episodes'
import type { Point } from '../attention/engine'
import type { LabConfig, Scene } from './presets'

export const diagnosticsDefaults = {
  raw: false, filtered: false, statistics: false, candidate: false, history: false, metrics: false,
}
export type Diagnostics = typeof diagnosticsDefaults

// Same-color source-over compositing is bounded by this canvas layer's opacity.
export const displayCeiling = .24
const textureSize = 192
const cutoff = 3.9

export class FieldRenderer {
  private paint: CanvasRenderingContext2D
  private overlay: CanvasRenderingContext2D
  private texture = document.createElement('canvas')
  private textureKey = ''
  private ratio = 1
  private height = 0
  private width = 0
  private scale = 1
  private left = 0
  private top = 0
  private fieldInk = false
  private overlayInk = false

  constructor(private canvas: HTMLCanvasElement, private diagnosticsCanvas: HTMLCanvasElement) {
    this.paint = canvas.getContext('2d')!
    this.overlay = diagnosticsCanvas.getContext('2d')!
    this.texture.width = this.texture.height = textureSize
    canvas.style.opacity = String(displayCeiling)
  }

  resize(width: number, height: number, density: number, aspect: number) {
    // Cap backing resolution for low-spatial-frequency gradients on large Retina displays.
    const ratio = Math.min(density, 1.5, Math.sqrt(4_000_000 / Math.max(1, width * height)))
    const w = Math.max(1, Math.round(width * ratio)), h = Math.max(1, Math.round(height * ratio))
    this.width = w
    this.height = h
    this.ratio = ratio
    this.scale = Math.min(width / aspect, height) * ratio
    this.left = (w - this.scale * aspect) / 2
    this.top = (h - this.scale) / 2
    if (this.canvas.width === w && this.canvas.height === h &&
        this.diagnosticsCanvas.width === w && this.diagnosticsCanvas.height === h) return
    this.canvas.width = this.diagnosticsCanvas.width = w
    this.canvas.height = this.diagnosticsCanvas.height = h
    this.fieldInk = this.overlayInk = false
  }

  private stamp(color: string, softness: number) {
    const key = color + softness
    if (key === this.textureKey) return
    this.textureKey = key
    const ctx = this.texture.getContext('2d')!
    const radius = textureSize / 2
    const g = ctx.createRadialGradient(radius, radius, 0, radius, radius, radius)
    const edge = Math.exp(-.5 * (cutoff / softness) ** 2)
    for (let i = 0; i <= 32; i++) {
      const r = i / 32
      const alpha = (Math.exp(-.5 * (r * cutoff / softness) ** 2) - edge) / (1 - edge)
      g.addColorStop(r, color + Math.round(alpha * 255).toString(16).padStart(2, '0'))
    }
    ctx.clearRect(0, 0, textureSize, textureSize)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, textureSize, textureSize)
  }

  private transform(ctx: CanvasRenderingContext2D, center: Point, covariance: Covariance2D, extent: number) {
    // Cholesky maps a unit circle to the covariance ellipse without unstable eigenvector angles.
    const sx = Math.sqrt(covariance.xx)
    const skew = covariance.xy / sx
    const sy = Math.sqrt(Math.max(0, covariance.yy - skew * skew))
    const scale = extent * this.scale
    ctx.setTransform(sx * scale, skew * scale, 0, sy * scale,
      this.left + center.x * this.scale, this.top + center.y * this.scale)
  }

  private clear(ctx: CanvasRenderingContext2D) {
    ctx.resetTransform()
    ctx.clearRect(0, 0, this.width, this.height)
  }

  private dot(x: number, y: number, color: string, radius: number) {
    const px = this.left + x * this.scale, py = this.top + y * this.scale
    if (!Number.isFinite(px) || !Number.isFinite(py)) return
    const ctx = this.overlay
    ctx.resetTransform()
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(px, py, radius * this.ratio, 0, 2 * Math.PI)
    ctx.fill()
  }

  private outline(center: Point, covariance: Covariance2D, color: string, extent: number) {
    const ctx = this.overlay
    this.transform(ctx, center, covariance, extent)
    ctx.strokeStyle = color
    ctx.lineWidth = this.ratio / Math.max(1, extent * this.scale * Math.sqrt(covariance.xx))
    ctx.beginPath()
    ctx.arc(0, 0, 1, 0, 2 * Math.PI)
    ctx.stroke()
  }

  draw(runtime: AttentionRuntime, appearance: LabConfig['appearance'], diagnostics: Diagnostics,
    scene: Scene, concealed: boolean, calibrating: boolean) {
    const lab = runtime.fields!
    const { fields, preview } = lab.dynamics
    const { raw, position } = runtime.engine.state
    const aspect = lab.aspect
    if (this.fieldInk) this.clear(this.paint)
    this.fieldInk = !calibrating && appearance.display === 'Fields' && (fields.length > 0 || preview !== null)
    if (this.fieldInk) {
      this.stamp(appearance.color, appearance.softness)
      for (const field of fields) {
        this.transform(this.paint, field.center, field.covariance, cutoff)
        this.paint.globalAlpha = field.opacity / displayCeiling
        this.paint.drawImage(this.texture, -1, -1, 2, 2)
      }
      if (preview) {
        this.transform(this.paint, preview.center, preview.covariance, cutoff)
        this.paint.globalAlpha = preview.opacity / displayCeiling
        this.paint.drawImage(this.texture, -1, -1, 2, 2)
      }
    }

    if (this.overlayInk) this.clear(this.overlay)
    this.overlayInk = false
    if (calibrating) return
    const targets = '#7c857e'
    if (scene !== 'Blank') {
      this.overlayInk = true
      if (scene === 'Single target') this.dot(.5 * aspect, .5, targets, 3)
      if (scene === 'Alternating targets') {
        const odd = Math.floor(runtime.clock() / 1500) % 2
        this.dot(.25 * aspect, .5, odd ? '#b6bdb6' : targets, 3)
        this.dot(.75 * aspect, .5, odd ? targets : '#b6bdb6', 3)
      }
      if (scene === 'Fixation grid') {
        for (let x = 1; x <= 3; x++)
          for (let y = 1; y <= 3; y++) this.dot(x * .25 * aspect, y * .25, targets, 2)
      }
    }
    const control = appearance.display === 'Raw point' ? raw
      : appearance.display === 'Filtered point' ? position : null
    if (control && !lab.suspended) {
      this.dot(control.x * aspect, control.y, appearance.color, 4)
      this.overlayInk = true
    }
    if (concealed) return
    if (appearance.contours && appearance.display === 'Fields') {
      for (const field of fields) {
        this.overlay.globalAlpha = field.opacity
        this.outline(field.center, field.covariance, appearance.color, 1.6)
      }
      this.overlay.globalAlpha = 1
      this.overlayInk ||= fields.length > 0
    }
    if (diagnostics.history) {
      this.overlayInk = true
      const { history } = lab
      for (let i = 0; i < history.samples.length; i++) {
        const sample = history.samples[(i + history.next) % history.samples.length]
        if (sample?.point && sample.eye === 'open' && Number.isFinite(sample.point.x) && Number.isFinite(sample.point.y)) {
          this.overlay.globalAlpha = .28 * i / history.samples.length
          this.dot(sample.point.x * aspect, sample.point.y, '#596b58', 1.5)
        }
      }
      this.overlay.globalAlpha = 1
    }
    if (diagnostics.raw && raw) {
      this.dot(raw.x * aspect, raw.y, '#ad674a', 3)
      this.overlayInk = true
    }
    if (diagnostics.filtered && position) {
      this.dot(position.x * aspect, position.y, '#4f7592', 3)
      this.overlayInk = true
    }
    if (diagnostics.statistics) {
      for (const field of fields) {
        const { centroid, dispersion } = field.episode
        this.dot(centroid.x, centroid.y, '#526b56', 2)
        this.outline(centroid, dispersion, '#526b5690', 2)
      }
      this.overlayInk ||= fields.length > 0
    }
    const candidate = lab.inference.candidate
    if (diagnostics.candidate && candidate) {
      this.dot(candidate.centroid.x, candidate.centroid.y, '#a08350', 2)
      const variance = (lab.inference.config.capture * .8) ** 2
      this.outline(candidate.anchor, { xx: variance, xy: 0, yy: variance }, '#a0835070', 1)
      this.overlayInk = true
    }
  }
}
