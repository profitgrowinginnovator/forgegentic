import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const url = process.env.FORGEGENTIC_URL ?? 'http://127.0.0.1:5173/'
const browser = await chromium.launch({ executablePath: process.env.FORGEGENTIC_CHROME_PATH })
try {
  const page = await browser.newPage()
  const homepage = await page.goto(url)
  assert.ok(homepage?.ok())
  const studio = await page.request.get(new URL('/api/v1/studio', url).href)
  assert.ok(studio.ok(), 'Start the configured product studio first.')
  const { products, ideas } = await studio.json()
  assert.ok(Array.isArray(ideas))
  const active = products.filter(item => !item.archivedAt)
  await page.getByRole('link', { name: 'Add workspace' }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Release example' }).count(), 0)
  assert.equal(await page.getByRole('button', { name: 'Forgegentic builds itself' }).count(), 0)
  if (active.length) {
    await page.getByRole('heading', { name: active[0].name, exact: true }).waitFor()
    await page.getByRole('button', { name: 'Work', exact: true }).click()
    await page.getByRole('heading', { name: 'Ideas', exact: true }).waitFor()
  }
  await page.getByRole('link', { name: 'Forgegentic settings' }).click()
  await page.getByRole('heading', { name: 'Forgegentic settings', exact: true }).waitFor()
  await page.getByRole('heading', { name: /Archived workspaces/ }).waitFor()
  console.log('Browser acceptance passed: live workspace, real navigation and settings.')
} finally {
  await browser.close()
}
