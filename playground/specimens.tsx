import {useEffect,useRef,useState} from 'react'
import {AttentionRegion,useGaze} from '../attention/react'
import {groupStrength} from '../attention/spatial'
import {Icon} from './icons'
import {Relief} from './relief'
function Contour({variant=0}:{variant?:number}){
  const curves=Array.from({length:19},(_,i)=>{
    const r=(i+1)/20
    let d=''
    for(let k=0;k<=100;k++){
      const a=Math.PI*2*k/100
      const v=(1+.16*Math.sin(a*3+r*2+variant)+.09*Math.cos(2*a-variant)) *r
      d+=(k?'L':'M')+(100+Math.cos(a)*v*82).toFixed(1)+' '+(76+Math.sin(a)*v*53).toFixed(1)
    }
    return d+'Z'
  })
  return <svg viewBox="0 0 200 152" className="contour" aria-hidden="true">{curves.map((d,i)=><path key={i} d={d} fill="none" stroke="currentColor" strokeWidth={i%4===0?1.5:.8}/>)}</svg>
}
function Group(){
  const rt=useGaze(),ref=useRef<HTMLDivElement>(null),[competitive,set]=useState(false)
  useEffect(()=>rt.subscribe(()=>{
    const members=Array.from({length:3},(_,i)=>rt.regions.get('member-'+i)?.value.strength??0)
    const sum=members.reduce((a,b)=>a+b,0)
    members.forEach((v,i)=>(ref.current?.children[i] as HTMLElement)?.style.setProperty('--share',String(groupStrength(v,sum,competitive))))
  }),[rt,competitive])
  return <div className="specimen group-specimen"><button className="dark-pill policy" onClick={()=>set(!competitive)}><Icon name="group" size={13}/>{competitive?'Competitive':'Independent'} <Icon name="restart" size={12}/></button>
    <div className="cell-row" ref={ref}>{['Alpha','Beta','Gamma'].map((name,i)=><AttentionRegion name={'member-'+i} className="group-cell" key={name}><Contour variant={i}/><span>{name}</span><i/></AttentionRegion>)}</div></div>
}
function Dwell(){
  const [pinned,set]=useState(false),root=useRef<HTMLDivElement>(null),label=useRef<HTMLSpanElement>(null)
  return <div className="specimen dwell-specimen"><AttentionRegion name="plate" className={'plate '+(pinned?'pinned':'')} onAttention={s=>{
    root.current?.style.setProperty('--develop',String(Math.min(1,s.dwell/900)))
    if(label.current)label.current.textContent=pinned?'Pinned':s.dwell>=900?'Preview ready':s.dwell>0?'Developing':'Awaiting fixation'
  }}><div ref={root} className="plate-inner"><Contour variant={4}/><div className="exposure"/></div>
  <button className="plate-control" aria-pressed={pinned} onClick={()=>set(!pinned)}><span ref={label}>Awaiting fixation</span><b>{pinned?'Unpin':'Pin preview'} <Icon name={pinned?'check':'arrow'} size={12}/></b></button></AttentionRegion></div>
}
function Disclosure(){
  const [selected,set]=useState(-1)
  return <div className="specimen disclosure-specimen">{['Fold','Basin','Ridge'].map((name,i)=>
    <AttentionRegion className={'disclosure '+(selected===i?'held':'')} name={'specimen-'+i} key={name}>
      <button aria-pressed={selected===i} onClick={()=>set(selected===i?-1:i)}><Contour variant={i+1}/><strong>{name}</strong>
      <small>{['A change of slope','A local minimum','A line of peaks'][i]}</small></button></AttentionRegion>)}</div>
}
function Relationship(){
  const rt=useGaze(),ref=useRef<HTMLDivElement>(null),[manual,set]=useState(false)
  useEffect(()=>rt.subscribe(()=>{
    const a=rt.regions.get('west')?.value,b=rt.regions.get('east')?.value
    const linked=Boolean(a?.related && b?.related)
    ref.current?.classList.toggle('linked',linked||manual)
    const label=ref.current?.querySelector('output')
    if(label)label.textContent=manual?'Manual comparison':linked?'Alternation detected':'Awaiting alternation'
  }),[rt,manual])
  return <div className={'specimen relation-specimen '+(manual?'linked':'')} ref={ref}><div className="bridge"/>
    {['West','East'].map((name,i)=><AttentionRegion key={name} name={name.toLowerCase()} className="relation-node"><Contour variant={i*3}/><span>{name}</span></AttentionRegion>)}
    <button className="dark-pill compare-pair" aria-pressed={manual} onClick={()=>set(!manual)}><Icon name="relation" size={13}/><output>Awaiting alternation</output></button></div>
}
function Layout(){
  return <div className="specimen layout-specimen">{['Stratum','Interval','Section'].map((s,i)=>
    <AttentionRegion name={'column-'+i} className="layout-column" key={s}><div className={'strata strata-'+i}/><span>{s}</span><div className="strata-lines"/></AttentionRegion>)}</div>
}
export function Specimen({index}:{index:number}){const Example=[Relief,Group,Dwell,Disclosure,Relationship,Layout][index];return <Example/>}
