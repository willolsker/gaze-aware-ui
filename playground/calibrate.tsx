import {useEffect,useRef,useState} from 'react'
import {CameraSource} from '../attention/adapters/camera'
import {fitCalibration,transformPoint,type Landmark} from '../attention/adapters/calibration'
import type {Point} from '../attention/engine'
export type Procedure='Offset'|'Calibrate'|'Validate'
const full:Point[]=[{x:.5,y:.5},{x:.17,y:.18},{x:.82,y:.78},{x:.5,y:.18},{x:.17,y:.78},{x:.82,y:.18},{x:.17,y:.48},{x:.5,y:.78},{x:.82,y:.48}]
const validation=[{x:.32,y:.31},{x:.67,y:.64},{x:.65,y:.36},{x:.32,y:.67}]
export function Calibration({camera,mode,clock,close}:{camera:CameraSource;mode:Procedure;clock:()=>number;close:(message?:string)=>void}){
 const [index,setIndex]=useState(0),[hint,setHint]=useState('Look at the target, then click it or press Space.')
 const points=mode==='Validate'?validation:mode==='Offset'?full.slice(0,1):full
 const dialog=useRef<HTMLDialogElement>(null)
 useEffect(()=>{const el=dialog.current!;el.showModal();return ()=>el.close()},[])
 const point=points[index],since=useRef(clock()),samples=useRef<Landmark[]>([]),button=useRef<HTMLButtonElement>(null)
 useEffect(()=>{button.current?.focus();since.current=clock()},[index,clock])
 function capture(){
   const measured=camera.sampleTarget(since.current+180)
   if(!measured){setHint('Hold your gaze on the target until a few clear samples arrive.');return}
   samples.current.push({target:point,measured})
   if(index+1<points.length){setIndex(index+1);return}
   if(mode==='Validate'){
     const errors=samples.current.map(({measured,target})=>{const p=transformPoint(measured,camera.transform);return Math.hypot((p.x-target.x)*innerWidth,(p.y-target.y)*innerHeight)})
     close('Validation · mean error '+Math.round(errors.reduce((a,b)=>a+b,0)/errors.length)+' px across '+errors.length+' targets')
   }else{
     const m=fitCalibration(samples.current)
     if(!m){close('Calibration had too little variation. Try again with your head steady.');return}
     camera.transform=m;close(mode==='Offset'?'Offset applied · validate to check accuracy':'Nine-point fit applied · validate to check accuracy')
   }
 }
 return <dialog ref={dialog} onCancel={()=>close()} aria-label={mode+' camera'} className="calibration">
   <div className="cal-note"><strong>{mode} · {index+1} / {points.length}</strong><p>{hint}</p><button onClick={()=>close()}>Cancel</button></div>
   <button ref={button} className="cal-target" style={{left:point.x*100+'%',top:point.y*100+'%'}} onClick={capture} aria-label={'Capture target '+(index+1)}><i/></button>
 </dialog>
}
