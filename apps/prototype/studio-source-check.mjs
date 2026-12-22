import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'

const [manifest, pin, command, ...args] = process.argv.slice(2)
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const bytes = await readFile(manifest)
if (!pin || digest(bytes) !== pin) throw Error('Approved manifest changed')
const sources = JSON.parse(bytes)
if (!sources.length) throw Error('Empty manifest')
for (const source of sources) {
  if (!source.approvedAt) throw Error(source.name + ': missing approval')
  for (const item of [source,...source.documents]) {
    try {
      const content = await readFile(item.path)
      if (content.length !== item.size || digest(content) !== item.sha256) throw Error('digest mismatch')
      console.log(JSON.stringify({name:item.name,version:source.version,sha256:item.sha256}))
    } catch (error) { throw Error(item.name + ': ' + error.message) }
  }
}
if (command) {
  const result = spawnSync(command,args,{stdio:'inherit',env:{...process.env,FORGEGENTIC_MANIFEST:manifest}})
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
}
