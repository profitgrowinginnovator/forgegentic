import { test, expect } from 'vitest'
import { runtimeHint } from './studio-fastgentic.mjs'

test.each([['arm64','aarch64'],['amd64','x86_64']])('selects verifier Linux pins for %s', async (arch, cpu) => {
  const hint = await runtimeHint('Requires Fastgentic', async () => 'linux/'+arch)
  expect(hint).toContain('platform linux/'+arch)
  const pins = JSON.parse(hint.split('\n').at(-1))
  const target = cpu+'-unknown-linux-gnu'
  expect(pins[target]['fastgentic-'+target+'.sig']).toMatch(/^[a-f0-9]{64}$/)
  expect(hint).not.toContain('apple-darwin')
})
test('fails closed for unknown verifier CPUs and skips unrelated tasks', async () => {
  await expect(runtimeHint('Fastgentic', async () => 'linux/s390x')).rejects.toThrow('No qualified')
  expect(await runtimeHint('Other work', () => { throw Error('unexpected Docker access') })).toBe('')
})
