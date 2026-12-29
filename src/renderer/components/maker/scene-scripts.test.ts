import { expect, it } from 'vite-plus/test'
import type { MakerDocument } from '@wallpaperx/contracts/maker'
import { removeUserProperty } from '@/lib/maker'
import { buildProject } from '../../../main/utils/maker-project'
import { NO_DRAFTS, scriptTargets, withScripts } from './scene-scripts'

it('keeps drafts separate across properties and duplicate effects, and detaches empty scripts', () => {
  const document: MakerDocument = {
    version: 1,
    title: 'Dawn',
    width: 640,
    height: 360,
    properties: [],
    layers: [
      {
        kind: 'image',
        id: 17,
        name: 'Lake',
        visible: true,
        origin: [320, 180],
        size: [640, 360],
        scale: [1, 1],
        scripts: { alpha: 'old' },
        effects: [19, 25].map((id) => ({ id, effect: 'waterripple', values: {}, visible: true })),
      },
      {
        kind: 'text',
        id: 30,
        name: 'Caption',
        visible: true,
        origin: [300, 200],
        color: '1 1 1',
        font: 'fonts/a.ttf',
        pointSize: 24,
        text: 'Dawn',
      },
    ],
  }
  const targets = scriptTargets(document.layers)
  const ripple = targets.find((target) => target.modules.includes('effect_25_0_ripplestrength_17'))
  expect(ripple?.id).toBe('ripplestrength_25')
  const draft = withScripts(document, targets, {
    ...NO_DRAFTS,
    sources: { alpha_17: ' ', text_30: 'caption', ripplestrength_25: 'wave' },
  })
  expect(document.layers[0].scripts).toEqual({ alpha: 'old' })
  expect(draft.layers[0].scripts).toBeUndefined()
  expect(
    scriptTargets(draft.layers)
      .filter((target) => target.source)
      .map((target) => [target.id, target.source]),
  ).toEqual([
    ['ripplestrength_25', 'wave'],
    ['text_30', 'caption'],
  ])
})

it('saves script settings with their script, and scene scripts beside the scene options', () => {
  const document: MakerDocument = {
    version: 1,
    title: 'Dawn',
    width: 640,
    height: 360,
    properties: [],
    layers: [{ kind: 'group', id: 5, name: 'Group', visible: true, origin: [0, 0] }],
  }
  const targets = scriptTargets(document.layers, document.scene)
  // Bloom is off, so its own options do nothing yet
  expect(targets.map(({ id }) => id)).toEqual(
    expect.arrayContaining(['angles_5', 'visible_5', 'bloom_0', 'zoom_0']),
  )
  expect(targets.some(({ id }) => id === 'bloomstrength_0')).toBe(false)
  expect(
    withScripts(document, targets, { ...NO_DRAFTS, sources: { angles_5: 'spin' } }),
  ).not.toHaveProperty('scene')

  const picks = { angles_5: { speed: 2 }, zoom_0: { speed: 3 } }
  const sources = { angles_5: 'spin', bloom_0: 'blink' }
  const saved = withScripts(document, targets, { ...NO_DRAFTS, sources, picks })
  expect(saved.layers[0]).toMatchObject({
    scripts: { angles: 'spin' },
    scriptProperties: { angles: { speed: 2 } },
  })
  // Settings without a script are dropped
  expect(saved.scene).toEqual({ values: {}, scripts: { bloom: 'blink' } })
  const again = scriptTargets(saved.layers, saved.scene)
  expect(again.some(({ id }) => id === 'bloomstrength_0')).toBe(true)
  const removed = withScripts(saved, again, { ...NO_DRAFTS, sources: { angles_5: '' } })
  expect(removed.layers[0].scriptProperties).toBeUndefined()
})

it('lets a user setting drive a value a script declares, and takes the setting back', () => {
  const document: MakerDocument = {
    version: 1,
    title: 'Dawn',
    width: 640,
    height: 360,
    properties: [],
    layers: [{ kind: 'group', id: 5, name: 'Group', visible: true, origin: [0, 0] }],
  }
  const speed = { name: 'speed', label: 'Speed', kind: 'slider', value: 1 } as const
  const control = { ...speed, min: 0, max: 10, step: 0.1 }
  const targets = scriptTargets(document.layers)
  const saved = withScripts(document, targets, {
    sources: { angles_5: 'spin' },
    picks: {},
    exposed: { angles_5: { speed: control } },
  })
  const setting = { name: 'angles_speed', type: 'slider', value: '1', min: 0, max: 10 }
  expect(saved.properties).toMatchObject([setting])
  const scene = (document: MakerDocument) => {
    const file = buildProject(document).files.find(({ path }) => path === 'scene.json')
    return JSON.parse(String(file?.data)).objects[0].angles
  }
  expect(scene(saved)).toMatchObject({
    script: 'spin',
    scriptproperties: { speed: { user: 'angles_speed', value: 1 } },
  })

  const again = scriptTargets(saved.layers)
  const changed = withScripts(saved, again, { ...NO_DRAFTS, picks: { angles_5: { speed: 4 } } })
  expect(changed.properties[0].value).toBe('4')
  // Emptying the script and writing it again drops the picks, but not the setting's value
  const retyped = { ...NO_DRAFTS, sources: { angles_5: 'spin 2' }, picks: { angles_5: {} } }
  expect(scene(withScripts(saved, again, retyped))).toMatchObject({
    scriptproperties: { speed: { user: 'angles_speed', value: 1 } },
  })
  const back = { ...NO_DRAFTS, exposed: { angles_5: { speed: null } } }
  expect(withScripts(changed, again, back).properties).toEqual([])
  // Taking the setting away in the list of settings leaves the script with its own value
  expect(scene(removeUserProperty(changed, 'angles_speed'))).toMatchObject({
    scriptproperties: { speed: 4 },
  })
})
