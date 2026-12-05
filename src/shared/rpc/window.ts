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
  // The system folder picker; null when it is cancelled
  Rpc.make('window.chooseFolder', {
    success: Schema.Struct({ path: Schema.NullOr(Schema.String) }),
  }),
)
