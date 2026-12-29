import { useState } from 'react'
import { useAtom, useAtomSet } from '@effect/atom-react'
import { Cause, Schema, Stream } from 'effect'
import { AsyncResult, Atom } from 'effect/reactivity'
import { Clapperboard, Folder, FolderOpen, TriangleAlert } from 'lucide-react'
import {
  MAKER_MAX_VIDEO_FPS,
  MAKER_MAX_VIDEO_SECONDS,
  MAKER_VIDEO_FORMATS,
  type MakerProject,
  type MakerSnapshot,
  MakerVideoInput,
} from '@wallpaperx/contracts/maker'
import { LoadingButton } from '@/components/loading-button'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { IconButton } from '@/components/ui/icon-button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { isElectronRenderer } from '@/lib/platform'
import { dataOf, errorOf, localStorageAtom, rpcMutation, runtime, stream } from '@/lib/rpc'
import { VideoNumber } from './video-number'

// Writing to it renders a video, and writing `Atom.Interrupt` cancels it, as closing the editor does
const renderAtom = runtime.fn((input: MakerVideoInput) =>
  Stream.unwrap(stream('maker.renderVideo', input)),
)
const chooseFolderAtom = rpcMutation('window.choosePath')
const openFolderAtom = rpcMutation('window.openExternal')

/** What the last video was rendered with; its size comes from the project. */
const LastSettings = Schema.Struct({
  format: MakerVideoInput.fields.format,
  fps: Schema.Finite,
  duration: Schema.Finite,
  blend: Schema.Finite,
  /** Megabits a second. */
  bitrate: Schema.Finite,
  folder: Schema.String,
})
// Wallpaper Engine's own defaults
const settingsAtom = localStorageAtom('maker-video-settings', LastSettings, {
  format: 'mp4_h264',
  fps: 30,
  duration: 5,
  blend: 1,
  bitrate: 8,
  folder: '',
})

/** Renders the project to a video file, without sound, as Wallpaper Engine's Render Video does. */
export function VideoDialog({
  project,
  snapshot: { canStream, videoFormats },
  flush,
  onClose,
}: {
  project: MakerProject
  snapshot: MakerSnapshot
  flush: () => Promise<boolean>
  onClose: () => void
}) {
  const [settings, setSettings] = useAtom(settingsAtom)
  const [size, setSize] = useState({
    width: project.document.width,
    height: project.document.height,
  })
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [result, render] = useAtom(renderAtom)
  const chooseFolder = useAtomSet(chooseFolderAtom, { mode: 'promise' })
  const openFolder = useAtomSet(openFolderAtom)

  const progress = dataOf(result)
  const rendering = result.waiting
  const done = !rendering && AsyncResult.isSuccess(result) ? progress?.path : undefined
  const cancelled = AsyncResult.isFailure(result) && Cause.hasInterruptsOnly(result.cause)
  const error = saveError ?? (rendering || cancelled ? undefined : errorOf(result)?.message)
  const percent = progress ? Math.floor((progress.frame / progress.frames) * 100) : 0

  const formats = MAKER_VIDEO_FORMATS.filter(({ id }) => videoFormats?.includes(id))
  // The last one used may be gone with the ffmpeg that could write it
  const format = formats.find(({ id }) => id === settings.format) ?? formats[0]
  const change = (next: Partial<typeof settings>) => setSettings({ ...settings, ...next })

  const start = async () => {
    setSaveError(null)
    setSaving(true)
    const saved = await flush().catch(() => false)
    setSaving(false)
    if (!saved) {
      setSaveError('Save the project before rendering it')
      return
    }
    render({
      id: project.id,
      ...size,
      format: format.id,
      fps: settings.fps,
      duration: settings.duration,
      blend: settings.blend,
      // Unused by the others, whose form cannot show what is wrong with it
      bitrate: format.bitrate ? Math.round(settings.bitrate * 1e6) : 1e6,
      ...(settings.folder && { folder: settings.folder }),
    })
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open || saving) return
        if (rendering) render(Atom.Interrupt)
        else onClose()
      }}
    >
      <DialogContent
        className="scrollbar-styled max-h-[90vh] overflow-y-auto"
        // A stray click outside or an Escape never throws a render away
        onInteractOutside={(event) => rendering && event.preventDefault()}
        onEscapeKeyDown={(event) => rendering && event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Render video</DialogTitle>
          <DialogDescription>
            {done
              ? 'The video is ready.'
              : 'Saves the scene as a video, without sound or anything that reacts to the pointer.'}
          </DialogDescription>
        </DialogHeader>
        {done ? (
          <>
            <p
              role="status"
              className="bg-muted rounded-md p-3 font-mono text-xs break-all select-text"
            >
              {done}
            </p>
            <DialogFooter>
              <Button variant="outline" onClick={() => render(Atom.Reset)}>
                Render another
              </Button>
              {isElectronRenderer() && (
                <Button
                  variant="outline"
                  onClick={() =>
                    openFolder({
                      url:
                        'file://' + done.split('/').slice(0, -1).map(encodeURIComponent).join('/'),
                    })
                  }
                >
                  <Folder />
                  Open folder
                </Button>
              )}
              <Button onClick={onClose}>Done</Button>
            </DialogFooter>
          </>
        ) : rendering ? (
          <>
            <div className="space-y-2">
              <Progress value={percent} aria-label="Rendering" />
              <p role="status" className="text-muted-foreground text-sm tabular-nums">
                {!progress
                  ? 'Loading the scene…'
                  : progress.frame < progress.frames
                    ? `Frame ${progress.frame} of ${progress.frames} (${percent}%)`
                    : 'Finishing the file…'}
              </p>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => render(Atom.Interrupt)}>
                Cancel
              </Button>
            </DialogFooter>
          </>
        ) : !canStream || !format ? (
          <>
            <Alert variant="warning">
              <TriangleAlert />
              <AlertTitle>
                {!canStream
                  ? 'The renderer needs an update'
                  : videoFormats
                    ? 'FFmpeg cannot write any of these formats'
                    : 'FFmpeg is not installed'}
              </AlertTitle>
              <AlertDescription>
                {canStream
                  ? 'Videos are written by FFmpeg. Install the “ffmpeg” package with your system’s package manager, then open this again.'
                  : 'This linux-wallpaperengine cannot draw off screen. Update it in Settings, then open this again.'}
              </AlertDescription>
            </Alert>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form
            inert={saving}
            className="space-y-5"
            onSubmit={(event) => {
              event.preventDefault()
              if (!saving) void start()
            }}
          >
            <div className="grid grid-cols-2 gap-4">
              <div className="col-span-2 grid gap-2">
                <span className="text-sm font-medium">Format</span>
                <Select
                  value={format.id}
                  onValueChange={(id) => {
                    const next = formats.find((entry) => entry.id === id)
                    if (next) change({ format: next.id })
                  }}
                >
                  <SelectTrigger aria-label="Format" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {formats.map(({ id, label }) => (
                      <SelectItem key={id} value={id}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <VideoNumber
                label="Width"
                value={size.width}
                min={16}
                max={8192}
                onChange={(width) => setSize({ ...size, width })}
              />
              <VideoNumber
                label="Height"
                value={size.height}
                min={16}
                max={8192}
                onChange={(height) => setSize({ ...size, height })}
              />
              <VideoNumber
                label="Length (seconds)"
                value={settings.duration}
                min={0.1}
                max={MAKER_MAX_VIDEO_SECONDS}
                step="any"
                onChange={(duration) => change({ duration })}
              />
              <VideoNumber
                label="Frames per second"
                value={settings.fps}
                min={1}
                // GIF counts in hundredths of a second, and players slow down one faster than this
                max={format.id === 'gif' ? 50 : MAKER_MAX_VIDEO_FPS}
                onChange={(fps) => change({ fps })}
              />
              <VideoNumber
                label="Loop blend (seconds)"
                hint="Fades the end into the start. 0 turns it off."
                value={settings.blend}
                min={0}
                max={60}
                step="any"
                onChange={(blend) => change({ blend })}
              />
              {format.bitrate && (
                <VideoNumber
                  label="Bitrate (Mbps)"
                  hint={`Up to about ${Math.ceil((settings.bitrate * settings.duration) / 8)} MB`}
                  value={settings.bitrate}
                  min={0.1}
                  max={500}
                  step="any"
                  onChange={(bitrate) => change({ bitrate })}
                />
              )}
              <div className="col-span-2 grid gap-2">
                <span className="text-sm font-medium">Save in</span>
                <div className="flex gap-2">
                  <Input
                    aria-label="Save in"
                    placeholder="Your Videos folder"
                    value={settings.folder}
                    pattern="/.*"
                    title="A full path, starting with /"
                    onChange={(event) => change({ folder: event.target.value })}
                  />
                  {isElectronRenderer() && (
                    <IconButton
                      icon={FolderOpen}
                      type="button"
                      title="Choose a folder"
                      aria-label="Choose a folder"
                      onClick={async () => {
                        const { path } = await chooseFolder({})
                        if (path) change({ folder: path })
                      }}
                    />
                  )}
                </div>
              </div>
            </div>
            {error && (
              <p role="alert" className="text-destructive text-sm whitespace-pre-wrap">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <LoadingButton
                type="submit"
                variant="default"
                isLoading={saving}
                loadingText="Saving…"
              >
                <Clapperboard />
                Render
              </LoadingButton>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
