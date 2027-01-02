import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { readFile } from 'node:fs/promises'

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH })
try {
  for (const width of [390, 1440]) {
    const page = await browser.newPage({viewport:{width,height:850}})
    page.setDefaultTimeout(6000)
    page.on('pageerror',console.error)
    const idea = {id:'i', productId:'p', title:'Example', description:'Brief', createdAt:'2026-01-01',
      discovery:{status:'passed',runId:'r',result:{questions:['First?', 'Second?'],requirements:['Test'],assumptions:[],acceptance:['Works']}}}
    const posts = []
    await page.route('**/*', async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (path === '/api/v1/studio') {
        if (request.method() === 'POST') {
          posts.push(request.postDataJSON())
          return route.abort()
        }
        return route.fulfill({json:{products:[{id:'p',name:'Example',repository:'/repo'}],ideas:[idea],repositories:['/repo']}})
      }
      if (path === '/' || path.startsWith('/assets/')) return route.fulfill({path:'dist' + (path === '/' ? '/index.html' : path)})
      return route.abort()
    })
    await page.goto('http://localhost/?workspace=p&view=Work&idea=i')
    const fields = page.locator('.discovery-form textarea')
    const texts = process.argv.length === 5 ? await Promise.all(process.argv.slice(2).map(p => readFile(p,'utf8'))) :
      ['A','B','instructions'].map(x => '  | A | B |\n\n  - 🐘\n' + x.repeat(x.length===1?12000:400) + ' END  ')
    for (const [i,text] of texts.entries()) {
      const field = fields.nth(i)
      await field.focus()
      await page.keyboard.insertText(text)
      await page.keyboard.insertText(' edited')
      assert.equal(await field.inputValue(),text+' edited')
      await page.keyboard.press('Tab')
      if (i<2) assert.ok(await fields.nth(i+1).evaluate(e=>e===document.activeElement))
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await page.reload()
    await page.getByText('Continue to prototype',{exact:true}).click()
    await page.getByText(/Could not confirm submission/).waitFor()
    assert.equal(posts.length,1)
    assert.deepEqual([...posts[0].answers,posts[0].additionalInstructions], texts.map(t=>t+' edited'))
    assert.deepEqual(await fields.evaluateAll(nodes=>nodes.map(n=>n.value)),texts.map(t=>t+' edited'))
    console.log(width,'px, restored, submitted and retained',texts.map(t=>Buffer.byteLength(t+' edited')))
    await page.close()
  }
} finally { await browser.close() }
