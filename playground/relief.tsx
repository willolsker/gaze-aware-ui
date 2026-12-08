import {useEffect,useRef} from 'react'
import {useGaze,useAttentionRegion} from '../attention/react'
import {clamp,approach} from '../attention/engine'
/** A height field with two offset ridges. Back-to-front filled strips provide occlusion. */
export function Relief(){
  const root=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null),rt=useGaze()
  useAttentionRegion(root,'relief')
  useEffect(()=>{
    const el=canvas.current!,ctx=el.getContext('2d')!
    let width=0,height=0,last=-1,cx=.52,cy=.49,emphasis=0,dirty=true
    const reduced=matchMedia('(prefers-reduced-motion: reduce)')
    const resize=new ResizeObserver(([entry])=>{
      width=entry.contentRect.width;height=entry.contentRect.height
      const dpr=Math.min(2,devicePixelRatio)
      el.width=Math.round(width*dpr);el.height=Math.round(height*dpr)
      ctx.setTransform(dpr,0,0,dpr,0,0);dirty=true;paint(true)
    })
    const n=68,m=54,coordinates=new Float32Array((n+1)*(m+1)*3)
    function paint(force=false){
      const region=rt.regions.get('relief')
      if(!width || !height || !region)return
      const s=rt.engine.state,r=region.rect,t=performance.now()
      const p=region.value.strength>.008?s.estimate:null
      const tx=p?clamp((p.x-r.x)/r.w):.52,ty=p?clamp((p.y-r.y)/r.h):.49
      const value=region.value.strength
      if(!force && (t-last<(reduced.matches?85:30) || (!dirty && Math.abs(cx-tx)+Math.abs(cy-ty)+Math.abs(emphasis-value)<.003)))return
      const dt=last<0?100:Math.min(120,t-last);last=t;dirty=false
      cx=approach(cx,tx,dt,135);cy=approach(cy,ty,dt,135);emphasis=approach(emphasis,value,dt,150)
      ctx.clearRect(0,0,width,height)
      const scale=Math.min(width*.285,height*.68)
      const color=(v:number,side:number)=>{
        const light=clamp(.42+v*.62+side*.24)
        return 'rgb('+Math.round(16+69*light)+','+Math.round(45+110*light)+','+Math.round(116+137*light)+')'
      }
      for(let j=0;j<=m;j++){
        const z=j/m*2-1
        for(let i=0;i<=n;i++){
          const x=i/n*2-1
          const bend=.48*Math.sin(2.2*x+.55)+.18*x
          const ridge=Math.exp(-((z-bend)**2)/.126)
          const edge=Math.pow(Math.max(0,Math.sin((x+1)*Math.PI/2)),.55)
          const crest=ridge*(.52+edge*.52)*(.91+.10*Math.cos(x*4))
          const hollow=.23*Math.exp(-((z-bend-.65)**2)/.13)
          const bump=emphasis*.27*Math.exp(-((x-(cx-.5)*1.6)**2+(z-(cy-.5)*1.4)**2)/.18)
          const y=crest-hollow+bump+.05*Math.sin(x*4-z*2)
          const k=(j*(n+1)+i)*3
          coordinates[k]=width*.5+scale*(x*.94+z*.55)
          coordinates[k+1]=height*.58+scale*(z*.32-x*.18-y*.64)
          coordinates[k+2]=y
        }
      }
      for(let j=0;j<m;j++){
        for(let i=0;i<n;i++){
          const a=(j*(n+1)+i)*3,b=a+3,c=b+(n+1)*3,d=c-3
          const y=coordinates[a+2],slope=(coordinates[d+2]-y)*m*.45
          ctx.beginPath();ctx.moveTo(coordinates[a],coordinates[a+1]);ctx.lineTo(coordinates[b],coordinates[b+1]);ctx.lineTo(coordinates[c],coordinates[c+1]);ctx.lineTo(coordinates[d],coordinates[d+1]);ctx.closePath()
          ctx.fillStyle=color(y,slope);ctx.fill()
          ctx.strokeStyle='rgba(142,184,255,'+clamp(.32+y*.32+slope*.13,.16,.85)+')';ctx.lineWidth=.62;ctx.stroke()
        }
      }
    }
    resize.observe(el)
    const off=rt.subscribe(()=>paint())
    return ()=>{off();resize.disconnect()}
  },[rt])
  return <div className="relief" ref={root}><canvas ref={canvas} aria-label="A blue wireframe relief whose illumination and height follow attention"/></div>
}
