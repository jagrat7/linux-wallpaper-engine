import { useEffect, useState } from 'react'

/** Whether Alt is held down, while `on`. */
export function useAltKey(on: boolean) {
  const [held, setHeld] = useState(false)
  useEffect(() => {
    if (!on) return undefined
    const controller = new AbortController()
    const { signal } = controller
    const update = (event: KeyboardEvent) => setHeld(event.altKey)
    window.addEventListener('keydown', update, { signal })
    window.addEventListener('keyup', update, { signal })
    window.addEventListener('blur', () => setHeld(false), { signal })
    return () => controller.abort()
  }, [on])
  return on && held
}
