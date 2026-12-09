import {AttentionFields} from '../attention/attention-fields.ts'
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

// Includes episode inference, visual dynamics, and bounded sample history.
const fieldCosts: number[] = []
const stationary = new AttentionFields()
stationary.aspect = 1.6
const centers: { x: number; y: number; variance: number }[] = []
for (let i = 0; i < 4200; i++) {
  const t = i * 1000 / 60
  if (i % 2 === 0) stationary.observe(syntheticSample('Measurement jitter', t))
  stationary.advance(t)
  const field = stationary.dynamics.fields.at(-1)
  if (i >= 600 && field) centers.push({ ...field.center, variance: field.covariance.xx + field.covariance.yy })
}
const meanX = centers.reduce((sum, point) => sum + point.x, 0) / centers.length
const meanY = centers.reduce((sum, point) => sum + point.y, 0) / centers.length
const rms = Math.sqrt(centers.reduce((sum, point) =>
  sum + (point.x - meanX) ** 2 + (point.y - meanY) ** 2, 0) / centers.length)

const alternation = new AttentionFields()
alternation.aspect = 1.6
const acquisitions: number[] = []
let peakFields = 0, confirmed = 0
for (let i = 0; i < 10000; i++) {
  const t = i * 1000 / 60
  const observation = i % 2 === 0 ? syntheticSample('Alternating attention', t) : null
  const start = performance.now()
  if (observation) alternation.observe(observation)
  alternation.advance(t)
  if (i >= 1000) fieldCosts.push(performance.now() - start)
  peakFields = Math.max(peakFields, alternation.dynamics.fields.length)
  if (alternation.inference.confirmed !== confirmed) {
    confirmed = alternation.inference.confirmed
    if (confirmed > 1) acquisitions.push(alternation.inference.acquisition)
  }
}
fieldCosts.sort((a, b) => a - b)
console.log('Episode inference + dynamics, 9,000 measured frames (ms):',
  Object.fromEntries([.5, .95, .99].map(q => ['p' + q * 100, fieldCosts[Math.floor(q * fieldCosts.length)].toFixed(4)])))
console.log('Synthetic behavior at a 900 CSS px viewport height:', {
  stationaryExtraEpisodes: Math.max(0, stationary.inference.confirmed - 1),
  stationaryCenterRmsPx: (rms * 900).toFixed(2),
  stationaryVarianceRangeVhSquared: ((Math.max(...centers.map(p => p.variance)) -
    Math.min(...centers.map(p => p.variance))) * 10000).toFixed(2),
  medianTransitionEvidenceMs: Math.round(acquisitions.sort((a, b) => a - b)[Math.floor(acquisitions.length / 2)]),
  peakFields,
})
