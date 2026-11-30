import { useNavigate } from '@tanstack/react-router'
import { useForm, useStore } from '@tanstack/react-form'
import { useState, useMemo, useCallback } from 'react'
import { Schema } from 'effect'
import {
  PLAYLIST_ORDER_VALUES,
  PLAYLIST_TIME_UNIT_VALUES,
  DEFAULT_PLAYLIST_SETTINGS,
  type Playlist,
  type PlaylistTimeUnit,
} from '../../shared/contracts/playlist'
import {
  EngineOverrides,
  type Wallpaper,
  type WallpaperOverrides,
} from '../../shared/contracts/wallpaper'
import { delayToMinutes, minutesToDelay } from '@/lib/utils'
import { useMutation } from '@tanstack/react-query'
import { invalidate, rpcMutation } from '@/lib/rpc'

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
    wallpapers: Schema.mutable(Schema.Array(Schema.String)).check(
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
      overrides: playlist.settings.overrides ?? {},
      wallpapers: playlist.items,
    }
  }
  return {
    name: '',
    delay: DEFAULT_PLAYLIST_SETTINGS.delay,
    timeUnit: 'minutes' as PlaylistTimeUnit,
    order: DEFAULT_PLAYLIST_SETTINGS.order,
    overrides: {} as WallpaperOverrides,
    wallpapers: [] as string[],
  }
}

export function usePlaylistEditor(editPlaylist?: Playlist | null) {
  const navigate = useNavigate()
  const createMutation = useMutation(rpcMutation('playlist.create'))
  const updateMutation = useMutation(rpcMutation('playlist.update'))

  const isEditing = !!editPlaylist
  const [serverError, setServerError] = useState<string | null>(null)

  const form = useForm({
    defaultValues: buildDefaults(editPlaylist),
    validators: { onSubmit: fullSchema },
    onSubmit: async ({ value }) => {
      const playlist: Playlist = {
        name: value.name.trim(),
        items: value.wallpapers,
        settings: {
          ...DEFAULT_PLAYLIST_SETTINGS,
          delay: delayToMinutes(value.delay, value.timeUnit),
          order: value.order,
          overrides: value.overrides,
        },
      }

      const result =
        isEditing && editPlaylist
          ? await updateMutation.mutateAsync({ name: editPlaylist.name, playlist })
          : await createMutation.mutateAsync(playlist)

      if (result.success) {
        await Promise.all([invalidate('playlist.list'), invalidate('playlist.get')])
        void navigate({ to: '/playlists' })
      } else {
        setServerError(result.error ?? 'Failed to save playlist')
      }
    },
  })

  const selectedPaths = useStore(form.store, (state) => state.values.wallpapers)

  // O(1) lookup for selection checks
  const selectedSet = useMemo(() => new Set(selectedPaths), [selectedPaths])

  const handleToggleWallpaper = useCallback(
    (wallpaper: Wallpaper) => {
      form.setFieldValue('wallpapers', (prev) =>
        prev.includes(wallpaper.path)
          ? prev.filter((p) => p !== wallpaper.path)
          : [...prev, wallpaper.path],
      )
    },
    [form],
  )

  const handleRemoveWallpaper = useCallback(
    (path: string) => {
      form.setFieldValue('wallpapers', (prev) => prev.filter((p) => p !== path))
    },
    [form],
  )

  const handleSelectAll = useCallback(
    (paths: string[]) => {
      form.setFieldValue('wallpapers', (prev) => Array.from(new Set([...prev, ...paths])))
    },
    [form],
  )

  const handleDeselectAll = useCallback(
    (paths: string[]) => {
      const pathSet = new Set(paths)
      form.setFieldValue('wallpapers', (prev) => prev.filter((p) => !pathSet.has(p)))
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
    selectedPaths,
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
