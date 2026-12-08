import {useRef,useEffect} from 'react'
import {useGaze} from '../attention/react'
import type {Trace} from '../attention/runtime'
export function Timeline({small=false}:{small?:boolean}){
 const rt=useGaze(),ref=useRef<HTMLCanvasElement>(null)
 useEffect(()=>{
   const el=ref.current!,ctx=el.getContext('2d')!
   let last=-1
   const draw=()=>{
     const data=rt.trace
     if(!data.length || last===data.at(-1)!.t)return
     last=data.at(-1)!.t
     const w=el.clientWidth,h=el.clientHeight,dpr=Math.min(2,devicePixelRatio)
     if(el.width!==Math.round(w*dpr)||el.height!==Math.round(h*dpr)){el.width=Math.round(w*dpr);el.height=Math.round(h*dpr)}
     ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h)
     if(!small){
       ctx.fillStyle='#f8f9fb';ctx.fillRect(0,0,w,h)
       ctx.strokeStyle='#dfe3ea';ctx.lineWidth=1;ctx.beginPath()
       for(let i=1;i<8;i++){ctx.moveTo(i*w/8,0);ctx.lineTo(i*w/8,h)}ctx.stroke()
     }
     const keys:(keyof Pick<Trace,'raw'|'estimate'|'fixation'|'response'|'baseline'>)[]=small?['response']:['raw','estimate','fixation','response','baseline']
     for(const k of keys){
       ctx.strokeStyle={raw:'#a2abb8',estimate:'#3357ee',fixation:'#b07c35',response:'#16a781',baseline:'#9340b7'}[k]
       ctx.lineWidth=small?1.6:1.4;ctx.beginPath();let started=false
       for(const sample of data){const v=sample[k],x=w-(last-sample.t)*w/8000
         if(v===null){started=false;continue}
         const y=h-3-v*(h-6);if(started)ctx.lineTo(x,y);else ctx.moveTo(x,y);started=true
       }ctx.stroke()
     }
   }
   draw();return rt.subscribe(draw)
 },[rt,small])
 return <canvas ref={ref} className={small?'spark':'timeline'} aria-label={small?'Recent surface response':'Eight-second history of horizontal gaze, fixation and region response'}/>
}
export function Overlay(){
 const rt=useGaze(),ref=useRef<HTMLCanvasElement>(null)
 useEffect(()=>{
   const canvas=ref.current!,ctx=canvas.getContext('2d')!
   function draw(){
     const w=innerWidth,h=innerHeight,dpr=Math.min(2,devicePixelRatio)
     if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr)}
     ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h)
     const s=rt.engine.state
     ctx.font='11px monospace'
     for(const {rect:r,id,value} of rt.regions.values()){
       ctx.strokeStyle='rgba(21,183,146,.8)';ctx.strokeRect(r.x*w,r.y*h,r.w*w,r.h*h)
       const text=id+' '+value.strength.toFixed(2)
       ctx.fillStyle='#163c36';ctx.fillRect(r.x*w+2,r.y*h+2,ctx.measureText(text).width+8,17);ctx.fillStyle='#b7ffed';ctx.fillText(text,r.x*w+6,r.y*h+14)
     }
     for(const m of s.modes){ctx.strokeStyle='rgba(253,177,77,'+(.25+.75*m.weight)+')';ctx.setLineDash([3,3]);ctx.beginPath();ctx.arc(m.center.x*w,m.center.y*h,h*(m.radius+.012),0,Math.PI*2);ctx.stroke();ctx.setLineDash([])}
     if(s.raw){const x=s.raw.x*w,y=s.raw.y*h;ctx.strokeStyle='#fb9c73';ctx.beginPath();ctx.moveTo(x-5,y);ctx.lineTo(x+5,y);ctx.moveTo(x,y-5);ctx.lineTo(x,y+5);ctx.stroke()}
     if(s.estimate){const x=s.estimate.x*w,y=s.estimate.y*h;ctx.beginPath();ctx.arc(x,y,h*s.radius,0,2*Math.PI);ctx.fillStyle='rgba(96,180,246,.12)';ctx.fill();ctx.strokeStyle='#77cffa';ctx.stroke();ctx.fillStyle='#68d5ff';ctx.beginPath();ctx.arc(x,y,3,0,2*Math.PI);ctx.fill()}
   }
   draw();return rt.subscribe(draw)
 },[rt])
 return <canvas className="overlay" ref={ref} aria-hidden="true"/>
}
