import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync,readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from 'node:net'
import {createHash} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
const [bin,workspace]=process.argv.slice(2).map(x=>resolve(x))
const home=mkdtempSync(join(process.env.FG_TRIAL_PARENT || tmpdir(),'fg-local-restart-'))
const hash=()=>createHash('sha256').update(readFileSync(bin)).digest('hex')
const before=hash(), start=Date.now()
const version=execFileSync(bin,['--version'],{encoding:'utf8'}).trim()
assert.match(version,/^forgegentic \d+\.\d+\.\d+/)
const env={...process.env,FORGEGENTIC_HOME:home}
delete env.FORGEGENTIC_STUDIO_RUNTIME
let first,idea
for(let launch=1;launch<=2;launch++){
 const reserve=createServer()
 reserve.listen(0,'127.0.0.1')
 await once(reserve,'listening')
 const port=reserve.address().port
 await new Promise(resolve=>reserve.close(resolve))
 const child=spawn(bin,['dev','--port',String(port),'--workspace',workspace],{env,cwd:home,stdio:['ignore','ignore','inherit']})
 const exit=once(child,'exit')
 try{
   const url='http://127.0.0.1:'+port
   let response
   for(let i=0;i<120&&child.exitCode===null;i++){
     response=await fetch(url,{signal:AbortSignal.timeout(1500)}).catch(()=>null)
     if(response?.ok)break
     await delay(150)
   }
   assert.ok(response?.ok,'Studio unavailable')
   assert.equal(response.headers.get('X-Forgegentic-Version'),version.split(' ')[1])
   const asset=(await response.text()).match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
   assert.ok(asset && (await fetch(url+asset)).ok)
   const post=async body=>{
      const response=await fetch(url+'/api/v1/studio',{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify(body)})
      const value=await response.json()
      assert.equal(response.status,200,value.error)
      return value
   }
   if(launch===1){
      const rejected=await fetch(url+'/api/v1/studio',{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify({action:'register',name:'Unselected',repository:home})})
      assert.equal(rejected.status,403)
      const registered=await post({action:'register',name:'Procurement workspace',repository:workspace})
      const product=registered.products.find(x=>x.name==='Procurement workspace')
      assert.ok(product)
      const added=await post({action:'submit-idea',productId:product.id,title:'Procurement Review',description:'Require independent review from 100000 pence. Local records only, no payments.'})
      idea=added.submittedId
      assert.ok(idea)
   }
   const api=await fetch(url+'/api/v1/studio',{signal:AbortSignal.timeout(15000)})
   assert.equal(api.status,200)
   const data=await api.json()
   assert.ok(data.ideas.some(i=>i.id===idea && i.title==='Procurement Review'))
   assert.deepEqual(data.repositories,[workspace])
   const ids=data.products.map(x=>x.id).sort()
   assert.ok(ids.length>0)
   if(first)assert.deepEqual(ids,first)
   first=ids
   console.log(JSON.stringify({launch,version,asset,api:api.status,products:ids.length,idea,product_ids_sha256:createHash('sha256').update(JSON.stringify(ids)).digest('hex'),elapsed_ms:Date.now()-start}))
 }finally{
   if(child.exitCode===null)child.kill()
   await exit
 }
}
assert.equal(hash(),before)
console.log(JSON.stringify({result:'PASS',state:home,idea,binary_sha256:before,elapsed_ms:Date.now()-start}))
