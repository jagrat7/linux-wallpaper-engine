import { compilePuppet } from '@wallpaperx/puppet/compile'
import { poseModel, type PuppetPose } from '@wallpaperx/puppet/pose'
import type { StepProps } from './puppet-editor'

/** The puppet as its picture has it, before the pose that puts a character sheet together. */
export function restPose({ source, model }: StepProps['editing']): PuppetPose {
  const plain = poseModel(model)
  if (!source.puppet.referencepose?.length) return plain
  const { positions } = compilePuppet({
    ...source,
    animations: [],
    puppet: { ...source.puppet, referencepose: [] },
  }).model.meshes[0]
  return { ...plain, positions: Float32Array.from(positions) }
}
