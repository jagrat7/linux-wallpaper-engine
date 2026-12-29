/**
 * Opens every installed Workshop scene in memory the way Create does and compares what a save
 * would write with the wallpaper's own scene.json and project.json, field by field, then again
 * with one layer edited. Reads only: `bun dev/maker/open-roundtrip.ts [folder of wallpapers]`.
 */
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  MAKER_EFFECTS,
  MAKER_PARTICLE_VALUES,
  type MakerDocument,
} from '@wallpaperx/contracts/maker'
import { parseLoose, readOpened } from '../../src/main/utils/maker-import'
import { bindDocument, buildProject } from '../../src/main/utils/maker-project'
import { isJson, type Json, type MakerOriginal } from '../../src/main/utils/maker-source'
import { openPackage } from '../../src/main/utils/pkg'

const root =
  process.argv[2] ?? path.join(os.homedir(), '.local/share/Steam/steamapps/workshop/content/431960')
const PUBLISHED = ['workshopid', 'workshopurl', 'approved', 'monetization', 'visibility']

/** Every place two values differ. */
function differences(a: unknown, b: unknown, at = ''): string[] {
  if (isDeepStrictEqual(a, b)) return []
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    return a.flatMap((item, index) => differences(item, b[index], `${at}[${index}]`))
  }
  if (isJson(a) && isJson(b)) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) =>
      differences(a[key], b[key], `${at}.${key}`),
    )
  }
  return [`${at}: ${JSON.stringify(a)?.slice(0, 90)} -> ${JSON.stringify(b)?.slice(0, 90)}`]
}

const written = (document: MakerDocument, original: MakerOriginal, format: 'linux' | 'native') => {
  const { files } = buildProject(document, undefined, format, original)
  const [scene, project] = ['scene.json', 'project.json'].map((name): Json =>
    JSON.parse(String(files.find((file) => file.path === name)?.data)),
  )
  return { scene, project }
}

const counts = { scenes: 0, layers: 0, kept: 0, effects: 0, customEffects: 0, edits: 0 }
const limits = new Map<string, number>()
const failures: string[] = []

for (const item of await fs.readdir(root)) {
  const dir = path.join(root, item)
  try {
    const project = parseLoose(await fs.readFile(path.join(dir, 'project.json'), 'utf8')) as Json
    if (!/^scene$/i.test(String(project.type))) continue
    const sceneFile = typeof project.file === 'string' ? project.file : 'scene.json'
    const packed = await openPackage(path.join(dir, sceneFile.replace(/\.json$/i, '.pkg'))).catch(
      () => null,
    )
    const read = (name: string) =>
      packed ? packed.read(name) : fs.readFile(path.join(dir, name)).catch(() => null)
    const data = await read(sceneFile)
    if (!data) continue
    // Through JSON once, which writes -0 as 0
    const scene = JSON.parse(JSON.stringify(parseLoose(data.toString('utf8')))) as Json
    const document = await readOpened({ scene, project, read })
    // As the project folder keeps it
    const original: MakerOriginal = structuredClone({
      scene,
      project: { ...project, file: 'scene.json' },
      document,
    })
    const expected = Object.fromEntries(
      Object.entries(original.project).filter(([key]) => !PUBLISHED.includes(key)),
    )
    for (const format of ['linux', 'native'] as const) {
      const result = written(document, original, format)
      for (const line of [
        ...differences(scene, result.scene),
        ...differences(expected, result.project),
      ]) {
        failures.push(`${item} ${format} ${line}`)
      }
    }

    // Every layer hidden or shown, renamed and moved at once changes those fields and no others
    const edited: MakerDocument = {
      ...document,
      layers: document.layers.map((layer) => ({
        ...layer,
        name: `${layer.name} edited`,
        origin: [layer.origin[0] + 7, layer.origin[1]],
        ...('tracks' in layer && layer.tracks && { tracks: undefined, animations: undefined }),
      })),
    }
    const moved = written(edited, original, 'native')
    const objects = scene.objects as Json[]
    for (const line of differences(scene, moved.scene)) {
      const [, index, field] = /^\.objects\[(\d+)\]\.(\w+)/.exec(line) ?? []
      const animated = JSON.stringify(objects[Number(index)] ?? '').includes('"animation"')
      if (!animated && field !== 'name' && field !== 'origin') {
        failures.push(`${item} edit ${line}`)
      }
      counts.edits++
    }
    bindDocument(document, 0, { original })

    // Every value set back to its default leaves what Create does not know where it was
    const reset: MakerDocument = {
      ...document,
      layers: document.layers.map((layer) => ({
        ...layer,
        ...(layer.kind === 'particle' && { overrides: undefined }),
        ...('tracks' in layer && { tracks: undefined, animations: undefined }),
        ...('effects' in layer &&
          layer.effects && {
            effects: layer.effects.map((effect) => ({
              ...effect,
              values: {},
              tracks: undefined,
              animations: undefined,
              scripts: undefined,
              bindings: undefined,
            })),
          }),
      })),
    }
    const known = new Set([
      ...MAKER_PARTICLE_VALUES.map(({ field }) => String(field)),
      'colorn',
      ...MAKER_EFFECTS.flatMap(({ properties }) =>
        properties.flatMap((property) => [
          property.key,
          ...('combo' in property && property.combo ? [property.combo] : []),
        ]),
      ),
    ])
    const unknown = (blocks: unknown[]) =>
      blocks.map((block) =>
        isJson(block) ? Object.entries(block).filter(([key]) => !known.has(key)) : [],
      )
    const blocks = (object: Json) =>
      unknown([
        object.instanceoverride,
        ...((object.effects ?? []) as Json[]).flatMap((effect) =>
          ((effect.passes ?? []) as Json[]).flatMap((pass) => [
            pass.combos,
            pass.constantshadervalues,
          ]),
        ),
      ])
    const after = written(reset, original, 'native').scene.objects as Json[]
    objects.forEach((object, index) => {
      if (!isDeepStrictEqual(blocks(object), blocks(after[index]))) {
        failures.push(`${item} reset .objects[${index}]`)
      }
    })

    counts.scenes++
    counts.layers += document.layers.length
    counts.kept += document.layers.filter(({ kind }) => kind === 'kept').length
    for (const layer of document.layers) {
      const effects = ('effects' in layer && layer.effects) || []
      counts.effects += effects.length
      counts.customEffects += effects.filter(({ file }) => file).length
      for (const limit of [layer, ...effects].flatMap(({ limits: own }) => own ?? [])) {
        const kind = limit.replace(/“[^”]*”/, '“…”')
        limits.set(kind, (limits.get(kind) ?? 0) + 1)
      }
    }
  } catch (error) {
    failures.push(`${item} ${error instanceof Error ? error.stack : 'failed'}`)
  }
}

console.log(counts)
console.log([...limits].toSorted((a, b) => b[1] - a[1]).slice(0, 40))
console.log(`${failures.length} differences`, failures.slice(0, 40).join('\n'))
process.exitCode = failures.length > 0 ? 1 : 0
