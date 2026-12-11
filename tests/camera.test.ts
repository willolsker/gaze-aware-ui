import {test} from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
import {CameraSource} from '../attention/adapters/camera.ts'
const next=()=>new Promise<void>(ok=>setImmediate(ok))
function hardware(t:import('node:test').TestContext,permission?:Promise<unknown>){
 let stops=0,workers=0,terminations=0,frames=0
 const track={stop(){stops++},addEventListener(){}}
 const stream={getTracks:()=>[track],getVideoTracks:()=>[track]}
 let videoFrame: VideoFrameRequestCallback | undefined
 const video={muted:false,playsInline:false,srcObject:null,currentTime:1,readyState:4,videoWidth:4,videoHeight:4,play:async()=>{},pause(){},
   requestVideoFrameCallback(callback: VideoFrameRequestCallback){ videoFrame=callback;return 1 },
   cancelVideoFrameCallback(){ videoFrame=undefined }}
 const canvas={width:4,height:4,getContext:()=>({canvas,drawImage(){},getImageData:()=>({data:new Uint8ClampedArray(64)})})}
 let worker:FakeWorker
 class FakeWorker{
   onerror:Function|null=null;onmessage:Function|null=null
   constructor(){workers++;worker=this}
   postMessage(m:{type:string}){if(m.type==='frame')frames++}
   terminate(){terminations++}
 }
 const globals:Record<string,unknown>={window:{isSecureContext:true,setTimeout},location:{protocol:'https:'},
   navigator:{mediaDevices:{getUserMedia:()=>permission??Promise.resolve(stream)}},fetch:async()=>({ok:false}),
   document:{baseURI:'https://localhost/',createElement:(name:string)=>name==='video'?video:canvas},Worker:FakeWorker}
 for(const [key,value] of Object.entries(globals)){
   const original=Object.getOwnPropertyDescriptor(globalThis,key)
   Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
   t.after(()=>{if(original)Object.defineProperty(globalThis,key,original);else Reflect.deleteProperty(globalThis,key)})
 }
 return {stream,video,stats:()=>({stops,workers,terminations,frames}),send:(data:unknown)=>worker.onmessage?.({data}),
   present: (now: number, metadata: VideoFrameCallbackMetadata) => videoFrame?.(now, metadata)}
}
test('stopping while permission is pending stops a late stream without starting inference',async t=>{
 let resolve!:(s:unknown)=>void
 const hw=hardware(t,new Promise(ok=>{resolve=ok}))
 const c=new CameraSource({status(){},ready:assert.fail,fail:assert.fail})
 c.start(()=>0);c.stop();resolve(hw.stream);await next()
 assert.deepEqual(hw.stats(),{stops:1,workers:0,terminations:0,frames:0})
})
test('camera keeps at most one frame in flight and releases worker, video and tracks on stop',async t=>{
 const hw=hardware(t);let ready=false
 const source=new CameraSource({status(){},ready(){ready=true},fail:assert.fail})
 let now=100;source.start(()=>now);await next()
 hw.send({type:'ready'});assert.ok(ready)
 source.drain(now,assert.fail);hw.video.currentTime+=.1;source.drain(now+16,assert.fail);assert.equal(hw.stats().frames,1)
 now+=50;hw.send({type:'result',t:100,face:false,eye:'closed',position:[0,0]})
 let got=false;source.drain(now,s=>{got=true;assert.equal(s.point,null);assert.equal(s.eye,'lost');assert.equal(s.latency,50)})
 assert.ok(got);assert.equal(hw.stats().frames,2)
 source.stop();source.stop();assert.equal(hw.video.srcObject,null);assert.equal(hw.stats().stops,1);assert.equal(hw.stats().terminations,1)
})
test('model errors release a granted camera before reporting the failure',async t=>{
 const hw=hardware(t);let reason=''
 const source=new CameraSource({status(){},ready:assert.fail,fail(m){assert.equal(hw.stats().stops,1);reason=m}})
 source.start(()=>100);await next();hw.send({type:'error',message:'model unavailable'})
 assert.match(reason,/model unavailable/);assert.equal(hw.stats().terminations,1)
})
test('the worker forwards calibration metadata and keeps both input frames and eye crops out of its replies',async()=>{
 const sent:Record<string,unknown>[]=[]
 class Tracker{
   async initialize(){}
   async step(_frame:unknown,t:number){assert.equal(t,.4);return {facialLandmarks:[{x:.1234567890123456}],gazeState:'open',
     normPog:[.1,-.2],headVector:[0,0,1],durations:{total:22,pose:1},eyePatch:{data:[42]}, confidence: .82}}
 }
 const self:any={fetch:async()=>{},postMessage:(m:Record<string,unknown>)=>sent.push(m)}
 vm.runInNewContext(readFileSync(new URL('../attention/adapters/tracker.worker.js',import.meta.url),'utf8'),
   {self,URL,performance,importScripts:()=>{self.module.exports={WebEyeTrack:Tracker}}})
 await self.onmessage({data:{type:'init',base:'https://example.org/',local:true}})
 await self.onmessage({data:{type:'frame',t:400,image:{}}})
 assert.equal(sent[0].type,'ready');assert.equal(sent[1].t,400)
 assert.deepEqual(Object.keys(sent[1]).sort(),['eye','face','head','inferenceFinishedAt','inferenceStartedAt','position','processing','t','type'])
 await self.onmessage({data:{type:'frame',t:400,image:{data:[44]},details:true}})
 const { result, eyePatchWithheld } = sent[2].details as { result: Record<string, unknown>; eyePatchWithheld: boolean }
 assert.equal(eyePatchWithheld,true)
 assert.equal(result.eyePatch,undefined)
 assert.equal(sent[2].image,undefined)
 assert.equal(result.confidence,.82)
 assert.deepEqual(result.facialLandmarks,[{x:.1234567890123456}])
 assert.deepEqual(result.durations,{total:22,pose:1})
})

test('full camera trace keeps invalid and late results, browser timing and drain provenance', async t => {
  const hw = hardware(t)
  const source = new CameraSource({status(){},ready(){},fail:assert.fail})
  let now = 100
  source.start(() => now)
  t.after(() => source.stop())
  await next()
  hw.send({type:'ready'})
  const capture = source.startTrace(10)
  source.drain(now, assert.fail)
  hw.present(110, { mediaTime: 1, width: 4, height: 4, presentedFrames: 1, presentationTime: 109,
    expectedDisplayTime: 116, captureTime: 92 })
  now = 150
  const timing = { timeOrigin: performance.timeOrigin, started: 112, finished: 118 }
  hw.send({ type: 'result', t: 100, face: false, eye: 'closed', position: [NaN, -0],
    details: { ...timing, result: { normPog: [NaN, -0] }, eyePatchWithheld: false } })
  source.drain(now, sample => assert.equal(sample.eye,'lost'))
  hw.video.currentTime = 2
  source.drain(160, assert.fail)
  now = 550
  hw.send({ type: 'result', t: 160, face: true, eye: 'open', position: [0, 0],
    details: { ...timing, result: { normPog: [0, 0] }, eyePatchWithheld: true } })
  source.drain(now, sample => assert.equal(sample.point,null))
  capture.stop()
  const [invalid, late] = capture.trace.frames
  assert.equal(invalid.videoFrame,0)
  assert.equal(capture.trace.videoFrames[0].captureTime,82)
  assert.equal(invalid.result!.inferenceFinishedAt,108)
  assert.equal(invalid.result!.deliveredAt,150)
  assert.deepEqual(invalid.result!.tracker.normPog,[NaN,-0])
  assert.deepEqual(late.result!.correctedAtIntake.point,{x:.5,y:.5})
  assert.equal(late.result!.late,true)
  assert.equal(late.videoFrame,null)
})

test('calibration tap preserves raw coordinates, eye state and capture timing before live filtering', async t => {
  const hw = hardware(t)
  const source = new CameraSource({status(){},ready(){},fail:assert.fail})
  const readings: import('../attention/calibration/session.ts').CameraReading[] = []
  source.transform = [2,0,.12,0,2,.05]
  source.onReading = reading => readings.push(reading)
  let now = 100
  source.start(() => now)
  await next()
  hw.send({type:'ready'})
  source.drain(now, assert.fail)
  now += 40
  hw.send({type:'result',t:100,face:true,eye:'open',position:[-.1,.2],head:[0,0,1],processing:20})
  source.drain(now, sample => assert.deepEqual(sample.point,{x:.92,y:1.45}))
  assert.deepEqual(readings[0].point,{x:.4,y:.7})
  assert.deepEqual(readings[0].head,[0,0,1])
  assert.equal(readings[0].mediaTime,1)
  assert.equal(readings[0].received,140)
  assert.equal(readings[0].processing,20)
  assert.equal(readings[0].sampledAt,100)
  assert.equal(readings[0].deliveredAt,140)
  hw.video.currentTime += .1
  source.drain(now, assert.fail)
  now += 400
  hw.send({type:'result',t:140,face:true,eye:'closed',position:null})
  source.drain(now,sample=>assert.equal(sample.eye,'lost'))
  assert.equal(readings[1].eye,'blink')
  assert.equal(readings[1].t,140)
  source.stop()
  assert.equal(source.onReading,null)
})
