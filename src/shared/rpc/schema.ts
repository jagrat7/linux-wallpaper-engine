import { Schema } from 'effect'

/**
 * A procedure output typed as a shared contract type, passed through unchecked.
 * The main process builds these values itself, as plain JSON (ADR 0007).
 */
export const contract = <T>() => Schema.declare<T>((_value): _value is T => true)

/** The result shape most mutations return. */
export type SuccessResult = { success: boolean; error?: string }

/** Steam could not be reached, so the Workshop cannot be browsed or changed. */
export class WorkshopUnavailable extends Schema.TaggedError<WorkshopUnavailable>()(
  'WorkshopUnavailable',
  { message: Schema.String },
) {}

/** The `screen` input of stop, pause and resume: one screen, several, or all when left out. */
export const ScreenTarget = Schema.optional(
  Schema.Union([Schema.String, Schema.mutable(Schema.Array(Schema.String))]),
)
