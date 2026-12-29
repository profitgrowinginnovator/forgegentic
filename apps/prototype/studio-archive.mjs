import { createHash } from 'node:crypto'
import { inflateRawSync, crc32 } from 'node:zlib'

export function limit(key, fallback) {
  const n = Number(process.env['FORGEGENTIC_' + key] ?? fallback)
  if (!Number.isSafeInteger(n) || n <= 0) throw Error('Invalid limit ' + key)
  return n
}

// These formats are stored as source documents, never served as web assets.
export function isSupportingDocument(name) {
  return /\.(md|markdown|txt|json|ya?ml|csv|xml|pdf|docx|xlsx|html?|css|js|png|jpe?g)$/i.test(name)
}

export function unpack(bytes, { restoreApproved = false } = {}) {
  const u16 = offset => bytes.readUInt16LE(offset)
  const u32 = offset => bytes.readUInt32LE(offset)
  const end = bytes.length - 22
  if (end < 0 || u32(end) !== 0x06054b50 || u32(end+4) || u16(end+20) ||
      u16(end+8) !== u16(end+10)) throw Error('Unsupported or corrupt ZIP')
  const count = u16(end+10)
  if (!count || count > limit('ZIP_ENTRIES',250)) throw Error('Invalid ZIP entry count')
  let pos = u32(end+16)
  if (pos + u32(end+12) !== end) throw Error('Invalid ZIP directory')
  const start = pos
  const seen = new Set()
  const docs = []
  let total = 0
  for (let i=0; i<count; i++) {
    if (u32(pos) !== 0x02014b50) throw Error('Invalid ZIP record')
    const method = u16(pos+10), size = u32(pos+24), compressed = u32(pos+20)
    const offset = u32(pos+42), type = (u32(pos+38) >>> 16) & 0xf000
    const raw = bytes.subarray(pos+46,pos+46+u16(pos+28))
    const name = raw.toString()
    const directory = name.endsWith('/')
    const parts = (directory ? name.slice(0,-1) : name).split('/')
    const key = name.normalize().toLowerCase()
    if (!Buffer.from(name).equals(raw) || /[\\:\x00-\x1f]/.test(name) ||
        parts.some(p => !p || p === '.' || p === '..') || seen.has(key) ||
        parts.length - Number(!directory) > limit('ZIP_DEPTH',10) ||
        (type && type !== (directory ? 0x4000 : 0x8000)) ||
        u16(pos+8) & 1 || ![0,8].includes(method) ||
        u32(offset) !== 0x04034b50 || u16(offset+8) !== method ||
        u16(offset+6) !== u16(pos+8) || !raw.equals(bytes.subarray(offset+30,offset+30+u16(offset+26))))
      throw Error(name + ': unsafe or unsupported entry')
    seen.add(key)
    const begin = offset+30+raw.length+u16(offset+28)
    total += size
    if (size > limit('ZIP_MEMBER_BYTES',50000000) || total > limit('ZIP_EXPANDED_BYTES',250000000) ||
        begin+compressed > start || (directory && size)) throw Error(name + ': invalid size or ZIP limit exceeded')
    const input = bytes.subarray(begin,begin+compressed)
    const data = method ? inflateRawSync(input,{maxOutputLength: Math.max(1,size)}) : input
    if (data.length !== size || crc32(data) !== u32(pos+16)) throw Error(name + ': corrupt entry')
    if (!directory) {
      if ((!isSupportingDocument(name) && name !== 'validate_evidence.py') ||
          (data.toString('hex',0,4) === '504b0304' && !/\.(docx|xlsx)$/i.test(name)))
        throw Error(name + ': unsupported document or nested archive')
      docs.push({name,data})
    }
    pos += 46+raw.length+u16(pos+30)+u16(pos+32)
  }
  if (pos !== end || !docs.length) throw Error('Empty or corrupt ZIP')
  verifyAttachmentManifest(docs, restoreApproved)
  return docs
}

// The manifest checks internal consistency only. Owner approval still binds
// the entire ZIP. The optional evidence helper stays in a private numeric slot.
function verifyAttachmentManifest(docs, restoreApproved) {
  const manifest = docs.find(doc => doc.name.toLowerCase() === 'attachment-manifest.json')
  if (!manifest) {
    if (docs.some(doc => doc.name === 'validate_evidence.py'))
      throw Error('validate_evidence.py: unsupported without attachment manifest')
    return
  }
  const { version, files: entries, sources } = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifest.data)) ?? {}
  // Older approved manifests called the same digest records "sources".
  // Keep the normal import policy and all per-entry checks intact.
  const legacy = restoreApproved && version === undefined && entries === undefined && Array.isArray(sources)
  const files = legacy ? sources : entries
  if ((!legacy && version !== '1.0') || !Array.isArray(files) || !files.length || files.length !== docs.length - 1)
    throw Error('Invalid attachment manifest version or file count')
  const remaining = new Map(docs.filter(doc => doc !== manifest).map(doc => [doc.name, doc.data]))
  for (const entry of files) {
    const data = remaining.get(entry?.path)
    if (!data || entry.bytes !== data.length ||
        entry.sha256 !== createHash('sha256').update(data).digest('hex'))
      throw Error('Attachment manifest mismatch or duplicate entry')
    remaining.delete(entry.path)
  }
}
