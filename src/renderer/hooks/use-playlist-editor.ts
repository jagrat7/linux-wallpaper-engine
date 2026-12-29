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
  PlaylistItem,
  PlaylistWhen,
  type Playlist,
  type PlaylistDraft,
  type PlaylistHalf,
  type PlaylistTimeUnit,
} from '@wallpaperx/contracts/playlist'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import { wallpaperKey } from '@wallpaperx/wallpaper-key'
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
    items: Schema.mutable(Schema.Array(PlaylistItem)).check(
      Schema.isMinLength(1, { message: 'Select at least 1 wallpaper' }),
    ),
    startWhen: Schema.UndefinedOr(PlaylistWhen),
  }),
)

/** What an item is: a wallpaper by its id, or the desktop theme's wallpapers. */
export type PlaylistItemRef = WallpaperKey | 'theme'
export const itemRef = (item: PlaylistItem): PlaylistItemRef =>
  item.kind === 'wallpaper' ? item.id : item.kind
const itemOf = (ref: PlaylistItemRef): PlaylistItem =>
  ref === 'theme' ? { kind: 'theme' } : { kind: 'wallpaper', id: ref }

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
      items: playlist.items,
      startWhen: playlist.startWhen,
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
    items: [] as PlaylistItem[],
    startWhen: undefined as PlaylistWhen | undefined,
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
  // The list shown, which wallpapers picked in the grid go in
  const [half, setHalf] = useState<PlaylistHalf>('day')
  // Set by a save with an empty list, which then says so until it has a wallpaper
  const [refused, setRefused] = useState(false)

  const form = useForm({
    defaultValues: buildDefaults(editPlaylist),
    validators: { onSubmit: fullSchema },
    onSubmitInvalid: ({ value }) => {
      if (!value.split || value.items.length > 0) return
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
        items: value.items,
        settings: editedPlaylistSettings(editPlaylist?.settings, {
          delay: delayToMinutes(value.delay, value.timeUnit),
          order: value.order,
          overrides: value.overrides,
        }),
        ...(value.startWhen && { startWhen: value.startWhen }),
        ...(value.split && { dayNight: { ...dayNight, ...(location && { location }) } }),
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

  const isSaving = useStore(form.store, (state) => state.isSubmitting)
  const split = useStore(form.store, (state) => state.values.split)
  const dayItems = useStore(form.store, (state) => state.values.items)
  const nightItems = useStore(form.store, (state) => state.values.dayNight.items)
  const filling = split ? half : 'day'
  // The items of the list shown, in play order; a wallpaper not installed keeps its place
  const items = filling === 'night' ? nightItems : dayItems
  const lists = useMemo(
    () => (split ? [dayItems, nightItems] : [dayItems]),
    [split, dayItems, nightItems],
  )

  const changeItems = useCallback(
    (change: (items: PlaylistItem[]) => PlaylistItem[]) => {
      if (filling === 'day') form.setFieldValue('items', change)
      else form.setFieldValue('dayNight', (prev) => ({ ...prev, items: change(prev.items) }))
    },
    [form, filling],
  )

  // O(1) lookup for selection checks
  const selectedSet = useMemo(() => new Set<string>(items.map(itemRef)), [items])

  const setItems = useCallback((next: PlaylistItem[]) => changeItems(() => next), [changeItems])

  const addWallpapers = useCallback(
    (ids: WallpaperKey[]) =>
      changeItems((prev) => {
        const refs = appendMissing<PlaylistItemRef>(prev.map(itemRef), ids)
        return refs.map((ref, index) => prev[index] ?? itemOf(ref))
      }),
    [changeItems],
  )

  const removeWallpapers = useCallback(
    (ids: WallpaperKey[]) => {
      const gone = new Set<string>(ids)
      changeItems((prev) => prev.filter((item) => !gone.has(itemRef(item))))
    },
    [changeItems],
  )

  const handleToggleWallpaper = useCallback(
    (wallpaper: Wallpaper) => {
      const id = wallpaperKey(wallpaper.provider, wallpaper.id)
      if (selectedSet.has(id)) removeWallpapers([id])
      else addWallpapers([id])
    },
    [selectedSet, addWallpapers, removeWallpapers],
  )

  // First, so a switch to a theme shows one of its own wallpapers before the user's
  const addTheme = () => changeItems((prev) => [{ kind: 'theme' } satisfies PlaylistItem, ...prev])

  const hasTheme = lists.flat().some(({ kind }) => kind === 'theme')

  /**
   * Which desktop themes start the playlist by themselves; none when `when` is
   * undefined. Turning it on adds the theme's wallpapers, which the user can remove.
   */
  const setStartWhen = (when: PlaylistWhen | undefined) => {
    if (when && !form.getFieldValue('startWhen') && !hasTheme) addTheme()
    form.setFieldValue('startWhen', when)
  }

  const handleBack = useCallback(() => {
    void navigate({ to: '/playlists' })
  }, [navigate])

  const clearServerError = useCallback(() => {
    if (serverError) setServerError(null)
  }, [serverError])

  return {
    form,
    isEditing,
    items,
    /** The day's items, and the night's when it is split. */
    lists,
    split,
    half: filling,
    setHalf,
    listError:
      refused && items.length === 0 ? `Pick at least 1 wallpaper for the ${filling}` : null,
    selectedSet,
    serverError,
    clearServerError,
    isSaving,
    handleToggleWallpaper,
    setItems,
    addWallpapers,
    removeWallpapers,
    addTheme,
    setStartWhen,
    handleBack,
  }
}

export type PlaylistEditorReturn = ReturnType<typeof usePlaylistEditor>
