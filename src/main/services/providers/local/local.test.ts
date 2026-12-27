import * as fs from 'node:fs'
import * as path from 'node:path'
import fc from 'fast-check'
import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test'
import { IMAGE_FILE_EXTENSIONS, type Wallpaper } from '@wallpaperx/contracts/wallpaper'
import { bootApp, onInvalidate, type TestApp } from '#test/helpers/app'
import { params, timeout } from '#test/helpers/arbitraries'
import { trashFolder } from '#test/helpers/electron'
import { waitFor, writeFakeSwaybg } from '#test/helpers/fake-commands'
import { createTestEnv } from '#test/helpers/test-env'
import { ProviderService } from '../provider'

// The local provider (JAG-228, ADR 0011) through the RPC routes a user's clicks
// reach: `provider.mutate` adds and removes folders, `wallpaper.getWallpapers`
// lists them, `wallpaper.setWallpaper` shows one with the fake swaybg and
// `wallpaper.remove` moves one to the machine's trash. Folders are real temporary
// folders under the test machine's HOME, with file names a user could give them.

const STEAM_ID = '402000001'
const env = createTestEnv({ wallpapers: [{ id: STEAM_ID }] })
writeFakeSwaybg(env.bin)

const PICTURES = path.join(env.home, 'Pictures')
// Never added: links point into it, and a removal from it must be refused
const OUTSIDE = path.join(env.root, 'outside')
// A folder name may end in a space
const FOLDERS = ['a', 'b', 'a/inner', 'c '] as const
type Folder = (typeof FOLDERS)[number] | 'outside'
const folderPath = (folder: Folder) =>
  folder === 'outside' ? OUTSIDE : path.join(PICTURES, folder)
const isRoot = process.getuid?.() === 0

/** A PNG header that says `width` x `height`, which is all the scan reads. */
const png = (width: number, height: number) => {
  const buffer = Buffer.alloc(33)
  buffer.writeUInt32BE(0x89504e47, 0)
  buffer.writeUInt32BE(0x0d0a1a0a, 4)
  buffer.writeUInt32BE(13, 8)
  buffer.write('IHDR', 12)
  buffer.writeUInt32BE(width, 16)
  buffer.writeUInt32BE(height, 20)
  return buffer
}

// ── The app ────────────────────────────────────────────────────────────────

const boot = async () => {
  const app = await bootApp(env)
  const { inProcessCaller } = await import('#test/helpers/rpc')
  const { ProviderRpcs } = await import('../../../../shared/rpc/provider')
  const { WallpaperRpcs } = await import('../../../../shared/rpc/wallpaper')
  const { SettingsRpcs } = await import('../../../../shared/rpc/settings')
  const { ProviderHandlers } = await import('../../../rpc/routes/provider')
  const { WallpaperHandlers } = await import('../../../rpc/routes/wallpaper')
  const { SettingsHandlers } = await import('../../../rpc/routes/settings')
  return {
    app,
    providers: app.service(ProviderService),
    provider: inProcessCaller(ProviderRpcs, ProviderHandlers, app.runtime),
    wallpaper: inProcessCaller(WallpaperRpcs, WallpaperHandlers, app.runtime),
    settings: inProcessCaller(SettingsRpcs, SettingsHandlers, app.runtime),
  }
}
let s: Awaited<ReturnType<typeof boot>>
let app: TestApp

beforeAll(async () => {
  s = await boot()
  app = s.app
})
afterAll(async () => {
  await app.quit()
  env.dispose()
})

/** The local images in the library: a fresh scan, as Refresh starts, or what the provider remembers. */
const localLibrary = async (fresh = true): Promise<Wallpaper[]> => {
  if (fresh) await app.run(s.providers.refreshLibrary())
  const library = await app.run(s.providers.readLibrary({ settled: true }))
  return library.filter((wallpaper) => wallpaper.provider === 'local')
}
const addFolder = (folderOrFile: string) =>
  s.provider('provider.mutate', {
    provider: 'local',
    action: { kind: 'add-folder', path: folderOrFile },
  })
const removeFolder = (folder: string) =>
  s.provider('provider.mutate', {
    provider: 'local',
    action: { kind: 'remove-folder', path: folder },
  })
const localFolders = async () => (await s.settings('settings.get')).localFolders
const localStatus = async () => {
  const { providers } = await waitFor(
    () => s.wallpaper('wallpaper.getWallpapers'),
    (read) => read.providers.length > 0,
  )
  return providers.find(({ id }) => id === 'local')?.built?.status
}

/** Empties the folders and the folder list, so each run starts from nothing added. */
const reset = async () => {
  for (const folder of await localFolders()) await removeFolder(folder)
  for (const dir of [PICTURES, OUTSIDE]) {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.mkdirSync(dir, { recursive: true })
  }
  for (const folder of FOLDERS) fs.mkdirSync(folderPath(folder), { recursive: true })
}

// ── Names a user could give a file ─────────────────────────────────────────

/** A file name without its extension: unicode, spaces and shell or regex characters, never a dot file. */
const stem = fc.oneof(
  fc.constantFrom(
    'sea',
    'a b+(1)',
    'ünïcode',
    '日本の海',
    'x:y',
    '-rf',
    '$(echo hi)',
    'a.b',
    'end.',
  ),
  fc
    .string({ unit: 'grapheme', minLength: 1, maxLength: 10 })
    .filter(
      (name) =>
        !name.includes('/') &&
        !name.includes('\0') &&
        !name.startsWith('.') &&
        Buffer.byteLength(name) < 200,
    ),
)
/** An extension the provider lists, in any case. */
const imageExtension = fc
  .tuple(fc.constantFrom(...IMAGE_FILE_EXTENSIONS), fc.boolean())
  .map(([extension, upper]) => (upper ? extension.toUpperCase() : extension))
const otherExtension = fc.constantFrom('.txt', '.svg', '.json', '.png~', '.webp~')
const subfolder = fc.constantFrom('', 'sub', 'sub/deeper', '.hidden')

// ── The model: files on disk, and the folders added ───────────────────────

type Entry =
  | { kind: 'image'; title: string; width: number; height: number; readable: boolean }
  | { kind: 'junk'; title: string }
  | { kind: 'other' }
  | { kind: 'link'; title: string; target: string }
interface Model {
  files: Map<string, Entry>
  folders: string[]
}

const isImageName = (file: string) =>
  IMAGE_FILE_EXTENSIONS.some((extension) => extension === path.extname(file).toLowerCase())

/** Whether `file` is in `folder` or below it, through no folder or name that starts with a dot. */
const reads = (folder: string, file: string) =>
  file.startsWith(`${folder}/`) &&
  !path
    .relative(folder, file)
    .split('/')
    .some((segment) => segment.startsWith('.'))

/** What the library must list: every readable image under an added folder, once, and links to one. */
const expected = (model: Model) => {
  const listed = new Map<string, { title: string; width: number; height: number }>()
  for (const [file, entry] of model.files) {
    if (!isImageName(file) || !model.folders.some((folder) => reads(folder, file))) continue
    const content = entry.kind === 'link' ? model.files.get(entry.target) : entry
    if (entry.kind === 'other' || content === undefined) continue
    if (content.kind === 'image' && content.readable) {
      listed.set(file, { title: entry.title, width: content.width, height: content.height })
    } else if (content.kind === 'junk') {
      listed.set(file, { title: entry.title, width: 0, height: 0 })
    }
  }
  return listed
}

const checkLibrary = async (model: Model) => {
  const want = expected(model)
  const library = await localLibrary()
  expect(library.map(({ id }) => id).toSorted()).toEqual([...want.keys()].toSorted())
  for (const wallpaper of library) {
    const { title, width, height } = want.get(wallpaper.id)!
    expect(wallpaper).toMatchObject({
      provider: 'local',
      kind: 'image',
      type: 'image',
      path: wallpaper.id,
      thumbnail: wallpaper.id,
      title,
      author: path.basename(path.dirname(wallpaper.id)),
      resolution: { width, height },
      installed: true,
    })
  }
  expect(await localFolders()).toEqual(model.folders)
  expect(await localStatus()).toEqual(
    model.folders.length === 0
      ? { state: 'unavailable', message: 'No folders added yet' }
      : { state: 'ready' },
  )
}

type Command = fc.AsyncCommand<Model, object>
const command = (
  label: string,
  run: (model: Model) => Promise<void>,
  check: (model: Model) => boolean = () => true,
): Command => ({
  check,
  run: async (model) => {
    await run(model)
    await checkLibrary(model)
  },
  toString: () => label,
})

const writeFile = fc
  .record({
    folder: fc.constantFrom<Folder>(...FOLDERS, 'outside'),
    sub: subfolder,
    stem,
    content: fc.oneof(
      fc.record({
        kind: fc.constant('image' as const),
        extension: imageExtension,
        width: fc.integer({ min: 1, max: 10_000 }),
        height: fc.integer({ min: 1, max: 10_000 }),
        // One in five unreadable
        readable: isRoot ? fc.constant(true) : fc.constantFrom(true, true, true, true, false),
      }),
      fc.record({ kind: fc.constant('junk' as const), extension: imageExtension }),
      fc.record({ kind: fc.constant('other' as const), extension: otherExtension }),
    ),
  })
  .map(({ folder, sub, stem: title, content }) => {
    const file = path.join(folderPath(folder), sub, title + content.extension)
    return command(`write ${content.kind} ${path.relative(env.root, file)}`, async (model) => {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.rmSync(file, { force: true })
      if (content.kind === 'image') {
        fs.writeFileSync(file, png(content.width, content.height))
        if (!content.readable) fs.chmodSync(file, 0o000)
        model.files.set(file, { ...content, title })
      } else {
        fs.writeFileSync(file, 'not an image')
        model.files.set(file, content.kind === 'junk' ? { kind: 'junk', title } : { kind: 'other' })
      }
    })
  })

const pickFile = (model: Model, pick: number) => [...model.files.keys()][pick % model.files.size]

const deleteFile = fc.nat().map((pick) =>
  command(
    `delete #${pick}`,
    async (model) => {
      const file = pickFile(model, pick)
      fs.rmSync(file)
      model.files.delete(file)
    },
    (model) => model.files.size > 0,
  ),
)

const renameFile = fc.tuple(fc.nat(), stem, imageExtension).map(([pick, title, extension]) =>
  command(
    `rename #${pick} to ${title}${extension}`,
    async (model) => {
      const file = pickFile(model, pick)
      const renamed = path.join(path.dirname(file), title + extension)
      if (model.files.has(renamed)) return
      fs.renameSync(file, renamed)
      const entry = model.files.get(file)!
      model.files.delete(file)
      // A text file renamed to an image's extension is listed, as nothing reads it to tell
      model.files.set(
        renamed,
        entry.kind === 'other' ? { kind: 'junk', title } : { ...entry, title },
      )
      // A link to the old name is broken now
      for (const [link, other] of model.files) {
        if (other.kind === 'link' && other.target === file) {
          model.files.set(link, { ...other, target: `${file}#gone` })
        }
      }
    },
    (model) => model.files.size > 0,
  ),
)

const linkFile = fc
  .tuple(fc.constantFrom<Folder>(...FOLDERS), stem, imageExtension, fc.nat(), fc.boolean())
  .map(([folder, title, extension, pick, broken]) =>
    command(`link ${folder}/${title}${extension}${broken ? ' (broken)' : ''}`, async (model) => {
      const link = path.join(folderPath(folder), title + extension)
      if (model.files.has(link)) return
      const images = [...model.files].filter(([, entry]) => entry.kind === 'image')
      const target =
        broken || images.length === 0
          ? path.join(OUTSIDE, 'missing.png')
          : images[pick % images.length][0]
      fs.symlinkSync(target, link)
      model.files.set(link, { kind: 'link', title, target })
    }),
  )

const addFolderCommand = fc
  .tuple(fc.constantFrom(...FOLDERS), fc.constantFrom('plain', 'slash', 'tilde', 'file'))
  .map(([folder, form]) =>
    command(`add folder ${folder} (${form})`, async (model) => {
      const absolute = folderPath(folder)
      const fileIn = [...model.files.keys()].find(
        (file) => path.dirname(file) === absolute && model.files.get(file)?.kind !== 'link',
      )
      const given =
        form === 'slash'
          ? `${absolute}/`
          : form === 'tilde'
            ? `~/${path.relative(env.home, absolute)}`
            : form === 'file' && fileIn
              ? fileIn
              : absolute
      expect(await addFolder(given)).toEqual({ success: true })
      if (!model.folders.includes(absolute)) model.folders.push(absolute)
    }),
  )

const removeFolderCommand = fc.constantFrom(...FOLDERS).map((folder) =>
  command(`remove folder ${folder}`, async (model) => {
    const absolute = folderPath(folder)
    const result = await removeFolder(absolute)
    if (model.folders.includes(absolute)) {
      expect(result).toEqual({ success: true })
      model.folders = model.folders.filter((kept) => kept !== absolute)
    } else {
      expect(result).toEqual({
        success: false,
        error: `${absolute} is not one of the local folders`,
      })
    }
  }),
)

const addBadPath = fc.constantFrom('Pictures/a', path.join(PICTURES, 'missing')).map((given) =>
  command(`add bad path ${given}`, async () => {
    expect(await addFolder(given)).toMatchObject({ success: false })
  }),
)

// ── Properties ─────────────────────────────────────────────────────────────

describe('the local provider', () => {
  it(
    'lists every readable image under the added folders, once, by its path, as files and folders come and go',
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.commands(
            [
              writeFile,
              writeFile,
              deleteFile,
              renameFile,
              linkFile,
              addFolderCommand,
              removeFolderCommand,
              addBadPath,
            ],
            { maxCommands: 14 },
          ),
          async (commands) => {
            await reset()
            await fc.asyncModelRun(
              () => ({ model: { files: new Map(), folders: [] }, real: {} }),
              [...commands],
            )
          },
        ),
        params(25),
      )
    },
    timeout(60_000),
  )

  it(
    'notices images added, removed and renamed in a folder, and below it, without a refresh, past files it cannot read',
    async () => {
      type Op =
        | { kind: 'add'; sub: string; title: string; readable: boolean }
        | { kind: 'delete'; pick: number }
        | { kind: 'rename'; pick: number; title: string }
      const op: fc.Arbitrary<Op> = fc.oneof(
        fc.record({
          kind: fc.constant('add' as const),
          sub: fc.constantFrom('', 'sub', 'new/folder'),
          title: stem,
          // A file the user cannot read is never listed, and must not break the watch
          readable: isRoot ? fc.constant(true) : fc.boolean(),
        }),
        fc.record({ kind: fc.constant('delete' as const), pick: fc.nat() }),
        fc.record({ kind: fc.constant('rename' as const), pick: fc.nat(), title: stem }),
      )
      await fc.assert(
        fc.asyncProperty(fc.array(op, { minLength: 1, maxLength: 4 }), async (ops) => {
          await reset()
          const folder = folderPath('b')
          const first = path.join(folder, 'first.png')
          fs.writeFileSync(first, png(10, 10))
          const files = new Set([first])
          expect(await addFolder(folder)).toEqual({ success: true })
          await waitFor(
            () => localLibrary(false),
            (library) => library.length === 1,
          )

          for (const step of ops) {
            const list = [...files]
            if (step.kind === 'add') {
              const file = path.join(folder, step.sub, `${step.title}.png`)
              fs.mkdirSync(path.dirname(file), { recursive: true })
              fs.rmSync(file, { force: true })
              // Unreadable from the moment it appears, as a file another user saves is
              fs.writeFileSync(file, png(20, 20), { mode: step.readable ? 0o644 : 0o000 })
              if (step.readable) files.add(file)
              else files.delete(file)
            } else if (list.length > 0 && step.kind === 'delete') {
              const file = list[step.pick % list.length]
              fs.rmSync(file)
              files.delete(file)
            } else if (list.length > 0 && step.kind === 'rename') {
              const file = list[step.pick % list.length]
              const renamed = path.join(path.dirname(file), `${step.title}.jpg`)
              if (files.has(renamed)) continue
              fs.renameSync(file, renamed)
              files.delete(file)
              files.add(renamed)
            }
            const want = JSON.stringify([...files].toSorted())
            await waitFor(
              async () =>
                JSON.stringify((await localLibrary(false)).map(({ id }) => id).toSorted()),
              (ids) => ids === want,
              { timeoutMs: timeout(5000) },
            )
          }
        }),
        params(4),
      )
    },
    timeout(90_000),
  )

  it(
    'shows a local image with swaybg on the screen asked, by its id',
    async () => {
      const screens = [env.screen('DP-1'), env.screen('HDMI-A-1')]
      await fc.assert(
        fc.asyncProperty(
          stem.filter((name) => !/[\p{Cc}]/u.test(name) && !name.includes('exit-early')),
          imageExtension,
          fc.constantFrom(...screens),
          async (title, extension, screen) => {
            await reset()
            const file = path.join(folderPath('a'), `${title}${extension}`)
            fs.writeFileSync(file, png(1920, 1080))
            await addFolder(folderPath('a'))
            await localLibrary()

            const result = await s.wallpaper('wallpaper.setWallpaper', {
              backgroundId: file,
              screen,
            })
            expect(result).toMatchObject({ success: true })
            const [hostProgram] = await waitFor(
              () => env.liveHostPrograms().filter((live) => live.args.includes(screen)),
              (live) => live.length === 1,
            )
            expect(hostProgram.args).toEqual([
              '--output',
              screen,
              '--image',
              file,
              '--mode',
              'fill',
            ])
            expect(await app.sql('SELECT screen, wallpaper_id FROM screen_state')).toEqual([
              { screen, wallpaper_id: `local:${file}` },
            ])

            await s.wallpaper('wallpaper.stopWalpaper', { screen })
            await waitFor(env.liveHostPrograms, (live) => live.length === 0)
          },
        ),
        params(6),
      )
    },
    timeout(60_000),
  )
})

describe('the local provider, by example', () => {
  it('moves a removed image to the trash, and refuses one it does not list', async () => {
    await reset()
    const kept = path.join(folderPath('a'), 'kept.png')
    const gone = path.join(folderPath('a'), 'a b+(1).png')
    const outside = path.join(OUTSIDE, 'outside.png')
    for (const file of [kept, gone, outside]) fs.writeFileSync(file, png(5, 5))
    await addFolder(folderPath('a'))
    await localLibrary()

    expect(await s.wallpaper('wallpaper.remove', { id: `local:${gone}` })).toEqual({
      success: true,
    })
    expect(fs.existsSync(gone)).toBe(false)
    expect(fs.readdirSync(trashFolder()).some((name) => name.endsWith('a b+(1).png'))).toBe(true)
    expect((await localLibrary()).map(({ id }) => id)).toEqual([kept])

    expect(await s.wallpaper('wallpaper.remove', { id: `local:${outside}` })).toEqual({
      success: false,
      error: 'This image is not in a folder the app reads',
    })
    expect(fs.existsSync(outside)).toBe(true)
  })

  it('never picks an image at random in window mode, and keeps what the window shows', async () => {
    await reset()
    await addFolder(folderPath('a'))
    fs.writeFileSync(path.join(folderPath('a'), 'sea.png'), png(5, 5))
    await localLibrary()
    await s.settings('settings.update', { windowMode: true })
    try {
      // The second pick has only the image left that is not showing yet
      for (const _ of [1, 2]) {
        expect(await s.wallpaper('wallpaper.random', {})).toMatchObject({
          success: true,
          wallpaperKind: 'wallpaper-engine',
        })
        expect(await app.sql('SELECT wallpaper_id FROM screen_state')).toEqual([
          { wallpaper_id: `steam:${STEAM_ID}` },
        ])
      }
    } finally {
      await s.wallpaper('wallpaper.stopWalpaper', {})
      await s.settings('settings.update', { windowMode: false })
    }
  })

  it('says a random pick was an image when the image host program is missing', async () => {
    await reset()
    await addFolder(folderPath('a'))
    fs.writeFileSync(path.join(folderPath('a'), 'sea.png'), png(5, 5))
    await s.settings('settings.update', { imageRenderer: 'swaybg' })
    fs.rmSync(path.join(env.bin.binDir, 'swaybg'))
    // A relaunch, so the app looks PATH up again
    await app.quit()
    s = await boot()
    app = s.app
    try {
      await localLibrary()
      // With the Steam wallpaper showing, only the image is left to pick
      await s.wallpaper('wallpaper.setWallpaper', {
        backgroundId: env.steam.folderOf({ id: STEAM_ID }),
        screen: env.screen('DP-1'),
      })
      expect(
        await s.wallpaper('wallpaper.random', { screen: env.screen('HDMI-A-1') }),
      ).toMatchObject({ success: false, missingHostProgram: true, wallpaperKind: 'image' })
    } finally {
      await s.wallpaper('wallpaper.stopWalpaper', {})
      writeFakeSwaybg(env.bin)
      await s.settings('settings.update', { imageRenderer: null })
    }
  })

  it('refuses a relative path and a path with nothing there', async () => {
    await reset()
    expect(await addFolder('Pictures')).toEqual({
      success: false,
      error: 'Use a full path, such as ~/Pictures: Pictures',
    })
    expect(await addFolder(path.join(PICTURES, 'missing'))).toEqual({
      success: false,
      error: `Nothing is at ${path.join(PICTURES, 'missing')}`,
    })
    expect(await localFolders()).toEqual([])
  })

  it('says which folder it cannot read, and is unavailable when it can read none', async () => {
    const announced: string[] = []
    const unsubscribe = onInvalidate(app.runtime, (key) => announced.push(key))
    // The folders hold no images, so only the status changes, and Settings still hears of it
    const scanAnnounces = async (announces: boolean) => {
      announced.length = 0
      await localLibrary()
      expect(announced.includes('wallpaper.getWallpapers')).toBe(announces)
    }
    try {
      await reset()
      await addFolder(folderPath('a'))
      await addFolder(folderPath('b'))
      // Adding the folders made it ready; a scan with nothing new says nothing
      await localLibrary()
      await scanAnnounces(false)
      fs.rmSync(folderPath('b'), { recursive: true })
      await scanAnnounces(true)
      expect(await localStatus()).toEqual({
        state: 'ready',
        message: `Cannot read ${folderPath('b')}`,
      })
      await scanAnnounces(false)

      fs.rmSync(folderPath('a'), { recursive: true })
      await scanAnnounces(true)
      expect(await localStatus()).toEqual({
        state: 'unavailable',
        message: `Cannot read ${folderPath('a')}, ${folderPath('b')}`,
      })

      fs.mkdirSync(folderPath('a'), { recursive: true })
      fs.mkdirSync(folderPath('b'), { recursive: true })
      await scanAnnounces(true)
      expect(await localStatus()).toEqual({ state: 'ready' })
    } finally {
      unsubscribe()
    }
  })

  it(
    'reads 8 folders deep and no deeper, never follows a link to a folder, and skips a file it cannot read',
    async () => {
      await reset()
      const root = folderPath('a')
      const deepest = path.join(root, ...Array.from({ length: 8 }, (_, index) => `d${index}`))
      const tooDeep = path.join(deepest, 'd8')
      fs.mkdirSync(tooDeep, { recursive: true })
      fs.writeFileSync(path.join(deepest, 'deepest.png'), png(1, 1))
      fs.writeFileSync(path.join(tooDeep, 'too-deep.png'), png(1, 1))
      // A loop, and a link to a folder that is not added
      fs.symlinkSync(root, path.join(root, 'loop'))
      fs.writeFileSync(path.join(OUTSIDE, 'linked.png'), png(1, 1))
      fs.symlinkSync(OUTSIDE, path.join(root, 'linked-folder'))
      await addFolder(root)
      expect((await localLibrary()).map(({ id }) => id)).toEqual([
        path.join(deepest, 'deepest.png'),
      ])

      // A file saved unreadable into a watched folder, or into a new folder in it, is
      // skipped, and the watch goes on: an image saved after the rescan it caused is
      // noticed too. Node 22's recursive watch, Electron's, watched each file and gave
      // EACCES on such a file, past its error handler or by closing the watch
      const listed = async (...files: string[]) => {
        const want = JSON.stringify(files.toSorted())
        await waitFor(
          async () => JSON.stringify((await localLibrary(false)).map(({ id }) => id).toSorted()),
          (ids) => ids === want,
          { timeoutMs: timeout(5000) },
        )
      }
      const deepestImage = path.join(deepest, 'deepest.png')
      fs.mkdirSync(path.join(root, 'new'))
      if (!isRoot) {
        fs.writeFileSync(path.join(root, 'locked.png'), png(1, 1), { mode: 0o000 })
        fs.writeFileSync(path.join(root, 'new', 'locked.png'), png(1, 1), { mode: 0o000 })
      }
      fs.writeFileSync(path.join(root, 'before.png'), png(1, 1))
      await listed(path.join(root, 'before.png'), deepestImage)
      fs.writeFileSync(path.join(root, 'new', 'after.png'), png(1, 1))
      await listed(path.join(root, 'before.png'), path.join(root, 'new', 'after.png'), deepestImage)
    },
    timeout(20_000),
  )

  it(
    'lists a folder of thousands of images, and keeps the folders across a reset and a relaunch',
    async () => {
      await reset()
      const folder = folderPath('a')
      const count = 3000
      for (let index = 0; index < count; index++) {
        fs.writeFileSync(path.join(folder, `${index}.png`), png(index + 1, 1))
      }
      await addFolder(folder)
      const library = await localLibrary()
      expect(library).toHaveLength(count)
      expect(library.every(({ title, resolution }) => resolution.width === Number(title) + 1)).toBe(
        true,
      )

      await s.settings('settings.reset')
      expect(await localFolders()).toEqual([folder])

      await app.quit()
      s = await boot()
      app = s.app
      expect(await localFolders()).toEqual([folder])
      expect(await localLibrary()).toHaveLength(count)
    },
    timeout(60_000),
  )
})
