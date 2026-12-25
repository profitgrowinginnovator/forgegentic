import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { inspectExtensions } from './studio-extensions.mjs'

const hash = value => createHash('sha256').update(value).digest('hex')

test('inspection validates pinned bytes, authority and role without loading code', async () => {
  const root = await mkdtemp(join(tmpdir(), 'profile-'))
  try {
    expect(await inspectExtensions(root)).toEqual({ status: 'unconfigured' })
    const dir = join(root, 'extensions')
    await mkdir(dir, {mode: 0o700})
    const write = (file, value) => writeFile(join(dir, file), value, {mode: 0o600})
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const expiry = Date.now() + 60000
    const key = { public_key: publicKey.export({ format:'der', type:'spki' }).subarray(-32).toString('hex'),
      revoked: false, valid_until_unix_ms: expiry }
    const route = { component:'checker.wasm', release:'checker.json' }
    const snapshot = async () => {
      const bytes = JSON.stringify({ routes: { checker: route }, trust_roots: { test: key } })
      await write('deployment.json', bytes)
      await write('deployment.sha256', hash(bytes))
    }
    const manifest = { schema:1, abi:'fastgentic:runtime/application@0.1.0', tenant:'local', capability:'checker',
      contract:'forgegentic.checker@1', max_grants:[], valid_until_unix_ms:expiry, sha256:hash('fixture') }
    const release = async (body, signer = privateKey) => {
      const bytes = JSON.stringify(body)
      await write(route.release, JSON.stringify({ key_id:'test', manifest:bytes,
        signature:sign(null, Buffer.from(bytes), signer).toString('hex') }))
    }
    await snapshot()
    await write(route.component, 'fixture')
    await release(manifest)
    const inspect = () => inspectExtensions(root)
    expect((await inspect()).extensions[0].sha256).toBe(manifest.sha256)
    await write('deployment.sha256', '0'.repeat(64))
    await expect(inspect()).rejects.toThrow('pin mismatch')
    key.revoked = true
    await snapshot()
    await expect(inspect()).rejects.toThrow('revoked')
    key.revoked = false
    await snapshot()
    await release(manifest, generateKeyPairSync('ed25519').privateKey)
    await expect(inspect()).rejects.toThrow('signature')
    for (const change of [{ capability:'other' }, { abi:'different' }, { valid_until_unix_ms:1 }]) {
      await release({ ...manifest, ...change })
      await expect(inspect()).rejects.toThrow('manifest')
    }
    await release(manifest)
    await write(route.component, 'modified')
    await expect(inspect()).rejects.toThrow('digest mismatch')
    route.component = '../outside'
    await snapshot()
    await expect(inspect()).rejects.toThrow('Unsafe filename')
    route.component = 'linked'
    await symlink('checker.wasm', join(dir, 'linked'))
    await snapshot()
    await expect(inspect()).rejects.toThrow(/ELOOP/)
  } finally { await rm(root, { recursive:true, force:true }) }
})
