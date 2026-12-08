/** Coordinates are viewport fractions. Distances and velocities use viewport heights. Times are ms. */
export interface Point { x: number; y: number }
export interface Observation {
  t: number
  point: Point | null
  eye: 'open' | 'blink' | 'lost'
  quality: number
  headMotion?: number
  latency?: number
}
export interface Mode { id: number; center: Point; weight: number; radius: number; lastSeen: number }
export interface Config { smoothing: number; persistence: number; prediction: boolean }
export const defaults: Config = { smoothing: 0.48, persistence: 0.58, prediction: false }
export const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v))
export const approach = (a: number, b: number, dt: number, tau: number) => a + (b-a) * -Math.expm1(-dt/tau)
export const distance = (a: Point, b: Point, aspect = 1) => Math.hypot((a.x-b.x)*aspect, a.y-b.y)
export type Tracking = 'Waiting' | 'Fixation' | 'Scanning' | 'Uncertain' | 'Blink' | 'Lost'
export interface Attention {
  t: number; raw: Point | null; position: Point | null; estimate: Point | null; velocity: Point
  coherence: number; fixation: number; reliability: number; radius: number; status: Tracking
  modes: Mode[]; pair: [number,number] | null; hz: number; latency: number
}
export class AttentionEngine {
  config: Config
  aspect = 1
  state: Attention = { t: 0, raw: null, position: null, estimate: null, velocity: {x:0,y:0}, coherence: 0,
    fixation: 0, reliability: 0, radius: 0.03, status: 'Waiting', modes: [], pair: null, hz: 0, latency: 0 }
  private last: Observation | null = null
  private pathSpeed = 0
  private modeSerial = 0
  private visits: { id: number; t: number }[] = []
  private stableSince = 0
  private anchor: Point | null = null
  constructor(config: Partial<Config> = {}) { this.config = {...defaults,...config} }
  observe(o: Observation) {
    const s = this.state
    if (!Number.isFinite(o.t) || o.t < s.t - 180 || (this.last && o.t <= this.last.t)) return false
    this.advance(Math.max(s.t, o.t))
    const previous = this.last
    const dt = previous ? o.t-previous.t : 16
    const valid = o.eye === 'open' && o.point && Number.isFinite(o.point.x) && Number.isFinite(o.point.y)
    const p = valid ? o.point : null
    this.last = {...o, point:p, quality: Number.isFinite(o.quality) ? clamp(o.quality) : 0}
    s.raw = p
    s.hz = dt > 500 || !previous ? 0 : approach(s.hz || 1000/dt, 1000/dt, dt, 350)
    s.latency = o.latency ?? 0
    if (!p) {
      s.position = s.estimate = this.anchor = null
      s.velocity = {x:0,y:0}
      s.fixation = s.coherence = s.reliability = this.pathSpeed = 0
      s.status = o.eye === 'blink' ? 'Blink' : 'Lost'
      return true
    }
    const delta = s.position ? distance(s.position,p,this.aspect) : 1
    const q = this.last.quality * (1 - 0.7 * clamp(o.headMotion || 0)) * Math.exp(-Math.max(0,s.t-o.t)/150)
    const tau = (10+this.config.smoothing*125) / (1+Math.pow(delta/0.037,2)*Math.max(.18,q))
    const fresh = !s.position || dt > 600
    const old = fresh ? p : s.position!
    const next = fresh ? {...p} : {x:approach(old.x,p.x,dt,tau),y:approach(old.y,p.y,dt,tau)}
    const vx = (next.x-old.x)*1000/dt, vy = (next.y-old.y)*1000/dt
    s.velocity = { x:approach(fresh?0:s.velocity.x,vx,dt,55), y:approach(fresh?0:s.velocity.y,vy,dt,55) }
    this.pathSpeed = approach(fresh?0:this.pathSpeed,Math.hypot(vx*this.aspect,vy),dt,55)
    const speed = Math.hypot(s.velocity.x*this.aspect,s.velocity.y)
    s.coherence = clamp(speed/(this.pathSpeed+0.018))
    s.position = next
    const lead = this.config.prediction ? Math.min(.018,.018/(speed+.01))*s.coherence*q : 0
    s.estimate = {x:next.x+s.velocity.x*lead,y:next.y+s.velocity.y*lead}
    s.reliability = q
    s.radius = .016 + (1-q)*.10 + Math.min(.048,delta*.3)
    if (fresh || !this.anchor || distance(next,this.anchor,this.aspect)>.035) {
      this.anchor = next
      this.stableSince = o.t
      s.fixation = 0
    }
    const stability = clamp((o.t-this.stableSince)/150) * Math.exp(-speed*2.8)*q
    s.fixation = approach(s.fixation,stability,dt,stability>s.fixation?90:45)
    s.status = q < .42 ? 'Uncertain' : s.fixation>.53 ? 'Fixation' : 'Scanning'
    if (s.fixation > .48 && q > .42) this.remember(next,Math.min(dt,80))
    return true
  }
  private remember(p: Point, dt: number) {
    const s = this.state
    let best: Mode | undefined
    let near = .067
    for (const m of s.modes) {
      const d = distance(p,m.center,this.aspect)
      if (d < near) { best = m; near = d }
    }
    if (!best) {
      if (s.modes.length >= 8) s.modes.sort((a,b)=>a.weight-b.weight).shift()
      best = {id:++this.modeSerial,center:{...p},weight:0,radius:s.radius,lastSeen:s.t}
      s.modes.push(best)
    }
    best.center = {x:approach(best.center.x,p.x,dt,160),y:approach(best.center.y,p.y,dt,160)}
    best.weight = approach(best.weight,s.reliability,dt,155)
    best.radius = s.radius
    best.lastSeen = s.t
    if (this.visits.at(-1)?.id !== best.id) {
      this.visits.push({id:best.id,t:s.t})
      if (this.visits.length>12) this.visits.shift()
    }
    const v = this.visits.slice(-4)
    if (v.length===4 && s.t-v[0].t<6500 && v[0].id===v[2].id && v[1].id===v[3].id)
      s.pair = [v[0].id,v[1].id]
  }
  advance(t: number) {
    const s = this.state
    if (!Number.isFinite(t) || t <= s.t) return s
    const dt = t-s.t
    s.t=t
    const decay = Math.exp(-dt/(550+this.config.persistence*3400))
    for (let i=s.modes.length-1;i>=0;i--) {
      const m=s.modes[i]
      m.weight*=decay
      if (m.weight<.009) s.modes.splice(i,1)
    }
    if (s.pair && !s.pair.every(id=>s.modes.some(m=>m.id===id && t-m.lastSeen<3200))) s.pair=null
    const timeout = clamp(3000/(s.hz || 12),230,600)
    if (this.last && t-this.last.t>timeout) {
      s.position=s.estimate=s.raw=this.anchor=null
      s.reliability=s.fixation=s.coherence=s.hz=0
      s.velocity={x:0,y:0}
      s.status='Lost'
    }
    return s
  }
}
