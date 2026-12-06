import { useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ImagePlus } from 'lucide-react'
import { MAKER_IMAGE_TYPES } from '@wallpaperx/contracts/maker'
import { ErrorMessage } from '@/components/error-message'
import { LoadingButton } from '@/components/loading-button'
import { DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useImageDrop } from '@/hooks/use-image-drop'
import { pickImage, type PickedImage } from '@/lib/maker'
import { invalidate, rpcMutation } from '@/lib/rpc'
import { cn } from '@/lib/utils'

/** Picks or takes a picture and a title, creates the project and opens it in the editor. */
export function NewWallpaperForm({ initial }: { initial: PickedImage | null }) {
  const navigate = useNavigate()
  const input = useRef<HTMLInputElement>(null)
  const [picked, setPicked] = useState(initial)
  const [title, setTitle] = useState(initial?.title ?? '')
  const [error, setError] = useState<string | null>(null)
  const create = useMutation(rpcMutation('maker.mutate'))

  const take = (file: File) => {
    setError(null)
    pickImage(file).then(
      (next) => {
        setPicked(next)
        setTitle((current) => current || next.title)
      },
      (reason: unknown) =>
        setError(reason instanceof Error ? reason.message : 'That file could not be read'),
    )
  }

  const { dragging, dropProps } = useImageDrop(take)

  const submit = async () => {
    if (!picked || !title.trim()) return
    setError(null)
    const result = await create
      .mutateAsync({ kind: 'create', title: title.trim(), image: picked.image })
      .catch(() => ({ success: false as const, error: 'The project could not be created' }))
    if (!result.success || !result.project) {
      setError(result.success ? 'The project could not be created' : result.error)
      return
    }
    await invalidate('maker.snapshot')
    void navigate({ to: '/create/editor', search: { id: result.project.id } })
  }

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <DialogHeader>
        <DialogTitle>New wallpaper</DialogTitle>
      </DialogHeader>

      <button
        type="button"
        {...dropProps}
        onClick={() => input.current?.click()}
        aria-label={picked ? 'Choose a different image' : 'Choose an image'}
        className={cn(
          'group border-border hover:border-ring/60 relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg border border-dashed transition-colors',
          dragging && 'border-primary bg-primary/5',
          picked && 'border-solid',
        )}
      >
        {picked ? (
          <>
            <img src={picked.src} alt="" className="size-full object-cover" />
            <span className="bg-background/80 absolute inset-x-0 bottom-0 py-1.5 text-xs opacity-0 transition-opacity group-hover:opacity-100">
              Change image
            </span>
          </>
        ) : (
          <span className="text-muted-foreground flex flex-col items-center gap-2 text-sm">
            <ImagePlus className="size-8 opacity-60" aria-hidden />
            Drop an image or browse
            <span className="text-xs opacity-70">PNG or JPEG</span>
          </span>
        )}
      </button>
      <input
        ref={input}
        type="file"
        accept={MAKER_IMAGE_TYPES.join(',')}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          if (file) take(file)
          event.target.value = ''
        }}
      />

      <Input
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        placeholder="Title"
        aria-label="Title"
        maxLength={120}
      />

      <ErrorMessage
        message={error}
        setMessage={setError}
        autoDismissTimeout={0}
        className="bg-destructive/10 mb-0"
      />

      <DialogFooter>
        <LoadingButton
          type="submit"
          variant="default"
          isLoading={create.isPending}
          isDisabled={!picked || !title.trim()}
          loadingText="Creating..."
        >
          Create
        </LoadingButton>
      </DialogFooter>
    </form>
  )
}
