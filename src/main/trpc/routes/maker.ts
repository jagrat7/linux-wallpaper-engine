import { z } from 'zod'
import { trpc } from '../trpc'
import { makerService } from '../../services/maker/maker'
import { MAKER_DOCUMENT_VERSION, MAKER_PROJECT_PREFIX } from '../../../shared/constants/maker'

// File and property names end up in paths and JSON keys, so they stay plain
const stem = z.string().regex(/^[a-z0-9_-]+$/)
const propertyName = z.string().regex(/^[a-z_][a-z0-9_]*$/)
const projectId = z.string().regex(new RegExp(`^${MAKER_PROJECT_PREFIX}[a-z0-9-]+$`))

const value = z.union([z.number(), z.boolean(), z.string()])
const bindings = z.record(z.string(), propertyName).optional()
const pair = z.tuple([z.number(), z.number()])

const imageSchema = z.object({ name: z.string(), data: z.string().min(1) })

const effectSchema = z.object({
  id: z.number().int().positive(),
  effect: stem,
  visible: z.boolean(),
  values: z.record(z.string(), value),
  bindings,
})

const layerBase = {
  id: z.number().int().positive(),
  name: z.string(),
  visible: z.boolean(),
  origin: pair,
  bindings,
}

const layerSchema = z.discriminatedUnion('kind', [
  z.object({
    ...layerBase,
    kind: z.literal('image'),
    texture: stem,
    size: pair,
    scale: pair,
    effects: z.array(effectSchema),
  }),
  z.object({
    ...layerBase,
    kind: z.literal('text'),
    text: z.string(),
    font: z.string().regex(/^fonts\/[\w .-]+$/),
    pointSize: z.number().positive(),
    color: z.string(),
  }),
  z.object({ ...layerBase, kind: z.literal('particle'), preset: stem }),
])

const documentSchema = z.object({
  version: z.literal(MAKER_DOCUMENT_VERSION),
  title: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  layers: z.array(layerSchema),
  properties: z.array(
    z.object({
      name: propertyName,
      text: z.string(),
      type: z.enum(['slider', 'bool', 'color']),
      value: z.string(),
      min: z.number().optional(),
      max: z.number().optional(),
      step: z.number().optional(),
    }),
  ),
})

export const makerRouter = trpc.router({
  // Output folder, render support and every project the maker wrote
  snapshot: trpc.procedure.query(() => makerService.snapshot()),

  // Create a project from a picture, save an edited one, or delete one
  mutate: trpc.procedure
    .input(
      z.discriminatedUnion('kind', [
        z.object({
          kind: z.literal('create'),
          title: z.string().trim().min(1),
          image: imageSchema,
        }),
        z.object({ kind: z.literal('addImage'), id: projectId, image: imageSchema }),
        z.object({ kind: z.literal('save'), id: projectId, document: documentSchema }),
        z.object({ kind: z.literal('delete'), id: projectId }),
      ]),
    )
    .mutation(({ input }) => makerService.mutate(input)),

  // One frame of a project as the renderer plays it, as a PNG data URL. A read: the page
  // refetches it after each save
  render: trpc.procedure
    .input(z.object({ id: projectId }))
    .query(({ input }) => makerService.render(input.id)),
})
