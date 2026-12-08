import { createContext,useContext,useLayoutEffect,useRef,type PropsWithChildren,type RefObject,type HTMLAttributes } from 'react'
import { AttentionRuntime,viewportRect } from './runtime.ts'
import type { RegionState } from './spatial.ts'
const Context=createContext<AttentionRuntime|null>(null)
export function AttentionProvider({runtime,children}:PropsWithChildren<{runtime:AttentionRuntime}>){
  return <Context.Provider value={runtime}>{children}</Context.Provider>
}
export function useGaze(){
  const runtime=useContext(Context)
  if(!runtime) throw new Error('Mount AttentionProvider before using gaze hooks')
  return runtime
}
export function useAttentionRegion(ref:RefObject<HTMLElement|null>,id:string,onFrame?:(state:RegionState)=>void) {
  const rt=useGaze(),callback=useRef(onFrame)
  useLayoutEffect(()=>{callback.current=onFrame},[onFrame])
  useLayoutEffect(()=>{
    const el=ref.current
    if(!el)return
    const remove=rt.register(id,()=>viewportRect(el))
    const value=rt.regions.get(id)!.value
    const properties=[['--attention','strength'],['--memory','accumulated'],['--peripheral','peripheral']] as const
    const previous=[-1,-1,-1]
    const unsubscribe=rt.subscribe(()=>{
      properties.forEach(([css,key],i)=>{
        const quantized=Math.round(value[key]*1000)
        if(quantized===previous[i])return
        previous[i]=quantized
        el.style.setProperty(css,String(quantized/1000))
      })
      callback.current?.(value)
    })
    return ()=>{unsubscribe();remove()}
  },[rt,id,ref])
}
export function AttentionRegion({name,onAttention,...props}: HTMLAttributes<HTMLDivElement>&{name:string;onAttention?:(s:RegionState)=>void}){
  const ref=useRef<HTMLDivElement>(null)
  useAttentionRegion(ref,name,onAttention)
  return <div {...props} ref={ref}/>
}
