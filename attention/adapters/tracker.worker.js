/* Classic worker for the published UMD build. Only static model assets leave the origin as requests. */
const sdk = 'https://cdn.jsdelivr.net/npm/webeyetrack@0.0.2/dist/index.js'
const weights = 'https://raw.githubusercontent.com/RedForestAI/WebEyeTrack/75fbd2f5f784f2eb3a39675a8dcbf1b01c697f1c/js/examples/minimal-example/public/web/'
let tracker
self.onmessage = async ({data}) => {
  try {
    if(data.type==='init'){
      const base = data.base
      const local = data.local
      // Release 0.0.2 looks for /web/model.json at the worker origin. Resolve its weight shards as well.
      const originalFetch=self.fetch.bind(self)
      self.fetch=(input,init)=>{
        const url=new URL(typeof input==='string'?input:input.url??input.href,base)
        if(url.origin===new URL(base).origin && url.pathname.startsWith('/web/')){
          const name=url.pathname.split('/').pop()
          return originalFetch((local?new URL('web/',base).href:weights)+name,init)
        }
        return originalFetch(input,init)
      }
      self.exports={}
      self.module={exports:self.exports}
      importScripts(local?new URL('web/tracker.js',base).href:sdk)
      const Tracker=self.module.exports.WebEyeTrack ?? self.WebEyeTrack
      if(typeof Tracker!=='function')throw new Error('Tracker bundle could not be initialized')
      tracker=new Tracker()
      await tracker.initialize()
      self.postMessage({type:'ready'})
    }else if(data.type==='frame'){
      const started = performance.now()
      const r=await tracker.step(data.image,data.t/1000)
      const finished = performance.now()
      let details
      if (data.details) {
        const { eyePatch, ...result } = r
        // The published step result includes a camera crop. Keep only its presence.
        details = { result, eyePatchWithheld: eyePatch != null,
          eyePatch: eyePatch == null && 'eyePatch' in r ? { value: eyePatch } : null,
          timeOrigin: performance.timeOrigin, started, finished }
      }
      self.postMessage({type:'result',t:data.t,face:!!r.facialLandmarks?.length,eye:r.gazeState,
        position:r.normPog,head:r.headVector,processing:r.durations?.total,
        inferenceStartedAt:performance.timeOrigin+started,inferenceFinishedAt:performance.timeOrigin+finished,
        ...(details ? { details } : {})})
    }
  }catch(e){self.postMessage({type:'error',message:e instanceof Error?e.message:String(e)})}
}
