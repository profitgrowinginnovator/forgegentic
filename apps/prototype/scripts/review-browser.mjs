import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const cases = JSON.parse(await readFile(new URL('../../../contracts/v1/cases.json', import.meta.url)))
const browser = await chromium.launch({
  executablePath: process.env.FORGENTIC_CHROME_PATH,
})
const page = await browser.newPage()
const pageErrors = []
page.on('pageerror', error => pageErrors.push(String(error)))
const button = name => page.getByRole('button', { name, exact: true })
const labels = {
  pending: 'Pending', succeeded: 'Succeeded', awaiting_approval: 'Awaiting approval',
  rejected: 'Rejected', blocked: 'Blocked',
}
async function checkSnapshot(name) {
  const { request, response } = cases.find(item => item.name === name)
  await page.locator('.summary').getByText(response.status, { exact: true }).waitFor()
  const rows = await page.locator('tbody tr').evaluateAll(elements =>
    elements.map(row => Array.from(row.cells, cell => cell.innerText.trim())))
  assert.deepEqual(rows, request.workflow.steps.map((step, index) =>
    [step.id, step.kind, step.dependsOn.join(' ') || '—', labels[response.steps[index].state]]))
  const events = await page.locator('.events li').evaluateAll(elements =>
    elements.map(row => [row.firstElementChild.textContent, row.querySelector('code').textContent,
      row.querySelector('div > span').textContent]))
  assert.deepEqual(events, response.events.map(event => [String(event.seq), event.stepId, labels[event.state]]))
  assert.equal(await button('Approve gate').count(), name === 'waiting' ? 1 : 0)
  assert.equal(await button('Reject gate').count(), name === 'waiting' ? 1 : 0)
}

try {
  await page.goto(process.env.FORGENTIC_URL ?? 'http://127.0.0.1:5173')
  await checkSnapshot('waiting')
  // Exercise the normal tab order and native keyboard activation of the gate.
  const focused = []
  for (let index = 0; index < 6; index++) {
    await page.keyboard.press('Tab')
    focused.push(await page.evaluate(() => document.activeElement.textContent.trim()))
  }
  assert.deepEqual(focused, ['Release example', 'Forgentic builds itself', 'Workflow JSON', 'Reset', 'Reject gate', 'Approve gate'])
  await page.keyboard.press('Enter')
  await checkSnapshot('approve')
  await button('Reset').click()
  await checkSnapshot('waiting')
  await button('Reject gate').click()
  await checkSnapshot('reject')
  await button('Reset').click()
  await checkSnapshot('waiting')

  await button('Workflow JSON').click()
  const editor = page.getByRole('textbox', { name: 'Workflow JSON' })
  await editor.fill('{"steps":[{"id":"solo","kind":"task","dependsOn":[]}]}')
  await button('Apply workflow').click()
  await page.locator('tbody').getByText('solo').waitFor()
  assert.match(await page.locator('.summary').innerText(), /completed/i)
  assert.equal(await button('Approve solo').count(), 0)
  for (const [input, code] of [
    ['{', 'INVALID_JSON'],
    ['{"steps":[],"steps":[]}', 'INVALID_REQUEST'],
    [JSON.stringify(cases.find(item => item.name === 'cycle').request.workflow), 'INVALID_WORKFLOW'],
  ]) {
    await editor.fill(input)
    await button('Apply workflow').click()
    await page.getByRole('alert').waitFor()
    assert.match(await page.getByRole('alert').innerText(), new RegExp(code))
    assert.match(await page.locator('tbody').innerText(), /solo/)
  }

  await page.reload()
  await checkSnapshot('waiting')
  await button('Forgentic builds itself').click()
  await button('Reject approve-release').click()
  await page.getByRole('row').filter({ hasText: 'deploy-release' }).first().getByText('Blocked', { exact: true }).waitFor()
  await button('Forgentic builds itself').click()
  await button('Approve approve-release').click()
  for (const [stage, expected] of [
    ['Idea', 'Brief'], ['Plan', 'acceptance checks'], ['Build', 'snapshot viewer'],
    ['Verify', 'validation cases'], ['Review', 'production release approved'],
    ['Deploy', 'Forgentic v0.2 available'], ['Operate', 'healthy rollout'],
    ['Maintain', 'prioritised'], ['Evolve', 'explain which prerequisite blocked each step'],
  ]) {
    await button(stage).click()
    await page.locator('.stage-detail .output').waitFor()
    assert.match(await page.locator('.stage-detail .output').innerText(), new RegExp(expected, 'i'))
  }
  await button('Start next iteration').click()
  await page.getByRole('heading', { name: 'Explain blocked steps', exact: true }).waitFor()
  assert.equal(await button('Approve approve-release').count(), 1)
  if (new URL(page.url()).searchParams.get('adapter') === 'engine') {
    await page.route('**/api/v1/evaluate', route => route.abort())
    await button('Reset').click()
    await page.getByRole('alert').getByText(/Transport failure/).waitFor()
    await page.getByRole('heading', { name: 'Explain blocked steps', exact: true }).waitFor()
  }
  assert.deepEqual(pageErrors, [])
  console.log('Browser acceptance passed: golden snapshots, keyboard, JSON editing, refresh, lifecycle and next iteration.')
} finally {
  await browser.close()
}
