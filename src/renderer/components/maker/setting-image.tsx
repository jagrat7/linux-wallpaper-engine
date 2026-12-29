import { useAtom } from '@effect/atom-react'
import { useState } from 'react'
import { ImagePlus } from 'lucide-react'
import type { MakerProject, MakerUserProperty } from '@wallpaperx/contracts/maker'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { mediaUrl } from '@/lib/platform'
import { safePropertyUrl } from '@/lib/property-text'
import { rpcMutation } from '@/lib/rpc'
import { cn } from '@/lib/utils'
import { InspectorRow } from './inspector-row'
import { PANEL_FIELD } from './number-field'
import { SwitchRow } from './switch-row'

const choosePathAtom = rpcMutation('window.choosePath')
const addFileAtom = rpcMutation('maker.mutate')

/** A picture between the settings: which one, its width, and the link a click opens. */
export function SettingImage({
  project,
  property: { image, fit, url = '' },
  set,
}: {
  project: MakerProject
  property: MakerUserProperty
  set: (patch: Partial<MakerUserProperty>) => void
}) {
  const [choosing, choosePath] = useAtom(choosePathAtom, { mode: 'promise' })
  const [adding, addFile] = useAtom(addFileAtom, { mode: 'promise' })
  const [error, setError] = useState<string | null>(null)

  const choose = async () => {
    setError(null)
    const { path } = await choosePath({
      files: {
        name: 'Pictures',
        extensions: ['png', 'apng', 'jpg', 'jpeg', 'gif', 'webp', 'avif'],
      },
    })
    if (!path) return
    const result = await addFile({ kind: 'addFile', id: project.id, path, target: 'setting' })
    if (result.success && result.file) set({ image: result.file })
    else setError(result.success ? 'The picture could not be added' : result.error)
  }

  return (
    <>
      <div className="flex items-center gap-2 px-1 py-1">
        {image && (
          <img
            src={mediaUrl(`${project.path}/${image}`)}
            alt=""
            className="max-h-16 max-w-32 rounded"
          />
        )}
        <Button
          size="xs"
          variant="outline"
          disabled={choosing.waiting || adding.waiting}
          onClick={() => void choose()}
        >
          <ImagePlus /> {image ? 'Replace picture' : 'Choose picture'}
        </Button>
      </div>
      {error && <p className="text-destructive px-1 pb-1 text-xs">{error}</p>}
      <SwitchRow
        label="Full width"
        checked={fit ?? false}
        onChange={(next) => set({ fit: next })}
      />
      <InspectorRow label="Link" stacked>
        {(labelId) => (
          <>
            <Input
              aria-labelledby={labelId}
              className={cn(PANEL_FIELD, 'h-7 text-xs')}
              placeholder="https://example.com"
              value={url}
              onChange={(event) => set({ url: event.target.value || undefined })}
            />
            {url && !safePropertyUrl(url) && (
              <p className="text-warning pt-1 text-xs">Use a web page, e-mail or Workshop link</p>
            )}
          </>
        )}
      </InspectorRow>
    </>
  )
}
