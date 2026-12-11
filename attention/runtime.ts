import { AttentionEngine, type Config, type Observation } from './engine.ts'
import { emptyRegion, evaluateRegion, type Rect, type RegionState } from './spatial.ts'
import type { AttentionFields } from './attention-fields.ts'
import type { InputSource } from './adapters/sources.ts'
export function viewportRect(el: Element):Rect {
  const r=el.getBoundingClientRect()
  return {x:r.left/window.innerWidth,y:r.top/window.innerHeight,w:r.width/window.innerWidth,h:r.height/window.innerHeight}
}
export interface Registered {id:string; bounds:()=>Rect; rect:Rect; value:RegionState}
export interface Trace { t:number; raw:number|null; estimate:number|null; fixation:number; response:number; baseline:number|null; status:string }
export interface RuntimeObservationTrace {
  deliveredAt: number
  sample: Observation
  accepted: boolean
  excluded: boolean
  fieldAccepted: boolean
  filtered: Observation['point']
  estimate: Observation['point']
}
export class AttentionRuntime {
  engine=new AttentionEngine()
  reference:AttentionEngine|null=null
  regions=new Map<string,Registered>()
  trace: Trace[]=[]
  recording=false
  clip:Observation[]=[]
  paused=false
  cost=0
  fields:AttentionFields|null=null
  excludeSample:((sample:Observation)=>boolean)|null=null
  onObservation:((row:RuntimeObservationTrace)=>void)|null=null
  private recordLast=-Infinity
  private listeners=new Set<()=>void>()
  private source:InputSource|null=null
  private origin=0
  private elapsed=0
  private frame=0
  private active=false
  private traceAt=-100
  private recordOrigin=0
  subscribe=(fn:()=>void)=>{this.listeners.add(fn);return ()=>{this.listeners.delete(fn)}}
  register(id:string,bounds:()=>Rect) {
    if(this.regions.has(id))throw new Error('Region IDs must be unique: '+id)
    const entry={id,bounds,rect:bounds(),value:emptyRegion()}
    this.regions.set(id,entry)
    return ()=>{this.regions.delete(id)}
  }
  clock=()=>this.paused?this.elapsed:performance.now()-this.origin
  /** Conversion for diagnostics. The runtime clock does not pause during calibration. */
  performanceOrigin=()=>this.origin
  // Replay can rebuild from its prefix on the first frame at a new playhead.
  use(source:InputSource|null, startAt=0) {
    this.source?.stop?.()
    this.source=source
    this.recording=false
    this.paused=false
    this.origin=performance.now()-startAt;this.elapsed=0;this.traceAt=-100;this.trace.length=0
    this.fields?.reset()
    this.engine=new AttentionEngine(this.engine.config)
    if(this.reference)this.reference=new AttentionEngine({smoothing:.96,persistence:.15})
    this.regions.forEach(r=>Object.assign(r.value,emptyRegion()))
    source?.start?.(this.clock)
    if(!this.active){this.active=true;this.frame=requestAnimationFrame(this.step)}
  }
  togglePause(){
    if(this.paused)this.origin=performance.now()-this.elapsed
    else this.elapsed=this.clock()
    this.paused=!this.paused
  }
  compare(enabled:boolean) {
    this.reference=enabled?new AttentionEngine({smoothing:.96,persistence:.15}):null
  }
  configure(patch:Partial<Config>){Object.assign(this.engine.config,patch)}
  startRecording(){this.clip=[];this.recordOrigin=this.clock();this.recordLast=-Infinity;this.recording=true}
  private ingest=(sample:Observation)=>{
    const accepted=this.engine.observe(sample)
    if(accepted)this.reference?.observe(sample)
    const excluded=this.excludeSample?.(sample)
    const fieldAccepted=!excluded && this.fields?.observe(sample)
    this.onObservation?.({ deliveredAt: this.elapsed, sample, accepted, excluded: !!excluded, fieldAccepted: !!fieldAccepted,
      filtered: this.engine.state.position, estimate: this.engine.state.estimate })
    if(this.recording && !excluded && !this.fields?.suspended && (accepted || fieldAccepted)
      && sample.t>=this.recordOrigin && sample.t>this.recordLast){
      this.recordLast=sample.t
      this.clip.push({...sample,point:sample.point?{...sample.point}:null,t:sample.t-this.recordOrigin})
      if(this.clip.length>=36000)this.recording=false
    }
  }
  private step=()=>{
    if(!this.active)return
    this.frame=requestAnimationFrame(this.step)
    if(this.paused)return
    const start=performance.now(),t=this.clock(),dt=Math.max(0,t-this.elapsed)
    this.elapsed=t
    this.engine.aspect=this.fields && !this.regions.size ? this.fields.aspect : innerWidth/innerHeight
    if(this.reference)this.reference.aspect=this.engine.aspect
    this.source?.drain(t,this.ingest)
    this.fields?.advance(t,this.source?.allowedLateness)
    const s=this.engine.advance(t)
    this.reference?.advance(t)
    let strongest=0
    // Read all geometry before subscribers write styles. Moving anchors are supported.
    this.regions.forEach(r=>{r.rect=r.bounds()})
    this.regions.forEach(r=>{evaluateRegion(r.value,s,r.rect,this.engine.aspect,dt);strongest=Math.max(strongest,r.value.strength)})
    if(t-this.traceAt>=48){
      this.traceAt=t
      this.trace.push({t,raw:s.raw?.x??null,estimate:s.estimate?.x??null,fixation:s.fixation,response:strongest,baseline:this.reference?.state.position?.x??null,status:s.status})
      if(this.trace.length>160)this.trace.shift()
    }
    this.cost=performance.now()-start
    this.listeners.forEach(fn=>fn())
  }
  destroy(){this.active=false;cancelAnimationFrame(this.frame);this.source?.stop?.();this.source=null;this.recording=false}
}
