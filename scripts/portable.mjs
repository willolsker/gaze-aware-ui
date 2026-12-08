// Produce a double-clickable build for local pointer, synthetic and replay experiments.
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
let html=await readFile('dist/index.html','utf8')
for(const match of html.matchAll(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/g)){
  const js=await readFile(join('dist',match[1]),'utf8')
  html=html.replace(match[0],()=>'<script type="module">'+js.replace(/<\/script/gi,'<\\/script')+'</script>')
}
for(const match of html.matchAll(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g)){
 const css=await readFile(join('dist',match[1]),'utf8')
 html=html.replace(match[0],()=>'<style>'+css+'</style>')
}
await writeFile('dist/Fieldwork.html',html)
