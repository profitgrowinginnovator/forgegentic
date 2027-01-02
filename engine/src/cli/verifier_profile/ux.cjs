// Browser review runs separately from the implementation worker and project tests.
// Only the JSON evidence goes to stdout. Errors and screenshots stay local.
const { chromium } = require('playwright-core')
const { readFileSync } = require('node:fs')
const { createHash } = require('node:crypto')
const { setTimeout: sleep } = require('node:timers/promises')
const { html, revision, design, journey } = JSON.parse(readFileSync(process.argv[2]))
const origin = 'http://127.0.0.1:4173'
const report = { revision, design, views: [], findings: [], passed: false }
const screenshot = page => page.screenshot({ type:'jpeg', quality:80, animations:'disabled', timeout:8000 }).then(bytes=>bytes.toString('base64'))
const normal = text => text.replace(/\s+/g,' ').trim().toLowerCase()
const controls = 'a[href],button,[role="button"],[role="link"],input[type="submit"],summary'

async function inspect(page) {
  return page.evaluate(selector => {
    const visible = node => !!node.getClientRects().length && getComputedStyle(node).visibility!=='hidden'
    const label = node => (node.getAttribute('aria-label') || node.innerText || node.value || node.title || '').trim()
    const actions = [...document.querySelectorAll(selector)].filter(visible)
    return {
      jargon: [...new Set(document.body.innerText.match(/\b(?:git checkout|cargo run|localhost|sha256|json schema|npm install|stack trace|stdout|stderr)\b/gi) ?? [])].slice(0,10),
      overflow: Math.max(0,document.documentElement.scrollWidth-innerWidth),
      actions:actions.map(label).filter(Boolean).slice(0,100),
      small:actions.filter(node=>node.offsetWidth < 24 || node.offsetHeight < 24).length,
      headings:[...document.querySelectorAll('h1,h2')].filter(visible).map(label).slice(0,16),
      unlabelled:[...document.querySelectorAll('input:not([type=hidden]),select,textarea')].filter(node=>
        visible(node) && !node.labels?.length && !node.getAttribute('aria-label') && !node.getAttribute('aria-labelledby')).length,
    }
  },controls)
}

async function compare(page,reference,actual) {
  return page.evaluate(async images=>{
    const canvas=document.createElement('canvas')
    canvas.width=96;canvas.height=80
    const ctx=canvas.getContext('2d')
    const samples=[]
    for(const bytes of images) {
      const img=new Image()
      img.src='data:image/jpeg;base64,'+bytes
      await img.decode()
      ctx.drawImage(img,0,0,96,80)
      samples.push(ctx.getImageData(0,0,96,80).data)
    }
    let sum=0
    for(let i=0;i<samples[0].length;i++) if(i%4!==3) sum+=Math.abs(samples[0][i]-samples[1][i])
    return Math.round(100*sum/(96*80*3*255))
  },[reference,actual])
}

async function review(browser,width,height) {
  const view = {width,height,steps:[]}
  report.views.push(view)
  const ctx = await browser.newContext({viewport:{width,height},serviceWorkers:'block'})
  try {
    const reference = await ctx.newPage()
    await reference.route('**/*',route=>route.abort())
    await reference.setContent(html,{timeout:6000})
    await reference.waitForTimeout(350)
    view.reference = await screenshot(reference)
    view.expected = await inspect(reference)
    await reference.close()
    const app = await ctx.newPage()
    await app.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort())
    app.setDefaultTimeout(5000)
    await app.goto(origin)
    await app.waitForTimeout(500)
    view.actual = await screenshot(app)
    view.observed = await inspect(app)
    const neutral = await ctx.newPage()
    view.averageChannelDifferencePercent = await compare(neutral,view.reference,view.actual)
    await neutral.close()
    if(view.averageChannelDifferencePercent>12)
      report.findings.push(width+'px: compare the screenshots for differences in layout, contrast and visual hierarchy.')
    if(view.observed.jargon.length) report.findings.push(width+'px: move implementation terms into help or advanced settings ('+view.observed.jargon.join(', ')+').')
    if(view.observed.actions.length>view.expected.actions.length+5) report.findings.push(width+'px: group secondary actions and keep the primary task easy to find.')
    if(view.observed.small) report.findings.push(width+'px: enlarge '+view.observed.small+' small controls or check their spacing.')
    if(view.observed.unlabelled) report.findings.push(width+'px: add accessible labels to '+view.observed.unlabelled+' fields.')
    if(view.observed.overflow>2) throw Error('Eliminate horizontal page scrolling ('+view.observed.overflow+'px).')
    if(!view.observed.actions.length) throw Error('No visible starting action. Provide a clear first step.')
    const expected = journey.length ? journey : [{action:view.expected.actions.find(text=>/try demo|start demo|get started/i.test(text)) || view.expected.actions[0]}]
    const fixtures = JSON.parse(fixture('forgegentic.verify/reviewer.json',4096) ?? '{}')
    for(const step of expected) {
      if(!step.action) throw Error('The reference has no identifiable first action.')
      const before = await app.locator('body').innerText()
      const pattern = new RegExp(step.action.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'i')
      const matches = app.getByRole('button',{name:pattern}).or(app.getByRole('link',{name:pattern})).or(app.locator('summary').filter({hasText:pattern}))
      const action = matches.filter({visible:true}).first()
      try {
        await action.waitFor({state:'visible',timeout:4000})
        await action.focus({timeout:4000})
      } catch {
        const screen = await inspect(app)
        const heading = screen.headings[0] || 'untitled screen'
        throw Error('Could not focus “'+step.action+'” on “'+heading+'”. Visible actions: '+(screen.actions.slice(0,6).join(', ') || 'none'))
      }
      if(!await action.evaluate(el=>document.activeElement===el)) report.findings.push(width+'px: make '+step.action+' keyboard focusable.')
      await signedDecision(app, step, view.steps.length+1, fixtures)
      await action.click({timeout:4000})
      view.steps.push(step)
      if(step.expect) await app.getByText(step.expect,{exact:false}).filter({visible:true}).first().waitFor().catch(async ()=>{
        if (await app.locator('input[type=file]:visible').count())
          throw Error('After “'+step.action+'”, expected “'+step.expect+'”. Check the required upload and offline reviewer fixture at step '+view.steps.length+'.')
        throw Error('After “'+step.action+'”, expected to see “'+step.expect+'”.')
      })
      await app.waitForTimeout(250)
      if(normal(before)===normal(await app.locator('body').innerText())) throw Error('No visible feedback after '+step.action)
      if((await inspect(app)).overflow>2) throw Error('Fix horizontal scrolling after '+step.action)
    }
    view.result = await screenshot(app)
    view.clicks = view.steps.length
  } catch(error) {
    report.findings.unshift(width+'px: '+error.message.split('\n')[0].slice(0,240))
    view.failed = true
  } finally { await ctx.close() }
}

async function run() {
  if(createHash('sha256').update(html).digest('hex')!==design.sha256) throw Error('Approved HTML changed.')
  const browser = await chromium.launch({executablePath:process.env.UX_CHROMIUM || '/usr/bin/chromium',headless:true})
  try {
    const deadline=Date.now()+300000
    while(!await fetch(origin,{signal:AbortSignal.timeout(2000)}).then(r=>r.ok).catch(()=>false)) {
      if(Date.now()>deadline) throw Error('The candidate did not start on port 4173 within five minutes. Check the application startup log.')
      await sleep(500)
    }
    const width = Number(process.argv[3])
    if (![1440,390].includes(width)) throw Error('Missing review viewport.')
    await review(browser,width,900)
    report.passed = report.views.every(v=>!v.failed)
  } finally {await browser.close()}
}
run().catch(error=>report.findings.push(error.message.slice(0,300))).finally(()=>{
  process.stdout.write(JSON.stringify(report))
  process.exitCode=report.passed?0:1
})
