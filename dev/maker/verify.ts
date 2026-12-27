import assert from 'node:assert/strict'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { app, nativeImage } from 'electron'
import { nextMakerId, type MakerResult } from '@wallpaperx/contracts/maker'
import { makeAppRuntime, serviceOf } from '../../src/main/runtime'
import { MakerService } from '../../src/main/services/maker/maker'
import { SettingsService } from '../../src/main/services/settings'
import { decodePng, differingShare, distinctColors, testPicture } from './png'

const projectOf = (result: MakerResult) => {
  assert(result.success, result.success ? '' : result.error)
  assert(result.project)
  return result.project
}

async function verify() {
  const output = process.env.LWE_MAKER_VERIFY_DIR
  assert(output, 'Run through node dev/maker/verify.mjs')
  await app.whenReady()
  const runtime = makeAppRuntime()
  const maker = serviceOf(runtime, MakerService)
  const mutate = (action: Parameters<typeof maker.mutate>[0]) =>
    runtime.runPromise(maker.mutate(action))
  const render = (id: string) => runtime.runPromise(maker.render(id))
  const readSnapshot = () => runtime.runPromise(maker.snapshot)
  serviceOf(runtime, SettingsService).setSetting('assetsDir', path.join(output, 'install/assets'))

  const width = 640
  const height = 360
  const rgba = testPicture(width, height)
  const bitmap = Buffer.from(rgba)
  for (let offset = 0; offset < bitmap.length; offset += 4) {
    const red = bitmap[offset]
    bitmap[offset] = bitmap[offset + 2]
    bitmap[offset + 2] = red
  }
  const source = nativeImage.createFromBitmap(bitmap, { width, height }).toPNG()
  const image = { name: 'background.png', data: source.toString('base64') }

  const created = await Promise.all([
    mutate({ kind: 'create', title: 'Backend verification', image }),
    mutate({ kind: 'create', title: 'Backend verification', image }),
  ])
  const [project, other] = created.map(projectOf)
  assert.notEqual(project.id, other.id)
  assert.deepEqual([project.document.width, project.document.height], [width, height])
  const texture = await fs.readFile(path.join(project.path, 'materials/background.tex'))
  assert.deepEqual(texture.subarray(-rgba.length), Buffer.from(rgba))

  const baseline = await render(project.id)
  assert(baseline.success, baseline.success ? '' : baseline.error)
  const plainPng = Buffer.from(baseline.image.split(',')[1], 'base64')
  await fs.writeFile(path.join(output, 'plain.png'), plainPng)
  const plain = decodePng(plainPng)
  assert(distinctColors(plain) > 1000)

  const document = project.document
  const [layer] = document.layers
  assert.equal(layer.kind, 'image')
  if (layer.kind !== 'image') throw new Error('Expected image')
  layer.effects.push({
    id: nextMakerId(document),
    effect: 'waterripple',
    visible: true,
    values: { ripplestrength: 0.4 },
  })
  layer.effects.push({
    id: nextMakerId(document),
    effect: 'blur',
    visible: true,
    values: { scale: '2 2' },
  })
  projectOf(await mutate({ kind: 'save', id: project.id, document }))
  const effectRender = await render(project.id)
  assert(effectRender.success, effectRender.success ? '' : effectRender.error)
  const effectsPng = Buffer.from(effectRender.image.split(',')[1], 'base64')
  await fs.writeFile(path.join(output, 'effects.png'), effectsPng)
  const effectPixels = decodePng(effectsPng)
  assert(distinctColors(effectPixels) > 1000)
  const changedShare = differingShare(plain, effectPixels)
  assert(changedShare > 0.1)

  // A mask painted white on its left half keeps Tint off the right half
  const half = Buffer.alloc(bitmap.length)
  for (let offset = 0; offset < half.length; offset++) {
    half[offset] = offset % 4 === 3 || (offset >> 2) % width < width / 2 ? 255 : 0
  }
  const painted = await mutate({
    kind: 'addImage',
    id: other.id,
    target: 'mask',
    image: {
      name: 'tint_mask.png',
      data: nativeImage.createFromBitmap(half, { width, height }).toPNG().toString('base64'),
    },
  })
  assert(painted.success && painted.texture)
  assert.match(painted.texture, /^masks\/tint_mask_[0-9a-f]{40}$/)
  // A flow map and colours keep the channels their effects read
  for (const [target, format, channels] of [
    ['flow', 8, 2],
    ['color', 0, 4],
  ] as const) {
    const pixel = Buffer.from([10, 20, 30, 255])
    const png = nativeImage.createFromBitmap(pixel, { width: 1, height: 1 }).toPNG()
    const data = png.toString('base64')
    const name = `${target}_mask.png`
    const saved = await mutate({
      kind: 'addImage',
      id: other.id,
      target,
      image: { name, data },
    })
    assert(saved.success && saved.texture)
    const tex = await fs.readFile(path.join(other.path, 'materials', `${saved.texture}.tex`))
    assert.equal(tex.readUInt32LE(18), format)
    // Bitmaps are BGRA
    assert.deepEqual([...tex.subarray(-channels)], [30, 20, 10, 255].slice(0, channels))
  }

  const [tinted] = other.document.layers
  assert(tinted.kind === 'image')
  tinted.effects.push({
    id: nextMakerId(other.document),
    effect: 'tint',
    visible: true,
    values: { texture_1: painted.texture },
  })
  projectOf(await mutate({ kind: 'save', id: other.id, document: other.document }))
  const maskRender = await render(other.id)
  assert(maskRender.success, maskRender.success ? '' : maskRender.error)
  const maskPng = Buffer.from(maskRender.image.split(',')[1], 'base64')
  await fs.writeFile(path.join(output, 'mask.png'), maskPng)
  const maskPixels = decodePng(maskPng)
  const changedOn = (side: 0 | 1) => {
    let changed = 0
    for (let y = 0; y < height; y++) {
      for (let x = side * (width / 2 + 2); x < width / 2 - 2 + (side * width) / 2; x++) {
        const offset = (y * width + x) * 4
        const difference = [0, 1, 2].map((channel) =>
          Math.abs(plain.rgba[offset + channel] - maskPixels.rgba[offset + channel]),
        )
        if (Math.max(...difference) > 8) changed++
      }
    }
    return changed / ((width / 2 - 4) * height)
  }
  assert(changedOn(0) > 0.5)
  assert(changedOn(1) < 0.01)

  const added = await Promise.all([
    mutate({ kind: 'addImage', id: project.id, image }),
    mutate({ kind: 'addImage', id: project.id, image }),
  ])
  const latest = projectOf(added[1])
  assert.equal(latest.document.layers.length, 3)
  assert.equal(new Set(latest.document.layers.map((entry) => entry.id)).size, 3)
  assert.equal(
    new Set(
      latest.document.layers.flatMap((entry) => (entry.kind === 'image' ? [entry.texture] : [])),
    ).size,
    3,
  )

  const beforeInvalid = await fs.readFile(path.join(project.path, 'maker.json'), 'utf8')
  const invalid = await mutate({
    kind: 'save',
    id: project.id,
    document: { ...latest.document, width: -1 },
  })
  assert.equal(invalid.success, false)
  assert.equal(await fs.readFile(path.join(project.path, 'maker.json'), 'utf8'), beforeInvalid)
  assert.equal((await render('../outside')).success, false)

  const broken = path.join(path.dirname(project.path), 'wpx-broken')
  await fs.mkdir(broken)
  await fs.writeFile(path.join(broken, 'maker.json'), '{"version":1}')
  const snapshot = await readSnapshot()
  assert.equal(snapshot.projects.length, 2)
  assert.deepEqual(
    snapshot.projects.find((entry) => entry.id === project.id)?.document,
    latest.document,
  )
  await fs.rm(broken, { recursive: true })

  await fs.cp(project.path, path.join(output, 'project'), { recursive: true })
  await fs.writeFile(path.join(output, 'snapshot.json'), JSON.stringify(snapshot, null, 2))

  const evidence = {
    projects: created.map(projectOf).map((entry) => entry.id),
    changedShare,
    checks: [
      'concurrent create',
      'RGBA texture bytes',
      'real baseline render',
      'two effect render',
      'painted mask render',
      'painted flow map and colour bytes',
      'concurrent image imports',
      'invalid save leaves files intact',
      'invalid render path',
      'malformed document skipped',
      'saved document reload',
      'delete',
    ],
  }
  for (const entry of [project, other]) {
    assert.equal((await mutate({ kind: 'delete', id: entry.id })).success, true)
  }
  assert.equal((await readSnapshot()).projects.length, 0)
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(evidence, null, 2))
  console.log(JSON.stringify(evidence, null, 2))
}

verify().then(
  () => app.exit(0),
  (error: unknown) => {
    console.error(error)
    app.exit(1)
  },
)
