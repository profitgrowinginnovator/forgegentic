import { checkDecisions } from './studio-decisions.mjs'
import { checkDocument } from './studio-design.mjs'
import { checkScreens, discoveryBytes, maxItems } from './studio-screen-model.mjs'
import { execFile } from 'node:child_process'
import { open } from 'node:fs/promises'
import { constants } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const fields = ['acceptance', 'assumptions', 'questions', 'requirements']

function invalid(check, message) {
  throw Object.assign(Error(message), { check: 'discovery-' + check })
}

export const fieldsError = 'Expected requirements, assumptions, questions, acceptance and optional screens.'

export function validateDiscovery(result, preview = false, requireWrapper = false) {
  // Only unwrap the exact alternative shape. Ambiguous or extra data must fail.
  if (result && Object.hasOwn(result, 'prototype')) {
    const { prototype, ...rest } = result
    if (Object.hasOwn(rest, 'screens') || !prototype || !Object.hasOwn(prototype, 'screens') ||
        Object.keys(prototype).length !== 1) invalid('fields', fieldsError)
    result = { ...rest, screens: prototype.screens }
  } else if (requireWrapper) invalid('fields', fieldsError)
  if (!result || Object.keys(result).filter(key => key !== 'screens' && key !== 'designHtml' && key !== 'journey' && key !== 'suggestions' && key !== 'blockers').sort().join() !== fields.join())
    invalid('fields', fieldsError)
  for (const field of fields) {
    const entries = result[field]
    if (!Array.isArray(entries) || (!entries.length && field !== 'assumptions' && field !== 'questions'))
      invalid(field, 'Missing discovery list or required entries in ' + field + '.')
    if (entries.length > maxItems)
      invalid(field + '-limit', 'Discovery returned ' + entries.length + ' ' + field + '. The limit is ' + maxItems + '.')
    if (entries.some(value => typeof value !== 'string' || !value.trim() || value.length > 500))
      invalid(field + '-text', 'Each entry in ' + field + ' needs 1–500 characters.')
  }
  checkDecisions(result)
  if (result.journey !== undefined && (!Array.isArray(result.journey) || !result.journey.length || result.journey.length > 20 ||
    result.journey.some(step => !step || Object.keys(step).sort().join() !== 'action,expect' ||
      ![step.action,step.expect].every(text => typeof text === 'string' && text.trim() && text.length <= 120))))
    invalid('journey','Provide up to 20 steps with a visible action and expected text.')
  if (Object.hasOwn(result,'designHtml')) {
    checkDocument(result.designHtml)
    if (!/<style\b/i.test(result.designHtml) || !/<(?:button|a|input|select|summary)\b/i.test(result.designHtml))
      invalid('design', 'Interactive designs need inline styles and interactive controls.')
  }
  if (preview && !result.designHtml && result.screens === undefined)
    invalid('screens-required', 'The requested interactive prototype is missing. Discovery must include connected screens.')
  if (result.screens !== undefined) {
    try { checkScreens(result.screens) } catch (error) { invalid('screens', error.message) }
  }
  return result
}

export async function inspectDiscovery(root, name, preview = false, requireWrapper = false) {
  if (!['forgegentic-discovery.json','forgegentic-prototype.json'].includes(name)) throw new Error('Unexpected output path')
  const { stdout } = await exec('git', [
    '--no-optional-locks', '-c', 'core.fsmonitor=false', 'status', '--porcelain=v1', '--untracked-files=all', '-z',
  ], { cwd: root, maxBuffer: 8192, timeout: 3000 })
  if (stdout !== `?? ${name}\0`) throw new Error('Discovery changed paths outside its output')
  const file = await open(resolve(root, name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const metadata = await file.stat()
    if (!metadata.isFile()) throw new Error('Invalid discovery output file')
    if (metadata.size > discoveryBytes) invalid('size', 'Discovery output exceeds 64 KiB.')
    const bytes = Buffer.alloc(discoveryBytes + 1)
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0)
    if (bytesRead > discoveryBytes) throw new Error('Discovery output exceeds its size limit')
    const result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytesRead)))
    if (name === 'forgegentic-prototype.json') {
      if (!result?.designHtml || !result.journey || Object.keys(result).some(k => !['designHtml','journey','screens'].includes(k)))
        invalid('design','A revision needs an interactive design and a journey only.')
      validateDiscovery({...result, requirements:['unchanged'], acceptance:['unchanged'], questions:[], assumptions:[]},true)
      return result
    }
    return validateDiscovery(result, preview, requireWrapper)
  } finally {
    await file.close()
  }
}

export function verifyDiscoveryDesign(result, preview, mode) {
  if (mode && (result.designHtml || mode === 'supplied') && !result.journey)
    invalid('journey','Provide a primary user journey for the visual design.')
  if (mode === 'design' && (result.screens || preview) && !result.designHtml)
    invalid('design', 'Visual discovery requires a styled interactive designHtml document.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await inspectDiscovery(process.cwd(), process.argv[2], process.argv[3] === 'preview')
    verifyDiscoveryDesign(result, process.argv[3] === 'preview', process.argv[4])
    console.log('Discovery output and changed-file scope passed independent checks.')
  } catch (error) {
    console.log('Forgegentic check: ' + (error.check ?? 'discovery-output') + ' failed')
    console.error(error.message)
    process.exitCode = 1
  }
}
