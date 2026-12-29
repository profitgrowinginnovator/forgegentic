import { createHash, randomInt, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { readFile, mkdir, rename, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { saveExact } from './studio-acceptance.mjs'

const hash=b=>createHash('sha256').update(b).digest('hex')
const run=promisify(execFile)
const pin=/^[0-9a-f]{64}$/
const script=`set -eu
mkdir project
cd project
tar -xf -
export REGENTIC_HOME=/tmp/probe-home
. forgegentic.verify/common.sh
printf %s "$1"|base64 -d >/tmp/probes.mjs
node /tmp/probes.mjs "$2" >/tmp/report
if [ -f /opt/runtime.json ] && [ -f /opt/cache.sha256 ]; then
  HOME=/tmp/fastgentic-home fastgentic doctor --json >/tmp/runtime-report
  sha256sum --quiet -c /opt/cache.sha256
  jq -ce --arg version "$(HOME=/tmp/fastgentic-home fastgentic --version)" --slurpfile pins /opt/runtime.json '.tools as $t |
    ["fastgentic-host","fastgentic-compiler","sqlite.wasm","local.wasm"] as $keys |
    select(all($keys[]; ($t[.]|type)=="string" and $t[.]==$pins[0][.])) |
    {scope:"offline verification",version:$version,tools:($t|with_entries(select(.key as $k|$keys|index($k))))}' /tmp/runtime-report |
    sed 's/^/RUNTIME /'
fi
sha256sum /work/target/debug/regentic | cut -c1-64
cat /tmp/report
for phase in code functional security performance; do
  if timeout 300 sh "forgegentic.verify/$phase.sh" >/tmp/log 2>&1; then status=PASS; else status=FAIL; fi
  echo "$phase $status $(sha256sum /tmp/log|cut -c1-64) $(wc -c </tmp/log) $(base64 </tmp/log | tr -d '\\n')"
done`

async function execute(image,archive,probe,bound) {
  const name='fg-r1-'+randomUUID()
  const args=['run','--rm','--pull=never','--name',name,'-i','--network','none','--read-only',
    '--user','65534:65534','--cap-drop','ALL','--security-opt','no-new-privileges',
    '--pids-limit','512','--cpus','4','--memory','4g','--tmpfs','/work:exec,size=3g,mode=1777',
    '--tmpfs','/tmp:exec,size=1g,mode=1777','--env','HOME=/tmp','--env','WORK=/work',
    '--workdir','/work','--entrypoint','/bin/sh',image,'-ec',script,'sh',probe.toString('base64'),String(bound)]
  const task=run('docker',args,{timeout:1350000,maxBuffer:4194304})
  task.child.stdin.on('error',()=>{}).end(archive)
  try {return (await task).stdout}
  catch(error){
    if(error.killed) await run('docker',['rm','-f',name],{timeout:15000}).catch(()=>{})
    throw Error('Isolated R1 run failed. Check the local image, vendored dependencies and Docker capacity.')
  }
}

export function parseRun(stdout,spec) {
  const lines=stdout.trim().split('\n')
  const [binary,raw,...checks]=lines.slice(-6)
  if (!pin.test(binary) || checks.length!==4) throw Error('Missing R1 executable or regression checks')
  const rows=JSON.parse(raw)
  if(!Array.isArray(rows)||rows.length!==7) throw Error('Incomplete R1 probe run')
  const cases=rows.map((r,i)=>{
    const id='R1-A0'+(i+1)
    const criterion=spec.cases.find(c=>c.id===id&&c.mandatory)
    if(!criterion || r.id!==i+1 || typeof r.ok!=='boolean' || typeof r.observed!=='string' ||
       !Number.isSafeInteger(r.elapsed_ms)||r.elapsed_ms<0) throw Error('Invalid result for '+id)
    return {id,...(i===2 && r.trace?{trace:r.trace}:{}),expected:criterion.expected,requirements:criterion.requirements,elapsed_ms:r.elapsed_ms,
      observed:r.observed.slice(0,300),probe:r.ok?'PASS':'FAIL',status:r.ok?'BLOCKED':'FAIL',
      limitations:criterion.required_evidence??[]}
  })
  const regression=checks.map((line,i)=>{
    const [phase,status,sha256,size,log]=line.split(/\s+/)
    if(phase!==['code','functional','security','performance'][i] || !['PASS','FAIL'].includes(status)||!pin.test(sha256)||!/^\d+$/.test(size))
      throw Error('Incomplete R1 regression')
    if(log && (hash(Buffer.from(log,'base64'))!==sha256 || Buffer.from(log,'base64').length!==Number(size)))
      throw Error('Regression log mismatch')
    return {phase,status,sha256,bytes:Number(size),log}
  })
  const receipt=lines.at(-7)
  const runtime=receipt?.startsWith('RUNTIME ')?JSON.parse(receipt.slice(8)):undefined
  return {binary,cases,regression,runtime}
}

export async function collectR1(dir,checkout,image) {
  if(!isAbsolute(checkout)||!/^sha256:[a-f0-9]{64}$/.test(image)) throw Error('Select an absolute checkout and immutable Docker image ID')
  const request=JSON.parse(await readFile(join(dir,'merge.json')))
  const bytes=await readFile(join(dir,'bundle','acceptance.json'))
  const spec=JSON.parse(bytes)
  if(spec.package!=='R1'||spec.schema!=='gentics.acceptance.v1'||hash(bytes)!==request.acceptance_sha256||
     !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(request.revision)) throw Error('Invalid R1 merge or approved specification')
  const git=(...args)=>run('git',['--no-replace-objects','-C',checkout,...args],{timeout:45000,maxBuffer:128*1024*1024,encoding:'buffer'})
  const {stdout:archive}=await git('archive','--format=tar',request.revision)
  const probe=await readFile(new URL('./studio-r1-probes.mjs',import.meta.url))
  const started=new Date().toISOString()
  const bound=randomInt(1000,9000)
  const observed=parseRun(await execute(image,archive,probe,bound),spec)
  const result={schema:'forgegentic.r1.observations.v1',request,image,archive:hash(archive),probe:hash(probe),
    harness:hash(script),bound,started,finished:new Date().toISOString(),...observed}
  const data=JSON.stringify(result)
  const id=hash(data)
  const runs=join(dir,'observations')
  await mkdir(runs,{recursive:true,mode:0o700})
  await saveExact(join(runs,id+'.json'),data)
  const temp=join(runs,randomUUID())
  await writeFile(temp,id,{flag:'wx',mode:0o600})
  await rename(temp,join(runs,'latest'))
  return {id,...result}
}

export async function observations(dir,request) {
  const runs=join(dir,'observations')
  const id=await readFile(join(runs,'latest'),'utf8').catch(error=>{if(error.code!=='ENOENT')throw error})
  if(id===undefined) return
  if(!pin.test(id)) throw Error('Invalid observation ID')
  const bytes=await readFile(join(runs,id+'.json'))
  const report=JSON.parse(bytes)
  if(hash(bytes)!==id || JSON.stringify(report.request)!==JSON.stringify(request)) throw Error('R1 observations no longer match the verified merge')
  return {id,...report}
}
