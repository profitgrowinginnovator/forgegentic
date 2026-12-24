import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, posix, dirname } from 'node:path'

const hash = data => createHash('sha256').update(data).digest('hex')
const limit = 1024 * 1024

export function role(name) {
  if (/(^|\/)prototype\/index\.html?$/i.test(name) || /(^|\/)prototype\.html?$/i.test(name)) return 'prototype'
  if (/(^|\/)index\.html?$/i.test(name)) return 'index'
  if (/\.html?$/i.test(name)) return 'reference'
  if (/design[-_ ]?system|\.css$/i.test(name)) return 'design'
  if (/\.(png|jpe?g)$/i.test(name)) return 'image'
  if (/journey|acceptance/i.test(name)) return 'journey'
  return 'source'
}

export function entryPoint(entries, includeReference = false) {
  for (const kind of includeReference ? ['prototype','index','reference'] : ['prototype','index']) {
    const matches = entries.filter(entry => role(entry.name) === kind)
    if (matches.length) return matches.length === 1 ? matches[0] : undefined
  }
}

export function approvedEntries(idea) {
  return (idea.sources ?? []).flatMap(source => source.documents ?? [source])
}

export function designFile(root, idea, design) {
  if (!/^[a-f0-9]{64}$/.test(design.sha256)) throw Error('Invalid design identity.')
  const folder = hash(JSON.stringify([idea.productId,idea.id]))
  return join(root,'designs',folder,design.sha256 + '.html')
}

export function checkDocument(html) {
  if (typeof html !== 'string' || !html.trim() || Buffer.byteLength(html) > limit ||
      html.includes('\0') || !/<(?:html|body|main|section|div|article|header|button|form)\b/i.test(html))
    throw Error('Provide an HTML design under 1 MiB.')
}

export async function storeDesign(root, idea, kind, name, html) {
  checkDocument(html)
  const design = { kind, name, sha256:hash(html) }
  const path = designFile(root,idea,design)
  await mkdir(dirname(path),{recursive:true,mode:0o700})
  try { await writeFile(path,html,{flag:'wx',mode:0o600}) }
  catch (error) {
    if (error.code !== 'EEXIST') throw error
    await readDesign(root,idea,design)
  }
  return design
}

export async function readDesign(root,idea,design) {
  const html = await readFile(designFile(root,idea,design),'utf8')
  if (hash(html) !== design.sha256) throw Error('The local design changed. Repeat discovery before review.')
  return html
}

// Resolve only approved siblings of the selected document. Never fetch URLs.
export async function suppliedDesign(root,idea,entries,includeReference = false) {
  const entry = entryPoint(entries,includeReference)
  if (!entry) return
  const text = async item => {
    if (item.size > limit) throw Error('Design file exceeds 1 MiB.')
    return new TextDecoder('utf-8',{fatal:true}).decode(await item.read())
  }
  let html = await text(entry)
  const sibling = name => {
    if (/^(?:[a-z]+:|\/|\\)/i.test(name)) return
    const path = posix.join(posix.dirname(entry.name),name.split(/[?#]/)[0])
    const matches = entries.filter(e => e.name === path && (entry.name === entry.source ?
      e.name === e.source : e.source === entry.source))
    return matches.length === 1 ? matches[0] : undefined
  }
  for (const [tag,type,url] of html.matchAll(/<(script|link)\b[^>]*?\b(?:src|href)=["']([^"']+)["'][^>]*>(?:\s*<\/script>)?/gi)) {
    const file = sibling(url)
    if (!file) continue
    const js = type.toLowerCase() === 'script'
    if (js ? !/\.js$/i.test(file.name) : !/\.css$/i.test(file.name)) continue
    const data = await text(file)
    const element = js ? 'script' : 'style'
    html = html.replace(tag, () => '<'+element+'>'+data+'</'+element+'>')
    if (Buffer.byteLength(html) > limit) throw Error('Combined prototype exceeds 1 MiB.')
  }
  for (const [tag,url] of html.matchAll(/<img\b[^>]*?\bsrc=["']([^"']+)["'][^>]*>/gi)) {
    const file = sibling(url)
    if (!file || !/\.(png|jpe?g)$/i.test(file.name) || file.size > limit) continue
    const mime = /\.png$/i.test(file.name) ? 'png' : 'jpeg'
    const uri = 'data:image/'+mime+';base64,'+(await file.read()).toString('base64')
    html = html.replace(tag,()=>tag.replace(url,()=>uri))
    if (Buffer.byteLength(html) > limit) throw Error('Combined prototype exceeds 1 MiB.')
  }
  return storeDesign(root,idea,'supplied',entry.name,html)
}

export const designBrief = 'Work as a UX designer before implementation. Identify the first-time user and their primary task. Use supplied design systems, screenshots and reference screens for visual hierarchy and user journeys for acceptance. Minimise clicks and jargon. Show realistic sample data, helpful empty and error states, accessible labels, keyboard navigation and responsive layouts. Never include private data, remote resources or credentials.'

// Only return bounded JPEG evidence tied to this candidate and approved design.
export async function browserReview(entry, current, draft) {
  if (!draft?.design || !Number.isSafeInteger(current.attempt) || !['passed','failed'].includes(current.status)) return
  try {
    const {commit} = JSON.parse(await readFile(join(entry.evidence,'task-0-attempt-'+current.attempt,'snapshot.json'),'utf8'))
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit) || (current.commit && commit !== current.commit)) return
    const report = JSON.parse(await readFile(join(entry.dir,'ux-'+commit+'.json'),'utf8'))
    if (report.revision !== draft.digest || report.design?.sha256 !== draft.design.sha256 ||
        !Array.isArray(report.views) || report.views.length !== 2 || !Array.isArray(report.findings)) return
    const image = value => typeof value === 'string' && value.startsWith('/9j/') &&
      value.length < 4*1024*1024 && /^[A-Za-z0-9+/=]+$/.test(value) ? value : undefined
    return { commit, passed: report.passed === true,
      findings:report.findings.filter(f=>typeof f==='string').slice(0,20).map(f=>f.slice(0,400)),
      views:report.views.map((v,i) => ({
        width: i ? 390 : 1440, actions:v.steps.slice(0,20).map(step=>String(step.action).slice(0,120)),
        difference:Number.isFinite(v.averageChannelDifferencePercent) ? v.averageChannelDifferencePercent : null,
        reference:image(v.reference), actual:image(v.actual), result:image(v.result),
      })) }
  } catch { return undefined }
}
