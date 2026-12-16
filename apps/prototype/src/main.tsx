import { createRoot } from 'react-dom/client'
import App from './App'
import IntegrationReview from './IntegrationReview'
import RunReview from './RunReview'
import { evaluateHttp } from './http'
import './style.css'

const options = new URLSearchParams(location.search)
const useEngine = options.get('adapter') === 'engine'
createRoot(document.getElementById('root')!).render(
  options.get('review') === 'integration' ? <IntegrationReview taskId={options.get('task')} /> :
  options.get('review') === 'run' ? <RunReview task={options.get('task')} /> :
  <App adapter={useEngine ? evaluateHttp : undefined} engine={useEngine} reviewMode={options.get('review') === 'candidate'} startLifecycle={options.get('workflow') === 'lifecycle'} />,
)
