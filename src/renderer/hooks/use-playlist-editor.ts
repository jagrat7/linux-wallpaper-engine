import { useNavigate } from '@tanstack/react-router'
import { useForm, useStore } from '@tanstack/react-form'
import { useState, useMemo, useCallback } from 'react'
import { Schema } from 'effect'
import {
  PLAYLIST_ORDER_VALUES,
  PLAYLIST_TIME_UNIT_VALUES,
  DEFAULT_DAY_NIGHT,
  DEFAULT_PLAYLIST_SETTINGS,
  DayNight,
  type Playlist,
  type PlaylistDraft,
  type PlaylistHalf,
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
import { formatPlace, parsePlace } from '@/lib/day-night'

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
  /** Whether it has a night list; one filled before it is turned off comes back while editing. */
  split: Schema.Boolean,
  dayNight: DayNight,
  /** The place typed for the sun; empty for the timezone's. */
  place: Schema.String.check(
    Schema.makeFilter(
      (text) => !text.trim() || parsePlace(text) !== null || 'Such as 52.52, 13.41',
    ),
  ),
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
      split: playlist.dayNight !== undefined,
      dayNight: playlist.dayNight ?? DEFAULT_DAY_NIGHT,
      place: playlist.dayNight?.location ? formatPlace(playlist.dayNight.location) : '',
    }
  }
  return {
    name: '',
    delay: DEFAULT_PLAYLIST_SETTINGS.delay,
    timeUnit: 'minutes' as PlaylistTimeUnit,
    order: DEFAULT_PLAYLIST_SETTINGS.order,
    overrides: {} as WallpaperOverrides,
    wallpapers: [] as WallpaperKey[],
    split: false,
    dayNight: DEFAULT_DAY_NIGHT,
    place: '',
  }
}

export function usePlaylistEditor(editPlaylist?: Playlist | null) {
  const navigate = useNavigate()
  const create = useAtomSet(createAtom, { mode: 'promise' })
  const update = useAtomSet(updateAtom, { mode: 'promise' })
  const invalidate = useAtomSet(invalidateAtom, { mode: 'promise' })

  const isEditing = !!editPlaylist
  const [serverError, setServerError] = useState<string | null>(null)
  // The list that wallpapers picked in the grid go in
  const [half, setHalf] = useState<PlaylistHalf>('day')
  // Set by a save with an empty list, which then says so until it has a wallpaper
  const [refused, setRefused] = useState(false)

  const form = useForm({
    defaultValues: buildDefaults(editPlaylist),
    validators: { onSubmit: fullSchema },
    onSubmitInvalid: ({ value }) => {
      if (!value.split || value.wallpapers.length > 0) return
      setHalf('day')
      setRefused(true)
    },
    onSubmit: async ({ value }) => {
      if (value.split && value.dayNight.items.length === 0) {
        setHalf('night')
        setRefused(true)
        return
      }
      const { location: _saved, ...dayNight } = value.dayNight
      const location = parsePlace(value.place)
      const playlist: PlaylistDraft = {
        name: value.name.trim(),
        items: value.wallpapers,
        ...(value.split && { dayNight: { ...dayNight, ...(location && { location }) } }),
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

  const split = useStore(form.store, (state) => state.values.split)
  const dayIds = useStore(form.store, (state) => state.values.wallpapers)
  const nightIds = useStore(form.store, (state) => state.values.dayNight.items)
  const filling = split ? half : 'day'
  // The items of the list being filled by wallpaper id, in play order; one not installed keeps its place
  const selectedIds = filling === 'night' ? nightIds : dayIds

  const changeItems = useCallback(
    (change: (items: WallpaperKey[]) => WallpaperKey[]) => {
      if (filling === 'day') form.setFieldValue('wallpapers', change)
      else form.setFieldValue('dayNight', (prev) => ({ ...prev, items: change(prev.items) }))
    },
    [form, filling],
  )

  // O(1) lookup for selection checks
  const selectedSet = useMemo(() => new Set<string>(selectedIds), [selectedIds])

  const handleToggleWallpaper = useCallback(
    (wallpaper: Wallpaper) => {
      const id = wallpaperKey(wallpaper.provider, wallpaper.id)
      changeItems((prev) =>
        prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
      )
    },
    [changeItems],
  )

  const handleRemoveWallpaper = useCallback(
    (id: WallpaperKey) => {
      changeItems((prev) => prev.filter((item) => item !== id))
    },
    [changeItems],
  )

  const handleSelectAll = useCallback(
    (ids: WallpaperKey[]) => {
      changeItems((prev) => appendMissing(prev, ids))
    },
    [changeItems],
  )

  const handleDeselectAll = useCallback(
    (ids: WallpaperKey[]) => {
      const idSet = new Set(ids)
      changeItems((prev) => prev.filter((item) => !idSet.has(item)))
    },
    [changeItems],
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
    split,
    half: filling,
    setHalf,
    counts: { day: dayIds.length, night: nightIds.length },
    listError:
      refused && selectedIds.length === 0 ? `Pick at least 1 wallpaper for the ${filling}` : null,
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
