import { spawnSync } from 'node:child_process'
import { openInputs } from './studio-files.mjs'

const [manifest, sha256, command, ...args] = process.argv.slice(2)
const entries = await openInputs({manifest,sha256}, {
  phase:'verification', worker:'studio-source-check', attempt:process.pid,
}, event => console.log(JSON.stringify(event)))
for (const entry of entries) await entry.read()
if (command) {
  const result = spawnSync(command,args,{stdio:'inherit',env:{...process.env,
    FORGEGENTIC_MANIFEST:manifest, FORGEGENTIC_MANIFEST_SHA256:sha256,
    FORGEGENTIC_READER:new URL('./studio-files.mjs',import.meta.url).href}})
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
}
