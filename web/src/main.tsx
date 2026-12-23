import '@fontsource-variable/bricolage-grotesque'
import '@fontsource/be-vietnam-pro/400.css'
import '@fontsource/be-vietnam-pro/500.css'
import '@fontsource/be-vietnam-pro/600.css'
import '@fontsource/be-vietnam-pro/700.css'
import './styles.css'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router/dom'
import { ApiError } from './api.ts'
import { router } from './routes.tsx'
import { applyPrefs, cachedPrefs } from './theme.ts'
import { Toasts } from './ui.tsx'

applyPrefs(cachedPrefs())
// A page left open across a release asks for files that no longer exist; a reload picks up the new ones.
addEventListener('vite:preloadError', () => location.reload())

const client = new QueryClient({
  defaultOptions: { queries: { staleTime: 10_000, retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status > 0) } },
})
// A session that ends on the server sends the person back to sign-in instead of leaving dead buttons.
client.getQueryCache().subscribe(({ query }) => {
  const error = query.state.error
  if (error instanceof ApiError && error.code === 'UNAUTHENTICATED') client.setQueryData(['me'], null)
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
      <Toasts />
    </QueryClientProvider>
  </StrictMode>,
)
