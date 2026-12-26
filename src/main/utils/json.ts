import { Data, Effect, Schema } from 'effect'

/**
 * JSON another program wrote that is not what the app reads: not JSON at all, or
 * not shaped as `schema` says. `source` names the file or command, and `message`
 * says what was wrong, such as `Expected string, got 3 at ["title"]`.
 */
export class InvalidJson extends Data.TaggedError('InvalidJson')<{
  readonly source: string
  readonly message: string
}> {}

/** `text`, the JSON in `source`, decoded with `schema`. Fails with `InvalidJson` saying what was wrong. */
export const decodeJson = <A>(schema: Schema.Decoder<A>, source: string) => {
  const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(schema))
  return (text: string): Effect.Effect<A, InvalidJson> =>
    decode(text).pipe(
      Effect.mapError((error) => new InvalidJson({ source, message: error.message })),
    )
}
