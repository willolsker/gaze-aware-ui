import { episodeDefaults, type ConfirmationRate } from '../attention/episodes'
import { fieldDefaults } from '../attention/field-dynamics'

export type Display = 'Fields' | 'Raw point' | 'Filtered point' | 'Invisible'
export type Scene = 'Blank' | 'Single target' | 'Alternating targets' | 'Fixation grid'

export const appearanceDefaults = {
  color: '#637973',
  background: '#edf0ec',
  softness: 1,
  contours: false,
  display: 'Fields' as Display,
}

export const defaultConfig = {
  episode: { ...episodeDefaults },
  confirmationRate: 'learned' as ConfirmationRate,
  field: { ...fieldDefaults },
  appearance: { ...appearanceDefaults },
}
export type LabConfig = typeof defaultConfig

export const presets: Record<string, LabConfig> = {
  Covariance: defaultConfig,
  Gaussian: { ...defaultConfig, field: { ...fieldDefaults, isotropic: true } },
  Diffuse: { ...defaultConfig, field: { ...fieldDefaults, diffusion: .035 } },
  'Raw point': { ...defaultConfig, appearance: { ...appearanceDefaults, display: 'Raw point' } },
  'Filtered point': { ...defaultConfig, appearance: { ...appearanceDefaults, display: 'Filtered point' } },
  Invisible: { ...defaultConfig, appearance: { ...appearanceDefaults, display: 'Invisible' } },
}
