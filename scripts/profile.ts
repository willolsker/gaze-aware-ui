import {AttentionEngine} from '../attention/engine.ts'
import {evaluateRegion,emptyRegion} from '../attention/spatial.ts'
import {syntheticSample} from '../attention/adapters/sources.ts'
const e=new AttentionEngine(),regions=Array.from({length:100},(_,i)=>({rect:{x:i%10/10,y:Math.floor(i/10)/10,w:.1,h:.1},state:emptyRegion()}))
const costs:number[]=[]
for(let i=0;i<10000;i++){
 const t=i*1000/60,obs=syntheticSample('Alternating attention',t),start=performance.now()
 e.observe(obs);for(const r of regions)evaluateRegion(r.state,e.state,r.rect,1.6,1000/60)
 if(i>=1000)costs.push(performance.now()-start)
}
costs.sort((a,b)=>a-b)
console.log('Engine + 100 rectangles, 9,000 measured steps (ms):',Object.fromEntries([.5,.95,.99].map(q=>['p'+q*100,costs[Math.floor(q*costs.length)].toFixed(3)])))
