import { useNavigate } from '@tanstack/react-router'
import { useForm, useStore } from '@tanstack/react-form'
import { useState, useMemo, useCallback } from 'react'
import { Schema } from 'effect'
import {
  PLAYLIST_ORDER_VALUES,
  PLAYLIST_TIME_UNIT_VALUES,
  DEFAULT_PLAYLIST_SETTINGS,
  type Playlist,
  type PlaylistDraft,
  type PlaylistTimeUnit,
} from '@wallpaperx/contracts/playlist'
import { WallpaperKey } from '@wallpaperx/contracts/provider'
import { wallpaperKey } from '@wallpaperx/contracts/utils/wallpaper-key'
import {
  EngineOverrides,
  type Wallpaper,
  type WallpaperOverrides,
} from '@wallpaperx/contracts/wallpaper'
import { appendMissing, delayToMinutes, editedPlaylistSettings, minutesToDelay } from '@/lib/utils'
import { useAtomSet } from '@effect/atom-react'
import { invalidateAtom, rpcMutation } from '@/lib/rpc'

const createAtom = rpcMutation('playlist.create')
const updateAtom = rpcMutation('playlist.update')

const playlistFormSchema = Schema.Struct({
  name: Schema.String.check(
    Schema.isMinLength(1, { message: 'Name is required' }),
    Schema.isMaxLength(50, { message: 'Max 50 characters' }),
  ),
  delay: Schema.Number.check(Schema.isGreaterThanOrEqualTo(1, { message: 'Must be at least 1' })),
  timeUnit: Schema.Literals(PLAYLIST_TIME_UNIT_VALUES),
  order: Schema.Literals(PLAYLIST_ORDER_VALUES),
  overrides: EngineOverrides,
})

const fullSchema = Schema.toStandardSchemaV1(
  Schema.Struct({
    ...playlistFormSchema.fields,
    wallpapers: Schema.mutable(Schema.Array(WallpaperKey)).check(
      Schema.isMinLength(1, { message: 'Select at least 1 wallpaper' }),
    ),
  }),
)

/** Build form defaults from a playlist, or fall back to factory defaults. */
function buildDefaults(playlist?: Playlist | null) {
  if (playlist) {
    const parsed = minutesToDelay(playlist.settings.delay)
    return {
      name: playlist.name,
      delay: parsed.value,
      timeUnit: parsed.unit,
      order: playlist.settings.order,
      overrides: (playlist.settings.overrides ?? {}) as WallpaperOverrides,
      wallpapers: playlist.items,
    }
  }
  return {
    name: '',
    delay: DEFAULT_PLAYLIST_SETTINGS.delay,
    timeUnit: 'minutes' as PlaylistTimeUnit,
    order: DEFAULT_PLAYLIST_SETTINGS.order,
    overrides: {} as WallpaperOverrides,
    wallpapers: [] as WallpaperKey[],
  }
}

export function usePlaylistEditor(editPlaylist?: Playlist | null) {
  const navigate = useNavigate()
  const create = useAtomSet(createAtom, { mode: 'promise' })
  const update = useAtomSet(updateAtom, { mode: 'promise' })
  const invalidate = useAtomSet(invalidateAtom, { mode: 'promise' })

  const isEditing = !!editPlaylist
  const [serverError, setServerError] = useState<string | null>(null)

  const form = useForm({
    defaultValues: buildDefaults(editPlaylist),
    validators: { onSubmit: fullSchema },
    onSubmit: async ({ value }) => {
      const playlist: PlaylistDraft = {
        name: value.name.trim(),
        items: value.wallpapers,
        settings: editedPlaylistSettings(editPlaylist?.settings, {
          delay: delayToMinutes(value.delay, value.timeUnit),
          order: value.order,
          overrides: value.overrides,
        }),
      }

      const result =
        isEditing && editPlaylist
          ? await update({ id: editPlaylist.id, playlist })
          : await create(playlist)

      if (result.success) {
        await invalidate(['playlist.list', 'playlist.get', 'playlist.active'])
        void navigate({ to: '/playlists' })
      } else {
        setServerError(result.error ?? 'Failed to save playlist')
      }
    },
  })

  // The playlist's items by wallpaper id, in play order; one not installed keeps its place
  const selectedIds = useStore(form.store, (state) => state.values.wallpapers)

  // O(1) lookup for selection checks
  const selectedSet = useMemo(() => new Set<string>(selectedIds), [selectedIds])

  const handleToggleWallpaper = useCallback(
    (wallpaper: Wallpaper) => {
      const id = wallpaperKey(wallpaper.provider, wallpaper.id)
      form.setFieldValue('wallpapers', (prev) =>
        prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
      )
    },
    [form],
  )

  const handleRemoveWallpaper = useCallback(
    (id: WallpaperKey) => {
      form.setFieldValue('wallpapers', (prev) => prev.filter((item) => item !== id))
    },
    [form],
  )

  const handleSelectAll = useCallback(
    (ids: WallpaperKey[]) => {
      form.setFieldValue('wallpapers', (prev) => appendMissing(prev, ids))
    },
    [form],
  )

  const handleDeselectAll = useCallback(
    (ids: WallpaperKey[]) => {
      const idSet = new Set(ids)
      form.setFieldValue('wallpapers', (prev) => prev.filter((item) => !idSet.has(item)))
    },
    [form],
  )

  const handleBack = useCallback(() => {
    void navigate({ to: '/playlists' })
  }, [navigate])

  const clearServerError = useCallback(() => {
    if (serverError) setServerError(null)
  }, [serverError])

  return {
    form,
    isEditing,
    selectedIds,
    selectedSet,
    serverError,
    clearServerError,
    isSaving: form.state.isSubmitting,
    handleToggleWallpaper,
    handleRemoveWallpaper,
    handleSelectAll,
    handleDeselectAll,
    handleBack,
  }
}

export type PlaylistEditorReturn = ReturnType<typeof usePlaylistEditor>
