import { Schema, SchemaTransformation } from 'effect'

/**
 * A procedure output typed as a shared contract type, passed through unchecked.
 * The main process builds these values itself (ADR 0007). On the wire it
 * encodes as `JSON.stringify` would, so fields set to `undefined` are dropped
 * instead of failing the JSON codec.
 */
export const contract = <T>() =>
  Schema.declare<T>((_value): _value is T => true, {
    toCodecJson: () =>
      Schema.link<T>()(
        Schema.Unknown,
        SchemaTransformation.transform({
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion
          decode: (json) => json as T,
          encode: (value): unknown =>
            value === undefined ? undefined : JSON.parse(JSON.stringify(value)),
        }),
      ),
  })

/** The result shape most mutations return. */
export type SuccessResult = { success: boolean; error?: string }

/** Steam could not be reached, so the Workshop cannot be browsed or changed. */
export class WorkshopUnavailable extends Schema.TaggedError<WorkshopUnavailable>()(
  'WorkshopUnavailable',
  { message: Schema.String },
) {}

/** A remote's online catalog could not be reached or is not built yet. */
export class RemoteUnavailable extends Schema.TaggedError<RemoteUnavailable>()(
  'RemoteUnavailable',
  { message: Schema.String },
) {}

/** The `screen` input of stop, pause and resume: one screen, several, or all when left out. */
export const ScreenTarget = Schema.optional(
  Schema.Union([Schema.String, Schema.mutable(Schema.Array(Schema.String))]),
)
