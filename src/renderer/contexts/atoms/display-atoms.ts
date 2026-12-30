import { Schema } from 'effect'
import { localStorageAtom } from '@/lib/rpc'

/** The screen the user picked for each wallpaper or playlist. One without a pick plays on all of them. */
const TargetScreens = Schema.Record(Schema.String, Schema.String)
export type TargetScreens = typeof TargetScreens.Type

export const targetScreensAtom = localStorageAtom('target-screens', TargetScreens, {})
