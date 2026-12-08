import { approach, clamp, type Attention, type Point } from './engine.ts'
export interface Rect { x: number; y: number; w: number; h: number }
export interface RegionState {
  strength: number; immediate: number; accumulated: number; peripheral: number; confidence: number
  dwell: number; inside: boolean; entered: boolean; exited: boolean; visited: number | null; related: boolean
}
export const emptyRegion = (): RegionState => ({strength:0,immediate:0,accumulated:0,peripheral:0,confidence:0,
  dwell:0,inside:false,entered:false,exited:false,visited:null,related:false})
// Separable logistic CDF approximates the mass of a soft distribution inside the rectangle.
function cdf(v: number) { return 1/(1+Math.exp(-1.7*v)) }
export function mass(p: Point, r: Rect, sigma: number, aspect: number) {
  const sx=sigma/aspect
  return (cdf((r.x+r.w-p.x)/sx)-cdf((r.x-p.x)/sx))*(cdf((r.y+r.h-p.y)/sigma)-cdf((r.y-p.y)/sigma))
}
export function evaluateRegion(out: RegionState,s: Attention,r: Rect,aspect: number,dt: number) {
  const direct=s.estimate ? mass(s.estimate,r,s.radius,aspect)*s.reliability : 0
  let memory=0, related=false
  for(const mode of s.modes) {
    const m=mass(mode.center,r,mode.radius+.012,aspect)
    memory=1-(1-memory)*(1-m*mode.weight)
    if (m>.48 && s.pair?.includes(mode.id)) related=true
  }
  const inside=out.inside ? direct>.30 : direct>.60
  out.entered=inside && !out.inside
  out.exited=!inside && out.inside
  out.inside=inside
  out.immediate=direct
  out.accumulated=memory
  out.peripheral=s.estimate ? mass(s.estimate,r,s.radius+.095,aspect)*s.reliability : 0
  out.confidence=s.reliability*direct
  out.related=related
  if(inside) out.visited=s.t
  if(inside && s.fixation>.48) out.dwell=Math.min(10000,out.dwell+Math.min(dt,100))
  else if(s.status!=='Blink' || (out.visited!==null && s.t-out.visited>180)) out.dwell=0
  const target=Math.max(direct,memory*.66)
  out.strength=approach(out.strength,target,dt,target>out.strength?80:220)
  return out
}
export function groupStrength(value: number,total: number,competitive: boolean) {
  return clamp(value/(competitive ? Math.max(1,total) : 1))
}
