import { Rpc, RpcGroup } from 'effect/rpc'
import { Schema } from 'effect'

const Success = Schema.Struct({ success: Schema.Boolean })

export const WindowRpcs = RpcGroup.make(
  Rpc.make('window.maximize', { success: Success }),
  Rpc.make('window.openExternal', {
    payload: {
      url: Schema.String.check(
        Schema.makeFilter((url) => URL.canParse(url) || 'Expected a URL'),
      ),
    },
    success: Success,
  }),
)
