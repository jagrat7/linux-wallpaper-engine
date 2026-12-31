import { Outlet, createRootRoute, useRouterState } from '@tanstack/react-router'
import { ThemeProvider } from '@/components/theme-provider'
import { AppShell } from '@/components/layout/app-shell'
import { WallpaperSearchProvider } from '@/contexts/wallpaper-search-context'
import { WorkshopSearchProvider } from '@/contexts/workshop-search-context'

export const Route = createRootRoute({ component: RootLayout })

function RootLayout() {
  // The dev-only design page (routes/design.tsx) is a page of its own: outside the app's shell,
  // and outside ThemeProvider, whose theme class and system palette on <html> would override
  // the page's own light and dark. In a build /design is not found, like any other unknown path
  const standalone = useRouterState({
    select: (state) => import.meta.env.DEV && state.location.pathname === '/design',
  })
  // The editor has its own navigation and needs the full height of the window.
  const path = useRouterState({ select: (state) => state.location.pathname })
  // The library's grid and the playlists reach the window's edges
  const fullWidth = path === '/' || path === '/workshop' || path.startsWith('/playlists')
  if (standalone) return <Outlet />
  return (
    <ThemeProvider>
      <WallpaperSearchProvider>
        <WorkshopSearchProvider>
          {path === '/create/editor' ? (
            <main className="bg-background h-screen overflow-hidden">
              <Outlet />
            </main>
          ) : (
            <AppShell className={fullWidth ? 'px-0' : undefined}>
              <Outlet />
            </AppShell>
          )}
        </WorkshopSearchProvider>
      </WallpaperSearchProvider>
    </ThemeProvider>
  )
}
