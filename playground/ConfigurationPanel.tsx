import type { ReactNode } from 'react'
import { confirmationRates, type ConfirmationRate, type EpisodeConfig } from '../attention/episodes'
import type { FieldConfig } from '../attention/field-dynamics'
import { displayCeiling, type Diagnostics } from './renderer'
import { presets, type Display, type LabConfig, type Scene } from './presets'

type Parameters<T> = [keyof T, string, number, number, number][]
const inference: Parameters<EpisodeConfig> = [
  ['capture', 'Capture radius (vh)', 2, 25, 0.5],
  ['departure', 'Departure radius (vh)', 2, 35, 0.5],
  ['confirmation', 'Acquisition evidence (ms)', 30, 450, 10],
  ['departureDelay', 'Replacement evidence (ms)', 30, 500, 10],
  ['quality', 'Minimum quality (%)', 1, 100, 1],
  ['blinkTolerance', 'Blink tolerance (ms)', 80, 900, 10],
  ['trackingTimeout', 'Loss timeout (ms)', 250, 1800, 10],
  ['noiseFloor', 'Measurement floor (vh)', .5, 8, 0.1],
  ['adaptation', 'Statistical convergence (ms)', 100, 1800, 10],
]
const dynamics: Parameters<Omit<FieldConfig, 'isotropic' | 'departureDimming' | 'provisionalField'>> = [
  ['emergence', 'Emergence (ms)', 50, 1500, 10],
  ['centroid', 'Centroid convergence (ms)', 150, 3500, 10],
  ['covariance', 'Shape convergence (ms)', 150, 4000, 10],
  ['dissipation', 'Dissipation (ms)', 250, 5000, 10],
  ['minExtent', 'Minimum extent (vh)', 2, 15, 0.1],
  ['maxExtent', 'Maximum extent (vh)', 4, 23, 0.1],
  ['initialExtent', 'Initial extent (vh)', 3, 23, 0.1],
  ['diffusion', 'Retirement diffusion (vh)', 0, 10, 0.1],
  ['diffusionTime', 'Diffusion convergence (ms)', 250, 6000, 10],
]

function Numeric({ label, value, min, max, step, update }: {
  label: string; value: number; min: number; max: number; step: number; update: (value: number) => void
}) {
  const displayed = Number(value.toFixed(2))
  return <label className="lab-row">{label}
    <input type="number" min={min} max={max} step={step} key={displayed} defaultValue={displayed}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
      onBlur={e => {
        const next = e.currentTarget.valueAsNumber
        const clamped = Number.isFinite(next) ? Math.min(max, Math.max(min, next)) : displayed
        e.currentTarget.value = String(clamped)
        if (clamped !== displayed) update(clamped)
      }}/>
  </label>
}

const overlays: [keyof Diagnostics, string][] = [
  ['raw', 'Raw calibrated gaze'], ['filtered', 'Globally filtered gaze'],
  ['statistics', 'Episode centroids and dispersion'], ['candidate', 'Candidate capture boundary'],
  ['history', 'Recent observations'], ['metrics', 'Measurements'],
]

const scenes: Scene[] = ['Blank', 'Single target', 'Alternating targets', 'Fixation grid']

export function ConfigurationPanel({ config, change, appearance, diagnostics, setDiagnostics,
  scene, setScene, input, recording, metrics, exportConfig }: {
  config: LabConfig
  change: (config: LabConfig, reset?: boolean) => void
  appearance: (patch: Partial<LabConfig['appearance']>) => void
  diagnostics: Diagnostics
  setDiagnostics: (value: Diagnostics) => void
  scene: Scene
  setScene: (value: Scene) => void
  input: ReactNode
  recording: ReactNode
  metrics: ReactNode
  exportConfig: () => void
}) {
  const activePreset = Object.keys(presets).find(name => JSON.stringify(presets[name]) === JSON.stringify(config))
  return <>
    {input}
    <label className="lab-row">Preset
      <select value={activePreset ?? ''} onChange={e => change(presets[e.target.value])}>
        <option value="" disabled>Custom</option>
        {Object.keys(presets).map(name => <option key={name}>{name}</option>)}
      </select>
    </label>
    <details><summary>Episode inference</summary>
      <label className="lab-row">Confirmation rate<select value={config.confirmationRate}
        onChange={e => change({ ...config, confirmationRate: e.target.value as ConfirmationRate })}>
        {confirmationRates.map(rate => <option key={rate} value={rate}>{rate[0].toUpperCase() + rate.slice(1)}</option>)}
      </select></label>
      {inference.map(([key, label, min, max, step]) => {
        const scale = label.includes('(ms)') ? 1 : 100
        return <Numeric key={key} {...{ label, min, max, step }} value={config.episode[key] * scale}
          update={value => change({ ...config, episode: { ...config.episode, [key]: value / scale } })}/>
      })}
    </details>
    <details><summary>Field dynamics</summary>
      {dynamics.map(([key, label, min, max, step]) => {
        const scale = label.includes('(ms)') ? 1 : 100
        return <Numeric key={key} {...{ label, min, max, step }} value={config.field[key] * scale}
          update={value => change({ ...config, field: { ...config.field, [key]: value / scale } })}/>
      })}
      <label className="lab-check"><input type="checkbox" checked={config.field.departureDimming}
        onChange={e => change({ ...config, field: { ...config.field, departureDimming: e.target.checked } })}/>Dim on sustained departure</label>
      <label className="lab-check"><input type="checkbox" checked={config.field.provisionalField}
        onChange={e => change({ ...config, field: { ...config.field, provisionalField: e.target.checked } })}/>Show provisional field</label>
    </details>
    <details><summary>Appearance</summary>
      <label className="lab-row">Display<select value={config.appearance.display}
        onChange={e => appearance({ display: e.target.value as Display })}>
        {(['Fields', 'Raw point', 'Filtered point', 'Invisible'] as const).map(v => <option key={v}>{v}</option>)}
      </select></label>
      <label className="lab-row">Field color<input type="color" value={config.appearance.color}
        onChange={e => appearance({ color: e.target.value })}/></label>
      <label className="lab-row">Background<input type="color" value={config.appearance.background}
        onChange={e => appearance({ background: e.target.value })}/></label>
      <Numeric label="Maximum opacity (%)" value={config.field.maxOpacity * 100}
        min={1} max={displayCeiling * 100} step={1}
        update={value => change({ ...config, field: { ...config.field, maxOpacity: value / 100 } })}/>
      <Numeric label="Gradient softness" value={config.appearance.softness} min={.65} max={1.35} step={.05}
        update={softness => appearance({ softness })}/>
      <label className="lab-check"><input type="checkbox" checked={config.field.isotropic}
        onChange={e => change({ ...config, field: { ...config.field, isotropic: e.target.checked } })}/>Isotropic fields</label>
      <label className="lab-check"><input type="checkbox" checked={config.appearance.contours}
        onChange={e => appearance({ contours: e.target.checked })}/>Field contours</label>
      <label className="lab-row">Scene<select value={scene} onChange={e => setScene(e.target.value as Scene)}>
        {scenes.map(s => <option key={s}>{s}</option>)}
      </select></label>
    </details>
    <details><summary>Diagnostics</summary>
      {overlays.map(([key, label]) => <label key={key} className="lab-check">
        <input type="checkbox" checked={diagnostics[key]}
          onChange={e => setDiagnostics({ ...diagnostics, [key]: e.target.checked })}/>{label}
      </label>)}
      {diagnostics.metrics && metrics}
    </details>
    <details><summary>Recording and replay</summary>{recording}</details>
    <div className="lab-actions">
      <button onClick={() => change(presets.Covariance, true)}>Reset settings</button>
      <button onClick={exportConfig}>Export settings</button>
    </div>
    <div className="lab-shortcut"><kbd>H</kbd> Hide interface</div>
  </>
}
