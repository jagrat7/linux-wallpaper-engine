import { expect, it } from 'vite-plus/test'
import type { MakerDocument } from '@wallpaperx/contracts/maker'
import { scriptTargets, withScripts } from './scene-scripts'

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
    alpha_17: ' ',
    text_30: 'caption',
    ripplestrength_25: 'wave',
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
