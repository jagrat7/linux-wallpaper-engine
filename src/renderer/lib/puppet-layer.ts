import type { MakerPuppetFile, MakerSkeleton } from '@wallpaperx/contracts/maker'
import type { PuppetKey, PuppetSource } from '@wallpaperx/contracts/puppet'
import { autoWeights, newPuppet, type PuppetPicture } from '@wallpaperx/puppet/mesh'
import type { MakerChange } from '@/hooks/use-maker-editor'
import { changeLayer } from './maker'
import { nextMakerId } from '@wallpaperx/contracts/maker'
import { setPreset } from './puppet-edit'

const FPS = 30

/** A picture's simple swinging bones as a puppet, to go on with in the puppet editor. */
export function fromSkeleton(
  { bones, seconds }: MakerSkeleton,
  texture: string,
  picture: PuppetPicture,
): PuppetSource {
  const plain = newPuppet(texture, picture)
  const place = (id?: number) => bones.findIndex((bone) => bone.id === id)
  const point = ([x, y]: readonly [number, number]) => [
    x - picture.width / 2,
    picture.height / 2 - y,
    0,
  ]
  const id = (index: number) => index + 2
  const length = Math.round(seconds * FPS)
  const source: PuppetSource = {
    ...plain,
    puppet: autoWeights({
      ...plain.puppet,
      bones: [
        ...plain.puppet.bones,
        ...bones.map((bone, index) => ({
          id: id(index),
          name: bone.name,
          origin: point(bone.joint),
          angles: [0, 0, 0],
          parent: place(bone.parent) + 1,
        })),
      ],
    }),
    animations: [
      {
        id: 1,
        name: 'Motion',
        mode: 'loop',
        fps: FPS,
        length,
        wraploop: true,
        bones: bones.map(({ swing, times, delay }, index) => {
          // A key at each end of a swing and as it passes the middle
          const steps = times * 4
          const keys = Array.from({ length: steps }, (_, step): PuppetKey => {
            const phase = step / 4 + delay
            return {
              frame: Math.round((step / steps) * length),
              value: ((swing * Math.PI) / 180) * Math.sin(phase * Math.PI * 2),
            }
          })
          return { id: id(index), angles: { c0: [], c1: [], c2: keys } }
        }),
      },
    ],
  }
  return bones.reduce(
    (puppet, { physics }, index) =>
      physics === 'none'
        ? puppet
        : setPreset(id(index), physics === 'spring' ? 'bouncyrotation' : 'gravityrotation')(puppet),
    source,
  )
}

/** Gives a picture the puppet just saved for it. What it played goes on, if it still exists. */
export const takePuppet = (
  change: MakerChange,
  layerId: number,
  { model, clips = [], points = [] }: MakerPuppetFile,
) => {
  if (!model) return
  change((document) =>
    changeLayer(document, layerId, (layer) => {
      if (layer.kind !== 'image') return layer
      const { skeleton: _, puppet, ...picture } = layer
      const playing = puppet?.animations.filter(({ clip }) => clips.some(({ id }) => id === clip))
      return {
        ...picture,
        puppet: {
          model,
          source: true,
          // A picture that never was a puppet keeps the material it has
          ...((!puppet || puppet.drawn) && { drawn: true }),
          ...(points.length > 0 && { points }),
          clips,
          animations: playing?.length
            ? playing
            : clips.slice(0, 1).map(({ id }) => ({
                id: nextMakerId(document),
                clip: id,
                rate: 1,
                blend: 1,
                additive: false,
              })),
        },
      }
    }),
  )
}
