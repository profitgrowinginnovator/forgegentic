import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
const digest=data=>createHash('sha256').update(data).digest('hex')
const input={package:'inventory',revision:'a'.repeat(40),acceptance:digest('synthetic specification'),expected:{},results:[]}
for(let n=1;n<=3;n++){
  const id='stock-'+n
  const evidence=digest('independent observation '+n)
  input.expected[id]=digest(JSON.stringify([input.package,input.revision,input.acceptance,id,evidence]))
  input.results.push({id,status:'PASS',evidence})
}
const negative=change=>{
  const sample=structuredClone(input)
  change(sample)
  return {input:sample,expected:{status:'FAIL'}}
}
console.log(JSON.stringify({sdkVersion:'1.0.0',sha256:digest(readFileSync('application.wasm')),
  valid:{input,expected:{status:'PASS'}},missing:negative(s=>s.results.pop()),
  tampered:negative(s=>{s.results[0].evidence=digest('changed')})}))
