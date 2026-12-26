import { useNavigate } from '@tanstack/react-router'
import { useForm, useStore } from '@tanstack/react-form'
import { useState, useMemo, useCallback } from 'react'
import { Schema } from 'effect'
import {
  PLAYLIST_ORDER_VALUES,
  PLAYLIST_TIME_UNIT_VALUES,
  DEFAULT_PLAYLIST_SETTINGS,
  PlaylistItem,
  PlaylistWhen,
  type Playlist,
  type PlaylistDraft,
  type PlaylistTimeUnit,
} from '@wallpaperx/contracts/playlist'
import type { WallpaperKey } from '@wallpaperx/contracts/provider'
import { wallpaperKey } from '@wallpaperx/contracts/utils/wallpaper-key'
import {
  EngineOverrides,
  type Wallpaper,
  type WallpaperOverrides,
} from '@wallpaperx/contracts/wallpaper'
import { delayToMinutes, editedPlaylistSettings, minutesToDelay } from '@/lib/utils'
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
    items: Schema.mutable(Schema.Array(PlaylistItem)).check(
      Schema.isMinLength(1, { message: 'Select at least 1 wallpaper' }),
    ),
    startWhen: Schema.UndefinedOr(PlaylistWhen),
  }),
)

/** The item a wallpaper's id names, or the rule for the desktop's current theme. */
export type PlaylistItemRef = WallpaperKey | 'theme'
export const itemRef = (item: PlaylistItem): PlaylistItemRef =>
  item.kind === 'wallpaper' ? item.id : item.kind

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
        items: value.items,
        settings: editedPlaylistSettings(editPlaylist?.settings, {
          delay: delayToMinutes(value.delay, value.timeUnit),
          order: value.order,
          overrides: value.overrides,
        }),
        ...(value.startWhen && { startWhen: value.startWhen }),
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

  // The playlist's items, in play order; a wallpaper not installed keeps its place
  const items = useStore(form.store, (state) => state.values.items)

  // O(1) lookup for selection checks
  const selectedSet = useMemo(() => new Set<string>(items.map(itemRef)), [items])

  const addWallpapers = useCallback(
    (ids: WallpaperKey[]) => {
      form.setFieldValue('items', (prev) => {
        const present = new Set<string>(prev.map(itemRef))
        const added = [...new Set(ids)].filter((id) => !present.has(id))
        return [...prev, ...added.map((id): PlaylistItem => ({ kind: 'wallpaper', id }))]
      })
    },
    [form],
  )

  const removeItems = useCallback(
    (refs: PlaylistItemRef[]) => {
      const gone = new Set<string>(refs)
      form.setFieldValue('items', (prev) => prev.filter((item) => !gone.has(itemRef(item))))
    },
    [form],
  )

  const handleToggleWallpaper = useCallback(
    (wallpaper: Wallpaper) => {
      const id = wallpaperKey(wallpaper.provider, wallpaper.id)
      if (selectedSet.has(id)) removeItems([id])
      else addWallpapers([id])
    },
    [selectedSet, addWallpapers, removeItems],
  )

  // First, so a switch to a theme shows one of its own wallpapers before the user's
  const addTheme = () =>
    form.setFieldValue('items', (prev) => [{ kind: 'theme' } satisfies PlaylistItem, ...prev])

  /**
   * Which desktop themes start the playlist by themselves; none when `when` is
   * undefined. Turning it on adds the theme's wallpapers, which the user can remove.
   */
  const setStartWhen = (when: PlaylistWhen | undefined) => {
    if (when && !form.getFieldValue('startWhen') && !selectedSet.has('theme')) addTheme()
    form.setFieldValue('startWhen', when)
  }

  /** Which desktop themes the item plays with; every one when `when` is undefined. */
  const setWhen = (ref: PlaylistItemRef, when: PlaylistWhen | undefined) =>
    form.setFieldValue('items', (prev) =>
      prev.map((item): PlaylistItem => {
        if (itemRef(item) !== ref) return item
        const { when: _before, ...rest } = item
        return when ? { ...rest, when } : rest
      }),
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
    items,
    selectedSet,
    serverError,
    clearServerError,
    isSaving: form.state.isSubmitting,
    handleToggleWallpaper,
    addWallpapers,
    addTheme,
    removeItems,
    setWhen,
    setStartWhen,
    handleBack,
  }
}

export type PlaylistEditorReturn = ReturnType<typeof usePlaylistEditor>
