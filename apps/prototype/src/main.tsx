import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import IntegrationReview from './IntegrationReview'
import ProductStudio from './ProductStudio'
import StudioPrototypeTest from './StudioPrototypeTest'
import WorkspacePreview from './WorkspacePreview'
import WorkspaceShell from './WorkspaceShell'
import RunReview from './RunReview'
import { StudioNavigation } from './studio-navigation'
import type { ManagedWorkspace } from './studio-navigation'
import { evaluateHttp } from './http'
import './style.css'

const options = new URLSearchParams(location.search)
const workspace = options.get('workspace')
const workflow = options.get('workflow')
const globalSettings = options.get('settings') === 'forgentic'
const review = options.get('review')
const useEngine = options.get('adapter') === 'engine'

function Root() {
  const [products, setProducts] = useState<ManagedWorkspace[] | null>()
  useEffect(() => {
    const controller = new AbortController()
    fetch('/api/v1/studio', { signal: controller.signal }).then(async response => {
      if (!response.ok || !response.headers.get('Content-Type')?.includes('application/json')) return null
      const studio = await response.json()
      return Array.isArray(studio.products) ? studio.products : null
    }).then(setProducts).catch(() => {
      if (!controller.signal.aborted) setProducts(null)
    })
    return () => controller.abort()
  }, [])

  const active = products?.filter(product => !product.archivedAt)
  const showStudio = globalSettings || Boolean(workspace) || Boolean(products && !workflow && !review && !options.has('adapter'))
  const selected = globalSettings ? null : showStudio ? workspace && workspace !== 'products' ? workspace : active?.[0]?.id ?? 'new' : null
  if (products === undefined && !globalSettings && !workspace && !workflow && !review && !options.has('adapter')) return null

  return <StudioNavigation.Provider value={products || showStudio ? { products: active ?? [], selected, update: setProducts } : null}>
    {showStudio ?
      <WorkspaceShell studio onExample={() => location.assign('/?workflow=example')} onLifecycle={() => location.assign('/?workflow=lifecycle')}>
        <ProductStudio workspace={workspace} globalSettings={globalSettings} />
      </WorkspaceShell> :
      review === 'integration' ? <IntegrationReview taskId={options.get('task')} /> :
      review === 'run' ? <RunReview task={options.get('task')} /> :
      <App adapter={useEngine ? evaluateHttp : undefined} engine={useEngine} reviewMode={review === 'candidate'} startLifecycle={workflow === 'lifecycle'} />}
  </StudioNavigation.Provider>
}

createRoot(document.getElementById('root')!).render(options.get('preview') === 'workspace' ? <WorkspacePreview /> : options.has('prototype') ? <StudioPrototypeTest productId={workspace} ideaId={options.get('prototype')!} /> : <Root />)
