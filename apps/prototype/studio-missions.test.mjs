import {test, expect} from 'vitest'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {missionReader} from './studio-missions.mjs'

const selected='/local/work space'
const headers={'x-forgegentic-workspace':encodeURIComponent(selected),'x-forgegentic-product':'project-1'}
async function request(handler,changes={},method='GET'){
  const response={
    status:200,headers:{},
    setHeader(k,v){this.headers[k]=v},
    writeHead(code){this.status=code;return this},
    end(body){this.body=body}
  }
  await handler({method,headers:{...headers,...changes},url:'/?run=/other'},response)
  return response
}

test('mission status is restricted to same-origin reads in the selected project',async()=>{
  const read=missionReader('/no-engine',selected)
  expect((await request(read,{},'POST')).status).toBe(405)
  for (const changes of [{'sec-fetch-site':'cross-site'},{origin:'https://other.invalid'},
    {'x-forgegentic-workspace':'another'},{'x-forgegentic-product':'../path'}]){
    expect((await request(read,changes)).status).toBe(403)
  }
  expect((await request(missionReader('/no-engine',undefined))).status).toBe(403)
  expect((await request(read)).status).toBe(409)
})

test('the bridge forwards only the fixed status command and display fields',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'mission-bridge-'))
  try{
    const bin=join(dir,'engine')
    await writeFile(bin,`#!/bin/sh
test "$#" = 3 && test "$1" = studio-missions && test "$2" = '/local/work space' && test "$3" = project-1 || exit 1
echo '[{"idea":"abc","phase":"waiting","attempt":0,"key":"secret","prompt":"private","root":"/private"}]'
`,{mode:0o700})
    const result=await request(missionReader(bin,selected))
    expect(result.headers['Cache-Control']).toBe('no-store')
    expect(JSON.parse(result.body)).toEqual([{idea:'abc',phase:'waiting',attempt:0}])
  }finally{await rm(dir,{recursive:true,force:true})}
})
