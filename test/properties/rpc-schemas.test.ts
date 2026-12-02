import { MessageChannel, type MessagePort } from 'node:worker_threads'
import { Effect, Exit, Layer, Schema, Stream } from 'effect'
import { Rpc, RpcClient, RpcGroup, RpcSerialization, RpcServer } from 'effect/rpc'
import { Socket } from 'effect/socket'
import fc from 'fast-check'
import { describe, expect, it } from 'vite-plus/test'
import { DEFAULT_SETTINGS } from '@wallpaperx/contracts/app'
import { acceptingSocketServer } from '../../src/main/utils/rpc'
import { portAsWebSocket } from '../../src/shared/rpc/port'
import { contract, ScreenTarget } from '../../src/shared/rpc/schema'
import { SettingsUpdate } from '../../src/shared/rpc/settings'
import { params } from '../helpers/arbitraries'

// The RPC transport main and the window talk over (ADR 0007) on a real
// MessagePort, and the shared schemas its payloads go through, with generated values.

class Refused extends Schema.TaggedError<Refused>()('Refused', { message: Schema.String }) {}

interface Entry {
  screen: string
  playlist?: string
  paused?: boolean
}

const TestRpcs = RpcGroup.make(
  Rpc.make('echo', { payload: { text: Schema.String }, success: Schema.String }),
  Rpc.make('entry', { payload: { json: Schema.String }, success: contract<Entry>() }),
  Rpc.make('refuse', { payload: { message: Schema.String }, error: Refused }),
  Rpc.make('crash'),
  Rpc.make('count', { payload: { to: Schema.Number }, success: Schema.Number, stream: true }),
)

const TestHandlers = TestRpcs.toLayer({
  echo: ({ text }) => Effect.succeed(text),
  // The handler builds the value itself, with fields set to undefined, as main does
  entry: ({ json }) => {
    const parsed = JSON.parse(json) as Entry & { undefinedKeys: string[] }
    const { undefinedKeys, ...value } = parsed
    return Effect.succeed({
      ...value,
      ...Object.fromEntries(undefinedKeys.map((key) => [key, undefined])),
    } as Entry)
  },
  refuse: ({ message }) => Effect.fail(new Refused({ message })),
  crash: () => Effect.die(new Error('handler threw')),
  count: ({ to }) => Stream.range(1, to),
})

const nodePort = (port: MessagePort) =>
  portAsWebSocket({
    postMessage: (data) => port.postMessage(data),
    close: () => port.close(),
    listen(onMessage, onClose) {
      port.on('message', onMessage)
      port.on('close', onClose)
    },
  })

// One server and one client joined by a MessagePort, as main and the window are
const withClient = <A, E>(
  use: (
    client: RpcClient.RpcClient<RpcGroup.Rpcs<typeof TestRpcs>, unknown>,
  ) => Effect.Effect<A, E>,
) => {
  const sockets = acceptingSocketServer()
  const { port1, port2 } = new MessageChannel()
  sockets.accept(nodePort(port1))

  const server = RpcServer.layer(TestRpcs, { disableFatalDefects: true }).pipe(
    Layer.provide(TestHandlers),
    Layer.provide(RpcServer.layerProtocolSocketServer),
    Layer.provide(sockets.layer),
  )
  const client = RpcClient.layerProtocolSocket().pipe(
    Layer.provide(
      Layer.effect(Socket.Socket)(
        Socket.fromWebSocket(Effect.succeed(nodePort(port2)), { disableReconnects: true }),
      ),
    ),
  )

  return RpcClient.make(TestRpcs).pipe(
    Effect.flatMap(use),
    Effect.scoped,
    Effect.provide(Layer.merge(server, client)),
    Effect.provide(RpcSerialization.layerJson),
    Effect.ensuring(Effect.sync(() => port2.close())),
    Effect.runPromiseExit,
  )
}

/** A step of a session: one of the calls a window makes, with what it must get back. */
const call = fc.oneof(
  fc.string({ unit: 'grapheme' }).map((text) => ({ kind: 'echo' as const, text })),
  fc
    .record({
      screen: fc.string({ unit: 'grapheme', maxLength: 8 }),
      playlist: fc.option(fc.string({ maxLength: 8 }), { nil: undefined }),
      paused: fc.option(fc.boolean(), { nil: undefined }),
    })
    .map((entry) => ({ kind: 'entry' as const, entry })),
  fc.string({ maxLength: 12 }).map((message) => ({ kind: 'refuse' as const, message })),
  fc.constant({ kind: 'crash' as const }),
  fc.nat(12).map((to) => ({ kind: 'count' as const, to })),
)

describe('RPC over a MessagePort', () => {
  it('answers every call in a session as its handler did, and one dying handler fails only its call', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(call, { minLength: 1, maxLength: 8 }), async (calls) => {
        const exit = await withClient((client) =>
          Effect.forEach(calls, (step): Effect.Effect<unknown, unknown> => {
            switch (step.kind) {
              case 'echo':
                return client.echo({ text: step.text })
              case 'entry': {
                const { screen, ...optional } = step.entry
                const undefinedKeys = Object.keys(optional).filter(
                  (key) => optional[key as keyof typeof optional] === undefined,
                )
                return client.entry({
                  json: JSON.stringify({ screen, ...optional, undefinedKeys }),
                })
              }
              case 'refuse':
                return Effect.flip(client.refuse({ message: step.message })).pipe(
                  Effect.map((error) => ({
                    refused: error instanceof Refused,
                    message: error instanceof Refused ? error.message : String(error),
                  })),
                )
              case 'crash':
                return Effect.exit(client.crash()).pipe(
                  Effect.map((result) => ({ crashed: Exit.isFailure(result) })),
                )
              case 'count':
                return Stream.runCollect(client.count({ to: step.to })).pipe(
                  Effect.map((all) => [...all]),
                )
            }
          }),
        )
        expect(exit).toEqual(
          Exit.succeed(
            calls.map((step) => {
              switch (step.kind) {
                case 'echo':
                  return step.text
                case 'entry':
                  // Fields set to undefined are dropped, as JSON does
                  return JSON.parse(JSON.stringify(step.entry))
                case 'refuse':
                  return { refused: true, message: step.message }
                case 'crash':
                  return { crashed: true }
                case 'count':
                  return Array.from({ length: step.to }, (_, index) => index + 1)
              }
            }),
          ),
        )
      }),
      params(25),
    )
  })
})

// ── Shared schemas ─────────────────────────────────────────────────────────

/** What RpcSerialization.json does to a payload on its way to main. */
type Plain = Schema.Top & { readonly DecodingServices: never; readonly EncodingServices: never }

const overTheWire = <S extends Plain>(schema: S, value: unknown) => {
  const codec = Schema.toCodecJson(schema)
  const wire = JSON.stringify(Schema.encodeUnknownSync(codec)(value))
  return Schema.decodeUnknownSync(codec)(JSON.parse(wire))
}

/** What main decodes from a payload a client sent as JSON, whatever made it. */
const fromWire = <S extends Plain>(schema: S, json: unknown) =>
  Schema.decodeUnknownSync(Schema.toCodecJson(schema))(json)

const settingsUpdate = fc.record(
  {
    fps: fc.integer({ min: 1, max: 240 }),
    volume: fc.integer({ min: 0, max: 100 }),
    silent: fc.boolean(),
    defaultScaling: fc.constantFrom('default', 'fill', 'fit', 'stretch'),
    assetsDir: fc.option(fc.string({ unit: 'grapheme', maxLength: 12 }), { nil: null }),
    lastWallpaperScreen: fc.option(fc.string({ maxLength: 8 }), { nil: null }),
    windowGeometry: fc.option(
      fc
        .tuple(fc.integer({ min: 1, max: 9999 }), fc.integer({ min: 1, max: 9999 }))
        .map(([w, h]) => `${w}x${h}`),
      { nil: null },
    ),
    theme: fc.constantFrom('light', 'dark', 'steam', 'system', 'hard-light'),
    filterTags: fc.array(fc.string({ maxLength: 6 }), { maxLength: 3 }),
  },
  { requiredKeys: [] },
)

describe('settings.update', () => {
  it('carries any valid update across the wire unchanged, null clearing and absence keeping', () => {
    fc.assert(
      fc.property(settingsUpdate, (update) => {
        expect(overTheWire(SettingsUpdate, update)).toEqual(update)
      }),
      params(200),
    )
  })

  it('trims a window geometry main receives, and refuses one that is not widthxheight', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 9999 }),
        fc.integer({ min: 1, max: 9999 }),
        fc.constantFrom(' ', '\t', ''),
        fc.constantFrom('0x600', '800', '800x', 'x600', '-1x5', '800X600', '8 x 6'),
        (width, height, pad, broken) => {
          expect(
            fromWire(SettingsUpdate, { windowGeometry: `${pad}${width}x${height}${pad}` }),
          ).toEqual({
            windowGeometry: `${width}x${height}`,
          })
          expect(() => fromWire(SettingsUpdate, { windowGeometry: broken })).toThrow()
          expect(() => overTheWire(SettingsUpdate, { windowGeometry: broken })).toThrow()
        },
      ),
      params(100),
    )
  })

  it('refuses undefined for a clearable setting and a volume out of range, and drops unknown keys', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(
          'assetsDir',
          'lastWallpaperId',
          'lastWallpaperScreen',
          'dismissedUpdateVersion',
          'windowGeometry',
        ),
        fc.oneof(fc.integer({ max: -1 }), fc.integer({ min: 101 })),
        fc.string().filter((key) => !(key in DEFAULT_SETTINGS) && key !== '__proto__'),
        (clearable, volume, unknown) => {
          expect(() => overTheWire(SettingsUpdate, { [clearable]: undefined })).toThrow()
          expect(() => overTheWire(SettingsUpdate, { volume })).toThrow()
          expect(overTheWire(SettingsUpdate, { [unknown]: 1, fps: 30 })).toEqual({ fps: 30 })
        },
      ),
      params(100),
    )
  })
})

describe('screen targets', () => {
  it('take one screen, several, or none for all', () => {
    const target = Schema.Struct({ screen: ScreenTarget })
    fc.assert(
      fc.property(
        fc.option(fc.oneof(fc.string(), fc.array(fc.string(), { maxLength: 4 })), {
          nil: undefined,
        }),
        (screen) => {
          expect(overTheWire(target, screen === undefined ? {} : { screen })).toEqual(
            screen === undefined ? {} : { screen },
          )
        },
      ),
      params(100),
    )
  })
})
