import type { Observation } from '../engine.ts'
import {transformPoint,type Transform} from './calibration.ts'
export interface CameraResult {t:number;face:boolean;eye:string;position:number[]|null;head?:number[]}
export function normalizeCamera(r:CameraResult,transform:Transform,quality:number,headMotion:number,latency:number):Observation {
  const eye=!r.face?'lost':r.eye==='closed'?'blink':r.eye==='open' && r.position?.length===2 && r.position.every(Number.isFinite)?'open':'lost'
  const p=r.position
  return {t:r.t,point:eye==='open' && p?transformPoint({x:p[0]+.5,y:p[1]+.5},transform):null,
    eye,quality:eye==='open'?quality:0,headMotion,latency}
}
