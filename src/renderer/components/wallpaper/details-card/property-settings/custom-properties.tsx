import { useAtomValue } from '@effect/atom-react'
import { dataOf, rpcQuery } from '@/lib/rpc'
import { PropertyList } from './property-list'

interface CustomPropertiesProps {
  wallpaperPath: string
  values: Record<string, string> | undefined
  onChange: (values: Record<string, string> | undefined) => void
}

export function CustomProperties({ wallpaperPath, values, onChange }: CustomPropertiesProps) {
  const properties = useAtomValue(
    rpcQuery(
      'wallpaper.listProperties',
      { path: wallpaperPath },
      { enabled: Boolean(wallpaperPath) },
    ),
    dataOf,
  )

  if (!properties || properties.length === 0) return null

  const setValue = (name: string, value: string | undefined) => {
    const updated = { ...values }
    if (value === undefined) {
      delete updated[name]
    } else {
      updated[name] = value
    }
    onChange(Object.keys(updated).length > 0 ? updated : undefined)
  }

  return <PropertyList properties={properties} values={values} onChange={setValue} />
}
