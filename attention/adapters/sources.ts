import { clamp, type Observation, type Point } from '../engine.ts'
import type { Rect } from '../spatial.ts'
export interface InputSource {
  readonly allowedLateness?: number
  start?(clock: () => number): void
  drain(t: number, emit: (sample: Observation)=>void): void
  stop?(): void
}
export const scenarios=['Stationary fixation','Rapid transition','Slow scan','Alternating attention','Measurement jitter','Blink','Tracking loss','Head motion'] as const
export type Scenario=typeof scenarios[number]
export function syntheticSample(name: Scenario,t:number): Observation {
  const cycle=t%5400, phase=t/1000
  let x=.48,y=.49,quality=.98,headMotion=0
  let eye: Observation['eye']='open'
  const noise=(n:number)=>Math.sin(n*13.713+1)*.55+Math.sin(n*31.491)*.45
  switch(name) {
    case 'Rapid transition': x=cycle<2600?.22:.78;break
    case 'Slow scan': x=.5+.33*Math.sin(phase*.9);y=.5+.19*Math.sin(phase*1.35);break
    case 'Alternating attention': x=Math.floor(t/870)%2 ? .76 : .24;break
    case 'Measurement jitter': x+=.044*noise(phase*3);y+=.038*noise(phase*3+2);quality=.72;break
    case 'Blink': if(cycle>2300 && cycle<2480) eye='blink';break
    case 'Tracking loss': if(cycle>1500 && cycle<4000) eye='lost';break
    case 'Head motion': headMotion=.48+.5*Math.sin(phase*2);x+=.045*Math.sin(phase*2);quality=.82;break
  }
  return {t,point:eye==='open'?{x:x+.004*noise(phase),y:y+.004*noise(phase+1)}:null,eye,quality,headMotion}
}
export function sampledSource(sample:(t:number)=>Observation,rate=30): InputSource {
  const interval=1000/rate
  let next=0
  return {drain(t,emit){
    // Discard old backlog after a suspended tab, never enqueue historical webcam-like frames.
    if(t-next>250) next=Math.floor(t/interval)*interval
    while(next<=t+.000001){emit(sample(next));next+=interval}
  }}
}
export function syntheticSource(name:Scenario, bounds:()=>Rect) {
  return sampledSource(t=>{
    const o=syntheticSample(name,t),r=bounds()
    if(o.point) o.point={x:r.x+o.point.x*r.w,y:r.y+o.point.y*r.h}
    return o
  })
}
export function pointerSource(target: Window=window): InputSource {
  let point:Point|null=null
  const move=(e:PointerEvent)=>{point={x:e.clientX,y:e.clientY}}
  const leave=()=>{point=null}
  const out=(e:PointerEvent)=>{if(!e.relatedTarget) leave()}
  const release=(e:PointerEvent)=>{if(e.pointerType!=='mouse')leave()}
  const controller=new AbortController()
  const sampled=sampledSource(t=>({t,point:point?{x:point.x/target.innerWidth,y:point.y/target.innerHeight}:null,
    quality:1,eye:point?'open':'lost'}),60)
  return {...sampled,start(){
    const options={passive:true,signal:controller.signal}
    target.addEventListener('pointermove',move,options)
    target.addEventListener('pointerdown',move,options)
    target.addEventListener('pointerup',release,options)
    target.addEventListener('pointercancel',leave,options)
    target.addEventListener('pointerout',out,options)
    target.addEventListener('blur',leave,options)
  },stop(){controller.abort()}}
}
export function replaySource(samples:readonly Observation[],onEnd?:()=>void): InputSource {
  let index=0,finished=false
  const origin=samples[0]?.t ?? 0
  return {drain(t,emit){
    while(index<samples.length && samples[index].t-origin<=t) {
      const s=samples[index++];emit({...s,t:s.t-origin})
    }
    if(index===samples.length && !finished){finished=true;onEnd?.()}
  }}
}
export function validRecording(value:unknown): value is Observation[] {
  return Array.isArray(value) && value.length>0 && value.length<=36000 && value.every((o,i)=>
    o && Number.isFinite(o.t) && o.t>=0 && (!i || o.t>value[i-1].t) && ['open','lost','blink'].includes(o.eye)
    && Number.isFinite(o.quality) && clamp(o.quality)===o.quality && (o.eye==='open' ? o.point && Number.isFinite(o.point.x) && Number.isFinite(o.point.y) : o.point===null)
    && [o.headMotion,o.latency].every(x=>x===undefined || Number.isFinite(x)))
}
