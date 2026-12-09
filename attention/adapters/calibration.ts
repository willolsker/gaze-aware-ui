import type { Point } from '../engine.ts'
export interface Landmark { measured:Point; target:Point; weight?:number }
export type Transform=[number,number,number,number,number,number]
export const identity:Transform=[1,0,0,0,1,0]
export const transformPoint=(p:Point,m:Transform):Point=>({x:m[0]*p.x+m[1]*p.y+m[2],y:m[3]*p.x+m[4]*p.y+m[5]})
/** Small least-squares affine fit, centered for numerical conditioning. Reject degenerate samples. */
export function fitCalibration(samples:Landmark[]):Transform|null {
  if(!samples.length)return null
  const mass=samples.reduce((sum,s)=>sum+(s.weight??1),0)
  if(!(mass>0))return null
  const avg=(key:'measured'|'target',axis:'x'|'y')=>samples.reduce((a,s)=>a+(s.weight??1)*s[key][axis],0)/mass
  const mx=avg('measured','x'),my=avg('measured','y'),tx=avg('target','x'),ty=avg('target','y')
  if(samples.length===1)return [1,0,tx-mx,0,1,ty-my]
  let xx=0,xy=0,yy=0,ux=0,uy=0,vx=0,vy=0
  for(const {measured,target,weight=1} of samples){
    const x=measured.x-mx,y=measured.y-my,u=target.x-tx,v=target.y-ty
    xx+=weight*x*x;xy+=weight*x*y;yy+=weight*y*y;ux+=weight*u*x;uy+=weight*u*y;vx+=weight*v*x;vy+=weight*v*y
  }
  const det=xx*yy-xy*xy
  if(det<.00002 || det/(xx*yy)<.035)return null
  const a=(ux*yy-uy*xy)/det,b=(uy*xx-ux*xy)/det,d=(vx*yy-vy*xy)/det,e=(vy*xx-vx*xy)/det
  if(Math.max(Math.abs(a),Math.abs(b),Math.abs(d),Math.abs(e))>14)return null
  return [a,b,tx-a*mx-b*my,d,e,ty-d*mx-e*my]
}
