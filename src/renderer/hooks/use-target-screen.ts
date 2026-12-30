import { useAtom, useAtomValue } from '@effect/atom-react'
import { resolveTargetScreen } from '@/components/wallpaper/wallpaper-actions.utils'
import { targetScreensAtom } from '@/contexts/atoms/display-atoms'
import { dataOf, rpcQuery } from '@/lib/rpc'

/** The screen that wallpaper or playlist `itemId` plays on, remembered for each of them. */
export function useTargetScreen(itemId: string) {
  const displays = useAtomValue(rpcQuery('display.list'), dataOf)
  const [screens, setScreens] = useAtom(targetScreensAtom)
  return {
    displays,
    /** Null for every screen. */
    targetScreen: resolveTargetScreen(displays, screens, itemId),
    /** Without a screen, it plays on every one again. */
    setTargetScreen: (screen?: string) => {
      const { [itemId]: _, ...others } = screens
      setScreens(screen ? { ...others, [itemId]: screen } : others)
    },
  }
}
