import { useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Loader2, PencilRuler } from 'lucide-react'
import {
  makerPreviewUrl,
  type MakerAction,
  type MakerDocument,
  type MakerInstall,
  type MakerProject,
  type MakerQuick,
  type MakerValue,
} from '@wallpaperx/contracts/maker'
import { ColorControl } from '@/components/settings/controls/color-control'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Switch } from '@/components/ui/switch'
import { useMakerEditor } from '@/hooks/use-maker-editor'
import { usePreviewStream } from '@/hooks/use-preview-stream'
import {
  QUICK_PRESETS,
  missingForQuick,
  quickEffectPath,
  quickPicture,
  withQuickEffects,
  type QuickControl,
  type QuickPreset,
} from '@/lib/maker-quick'
import { isElectronRenderer, mediaUrl } from '@/lib/platform'
import { call, rpcCalls, useAtomCall } from '@/lib/rpc'
import { hexToPropertyColor, propertyColorToHex } from '@/lib/utils'
import { InspectorRow } from './inspector-row'
import { ValueSlider } from './value-slider'

type QuickAction = Extract<
  MakerAction,
  { kind: 'addEffect' | 'addImage' | 'readTexture' | 'delete' | 'save' }
>
const quickCalls = rpcCalls((action: QuickAction) => call('maker.mutate', action))

interface QuickEffectsDialogProps {
  project: MakerProject
  install: MakerInstall
  /** Just made from a library picture, so cancelling takes it away again. */
  fresh: boolean
  canPreview: boolean
  onClose: (saved: boolean) => void | Promise<void>
}

/**
 * Presets of effects for a still picture, turned on and adjusted beside a live preview, without
 * the editor. The wallpaper can go on to the editor from here, with each preset as its layers and
 * effects.
 */
export function QuickEffectsDialog({
  project,
  install,
  fresh,
  canPreview,
  onClose,
}: QuickEffectsDialogProps) {
  const { id } = project
  const navigate = useNavigate()
  const editor = useMakerEditor(project)
  const { document } = editor
  const [original] = useState(project.document)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const mutate = useAtomCall(quickCalls)
  const live = usePreviewStream(canvas, canPreview ? makerPreviewUrl(id, editor.version) : null)

  const quick: MakerQuick = document.quick ?? { picks: {}, maps: {} }
  const run = async (action: QuickAction) => {
    const result = await mutate(action)
    if (!result.success) throw new Error(result.error)
    return result
  }

  /** Works out a map of the picture and imports it as a texture. */
  const makeMap = async (map: 'depth' | 'water' | 'sky') => {
    const texture = quickPicture(document)?.texture
    const { image } = texture ? await run({ kind: 'readTexture', id, texture }) : {}
    if (!image) throw new Error('The picture could not be read')
    const { pictureMap } = await import('@/lib/picture-maps/picture-maps')
    const blob = await pictureMap(await (await fetch(image)).blob(), map)
    const data = new Uint8Array(await blob.arrayBuffer()).toBase64()
    const imported = await run({
      kind: 'addImage',
      id,
      image: { name: `${map}.png`, data },
      target: map === 'depth' ? 'depth' : 'mask',
    })
    return imported.texture ?? ''
  }

  // From the picks as they are by now: finding a map takes seconds, and a slider can move meanwhile
  const update = (
    document: MakerDocument,
    pick: (picks: MakerQuick['picks']) => MakerQuick['picks'],
    maps: MakerQuick['maps'] = {},
  ) => {
    const now = document.quick ?? { picks: {}, maps: {} }
    return withQuickEffects(document, {
      picks: pick(now.picks),
      maps: { ...now.maps, ...maps },
    })
  }

  const toggle = async (preset: QuickPreset, on: boolean) => {
    setError(null)
    const pick = ({ [preset.id]: _off, ...others }: MakerQuick['picks']) =>
      on ? { ...others, [preset.id]: {} } : others
    const missing = missingForQuick(document, { picks: pick(quick.picks), maps: quick.maps })
    if (missing.maps.length + missing.effects.length === 0) {
      editor.change((current) => update(current, pick))
      return
    }
    setBusy(preset.id)
    try {
      const maps: Record<string, string> = {}
      for (const map of missing.maps) maps[map] = await makeMap(map)
      let effects = document.effects
      if (missing.effects.length > 0) await editor.flush()
      for (const folder of missing.effects) {
        const path = quickEffectPath(install.assetsDir, folder)
        const { project: updated } = await run({ kind: 'addEffect', id, from: { path } })
        effects = updated?.document.effects
      }
      editor.change((current) => update({ ...current, effects }, pick, maps))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : `${preset.label} could not be added`)
    } finally {
      setBusy(null)
    }
  }

  const set = (preset: QuickPreset, control: QuickControl, value: MakerValue) =>
    editor.change(
      (current) =>
        update(current, (picks) => ({
          ...picks,
          [preset.id]: { ...picks[preset.id], [control.key]: value },
        })),
      { group: control.key },
    )

  const cancel = async () => {
    await editor.flush()
    await mutate(fresh ? { kind: 'delete', id } : { kind: 'save', id, document: original }).catch(
      () => undefined,
    )
    void onClose(false)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && void cancel()}>
      <DialogContent className="grid w-[94vw] max-w-5xl grid-cols-[minmax(0,1fr)_23rem] gap-0 overflow-hidden p-0">
        <div className="flex min-w-0 flex-col bg-black">
          <div
            className="relative m-auto w-full"
            style={{ aspectRatio: `${document.width}/${document.height}` }}
          >
            {project.thumbnail && !live.showing && (
              <img
                src={mediaUrl(project.thumbnail, project.updatedAt)}
                alt=""
                className="absolute inset-0 size-full object-contain"
              />
            )}
            <canvas
              ref={canvas}
              aria-label="Preview"
              className="absolute inset-0 size-full object-contain"
              onPointerMove={(event) => {
                const rect = event.currentTarget.getBoundingClientRect()
                live.setPointer(
                  (event.clientX - rect.left) / rect.width,
                  (event.clientY - rect.top) / rect.height,
                  4,
                )
              }}
              onPointerLeave={() => live.setPointer(0, 0, 0)}
            />
            {(editor.behind || live.starting) && canPreview && (
              <Loader2
                aria-label="Updating the preview"
                className="absolute top-3 left-3 size-4 animate-spin text-white"
              />
            )}
          </div>
        </div>
        <div className="flex max-h-[80vh] min-h-96 flex-col border-l">
          <header className="border-b px-4 py-3 pr-10">
            <DialogTitle>Quick effects</DialogTitle>
            <DialogDescription className="truncate">{document.title}</DialogDescription>
          </header>
          <div className="scrollbar-styled min-h-0 flex-1 space-y-1 overflow-y-auto p-3">
            {QUICK_PRESETS.map((preset: QuickPreset) => {
              const values = quick.picks[preset.id]
              return (
                <section key={preset.id} aria-label={preset.label}>
                  <label className="hover:bg-accent/60 flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-sm font-medium">
                    {preset.label}
                    {busy === preset.id && (
                      <span className="text-muted-foreground flex items-center gap-1 text-xs font-normal">
                        <Loader2 className="size-3 animate-spin" />
                        {preset.map ? 'Looking at the picture…' : 'Adding…'}
                      </span>
                    )}
                    <Switch
                      className="ml-auto"
                      checked={values !== undefined}
                      disabled={
                        busy !== null || (preset.map !== undefined && !isElectronRenderer())
                      }
                      onCheckedChange={(on) => void toggle(preset, on)}
                      aria-label={preset.label}
                    />
                  </label>
                  {values && (
                    <div className="pb-2 pl-2">
                      {preset.controls.map((control) => {
                        const value = values[control.key] ?? control.default
                        return (
                          <InspectorRow
                            key={control.key}
                            label={control.label}
                            onReset={
                              value === control.default
                                ? undefined
                                : () => set(preset, control, control.default)
                            }
                          >
                            {(labelId) =>
                              control.control === 'slider' ? (
                                <ValueSlider
                                  min={control.min}
                                  max={control.max}
                                  step={control.step}
                                  value={Number(value)}
                                  labelledBy={labelId}
                                  onChange={(next) => set(preset, control, next)}
                                />
                              ) : (
                                <ColorControl
                                  value={propertyColorToHex(String(value))}
                                  labelledBy={labelId}
                                  onChange={(hex) => set(preset, control, hexToPropertyColor(hex))}
                                />
                              )
                            }
                          </InspectorRow>
                        )
                      })}
                    </div>
                  )}
                </section>
              )
            })}
          </div>
          {(error ?? editor.error ?? live.error) && (
            <p role="alert" className="text-destructive border-t px-4 py-2 text-xs">
              {error ?? editor.error ?? live.error}
            </p>
          )}
          <footer className="flex items-center gap-2 border-t px-3 py-3">
            <Button
              size="sm"
              variant="ghost"
              disabled={busy !== null}
              onClick={async () => {
                if (!(await editor.flush())) return
                void onClose(true)
                await navigate({ to: '/create/editor', search: { id } })
              }}
            >
              <PencilRuler />
              Continue in Create
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="ml-auto"
              disabled={busy !== null}
              onClick={() => void cancel()}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={busy !== null}
              onClick={async () => {
                if (await editor.flush()) void onClose(true)
              }}
            >
              Save
            </Button>
          </footer>
        </div>
      </DialogContent>
    </Dialog>
  )
}
