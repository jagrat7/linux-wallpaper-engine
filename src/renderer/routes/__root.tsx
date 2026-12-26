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
  // The library's grid and the project editor reach the window's edges
  const fullWidth = useRouterState({
    select: (state) => ['/', '/create/editor'].includes(state.location.pathname),
  })
  if (standalone) return <Outlet />
  return (
    <ThemeProvider>
      <WallpaperSearchProvider>
        <WorkshopSearchProvider>
          <AppShell className={fullWidth ? 'px-0' : undefined}>
            <Outlet />
          </AppShell>
        </WorkshopSearchProvider>
      </WallpaperSearchProvider>
    </ThemeProvider>
  )
}
