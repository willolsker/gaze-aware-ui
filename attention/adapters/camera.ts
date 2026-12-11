import {normalizeCamera} from './normalize-camera.ts'
import { clamp,type Observation,type Point } from '../engine.ts'
import type {InputSource} from './sources.ts'
import {identity,type Transform} from './calibration.ts'
import type { CameraReading } from '../calibration/session.ts'
interface Callbacks {status:(message:string)=>void; fail:(message:string)=>void; ready:()=>void}
export const webEyeTrackVersion = '0.0.2'
export interface CameraFrameTrace {
  adapterTick: number
  trackerStepTimestamp: number
  sampledAt: number
  mediaTime: number
  videoFrame: number | null
  result?: {
    receivedAt: number
    inferenceStartedAt: number
    inferenceFinishedAt: number
    workerClock: { timeOrigin: number; started: number; finished: number }
    tracker: Record<string, unknown>
    eyePatchWithheld: boolean
    deliveredAt?: number
    correctedAtIntake: Observation
    calibrationObservation?: number | null
    late: boolean
  }
  error?: { receivedAt: number; message: string }
}
interface PresentedVideoFrame extends Omit<VideoFrameCallbackMetadata, 'captureTime'> {
  callbackAt: number
  captureTime: number | null
}
export interface CameraTrace {
  bundle: 'local' | 'cdn'
  frameWidth: number | null
  frameHeight: number | null
  videoFrameCallbackSupported: boolean
  frames: CameraFrameTrace[]
  videoFrames: PresentedVideoFrame[]
}
export class CameraSource implements InputSource {
  readonly allowedLateness=350
  private worker:Worker|null=null
  private video:HTMLVideoElement|null=null
  private stream:MediaStream|null=null
  private context:CanvasRenderingContext2D|null=null
  private timer=0
  private stopped=false
  private busy=true
  private lastFrame=-1
  private clock=()=>0
  private pending:Observation|null=null
  private pendingReading:CameraReading|null=null
  private sampledAt=0
  private history:{t:number;point:Point}[]=[]
  private head:number[]=[]
  private callbacks:Callbacks
  private local = false
  private trace: CameraTrace | null = null
  private traceOrigin = 0
  private tracedFrame: CameraFrameTrace | null = null
  private videoCallback: number | null = null
  onReading:((reading:CameraReading)=>void)|null=null
  transform:Transform=[...identity]
  constructor(callbacks:Callbacks){this.callbacks=callbacks}
  startTrace(origin: number) {
    const video = this.video
    const trace: CameraTrace = { bundle: this.local ? 'local' : 'cdn',
      frameWidth: this.context?.canvas.width ?? null, frameHeight: this.context?.canvas.height ?? null,
      videoFrameCallbackSupported: typeof video?.requestVideoFrameCallback === 'function', frames: [], videoFrames: [] }
    this.trace = trace
    this.traceOrigin = origin
    const presented: VideoFrameRequestCallback = (now, metadata) => {
      if (this.trace !== trace) return
      const { presentationTime, expectedDisplayTime, captureTime, receiveTime, ...rest } = metadata
      trace.videoFrames.push({ ...rest, callbackAt: now - origin, presentationTime: presentationTime - origin,
        expectedDisplayTime: expectedDisplayTime - origin,
        captureTime: captureTime === undefined ? null : captureTime - origin,
        ...(receiveTime === undefined ? {} : { receiveTime: receiveTime - origin }) })
      this.videoCallback = video?.requestVideoFrameCallback(presented) ?? null
    }
    this.videoCallback = video?.requestVideoFrameCallback?.(presented) ?? null
    return { trace, stop: () => { if (this.trace === trace) this.stopTrace() } }
  }
  private stopTrace() {
    if (this.videoCallback !== null) this.video?.cancelVideoFrameCallback?.(this.videoCallback)
    if (this.trace) {
      const indices = new Map(this.trace.videoFrames.map((frame, index) => [frame.mediaTime, index]))
      for (const frame of this.trace.frames) frame.videoFrame = indices.get(frame.mediaTime) ?? null
    }
    this.videoCallback = null
    this.trace = null
    this.tracedFrame = null
  }
  start(clock:()=>number){this.clock=clock;void this.open().catch(e=>this.fail(e))}
  private fail(e:unknown){
    if(this.stopped)return
    const message = e instanceof Error?e.message:String(e)
    if (this.tracedFrame && !this.tracedFrame.result) this.tracedFrame.error = { receivedAt: this.clock(), message }
    this.stop()
    this.callbacks.fail(message)
  }
  private watchdog(ms:number,message:string){
    clearTimeout(this.timer);this.timer=window.setTimeout(()=>this.fail(new Error(message)),ms)
  }
  private async open(){
    if(location.protocol==='file:')throw Error('For webcam input, run npm run dev and open the localhost address.')
    if(!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)throw Error('Camera input needs HTTPS or localhost.')
    this.callbacks.status('Waiting for camera permission…')
    const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{width:{ideal:640},height:{ideal:480},facingMode:'user'}})
    if(this.stopped){stream.getTracks().forEach(t=>t.stop());return}
    this.stream=stream
    stream.getVideoTracks().forEach(track=>track.addEventListener('ended',()=>this.fail(new Error('The camera disconnected.')),{once:true}))
    const video=document.createElement('video')
    this.video=video;video.muted=true;video.playsInline=true;video.srcObject=stream
    await video.play()
    if(this.stopped)return
    this.callbacks.status('Loading tracking models…')
    this.watchdog(60000,'Tracking models could not load. Check your connection or install the camera assets.')
    let local=false
    if(location.protocol!=='file:'){
      try {const r=await fetch(new URL('web/ready.json',document.baseURI));local=r.ok && (await r.json()).version===webEyeTrackVersion}catch{/* Use upstream assets on first run. */}
    }
    this.local=local
    if(this.stopped)return
    const worker=new Worker(new URL('./tracker.worker.js',import.meta.url),{type:'classic'})
    this.worker=worker
    worker.onerror=e=>this.fail(new Error(e.message || 'The tracking worker failed to load.'))
    worker.onmessage=({data})=>{
      if(this.stopped)return
      if(data.type==='error'){this.fail(new Error(data.message));return}
      clearTimeout(this.timer)
      if(data.type==='ready'){
        const canvas=document.createElement('canvas')
        canvas.width=video.videoWidth;canvas.height=video.videoHeight
        this.context=canvas.getContext('2d',{willReadFrequently:true})
        if(!this.context){this.fail(new Error('Camera frames are unavailable.'));return}
        this.callbacks.ready()
      }else{
        const now=this.clock(),latency=Math.max(0,now-data.t)
        const h:number[]=Array.isArray(data.head)?data.head:[]
        const motion=h.length===3 && this.head.length===3?clamp(Math.hypot(...h.map((v,i)=>v-this.head[i]))*9):0
        this.head=h
        const r=normalizeCamera(data,this.transform,.83,motion,latency)
        const workerClockOffset = now - performance.now() - performance.timeOrigin
        this.pendingReading = this.onReading ? {...r, point:data.position?.length===2 && data.position.every(Number.isFinite)
          ? {x:data.position[0]+.5,y:data.position[1]+.5}:null,
          face:data.face, trackerEye:data.eye, received:now, mediaTime:this.lastFrame, processing:data.processing, head:[...h], sampledAt:this.sampledAt,
          inferenceStartedAt:Number.isFinite(data.inferenceStartedAt) ? data.inferenceStartedAt + workerClockOffset : undefined,
          inferenceFinishedAt:Number.isFinite(data.inferenceFinishedAt) ? data.inferenceFinishedAt + workerClockOffset : undefined} : null
        if(this.pendingReading)this.onReading?.(this.pendingReading)
        const traced = this.tracedFrame
        if (traced && traced.adapterTick === data.t && data.details) {
          const { result, eyePatchWithheld, eyePatch, timeOrigin, started, finished } = data.details
          // Subtract time origins before adding high-resolution worker deltas.
          const offset = timeOrigin - performance.timeOrigin - this.traceOrigin
          traced.result = { receivedAt: now, inferenceStartedAt: started + offset,
            inferenceFinishedAt: finished + offset, workerClock: { timeOrigin, started, finished },
            tracker: eyePatch ? { ...result, eyePatch: eyePatch.value } : result,
            eyePatchWithheld, correctedAtIntake: { ...r }, late: latency > this.allowedLateness }
        }
        // Very late frames provide neither current attention nor calibration evidence.
        if(latency>this.allowedLateness){r.eye='lost';r.point=null;r.t=now}
        if(r.point && data.position){
          this.history.push({t:now,point:{x:data.position[0]+.5,y:data.position[1]+.5}})
          if(this.history.length>32)this.history.shift()
        }else this.history=[]
        this.pending=r
      }
      this.busy=false
    }
    worker.postMessage({type:'init',base:new URL('.',document.baseURI).href,local})
  }
  sampleTarget(since:number):Point|null {
    const points=this.history.filter(s=>s.t>=Math.max(since,this.clock()-650))
    if(points.length<3 || points.at(-1)!.t<this.clock()-220 || points.at(-1)!.t-points[0].t<100)return null
    const median=(axis:'x'|'y')=>points.map(s=>s.point[axis]).sort((a,b)=>a-b)[Math.floor(points.length/2)]
    const center={x:median('x'),y:median('y')}
    const deviations=points.map(s=>Math.hypot(s.point.x-center.x,s.point.y-center.y)).sort((a,b)=>a-b)
    return deviations[Math.floor(deviations.length*.75)]<.075 ? center : null
  }
  drain(t:number,emit:(s:Observation)=>void){
    if(this.pending){
      if (this.tracedFrame?.result) this.tracedFrame.result.deliveredAt = t
      if(this.pendingReading)this.pendingReading.deliveredAt=t
      this.pendingReading=null
      emit(this.pending);this.pending=null
    }
    const ctx=this.context,v=this.video
    if(this.busy || !ctx || !v || !this.worker || v.readyState<2 || v.currentTime===this.lastFrame)return
    this.lastFrame=v.currentTime;this.busy=true
    this.sampledAt=Math.max(t,this.clock())
    if (this.trace) {
      this.tracedFrame = { adapterTick: t, trackerStepTimestamp: t / 1000,
        sampledAt: this.sampledAt, mediaTime: this.lastFrame, videoFrame: null }
      this.trace.frames.push(this.tracedFrame)
    }
    ctx.drawImage(v,0,0,ctx.canvas.width,ctx.canvas.height)
    const image=ctx.getImageData(0,0,ctx.canvas.width,ctx.canvas.height)
    this.worker.postMessage({type:'frame',t,image,details:!!this.tracedFrame},[image.data.buffer])
    this.watchdog(10000,'The tracking worker stopped responding.')
  }
  stop(){
    this.stopTrace()
    this.onReading=null;this.stopped=true;clearTimeout(this.timer)
    this.worker?.terminate();this.worker=null
    this.stream?.getTracks().forEach(track=>track.stop());this.stream=null
    if(this.video){this.video.pause();this.video.srcObject=null}
    this.video=null;this.context=null;this.history=[];this.pending=null;this.pendingReading=null
  }
}
