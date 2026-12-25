import { StrictMode } from 'react'
import { RegistryContext, scheduleTask } from '@effect/atom-react'
import { AtomRegistry } from 'effect/reactivity'
import { createRoot } from 'react-dom/client'
import { RouterProvider, createRouter, createHashHistory } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'
import { useInvalidation } from './hooks/use-invalidation'
import { isElectronRenderer } from './lib/platform'
import './styles/global.css'

const hashHistory = createHashHistory()

const router = createRouter({
  routeTree,
  history: hashHistory,
  defaultPreload: 'intent',
  scrollRestoration: true,
  notFoundMode: 'root',
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

// Every atom's state; disposing it closes the RPC connection and stops every call and stream on it
const registry = AtomRegistry.make({ scheduleTask, defaultIdleTTL: 400 })
if (import.meta.hot) import.meta.hot.dispose(() => registry.dispose())
if (!isElectronRenderer()) {
  window.addEventListener('pagehide', () => registry.dispose(), { once: true })
}

function App() {
  useInvalidation()
  return <RouterProvider router={router} />
}

const rootElement = document.getElementById('app')
if (rootElement && !rootElement.innerHTML) {
  const root = createRoot(rootElement)
  root.render(
    <StrictMode>
      <RegistryContext.Provider value={registry}>
        <App />
      </RegistryContext.Provider>
    </StrictMode>,
  )
}
