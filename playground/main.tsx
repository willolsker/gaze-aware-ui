import {useState,useRef,useEffect,useCallback,type ReactNode} from 'react'
import {createRoot} from 'react-dom/client'
import {AttentionRuntime,viewportRect} from '../attention/runtime'
import {defaults} from '../attention/engine'
import {AttentionProvider,useGaze} from '../attention/react'
import {CameraSource} from '../attention/adapters/camera'
import {identity} from '../attention/adapters/calibration'
import {pointerSource,replaySource,scenarios,syntheticSource,validRecording,type Scenario} from '../attention/adapters/sources'
import {experiments} from './experiments'
import {Icon,Mark} from './icons'
import {Specimen} from './specimens'
import {Overlay,Timeline} from './diagnostics'
import {Calibration,type Procedure} from './calibrate'
import './style.css'

type Mode='Pointer'|'Simulation'|'Camera'|'Replay'|'Off'
const rt=new AttentionRuntime()
function Dialog({title,close,children}:{title:string;close:()=>void;children:ReactNode}){
 const ref=useRef<HTMLDialogElement>(null)
 useEffect(()=>{const el=ref.current!;el.showModal();return ()=>el.close()},[])
 return <dialog ref={ref} onCancel={close} onClick={e=>{if(e.target===ref.current)close()}}><section><header><h2>{title}</h2><button autoFocus onClick={close} aria-label="Close" className="icon-btn"><Icon name="close"/></button></header>{children}</section></dialog>
}
function Metrics({mode,paused}:{mode:Mode;paused:boolean}){
 const runtime=useGaze(),ref=useRef<HTMLDivElement>(null)
 useEffect(()=>{
   let last=-1000
   const render=()=>{
     const s=runtime.engine.state
     if(!ref.current || performance.now()-last<100)return
     last=performance.now()
     const cells=ref.current.querySelectorAll('output')
     const values=[paused?'Paused':mode==='Off'?'Off':mode==='Pointer'&&!s.position?'Pointer idle':s.status,s.reliability.toFixed(2),String(s.modes.length).padStart(2,'0'),s.hz>0?Math.round(s.hz)+' Hz':'—']
     cells.forEach((el,i)=>{el.textContent=values[i]})
   };render();return runtime.subscribe(render)
 },[runtime,mode,paused])
 return <div className="metrics" ref={ref}><div><small>Tracking state</small><b><i className={'status-dot '+(paused||mode==='Off'?'muted':'')}/><output>Waiting</output></b></div><div><small>Reliability</small><output>0.00</output></div><div><small>Attention modes</small><output>00</output></div><div><small>Sample rate</small><output>—</output></div><Timeline small/></div>
}
function DebugValues(){
 const ref=useRef<HTMLOutputElement>(null),runtime=useGaze()
 useEffect(()=>{let at=-1000
   return runtime.subscribe(()=>{if(!ref.current||performance.now()-at<150)return;at=performance.now()
     const s=runtime.engine.state;ref.current.textContent='Fixation '+s.fixation.toFixed(2)+'   ·   Coherence '+s.coherence.toFixed(2)+'   ·   Input delay '+Math.round(s.latency)+' ms   ·   Engine + regions '+runtime.cost.toFixed(2)+' ms'
   })
 },[runtime])
 return <output ref={ref} className="debug-values"/>
}
function StageCoordinates(){
 const runtime=useGaze(),ref=useRef<HTMLOutputElement>(null)
 useEffect(()=>{let last=0;return runtime.subscribe(()=>{if(performance.now()-last<80||!ref.current)return;last=performance.now()
   const p=runtime.engine.state.estimate
   ref.current.textContent=p?'X '+p.x.toFixed(2)+'  /  Y '+p.y.toFixed(2):'X —  /  Y —'
 })},[runtime])
 return <output ref={ref}>X —  /  Y —</output>
}
function App(){
 const [index,setIndex]=useState(0),[mode,setMode]=useState<Mode>('Pointer'),[scenario,setScenario]=useState<Scenario>('Stationary fixation')
 const [sourceTab,setSourceTab]=useState(false),[paused,setPaused]=useState(false),[overlay,setOverlay]=useState(false),[inspect,setInspect]=useState(false)
 const [config,setConfig]=useState({...defaults}),[guide,setGuide]=useState(false),[record,setRecord]=useState(false),[clipSize,setClipSize]=useState(0)
 const [compare,setCompare]=useState(false),[notice,setNotice]=useState(''),[camReady,setCamReady]=useState(false),[procedure,setProcedure]=useState<Procedure|null>(null)
 const [epoch,setEpoch]=useState(0),[wide,setWide]=useState(false)
 const cam=useRef<CameraSource|null>(null),stage=useRef<HTMLDivElement>(null),file=useRef<HTMLInputElement>(null)
 const exp=experiments[index]
 const restart=()=>setEpoch(n=>n+1)
 const recommendedSequence=(i:number):Scenario=>i===4||i===1?'Alternating attention':i===5?'Slow scan':'Stationary fixation'
 const switchMode=(m:Mode)=>{setNotice('');if(m==='Simulation')setScenario(recommendedSequence(index));setMode(m);if(m===mode)restart()}
 useEffect(()=>{
   let live=true
   setPaused(false);setRecord(false);setCamReady(false);setProcedure(null);setClipSize(rt.clip.length)
   if(mode==='Camera'){
     const camera=new CameraSource({status:m=>live&&setNotice(m),ready:()=>{if(live){setCamReady(true);setNotice('Coarse estimate · accuracy unvalidated')}},
       fail:m=>{if(live){setMode('Pointer');setNotice('Camera unavailable. '+m+' Pointer simulation is active.')}}})
     cam.current=camera;rt.use(camera)
   }else if(mode==='Simulation')rt.use(syntheticSource(scenario,()=>stage.current?viewportRect(stage.current):{x:0,y:0,w:1,h:1}))
   else if(mode==='Replay')rt.use(replaySource(rt.clip,()=>{if(live)setNotice('Replay complete. Restart to compare this take again.')}))
   else rt.use(mode==='Pointer'?pointerSource():null)
   return ()=>{live=false;rt.destroy();cam.current=null}
 },[mode,scenario,epoch])
 useEffect(()=>{
   const changed=()=>{if(cam.current){cam.current.transform=[...identity];setProcedure(null);setNotice('Viewport changed · validate or recalibrate the coarse estimate.')}}
   window.addEventListener('resize',changed)
   return ()=>window.removeEventListener('resize',changed)
 },[])
 useEffect(()=>{
   const stop=()=>rt.destroy(), restore=(e:PageTransitionEvent)=>{if(e.persisted){setMode(m=>m==='Camera'?'Pointer':m);setEpoch(n=>n+1)}}
   window.addEventListener('pagehide',stop);window.addEventListener('pageshow',restore)
   return ()=>{window.removeEventListener('pagehide',stop);window.removeEventListener('pageshow',restore)}
 },[])
 useEffect(()=>{if(!record)return;const timer=setInterval(()=>{if(!rt.recording){setRecord(false);setClipSize(rt.clip.length)}},400);return ()=>clearInterval(timer)},[record])
 useEffect(()=>{const esc=(e:KeyboardEvent)=>{if(e.key==='Escape')setWide(false)};window.addEventListener('keydown',esc);return ()=>window.removeEventListener('keydown',esc)},[])
 const closeCalibration=useCallback((m?:string)=>{setProcedure(null);if(m)setNotice(m)},[])
 function choose(i:number){
   setIndex(i);setSourceTab(false);setWide(false)
   if(mode==='Simulation'){setScenario(recommendedSequence(i));restart()}
 }
 function update<K extends keyof typeof config>(key:K,v:typeof config[K]){setConfig(c=>({...c,[key]:v}));rt.configure({[key]:v})}
 function toggleRecord(){
   if(record){rt.recording=false;setClipSize(rt.clip.length);setRecord(false);setNotice('Recorded '+rt.clip.length+' local observations.')}
   else{rt.startRecording();setClipSize(0);setRecord(true);setNotice('Recording normalized observations in memory.')}
 }
 function saveClip(){
   const url=URL.createObjectURL(new Blob([JSON.stringify({version:1,samples:rt.clip})],{type:'application/json'}))
   const a=document.createElement('a');a.href=url;a.download='fieldwork-take.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
 }
 return <><header className="mast"><div className="mast-inner"><a className="brand" href="#" onClick={e=>{e.preventDefault();choose(0);setGuide(false)}}><Mark/>Fieldwork</a><span className="brand-descr">Gaze interaction library</span><nav><button className="current" onClick={()=>{setGuide(false);setSourceTab(false)}}>Playground</button><button onClick={()=>setGuide(true)}><Icon name="guide" size={15}/>Field guide</button></nav></div></header>
 <main><div className="hero"><div><h1>Attention playground<span>.</span></h1><p>Explore how interfaces respond to where attention settles, shifts, and returns.</p></div>
 <label className="input-choice"><small>Input source</small><span><Icon name={mode==='Camera'?'camera':mode==='Pointer'?'pointer':'wave'} size={16}/><select aria-label="Input source" value={mode} onChange={e=>switchMode(e.target.value as Mode)}>{(['Pointer','Simulation','Camera','Replay','Off'] as Mode[]).map(m=><option key={m} disabled={m==='Replay'&&!clipSize} value={m}>{m==='Pointer'?'Pointer simulation':m==='Simulation'?'Synthetic sequence':m==='Camera'?'Webcam tracking':m==='Replay'?'Recorded take':'Tracking off'}</option>)}</select><Icon name="down" size={13}/></span></label></div>
 {(notice||mode==='Camera'||mode==='Simulation')&&<div className="source-info" role="status">{mode==='Simulation'&&<label>Sequence <select aria-label="Synthetic scenario" value={scenario} onChange={e=>setScenario(e.target.value as Scenario)}>{scenarios.map(s=><option key={s}>{s}</option>)}</select></label>}
 {notice&&<span>{notice}</span>}{mode==='Camera'&&<div className="actions">{camReady&&(['Offset','Calibrate','Validate'] as const).map(p=><button key={p} onClick={()=>{if(paused){rt.togglePause();setPaused(false)}setProcedure(p)}}>{p}</button>)}<button onClick={()=>switchMode('Pointer')}>Stop camera</button></div>}</div>}
 <div className="workbench"><aside className="rail"><h2>Primitive index <span>06</span></h2><div className="primitive-list">{experiments.map((x,i)=><button key={x.name} aria-pressed={i===index} className={index===i?'selected':''} onClick={()=>choose(i)}><Icon name={x.icon}/><span>{x.name}</span><small>{String(i+1).padStart(2,'0')}</small></button>)}</div>
 <div className="rail-tools"><h2>Tools</h2><button aria-pressed={inspect} onClick={()=>setInspect(!inspect)}><Icon name="wave"/>Signal inspector</button></div></aside>
 <section className={'workspace '+(wide?'expanded':'')}><div className="exp-heading"><div className="exp-kicker"><i/>Experiment {String(index+1).padStart(2,'0')} <span>/ 06</span></div><div className="title-row"><h2>{exp.title}</h2><div className="view-tabs"><button aria-pressed={!sourceTab} onClick={()=>setSourceTab(false)}>Preview</button><button aria-pressed={sourceTab} onClick={()=>setSourceTab(true)}><Icon name="code" size={14}/>Code</button></div></div><p>{exp.description}</p></div>
 <div className="instrument"><div className={'stage '+(sourceTab?'code-stage':'')} ref={stage}>
 <div className="stage-label"><i/>{sourceTab?'API EXAMPLE':index===0?'FIELD RENDER':exp.name.toUpperCase()+' STUDY'}</div>
 <button className="expand" aria-label={wide?'Exit expanded view':'Expand experiment'} aria-pressed={wide} onClick={()=>setWide(!wide)}><Icon name={wide?'close':'expand'} size={15}/></button>
 {sourceTab?<pre className="code-example"><small>React / TypeScript</small><code>{exp.api}</code></pre>:<Specimen key={index} index={index}/>}
 <div className="stage-footer"><span><i/>{sourceTab?'TSX':index===0?'MESH / 68 × 54':'FIELD / '+exp.name.toUpperCase()}</span>{!sourceTab&&<StageCoordinates/>}</div>
 </div><Metrics mode={mode} paused={paused}/></div>
 <div className="below-stage"><p><Icon name="pointer" size={15}/>{exp.hint}</p><button className="text-btn" aria-pressed={paused} onClick={()=>{rt.togglePause();setPaused(rt.paused)}}><Icon name={paused?'play':'pause'} size={13}/>{paused?'Resume':'Pause'}</button></div>
 <section className="settings"><header><h3><Icon name="sliders"/>Response controls</h3><button className="text-btn" onClick={()=>{rt.configure(defaults);setConfig({...defaults})}}><Icon name="restart" size={13}/>Reset</button></header>
 <div className="knobs">{(['smoothing','persistence'] as const).map(k=><label key={k}><span>{k}<output>{config[k].toFixed(2)}</output></span><input aria-label={k} type="range" min="0" max="1" step=".01" value={config[k]} style={{'--pct':config[k]*100+'%'} as React.CSSProperties} onChange={e=>update(k,+e.target.value)}/></label>)}
 <div className="toggle-field"><span>Diagnostics</span><button role="switch" aria-checked={overlay} onClick={()=>setOverlay(!overlay)}><i className="switch"/>Overlay {overlay?'on':'off'}</button></div></div></section>
 {inspect&&<section className="inspector"><header><h3><Icon name="wave"/>Signal inspector</h3><button aria-label="Close inspector" className="icon-btn" onClick={()=>setInspect(false)}><Icon name="close" size={15}/></button></header>
 <Timeline/><div className="legend"><span>Raw X</span><span>Filtered X</span><span>Fixation</span><span>Region response</span>{compare&&<span>Reference X</span>}<small>Last 8 s</small></div><DebugValues/>
 <div className="actions"><button onClick={toggleRecord} disabled={mode==='Off'||mode==='Replay'||paused}><Icon name="record" size={12}/>{record?'Stop recording':'Record take'}</button>
 <button disabled={!clipSize||record} onClick={()=>switchMode('Replay')}>Replay take</button><button disabled={!clipSize||record} onClick={saveClip}>Export</button><button onClick={()=>file.current?.click()}>Import</button>
 <input type="file" accept="application/json,.json" hidden ref={file} onChange={async e=>{const f=e.target.files?.[0];e.target.value='';if(!f)return
 try{if(f.size>12e6)throw Error();const v=JSON.parse(await f.text());if(v.version!==1||!validRecording(v.samples))throw Error();rt.clip=v.samples;setClipSize(v.samples.length);switchMode('Replay')}catch{setNotice('This file is not a valid Fieldwork take.')}}}/></div>
 <div className="checks"><label><input type="checkbox" checked={compare} onChange={e=>{setCompare(e.target.checked);rt.compare(e.target.checked);if(mode==='Replay'||mode==='Simulation')restart()}}/>Compare with high smoothing</label><label><input type="checkbox" checked={config.prediction} onChange={e=>update('prediction',e.target.checked)}/>Bounded prediction</label></div>
 </section>}</section></div></main>
 <footer className="site-footer"><span><Mark/>Fieldwork</span><small>Browser-native interaction studies</small><button onClick={()=>setGuide(true)}>Field guide <Icon name="arrow" size={14}/></button></footer>
 {overlay&&<Overlay/>}
 {guide&&<Dialog title="Field guide" close={()=>setGuide(false)}><p className="guide-lead">Attention can change emphasis before a person decides to act.</p>
 <h3>Explore a primitive</h3><p>Move your pointer over the experiment, or select a synthetic sequence from Input source. Try Alternating attention in Relationship and pause at both ends.</p>
 <h3>Read the signals</h3><p>Reliability describes measurement quality. Fixation measures local stability. Attention modes retain recent fixation centers and decay independently. All three are heuristics.</p>
 <h3>Compare a take</h3><p>Open Signal inspector to record a short sequence. Replay it, enable high-smoothing comparison, and inspect both traces. Export saves normalized coordinates and timing only.</p>
 <h3>Use your camera</h3><p>Select Webcam tracking and allow video access. Models load on demand. Start with an offset or use nine targets to fit the screen mapping, then validate on four separate targets. Processing takes place in your browser.</p>
 <h3>Use the library</h3><p>Wrap your interface in AttentionProvider, register a fixed region, and style its children with the continuous attention value. The Code tab shows each experiment’s API.</p></Dialog>}
 {procedure&&cam.current&&<Calibration camera={cam.current} mode={procedure} clock={rt.clock} close={closeCalibration}/>}
 </>
}
createRoot(document.getElementById('root')!).render(<AttentionProvider runtime={rt}><App/></AttentionProvider>)
