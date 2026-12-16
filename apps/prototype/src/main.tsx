import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import IntegrationReview from './IntegrationReview'
import ProductStudio from './ProductStudio'
import StudioPrototypeTest from './StudioPrototypeTest'
import WorkspaceShell from './WorkspaceShell'
import RunReview from './RunReview'
import { StudioNavigation } from './studio-navigation'
import type { ManagedWorkspace } from './studio-navigation'
import './style.css'
import './workspace.css'

const options = new URLSearchParams(location.search)
const workspace = options.get('workspace')
const globalSettings = ['forgegentic', 'forgentic'].includes(options.get('settings') ?? '')
const review = options.get('review')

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
  const showStudio = review !== 'integration' && review !== 'run'
  const selected = globalSettings ? null : showStudio ? workspace && workspace !== 'products' ? workspace : active?.[0]?.id ?? 'new' : null

  return <StudioNavigation.Provider value={products || showStudio ? { products: active ?? [], selected, update: setProducts } : null}>
    {showStudio ?
      <WorkspaceShell>
        <ProductStudio workspace={workspace} globalSettings={globalSettings} />
      </WorkspaceShell> :
      review === 'integration' ? <IntegrationReview taskId={options.get('task')} /> : <RunReview task={options.get('task')} />}
  </StudioNavigation.Provider>
}

createRoot(document.getElementById('root')!).render(options.has('prototype') ? <StudioPrototypeTest productId={workspace} ideaId={options.get('prototype')!} /> : <Root />)
