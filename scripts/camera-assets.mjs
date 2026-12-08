import {mkdir,writeFile,rename,mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
const base='https://raw.githubusercontent.com/RedForestAI/WebEyeTrack/75fbd2f5f784f2eb3a39675a8dcbf1b01c697f1c/js/examples/minimal-example/public/web/'
await mkdir('public',{recursive:true})
const staging=await mkdtemp('public/.camera-')
async function download(url,name){
  const r=await fetch(url)
  if(!r.ok)throw Error(name+' returned '+r.status)
  const bytes=Buffer.from(await r.arrayBuffer())
  await writeFile(join(staging,name),bytes)
  return bytes
}
try{
  const model=JSON.parse(await download(base+'model.json','model.json'))
  const names=model.weightsManifest.flatMap(g=>g.paths)
  if(!names.every(n=>/^[\w.-]+\.bin$/.test(n)))throw Error('Unexpected shard path')
  await Promise.all(names.map(name=>download(base+name,name)))
  await download('https://cdn.jsdelivr.net/npm/webeyetrack@0.0.2/dist/index.js','tracker.js')
  await mkdir('public/web',{recursive:true})
  for(const name of ['model.json',...names,'tracker.js'])await rename(join(staging,name),join('public/web',name))
  await writeFile('public/web/ready.json',JSON.stringify({version:'0.0.2'}))
  console.log('WebEyeTrack and BlazeGaze assets installed. MediaPipe loads from its upstream URLs.')
}finally{await rm(staging,{recursive:true,force:true})}
