import { createRoot } from 'react-dom/client'
import App from './App'
import { evaluateHttp } from './http'
import './style.css'

const useEngine = new URLSearchParams(location.search).get('adapter') === 'engine'
createRoot(document.getElementById('root')!).render(
  <App adapter={useEngine ? evaluateHttp : undefined} engine={useEngine} />,
)
