// Run from the repository root with the four downloaded release assets in argv[2].
import assert from 'node:assert/strict'
import { createHash, createPublicKey, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'

const dir = resolve(process.argv[2])
const lock = JSON.parse(readFileSync('engine/sdlc/runtime-lock.json'))
// Fastgentic Cargo.toml at the locked source commit.
const key = Buffer.from('RWSxi+Bp0Zbwv+dZu3TQlP2yIb8z9NqXXQoAAiO9/arfwuYv+hucOTH/', 'base64')
const pub = createPublicKey({type:'spki', format:'der', key:Buffer.concat([
  Buffer.from('302a300506032b6570032100','hex'),key.subarray(10)
])})
const hash = (bytes,algorithm='sha256') => createHash(algorithm).update(bytes).digest()
const image = 'debian:trixie-slim@sha256:faa19aad47c2bab02ff384beff2e98af8a452d6a089015a639b502e123d48979'
for (const [arch,cpu] of [['arm64','aarch64'],['amd64','x86_64']]) {
  const target = cpu+'-unknown-linux-gnu'
  const pins = lock.linux[target]
  const name = 'fastgentic-'+target
  const binary = readFileSync(join(dir,name))
  const signature = readFileSync(join(dir,name+'.sig'))
  assert.equal(hash(binary).toString('hex'), pins[name])
  assert.equal(hash(signature).toString('hex'), pins[name+'.sig'])
  const [,raw,line,global] = signature.toString().split('\n')
  const sig = Buffer.from(raw,'base64')
  const comment = line.slice('trusted comment: '.length)
  assert.equal(sig.subarray(0,2).toString(),'ED')
  assert(sig.subarray(2,10).equals(key.subarray(2,10)))
  assert(verify(null, hash(binary,'blake2b512'), pub, sig.subarray(10)))
  assert(verify(null, Buffer.concat([sig.subarray(10),Buffer.from(comment)]), pub, Buffer.from(global,'base64')))
  assert(comment.includes('file:'+name+'\t'))
  const output = execFileSync('docker',['run','--rm','--network=none','--platform','linux/'+arch,
    '--user','1000:1000','-e','HOME=/tmp','-v',join(dir,name)+':/asset:ro',image,'sh','-ec',
    'cp /asset /tmp/fg; chmod +x /tmp/fg; /tmp/fg --version; /tmp/fg doctor --json; cd /tmp/.cache/fastgentic/*/libexec/fastgentic; test -d sdk; sha256sum registry/flow-runtime.wasm registry/flow.extension.json'
  ],{encoding:'utf8'}).trim().split('\n')
  assert.equal(output.shift(),'fastgentic '+lock.version)
  const doctor = JSON.parse(output.shift())
  for (const name of ['fastgentic-host','fastgentic-compiler','local.wasm','sqlite.wasm']) {
    assert.equal(doctor.tools[name],pins[name])
  }
  for (const line of output) {
    const [digest,path] = line.split('  ')
    assert.equal(digest,lock.sha256[path])
  }
  console.log(target,lock.version,'signature, offline doctor, SDK presence and registry passed')
}
