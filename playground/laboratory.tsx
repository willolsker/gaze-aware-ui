import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AttentionRuntime } from '../attention/runtime'
import { AttentionFields } from '../attention/attention-fields'
import { CameraSource } from '../attention/adapters/camera'
import { identity } from '../attention/adapters/calibration'
import { pointerSource, replaySource, scenarios, syntheticSource, validRecording, type Scenario } from '../attention/adapters/sources'
import type { Point } from '../attention/engine'
import type { Rect } from '../attention/spatial'
import { ContinuousCalibration } from './ContinuousCalibration'
import {fitSession} from '../attention/calibration/fit'
import {isSession,type CalibrationSession } from '../attention/calibration/session'
import { serializeFullSession, type FullCalibrationSession } from '../attention/calibration/full-session'
import { validNoise,type NoiseModel,type CalibrationProfile } from '../attention/calibration/profile'
import { ConfigurationPanel } from './ConfigurationPanel'
import { defaultConfig, type LabConfig, type Scene } from './presets'
import { diagnosticsDefaults, FieldRenderer } from './renderer'
import './laboratory.css'

const profileKey='fieldwork.continuous.v1'
function savedProfile():CalibrationProfile|null {
  try {
    const p=JSON.parse(localStorage.getItem(profileKey)??'null')
    return p?.version===1 && p.accepted===true && p.width===innerWidth && p.height===innerHeight &&
      p.validation && Number.isFinite(p.validation.medianPx) && Number.isFinite(p.coverage) &&
      Array.isArray(p.transform) && p.transform.length===6 && p.transform.every(Number.isFinite) && validNoise(p) ? p as CalibrationProfile:null
  } catch {return null}
}

type Mode = 'Pointer' | 'Camera' | 'Synthetic' | 'Replay' | 'Off'
interface Viewport { width: number; height: number }
const runtime = new AttentionRuntime()
const lab = new AttentionFields()
runtime.fields = lab
const viewport = () => ({ width: Math.max(1, innerWidth), height: Math.max(1, innerHeight) })
const screen = { x: 0, y: 0, w: 1, h: 1 }

function download(name: string, contents: unknown) {
  downloadJSON(name, JSON.stringify(contents, null, 2))
}

function downloadJSON(name: string, json: string) {
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function recordingViewport(value: unknown): Viewport | null {
  if (!value || typeof value !== 'object' || !('width' in value) || !('height' in value)) return null
  const { width, height } = value
  if (typeof width !== 'number' || typeof height !== 'number' ||
      !Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1 ||
      width / height < .1 || width / height > 10) return null
  return { width, height }
}

function Laboratory() {
  const [mode, setMode] = useState<Mode>('Pointer')
  const [scenario, setScenario] = useState<Scenario>('Stationary fixation')
  const [revision, setRevision] = useState(0)
  const [config, setConfig] = useState(defaultConfig)
  const [scene, setScene] = useState<Scene>('Blank')
  const [diagnostics, setDiagnostics] = useState(diagnosticsDefaults)
  const [open, setOpen] = useState(false)
  const [hidden, setHidden] = useState(false)
  const [exclude, setExclude] = useState(true)
  const [notice, setNotice] = useState('')
  const [ready, setReady] = useState(false)
  const [procedure, setProcedure] = useState<true | null>(null)
  const [shortFinalHold, setShortFinalHold] = useState(false)
  const [reversalProbes, setReversalProbes] = useState(() => new URLSearchParams(location.search).get('calibration') === 'reversals')
  const [coherentSettling, setCoherentSettling] = useState(false)
  const [result,setResult]=useState<CalibrationProfile|null>(savedProfile)
  const [fullSession, setFullSession] = useState<FullCalibrationSession | null>(null)
  const traceFile=useRef<HTMLInputElement>(null)
  const calibrationTrace=useRef<CalibrationSession|null>(null)
  const takeNoise=useRef<NoiseModel|null>(null)
  const [recording, setRecording] = useState(false)
  const [takeSize, setTakeSize] = useState(0)
  const camera = useRef<CameraSource | null>(null)
  const takeViewport = useRef<Viewport | null>(null)
  const seekAt = useRef(0)
  const actual = useRef(viewport())
  const surface = useRef<HTMLCanvasElement>(null)
  const overlay = useRef<HTMLCanvasElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const exclusion = useRef<Rect | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const status = useRef<HTMLOutputElement>(null)
  const metrics = useRef<HTMLOutputElement>(null)
  const settingsButton = useRef<HTMLButtonElement>(null)
  const activeView = useRef({ config, scene, diagnostics, hidden, procedure })
  const restart = (time = 0) => {
    seekAt.current = time
    setRevision(n => n + 1)
  }

  useLayoutEffect(() => {
    activeView.current = { config, scene, diagnostics, hidden, procedure }
  }, [config, scene, diagnostics, hidden, procedure])
  const renderConfig = useCallback(() => structuredClone({
    ...activeView.current, excludeRect: exclusion.current,
  }), [])

  const finishRecording = useCallback(() => {
    runtime.recording = false
    setRecording(false)
    setTakeSize(runtime.clip.length)
  }, [])

  const changeSource = (next: Mode) => {
    setNotice('')
    seekAt.current = 0
    if (mode === next) restart()
    setMode(next)
  }

  useEffect(() => {
    let live = true
    finishRecording()
    setReady(false)
    setProcedure(null)
    lab.suspended = false
    lab.inference.noise=mode==='Replay'?takeNoise.current:null
    const size = mode === 'Replay' && takeViewport.current ? takeViewport.current : actual.current
    lab.aspect = size.width / size.height
    if (mode === 'Camera') {
      const source = new CameraSource({
        status: message => { if (live) setNotice(message) },
        ready: () => {
          if (live) {
            setReady(true)
            const saved=savedProfile()
            if(saved){
              source.transform=[...saved.transform]
              lab.inference.noise=saved
              setNotice('Saved calibration applied.')
            }else startCalibration()

          }
        },
        fail: message => {
          if (live) {
            setMode('Pointer')
            setNotice('Camera unavailable. ' + message + ' Pointer input resumed.')
          }
        },
      })
      camera.current = source
      runtime.use(source)
    } else if (mode === 'Synthetic') {
      setNotice('')
      runtime.use(syntheticSource(scenario, () => screen))
    } else if (mode === 'Replay') {
      setNotice('')
      runtime.use(replaySource(runtime.clip, () => {
        if (live) setNotice('Replay complete. Restart to compare settings.')
      }), seekAt.current)
    } else {
      runtime.use(mode === 'Pointer' ? pointerSource() : null)
    }
    return () => {
      live = false
      runtime.destroy()
      camera.current = null
    }
  }, [mode, scenario, revision, finishRecording])

  useLayoutEffect(() => {
    function measure() {
      const r = menu.current?.getBoundingClientRect()
      exclusion.current = r && !hidden && exclude
        ? { x: r.left / innerWidth, y: r.top / innerHeight, w: r.width / innerWidth, h: r.height / innerHeight }
        : null
    }
    measure()
    const observer = new ResizeObserver(measure)
    if (menu.current) observer.observe(menu.current)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [open, hidden, exclude])

  useEffect(() => {
    const renderer = new FieldRenderer(surface.current!, overlay.current!)
    let density = 0, aspect = 0, width = 0, height = 0
    let frames = 0, paintSum = 0, reportAt = performance.now()
    let previousEpisode = 0, previousCenter: Point | null = null, previousVariance = 0
    runtime.excludeSample = sample => {
      const r = exclusion.current, p = sample.point
      return Boolean(runtimeMode.current !== 'Replay' && r && p &&
        p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h)
    }
    const stop = runtime.subscribe(() => {
      const start = performance.now(), current = activeView.current
      const size = actual.current
      if (width !== size.width || height !== size.height || density !== devicePixelRatio || aspect !== lab.aspect) {
        width = size.width
        height = size.height
        density = devicePixelRatio
        aspect = lab.aspect
        renderer.resize(width, height, density, aspect)
      }
      renderer.draw(runtime, current.config.appearance, current.diagnostics, current.scene,
        current.hidden, current.procedure !== null)
      paintSum += performance.now() - start
      frames++
      if (start - reportAt < 500) return
      const fps = Math.round(1000 * frames / (start - reportAt))
      const s = runtime.engine.state, inference = lab.inference
      if (status.current) status.current.textContent = s.status + (s.hz > 0 ? ' · ' + Math.round(s.hz) + ' Hz' : '')
      if (metrics.current && !current.hidden) {
        const fields = lab.dynamics.fields, active = inference.active, field = active ? fields.at(-1) : undefined
        const elapsed = runtime.clock()
        const age = Number.isFinite(inference.lastObservation) ? Math.max(0, elapsed - inference.lastObservation) : NaN
        const variance = field ? field.covariance.xx + field.covariance.yy : 0
        const same = field && previousCenter && previousEpisode === field.episode.id
        const movement = same ? Math.hypot(field.center.x - previousCenter!.x, field.center.y - previousCenter!.y) * height : NaN
        metrics.current.textContent = [
          fps + ' fps · ' + Math.round(s.hz) + ' samples/s',
          'Draw submission ' + (paintSum / frames).toFixed(2) + ' ms · runtime ' + runtime.cost.toFixed(2) + ' ms',
          'Sample age ' + (Number.isNaN(age) ? '—' : Math.round(age) + ' ms'),
          (active ? 1 : 0) + ' active · ' + (fields.length - (active ? 1 : 0)) + ' fading · ' + inference.confirmed + ' confirmed',
          'Acquisition ' + (inference.confirmed ? Math.round(inference.acquisition) + ' ms' : '—'),
          'Episode age ' + (active ? Math.round(elapsed - active.confirmedAt!) + ' ms' : '—') +
            ' · last lifetime ' + (inference.lastLifetime ? Math.round(inference.lastLifetime) + ' ms' : '—'),
          'Center shift / ' + Math.round(start - reportAt) + ' ms · ' + (same ? movement.toFixed(2) + ' px' : '—'),
          'Combined variance change · ' + (same ? ((variance - previousVariance) * 10000).toFixed(2) + ' vh²' : '—'),
          ...(runtimeMode.current === 'Synthetic' && scenarioRef.current === 'Stationary fixation'
            ? ['Extra stationary episodes · ' + Math.max(0, inference.confirmed - 1)] : []),
        ].join('\n')
        previousEpisode = field?.episode.id ?? 0
        previousCenter = field ? { ...field.center } : null
        previousVariance = variance
      }
      if (!runtime.recording && recordingFlag.current) finishRecording()
      reportAt = start
      frames = paintSum = 0
    })
    return () => { stop(); runtime.excludeSample = null }
  }, [finishRecording])

  const runtimeMode = useRef(mode)
  const scenarioRef = useRef(scenario)
  const recordingFlag = useRef(recording)
  useLayoutEffect(() => {
    runtimeMode.current = mode
    scenarioRef.current = scenario
    recordingFlag.current = recording
  }, [mode, scenario, recording])

  useEffect(() => {
    const resized = () => {
      const size = viewport()
      if (size.width === actual.current.width && size.height === actual.current.height) return
      actual.current = size
      if (runtimeMode.current === 'Replay' && takeViewport.current) return
      const wasRecording = runtime.recording
      finishRecording()
      lab.aspect = size.width / size.height
      lab.reset(runtime.clock())
      if (camera.current) {
        camera.current.transform = [...identity]
        lab.inference.noise=null
        lab.suspended = false
        setProcedure(null)
        setNotice('Viewport changed. Repeat calibration for this size.')
      } else if (wasRecording) setNotice('Viewport changed. The take ended at its original dimensions.')
      if (runtimeMode.current === 'Replay') setRevision(n => n + 1)
    }
    const key = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || activeView.current.procedure) return
      if (event.key === 'Escape' && activeView.current.hidden) {
        setHidden(false)
        requestAnimationFrame(() => settingsButton.current?.focus())
        return
      }
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return
      if (event.key.toLowerCase() === 'h') {
        setHidden(!activeView.current.hidden)
        if (activeView.current.hidden) requestAnimationFrame(() => settingsButton.current?.focus())
      }
    }
    const stop = () => runtime.destroy()
    const restore = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      if (runtimeMode.current === 'Camera') setMode('Pointer')
      setRevision(n => n + 1)
    }
    window.addEventListener('resize', resized)
    window.addEventListener('keydown', key)
    window.addEventListener('pagehide', stop)
    window.addEventListener('pageshow', restore)
    return () => {
      window.removeEventListener('resize', resized)
      window.removeEventListener('keydown', key)
      window.removeEventListener('pagehide', stop)
      window.removeEventListener('pageshow', restore)
    }
  }, [finishRecording])

  function changeConfig(next: LabConfig, reset = false) {
    setConfig(next)
    if (!reset && next.confirmationRate === config.confirmationRate && JSON.stringify(next.episode) === JSON.stringify(config.episode) &&
        JSON.stringify(next.field) === JSON.stringify(config.field)) return
    lab.inference.confirmationRate = next.confirmationRate
    lab.configure(next.episode, next.field, runtime.clock())
    if (mode === 'Replay' || mode === 'Synthetic') restart()
  }

  function startCalibration() {
    setOpen(false)
    setScene('Blank')
    finishRecording()
    lab.suspended = true
    lab.reset(runtime.clock())
    setProcedure(true)
  }

  const closeCalibration = useCallback((message?: string) => {
    lab.reset(runtime.clock())
    lab.suspended = false
    setProcedure(null)
    if (message) setNotice(message)
  }, [])

  const cancelCalibration=useCallback(()=>{
    closeCalibration('Calibration interrupted. Repeat when ready.')
    setOpen(true)
  },[closeCalibration])
  const completeCalibration=useCallback((s:CalibrationSession,p:CalibrationProfile)=>{
    calibrationTrace.current=s
    setResult(p)
    if(p.accepted && camera.current){
      camera.current.transform=[...p.transform]
      lab.inference.noise=p
      try {localStorage.setItem(profileKey,JSON.stringify(p))}catch {/* Export remains available. */}
      closeCalibration('Calibration applied.')
    }else{
      closeCalibration('Tracking was inconsistent. Previous mapping retained. Repeat calibration when ready.')
      setOpen(true)
    }
  },[closeCalibration])
  const duration = ((runtime.clip.at(-1)?.t ?? 0) - (runtime.clip[0]?.t ?? 0)) / 1000
  return <div className="laboratory" style={{ background: config.appearance.background }}>
    <canvas ref={surface} aria-hidden="true"/>
    <canvas ref={overlay} aria-hidden="true"/>
    {!hidden && <div className="lab-menu" ref={menu}>
      <button className="lab-trigger" type="button" ref={settingsButton} aria-expanded={open}
        aria-controls="lab-settings" title="Settings · H hides the interface" onClick={() => setOpen(!open)}>
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M2 4h12M2 8h12M2 12h12" stroke="currentColor"/>
          <path d="M5 2v4m6 0v4m-5 0v4" stroke="currentColor" strokeWidth="1.6"/>
        </svg>Settings
      </button>
      {open && <section className="lab-panel" id="lab-settings" aria-label="Laboratory settings">
        <ConfigurationPanel config={config} change={changeConfig}
          appearance={patch => setConfig(value => ({ ...value, appearance: { ...value.appearance, ...patch } }))}
          diagnostics={diagnostics} setDiagnostics={setDiagnostics} scene={scene} setScene={setScene}
          metrics={<output ref={metrics} className="lab-metrics"/>}
          exportConfig={() => download('fieldwork-settings.json', { version: 1, ...config, scene, diagnostics })}
          input={<>
            <label className="lab-row">Input source<select value={mode} onChange={e => changeSource(e.target.value as Mode)}>
              {(['Pointer', 'Camera', 'Synthetic', 'Replay', 'Off'] as const).map(m =>
                <option key={m} disabled={m === 'Replay' && !takeSize}>{m}</option>)}
            </select></label>
            {mode === 'Synthetic' && <label className="lab-row">Sequence
              <select value={scenario} onChange={e => setScenario(e.target.value as Scenario)}>
                {scenarios.map(s => <option key={s}>{s}</option>)}
              </select>
            </label>}
            <div className="lab-status"><output ref={status}>Waiting</output>{notice && <p role="status">{notice}</p>}</div>
            {mode === 'Camera' && ready && <div className="lab-actions">
              <button onClick={startCalibration}>Repeat calibration</button>
              <label className="lab-check"><input type="checkbox" checked={shortFinalHold}
                onChange={e => setShortFinalHold(e.target.checked)}/>Short final hold</label>
            </div>}
            <details><summary>Calibration measurements</summary>
              <label className="lab-check"><input type="checkbox" checked={reversalProbes}
                onChange={e => setReversalProbes(e.target.checked)}/>Add slow and fast reversals to the next recording</label>
              <label className="lab-check"><input type="checkbox" checked={coherentSettling}
                onChange={e => setCoherentSettling(e.target.checked)}/>Require stable gaze before fitting each hold on the next recording</label>
              <button onClick={()=>traceFile.current?.click()}>Refit recording</button>
              <input hidden ref={traceFile} type="file" accept=".json,application/json" onChange={async e=>{
                const file=e.target.files?.[0]
                e.target.value=''
                if(!file)return
                try {
                  if(file.size>24e6)throw Error()
                  const s=JSON.parse(await file.text())
                  if(!isSession(s))throw Error()
                  const p=fitSession(s)
                  calibrationTrace.current=s
                  setResult(p)
                  setNotice('Recording refitted for inspection.')
                }catch{setNotice('Choose a Fieldwork calibration recording.')}
              }}/>
              {fullSession && <div className="lab-actions">
                <button onClick={() => downloadJSON('fieldwork-full-session.json', serializeFullSession(fullSession))}>
                  Export full session
                </button>
              </div>}
              {result && <>
              <p className="lab-status">{result.accepted?'Accepted':'Insufficient evidence'} · {result.lagMs} ms apparent lag · {Math.round(result.coverage*100)}% grid coverage<br/>
                Held-out median error {result.validation.medianPx?.toFixed(1)??'—'} px across {result.validation.count} samples</p>
              {!!result.issues?.length && <ul>{result.issues.map(issue => <li key={issue}>{issue}</li>)}</ul>}
              {result.diagnostics?.reversals?.map(r => <p className="lab-status" key={r.speed}>
                {r.speed === 'slow' ? 'Slow' : 'Fast'} reversal · {r.estimate.lagMs === null ? 'Timing unresolved' : `First-pass offset ${r.estimate.lagMs} ms`}
                {r.repeatZeroErrorPx !== null && r.repeatLockedErrorPx !== null &&
                  ` · Repeat motion error ${r.repeatZeroErrorPx.toFixed(1)} px at zero, ${r.repeatLockedErrorPx.toFixed(1)} px at that offset`}
              </p>)}
              <pre className="lab-metrics" style={{maxHeight:240,overflow:'auto'}}>{JSON.stringify(result,null,2)}</pre>
              <div className="lab-actions"><button onClick={()=>download('fieldwork-profile.json',result)}>Export profile</button>
                {calibrationTrace.current && <button onClick={()=>download('fieldwork-calibration.json',calibrationTrace.current)}>Export calibration recording</button>}
              </div>
              </>}
            </details>
            {mode === 'Replay' && <form onSubmit={event => {
              event.preventDefault()
              const seconds = new FormData(event.currentTarget).get('position')
              restart(Math.min(duration, Math.max(0, Number(seconds))) * 1000)
            }}>
              <label className="lab-row">Seek position (s)
                <input name="position" type="number" min="0" max={duration} step="any"
                  key={revision} defaultValue={Number((seekAt.current / 1000).toFixed(3))}/>
              </label>
              <div className="lab-actions">
                <button type="button" onClick={() => restart()}>Restart replay</button>
                <button type="submit" disabled={duration <= 0}>Seek replay</button>
              </div>
            </form>}
          </>}
          recording={<>
            <label className="lab-check"><input type="checkbox" checked={exclude}
              onChange={e => setExclude(e.target.checked)}/>Exclude settings from live fields and takes</label>
            <div className="lab-actions">
              <button disabled={mode === 'Off' || mode === 'Replay'} onClick={() => {
                if (recording) { finishRecording(); setNotice('Take ready.') }
                else {
                  takeViewport.current = { ...actual.current }
                  const noise=lab.inference.noise
                  takeNoise.current=noise?{global:noise.global,cells:noise.cells,support:noise.support,independentMs:noise.independentMs}:null
                  runtime.startRecording()
                  setTakeSize(0)
                  setRecording(true)
                  setNotice('Recording calibrated observations.')
                }
              }}>{recording ? 'Stop recording' : 'Record take'}</button>
              <button disabled={!takeSize || recording} onClick={() => changeSource('Replay')}>Replay take</button>
              <button disabled={!takeSize || recording} onClick={() => download('fieldwork-take.json',
                { version: 1, viewport: takeViewport.current, noise: takeNoise.current, samples: runtime.clip })}>Export take</button>
              <button disabled={recording} onClick={() => file.current?.click()}>Import take</button>
              <input type="file" hidden ref={file} accept="application/json,.json" onChange={async e => {
                const selected = e.target.files?.[0]
                e.target.value = ''
                if (!selected) return
                try {
                  if (selected.size > 12e6) throw new Error('Take too large')
                  const take = JSON.parse(await selected.text())
                  if (take?.version !== 1 || !validRecording(take.samples)) throw new Error('Invalid take')
                  takeNoise.current=validNoise(take.noise)?take.noise:null
                  runtime.clip = take.samples
                  takeViewport.current = recordingViewport(take.viewport)
                  setTakeSize(take.samples.length)
                  changeSource('Replay')
                } catch { setNotice('Choose a valid Fieldwork version 1 take.') }
              }}/>
            </div>
            {takeSize > 0 && <p className="lab-status">{takeSize.toLocaleString()} observations in memory</p>}
          </>}/>
      </section>}
    </div>}
    {procedure && camera.current && <ContinuousCalibration camera={camera.current} runtime={runtime}
      color={config.appearance.color} shortFinalHold={shortFinalHold} reversalProbes={reversalProbes}
      coherentSettling={coherentSettling} finish={completeCalibration} cancel={cancelCalibration}
      publishSession={setFullSession} renderConfig={renderConfig}/>}
  </div>
}

createRoot(document.getElementById('root')!).render(<Laboratory/>)
