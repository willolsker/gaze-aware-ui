import type { CameraTrace } from '../adapters/camera.ts'
import type { Attention } from '../engine.ts'
import type { RuntimeObservationTrace } from '../runtime.ts'
import { emptyFitTrace, fitSession, type FitTrace } from './fit.ts'
import type { CalibrationProfile, NoiseModel } from './profile.ts'
import type { continuousScorePlan } from './score.ts'
import { isSession, type CalibrationSession } from './session.ts'

export const calibrationImplementationVersion = 'fieldwork-calibration-2026-12-10.1'

export interface StimulusSubmission {
  recordingFrame: number
  animationFrameAt: number | null
  submittedAt: number
  styles: { left: string; top: string; core: string; halo: string; forward: string; backward: string }
  layout: { measuredAt: number; x: number; y: number; width: number; height: number; pixelRatio: number } | null
}

export interface FullCalibrationSession {
  kind: 'fieldwork-full-calibration'
  version: 1
  calibrationImplementationVersion: string
  trackerVersion: string
  clock: { unit: 'ms'; windowTimeOrigin: number; runtimeOrigin: number }
  outcome: 'accepted' | 'rejected' | 'interrupted' | 'fit-error'
  endedAt: number
  error?: string
  priorProfile: NoiseModel | CalibrationProfile | null
  recording: Extract<CalibrationSession, { version: 2 }>
  stimulus: { planned: ReturnType<typeof continuousScorePlan>; submissions: StimulusSubmission[] }
  camera: CameraTrace
  live: {
    renderConfig: unknown
    observations: RuntimeObservationTrace[]
    ticks: { t: number; raw: Attention['raw']; filtered: Attention['position']; estimate: Attention['estimate'];
      inferenceSuspended: boolean; canvasFields: 'suppressed-by-calibration' }[]
  }
  fitTrace: FitTrace | null
  profile: CalibrationProfile | null
}

const tag = '$fieldwork'
const typedArrays = {
  Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array,
  Float32Array, Float64Array,
}

/** JSON round-trips finite binary64 values. Tag values plain JSON would coerce or omit. */
export function serializeFullSession(session: FullCalibrationSession) {
  const wrappers = new WeakSet<object>()
  const wrap = (type: string, value?: unknown) => {
    const wrapper = { [tag]: type, ...(value === undefined ? {} : { value }) }
    wrappers.add(wrapper)
    return wrapper
  }
  return JSON.stringify(session, (_, value: unknown) => {
    if (typeof value === 'number' && (!Number.isFinite(value) || Object.is(value, -0))) {
      return wrap(Object.is(value, -0) ? '-0' : String(value))
    }
    if (value === undefined) return wrap('undefined')
    if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
      const data = value as InstanceType<typeof typedArrays[keyof typeof typedArrays]>
      return wrap(data.constructor.name, Array.from(data))
    }
    if (value && typeof value === 'object' && Object.hasOwn(value, tag) && !wrappers.has(value)) {
      return wrap('object', Object.entries(value))
    }
    return value
  })
}

export function decodeFullSession(value: unknown): unknown {
  function restore(value: unknown): unknown {
    if (!value || typeof value !== 'object') return value
    if (Array.isArray(value)) return value.map(restore)
    if (tag in value) {
      const { [tag]: type, value: payload } = value as { [tag]: string; value?: unknown }
      switch (type) {
        case '-0': return -0
        case 'NaN': return NaN
        case 'Infinity': return Infinity
        case '-Infinity': return -Infinity
        case 'undefined': return undefined
        case 'object': return Object.fromEntries(restore(payload) as [string, unknown][])
        default: {
          if (!Object.hasOwn(typedArrays, type)) throw new Error('Unknown Fieldwork value encoding: ' + type)
          return new typedArrays[type as keyof typeof typedArrays](restore(payload) as number[])
        }
      }
    }
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, restore(item)]))
  }
  return restore(value)
}

export function isFullSession(value: unknown): value is FullCalibrationSession {
  if (!value || typeof value !== 'object') return false
  const s = value as Partial<FullCalibrationSession>
  return s.kind === 'fieldwork-full-calibration' && s.version === 1 && s.recording?.version === 2 &&
    (s.outcome === 'interrupted' || s.outcome === 'fit-error' || isSession(s.recording))
}

export function replayFullSession(s: FullCalibrationSession) {
  if (s.calibrationImplementationVersion !== calibrationImplementationVersion) {
    throw new Error('Use the Fieldwork calibration implementation ' + s.calibrationImplementationVersion + ' to verify this session.')
  }
  if (!isSession(s.recording)) throw new Error('This session has no valid replay input.')
  const fitTrace = emptyFitTrace()
  const profile = fitSession(s.recording, { trace: fitTrace })
  return { profile, fitTrace }
}
