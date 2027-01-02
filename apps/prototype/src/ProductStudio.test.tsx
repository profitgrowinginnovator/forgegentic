// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import ProductStudio from './ProductStudio'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('opens a real workspace with no example content or invented deployment', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    repositories: ['/repo'],
    products: [{ id: 'test', name: 'Test workspace', repository: '/repo' }],
    ideas: [],
    docker: false,
  }))))
  render(<ProductStudio workspace="test" globalSettings={false} />)
  await screen.findByRole('heading', { name: 'Test workspace' })
  expect(screen.getByText('No release is running.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'New idea' })).toBeTruthy()
  expect(screen.queryByText('Release example')).toBeNull()
  expect(screen.queryByText('Forgegentic builds itself')).toBeNull()
})

it('surfaces the service setup message when the deployed UI has no backend', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    error: 'Connect a product studio backend.',
  }), { status: 503 })))
  render(<ProductStudio workspace={null} globalSettings={false} />)
  expect((await screen.findByRole('alert')).textContent).toBe('Connect a product studio backend.')
})

it.each(['rework', 'publish', 'base change'])('loads review details on demand before %s', async decision => {
  const commit = 'a'.repeat(64)
  const workspace = { id: 'test', name: 'Test workspace', repository: 'https://github.com/example/project' }
  const idea = {
    id: 'idea', productId: workspace.id, title: 'Save progress', description: 'Persist the checklist.',
    prototype: { digest: 'preview', decision: { status: 'approved' } }, candidateFingerprint: 'fingerprint',
  }
  const data = { repositories: [workspace.repository], products: [workspace], ideas: [idea], docker: true, candidateBuild: true }
  const document = { path: 'docs/test-cases.md', source: '## Checklist tests\n\n- **Reload** the checklist.', diff: '+## Checklist tests' }
  const candidate = { status: 'passed', phase: 'verifying', commit, changedPaths: [document.path, 'src/lib.rs'], attempt: 1 }
  let polls = 0
  const fetch = vi.fn(async (_url: string, options?: RequestInit) => {
    const action = options?.body && JSON.parse(String(options.body))
    if (action?.action === 'candidate-status') {
      return new Response(JSON.stringify({ ...data, candidate: ++polls === 1 ? { status: 'running', phase: 'verifying' } : candidate }))
    }
    if (decision === 'base change' && action?.action === 'candidate-review')
      return new Response(JSON.stringify({ ...data, candidate: { ...candidate, baseAdvanced: true } }))
    if (action?.action === 'candidate-refresh')
      return new Response(JSON.stringify({ ...data, candidate: { status: 'running', updatingBase: true, phase: 'developing' } }))
    if (action?.action === 'candidate-review') return new Response(JSON.stringify({
      ...data, candidate: { ...candidate, documents: [document.path], hasVerificationOutput: true, approvalKey: 'key', releasePlan: { mode: 'patch', token: 'release-token', tag: 'v0.3.5' } },
    }))
    if (action?.action === 'candidate-content') return new Response(JSON.stringify({ content: {
      text: action.kind === 'markdown' ? document.source : action.kind === 'diff' ? document.diff : 'Functional tests passed',
    } }))
    if (action?.action === 'candidate-deploy-approve') return new Response(JSON.stringify({
      ...data, candidate: { ...candidate, pr: 'https://github.com/example/project/pull/1' },
    }))
    if (action?.action === 'candidate-rework') return new Response(JSON.stringify({
      ...data, candidate: { status: 'running', phase: 'developing' },
    }))
    return new Response(JSON.stringify(data))
  })
  vi.stubGlobal('fetch', fetch)
  render(<ProductStudio workspace={workspace.id} globalSettings={false} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Work' }))
  fireEvent.click(await screen.findByRole('button', { name: idea.title }))
  expect(await screen.findByText('Running verification checks')).toBeTruthy()
  if (decision === 'base change') {
    expect(await screen.findByText('Developing candidate', {}, { timeout: 4500 })).toBeTruthy()
    const calls = fetch.mock.calls.map(([, request]) => request?.body && JSON.parse(String(request.body)))
    expect(calls.filter(action => action?.action === 'candidate-refresh')).toEqual([{action:'candidate-refresh', ideaId:idea.id, commit}])
    expect(calls.some(action => action?.action === 'candidate-deploy-approve')).toBe(false)
    return
  }
  expect(await screen.findByRole('heading', { name: 'Review verified changes' }, { timeout: 4500 })).toBeTruthy()
  const requests = () => fetch.mock.calls.flatMap(([, request]) => request?.body ? [JSON.parse(String(request.body))] : [])
  const requestsFor = (kind: string) => requests().filter(action => action.action === 'candidate-content' && action.kind === kind)
  expect(requests().filter(action => action.action === 'candidate-content')).toHaveLength(0)
  fireEvent.click(await screen.findByText(document.path, { selector: 'summary code' }))
  expect(await screen.findByText(document.diff)).toBeTruthy()
  expect(requestsFor('diff').map(action => action.path)).toEqual([document.path])
  fireEvent.click(await screen.findByRole('tab', { name: 'Verification' }))
  expect(requestsFor('verification')).toHaveLength(0)
  fireEvent.click(screen.getByText('Verification output'))
  expect(await screen.findByText('Functional tests passed')).toBeTruthy()
  fireEvent.click(await screen.findByRole('tab', { name: 'Project documents' }))
  expect(requestsFor('markdown')).toHaveLength(0)
  fireEvent.click(screen.getByRole('button', { name: document.path }))
  expect(await screen.findByRole('heading', { name: 'Checklist tests' })).toBeTruthy()
  expect(screen.getByText('Reload').tagName).toBe('STRONG')
  fireEvent.click(screen.getByRole('button', { name: 'Source' }))
  expect(screen.getByText(/^## Checklist tests/, { selector: "pre" })).toBeTruthy()
  if (decision === 'publish') {
    fireEvent.click(screen.getByRole('button', { name: /^Approve deploy$/ }))
    expect(await screen.findByText('Pull request opened on GitHub.')).toBeTruthy()
    expect(requests().some(action => action.action === 'candidate-deploy-approve' && action.commit === commit &&
      action.releaseToken === 'release-token')).toBe(true)
    expect(screen.getByRole('link', { name: 'Open pull request' }).getAttribute('href')).toContain('/pull/1')
    return
  }
  fireEvent.click(screen.getByRole('button', { name: 'Request rework' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'What should change?' }), { target: { value: 'Cover restart after completion.' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send feedback and rebuild' }))
  expect(await screen.findByText('Developing candidate')).toBeTruthy()
  expect(fetch.mock.calls.some(([, request]) => {
    const action = request?.body && JSON.parse(String(request.body))
    return action?.action === 'candidate-rework' && action.commit === commit &&
      action.feedback === 'Cover restart after completion.' && action.path === document.path
  })).toBe(true)
})

it('recovers a failed verification in Work without a reviewable commit', async () => {
  const workspace = { id: 'test', name: 'Test workspace', repository: 'https://github.com/example/project' }
  const idea = { id: 'idea', productId: workspace.id, title: 'Attachments', description: 'Support ZIP files.',
    prototype: { digest: 'preview', decision: { status: 'approved' } }, candidateFingerprint: 'fingerprint' }
  const data = { repositories: [workspace.repository], products: [workspace], ideas: [idea], docker: true, candidateBuild: true }
  const starts: unknown[] = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, options?: RequestInit) => {
    const action = options?.body && JSON.parse(String(options.body))
    if (action?.action === 'candidate-start') starts.push(action)
    const candidate = starts.length ? { status: 'running', phase: 'developing' }
      : { status: 'failed', phase: 'verifying', attempt: 2, failure: 'spawnSync zip ENOENT' }
    return new Response(JSON.stringify({ ...data, candidate: action ? candidate : undefined }))
  }))
  render(<ProductStudio workspace={workspace.id} globalSettings={false} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Work' }))
  fireEvent.click(await screen.findByRole('button', { name: idea.title }))
  const rebuild = await screen.findByRole('button', { name: 'Fix and rebuild' })
  expect(screen.getByRole('button', { name: 'Verify' }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByText('spawnSync zip ENOENT')).toBeTruthy()
  fireEvent.click(rebuild)
  expect(await screen.findByText('Developing candidate')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Build' }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.queryByRole('button', { name: 'Fix and rebuild' })).toBeNull()
  expect(starts).toEqual([{ action: 'candidate-start', ideaId: idea.id, prototypeFingerprint: 'fingerprint' }])
})

it('opens Fix bug from the split button and starts the pinned report without deployment', async () => {
  const product = { id:'test', name:'Example', repository:'https://github.com/example/project', bugFixEnabled:true }
  const actions: string[] = []
  const ideas: Record<string,unknown>[] = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, options?: RequestInit) => {
    const input = options?.body && JSON.parse(String(options.body))
    if (input) actions.push(input.action)
    if (input?.action === 'submit-idea') {
      expect(input.workType).toBe('bug-fix')
      ideas.push({id:'broken',productId:'test',title:input.title,description:input.description,bugFixToken:'current'})
    }
    if (input?.action === 'fix-bug') {
      expect(input.bugFixToken).toBe('current')
      ideas[0].prototype = { digest:'repair', decision:{status:'approved',mode:'bug-fix'} }
    }
    return new Response(JSON.stringify({products:[product], repositories:[product.repository], ideas, submittedId:'broken'}))
  }))
  render(<ProductStudio workspace="test" globalSettings={false}/>)
  fireEvent.click(await screen.findByRole('button',{name:'More work types'}))
  fireEvent.click(screen.getByRole('button',{name:'Fix bug'}))
  fireEvent.change(screen.getByLabelText('Idea title'),{target:{value:'Installer'}})
  fireEvent.change(screen.getByLabelText('What went wrong?'),{target:{value:'Archive missing'}})
  fireEvent.click(screen.getByRole('button',{name:'Submit & fix bug'}))
  await screen.findByText(/Bug fix · Reproduce/)
  expect(actions).toEqual(['submit-idea','fix-bug'])
})

it('asks for workflow access before fixing and submits only the checked path', async () => {
  const product = { id:'test', name:'Example', repository:'https://github.com/example/project', bugFixEnabled:true }
  const paths = ['.github/workflows/verify.yml','.github/workflows/release.yml']
  const idea = { id:'broken',productId:'test',title:'Missing binary',description:'Repair release',workType:'bug-fix',bugFixToken:'pinned',workflowChoices:paths }
  const requests: unknown[] = []
  vi.stubGlobal('fetch',vi.fn(async (_url:string,options?:RequestInit) => {
    if (options?.body) requests.push(JSON.parse(String(options.body)))
    return new Response(JSON.stringify({products:[product], repositories:[product.repository], ideas:[idea]}))
  }))
  history.replaceState(null,'','/?view=Work&idea=broken')
  render(<ProductStudio workspace="test" globalSettings={false}/>)
  const button = await screen.findByRole('button',{name:'Fix bug'})
  expect(button.hasAttribute('disabled')).toBe(true)
  fireEvent.click(screen.getByLabelText(paths[1]))
  fireEvent.click(button)
  expect(requests).toEqual([{action:'fix-bug',ideaId:idea.id,bugFixToken:'pinned',workflows:[paths[1]]}])
  history.replaceState(null,'','/')
})

it('starts discovery for a regular idea even when the repository supplies a repair token', async () => {
  const product = { id:'test', name:'Example', repository:'https://github.com/example/project', bugFixEnabled:true }
  const idea = { id:'ordinary', productId:'test', title:'New feature', description:'See attached zip file', files:['feature.zip'], bugFixToken:'eligible' }
  const requests: unknown[] = []
  vi.stubGlobal('fetch',vi.fn(async (_url:string,options?:RequestInit) => {
    if (options?.body) requests.push(JSON.parse(String(options.body)))
    return new Response(JSON.stringify({products:[product], repositories:[product.repository], ideas:[idea]}))
  }))
  history.replaceState(null,'','/?view=Work&idea=ordinary')
  render(<ProductStudio workspace="test" globalSettings={false}/>)
  const button = await screen.findByRole('button',{name:'Start discovery'})
  expect(screen.queryByRole('button',{name:'Fix bug'})).toBeNull()
  expect(button.classList.contains('primary')).toBe(true)
  fireEvent.click(button)
  expect(requests).toEqual([{action:'discover',ideaId:idea.id,level:'owner'}])
})
