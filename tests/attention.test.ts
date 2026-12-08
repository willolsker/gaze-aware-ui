import {test} from 'node:test'
import assert from 'node:assert/strict'
import {AttentionEngine,distance,type Observation} from '../attention/engine.ts'
import {emptyRegion,evaluateRegion,mass,groupStrength} from '../attention/spatial.ts'
import {syntheticSample,replaySource,validRecording,sampledSource} from '../attention/adapters/sources.ts'
import {fitCalibration,identity,transformPoint} from '../attention/adapters/calibration.ts'
import {normalizeCamera} from '../attention/adapters/normalize-camera.ts'
const obs=(t:number,x=.2,y=.5):Observation=>({t,point:{x,y},quality:1,eye:'open'})
function sequence(e:AttentionEngine,to:number,f:(t:number)=>Observation,from=0,step=16){
 for(let t=from;t<=to;t+=step)e.observe(f(t))
 return e.state
}
test('stationary fixation rejects small jitter and settles to one mode',()=>{
 const e=new AttentionEngine();let raw=0,smoothed=0
 for(let t=0;t<3000;t+=16){const x=.5+.012*Math.sin(t*1.7);e.observe(obs(t,x));if(t>400){raw+=(x-.5)**2;smoothed+=(e.state.position!.x-.5)**2}}
 assert.ok(smoothed<raw*.30);assert.equal(e.state.modes.length,1);assert.ok(e.state.fixation>.65)
})
test('a genuine transition reaches a far target within two samples',()=>{
 const e=new AttentionEngine();sequence(e,1000,t=>obs(t));e.observe(obs(1008,.8));e.observe(obs(1024,.8))
 assert.ok(e.state.position!.x>.76);assert.ok(e.state.fixation<.15)
})
test('ABAB retains two centers without assigning a mode to the midpoint',()=>{
 const e=new AttentionEngine();sequence(e,3420,t=>syntheticSample('Alternating attention',t))
 assert.equal(e.state.modes.length,2);assert.ok(e.state.modes.every(m=>Math.abs(m.center.x-.5)>.20 && m.weight>.3));assert.equal(e.state.pair?.length,2)
 const left=emptyRegion(),mid=emptyRegion()
 evaluateRegion(left,e.state,{x:0,y:.25,w:.44,h:.5},1,16);evaluateRegion(mid,e.state,{x:.43,y:.3,w:.14,h:.4},1,16)
 assert.ok(left.related);assert.ok(left.accumulated>mid.accumulated*3)
 e.advance(12000);assert.equal(e.state.pair,null)
})
test('one switch alone is insufficient evidence for an alternating relationship',()=>{
 const e=new AttentionEngine();sequence(e,1610,t=>syntheticSample('Alternating attention',t));assert.equal(e.state.pair,null)
})
test('blink stops dwell and cannot produce a center hit',()=>{
 const e=new AttentionEngine(),r=emptyRegion(),rect={x:.1,y:.3,w:.24,h:.4}
 for(let t=0;t<1000;t+=16){e.observe(obs(t));evaluateRegion(r,e.state,rect,1,16)}
 const before=r.dwell;e.observe({t:1008,eye:'blink',quality:0,point:{x:.5,y:.5}})
 evaluateRegion(r,e.state,rect,1,16);assert.equal(e.state.position,null);assert.equal(r.dwell,before);assert.equal(r.immediate,0)
 e.advance(2000);evaluateRegion(r,e.state,rect,1,100);assert.equal(r.dwell,0);assert.equal(e.state.status,'Lost')
})
test('lost samples and silent sources never synthesize a center observation',()=>{
 const e=new AttentionEngine();sequence(e,600,t=>obs(t));e.advance(900);assert.equal(e.state.estimate,null)
 e.observe({t:910,point:null,eye:'lost',quality:0});assert.equal(e.state.estimate,null)
 e.advance(60000);assert.deepEqual(e.state.modes,[])
})
test('out-of-order, delayed and nonfinite samples cannot rewind the filter',()=>{
 const e=new AttentionEngine();e.observe(obs(300));assert.equal(e.observe(obs(299,.8)),false)
 e.advance(800);assert.equal(e.observe(obs(400,.8)),false);assert.equal(e.observe(obs(NaN)),false)
 e.observe(obs(820,NaN));assert.equal(e.state.position,null)
})
test('greater head uncertainty broadens the footprint and lowers response',()=>{
 const precise=new AttentionEngine(),uncertain=new AttentionEngine()
 sequence(precise,1000,t=>obs(t));sequence(uncertain,1000,t=>({...obs(t),headMotion:.9,quality:.75}))
 assert.ok(uncertain.state.radius>precise.state.radius*2)
 assert.ok(uncertain.state.reliability<precise.state.reliability/2)
})
test('region entry and exit use hysteresis, parents include their children',()=>{
 const e=new AttentionEngine();sequence(e,800,t=>obs(t))
 const a=emptyRegion(),b=emptyRegion()
 evaluateRegion(a,e.state,{x:0,y:0,w:1,h:1},1.5,16)
 evaluateRegion(b,e.state,{x:.14,y:.4,w:.12,h:.2},1.5,16)
 assert.ok(a.entered && b.entered);assert.ok(a.immediate>=b.immediate)
 evaluateRegion(b,e.state,{x:.7,y:.4,w:.12,h:.2},1.5,16)
 assert.ok(b.exited && !b.inside);assert.equal(b.dwell,0)
})
test('shared attention budgets cap competition while independent siblings may both be strong',()=>{
 assert.equal(groupStrength(.8,1.6,true),.5);assert.equal(groupStrength(.8,1.6,false),.8)
})
test('prediction is bounded during coherent movement',()=>{
 const e=new AttentionEngine({prediction:true});sequence(e,1000,t=>obs(t,.05+t*.0008))
 assert.ok(e.state.coherence>.9);assert.ok(e.state.estimate!.x>e.state.position!.x);assert.ok(distance(e.state.estimate!,e.state.position!)<=.0181)
})
test('identical observations yield comparable dynamics at 30 and 144 render frames per second',()=>{
 function play(rate:number){const e=new AttentionEngine(),r=emptyRegion(),source=sampledSource(t=>syntheticSample('Alternating attention',t))
   for(let i=0;i<=rate*4;i++){const t=i*1000/rate;source.drain(t,o=>{e.observe(o)});e.advance(t);evaluateRegion(r,e.state,{x:.1,y:.3,w:.3,h:.4},1,1000/rate)}
   return {weights:e.state.modes.map(m=>m.weight),r:r.strength}
 }
 const a=play(30),b=play(144);assert.equal(a.weights.length,b.weights.length)
 a.weights.forEach((v,i)=>assert.ok(Math.abs(v-b.weights[i])<.01));assert.ok(Math.abs(a.r-b.r)<.06)
})
test('recorded samples are deterministic, replay preserves timing and ends once',()=>{
 const frames=Array.from({length:140},(_,i)=>syntheticSample('Measurement jitter',i*33))
 const a=new AttentionEngine(),b=new AttentionEngine({smoothing:.95})
 let ends=0;const source=replaySource(frames,()=>ends++)
 for(let t=0;t<4700;t+=17)source.drain(t,o=>{a.observe(o);b.observe(o)})
 assert.equal(ends,1);assert.deepEqual(a.state.raw,b.state.raw);assert.notEqual(a.state.position?.x,b.state.position?.x)
 assert.ok(validRecording(frames));assert.equal(validRecording([obs(42),obs(1)]),false);assert.equal(validRecording([obs(1,NaN)]),false)
})
test('spatial memory and dwell remain bounded over a long session',()=>{
 const e=new AttentionEngine(),r=emptyRegion()
 sequence(e,180000,t=>obs(t,.05+Math.floor(t/750)%10*.10,.3+.1*(Math.floor(t/8000)%4)))
 assert.ok(e.state.modes.length<=8)
 sequence(e,210000,t=>{evaluateRegion(r,e.state,{x:0,y:0,w:1,h:1},1,16);return obs(t)},180016)
 assert.ok(r.dwell<=10000);assert.ok(r.strength<=1 && r.accumulated<=1)
})
test('viewport mass responds to layout without moving or mutating the gaze',()=>{
 const p={x:.25,y:.35},a=mass(p,{x:.2,y:.3,w:.15,h:.2},.02,1.8),b=mass(p,{x:.65,y:.3,w:.15,h:.2},.02,1.8)
 assert.ok(a>.9 && b<.01);assert.deepEqual(p,{x:.25,y:.35})
})
test('camera normalization preserves handedness and treats upstream placeholders as missing',()=>{
 const r={t:100,face:true,eye:'open',position:[-.3,.2]}
 const o=normalizeCamera(r,identity,.8,0,22)
 assert.deepEqual(o.point,{x:.2,y:.7});assert.equal(o.latency,22)
 assert.equal(normalizeCamera({...r,face:false,position:[0,0]},identity,1,0,0).eye,'lost')
 assert.equal(normalizeCamera({...r,eye:'closed',position:[0,0]},identity,1,0,0).point,null)
})
test('offset and full calibration fit explicit pairs and reject a collapsed field',()=>{
 const offset=fitCalibration([{measured:{x:.4,y:.6},target:{x:.5,y:.5}}])!
 assert.deepEqual(transformPoint({x:.4,y:.6},offset),{x:.5,y:.5})
 const points=Array.from({length:9},(_,i)=>{const x=.2+.2*(i%3),y=.1+.3*Math.floor(i/3);return {measured:{x,y},target:{x:1.2*x+.1*y-.1,y:.8*y+.05*x}}})
 const fit=fitCalibration(points)!;assert.ok(fit)
 points.forEach(p=>assert.ok(distance(transformPoint(p.measured,fit),p.target)<1e-6))
 assert.equal(fitCalibration(Array(9).fill(points[0])),null)
})
