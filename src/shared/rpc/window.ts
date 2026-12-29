import { Rpc, RpcGroup } from 'effect/rpc'
import { Schema } from 'effect'

const Success = Schema.Struct({ success: Schema.Boolean })

export const WindowRpcs = RpcGroup.make(
  Rpc.make('window.maximize', { success: Success }),
  Rpc.make('window.openExternal', {
    payload: {
      url: Schema.String.check(Schema.makeFilter((url) => URL.canParse(url) || 'Expected a URL')),
    },
    success: Success,
  }),
  // The system picker for a folder, or for a file ending in one of `files.extensions` (without the
  // dot, `*` for any); null when it is cancelled
  Rpc.make('window.choosePath', {
    payload: {
      files: Schema.optional(
        Schema.Struct({
          name: Schema.String,
          extensions: Schema.mutable(Schema.Array(Schema.String)),
        }),
      ),
    },
    success: Schema.Struct({ path: Schema.NullOr(Schema.String) }),
  }),
)
