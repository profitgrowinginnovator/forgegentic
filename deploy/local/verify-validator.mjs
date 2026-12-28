import {readFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const runtime=resolve(process.argv[2])
const {verifyReleaseSDK}=await import(pathToFileURL(join(runtime,'studio-acceptance.mjs')))
const version=(await readFile(join(runtime,'version.txt'),'utf8')).trim()
const lock=await readFile(join(runtime,'runtime-lock.json'))
const {id}=await verifyReleaseSDK(join(runtime,'validator'),version,lock)
console.log('Verified signed validator',version,id)
