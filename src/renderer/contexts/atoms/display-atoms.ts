import { Schema } from 'effect'
import { localStorageAtom } from '@/lib/utils'

// Screen the user last applied a wallpaper/playlist to via the apply
// dropdown, plus the wallpaper/playlist it was applied to so only that
// item's apply button targets the screen. null = all displays (the
// default behavior)
const LastAppliedTarget = Schema.Struct({ screen: Schema.String, itemId: Schema.String })
export type LastAppliedTarget = typeof LastAppliedTarget.Type

export const lastAppliedTargetAtom = localStorageAtom(
  'last-applied-target',
  Schema.NullOr(LastAppliedTarget),
  null,
)
