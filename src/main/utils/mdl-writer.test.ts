import { compilePuppet, parsePuppet } from '@wallpaperx/puppet/compile'
import { describe, expect, it } from 'vite-plus/test'
import { readMdl } from './mdl'
import { writeMdl } from './mdl-writer'

const keys = (...values: [frame: number, value: number][]) =>
  values.map(([frame, value]) => ({ frame, value }))

describe('writeMdl', () => {
  it('writes everything a puppet can hold where the reader finds its clips', () => {
    const corners = ['-32 -32 0', '32 -32 0', '32 32 0', '-32 32 0']
    const uvs = ['0 1', '1 1', '1 0', '0 0']
    const { model } = compilePuppet(
      parsePuppet(
        JSON.stringify({
          version: 'PUED0002',
          materialbasedirectory: 'materials/',
          puppet: {
            texture: '../materials/picture',
            vertices: [1, 2].flatMap((vertexisland) =>
              corners.map((position, corner) => ({
                id: vertexisland * 10 + corner,
                position,
                uvs: uvs[corner],
                indices: `${vertexisland} 0 0 0`,
                weights: '1 0 0 0',
                vertexisland,
              })),
            ),
            faces: [
              [0, 1, 2],
              [0, 2, 3],
              [4, 5, 6],
              [4, 6, 7],
            ],
            bones: ['0 0 0', '10 0 0', '20 0 0'].map((origin, index) => ({
              id: index + 1,
              name: `Bone ${index + 1}`,
              origin,
              angles: '0 0 0',
              parent: index - 1,
              ...(index === 2 && { constraints: { ik: true, ikd: 2, blendrules: ['1'] } }),
            })),
            referencepose: [{ id: 2, transform: '1 0 0 0 0 1 0 0 0 0 1 0 5 0 0 1' }],
            attachments: [
              { name: 'Hand', parent: 3, transform: '1 0 0 0 0 1 0 0 0 0 1 0 1 2 3 1' },
            ],
            blendshapes: [
              {
                id: 5,
                name: 'Bend',
                vertices: [{ id: 11, offset: '12 0 0', alpha: 1 }],
                settings: { modifierbone: '2' },
              },
            ],
            expressions: [{ id: 9, blendshapematrix: [{ x: 1, blendshapes: { 5: 1 } }] }],
            clippingmasks: [{ id: 4, texture: 'masks/paint' }],
            vertexislands: [{ id: 2, clippingmaskid: 4 }],
          },
          animations: [
            {
              id: 101,
              name: 'Move',
              mode: 'loop',
              fps: 30,
              length: 4,
              bones: [
                {
                  id: 1,
                  origin: { c0: keys([0, 0], [4, 9]) },
                  alpha: keys([0, 1], [4, 0]),
                  priorityoffset: keys([0, 0], [4, 3]),
                },
              ],
              blendrules: [{ id: 3, target: 1, animation: keys([0, 1]) }],
              expressionchannels: [{ id: 9, animation: keys([0, 0], [4, 1]) }],
              events: [{ name: 'end', frame: 4 }],
            },
            { id: 102, name: 'Rest', mode: 'single', fps: 30, length: 1 },
          ],
        }),
      ),
      { mask: () => ({ width: 1, height: 1, data: [255] }) },
    )
    const file = writeMdl(model)
    expect(readMdl(file)).toMatchObject({
      materials: ['materials/picture.json'],
      puppet: true,
      // Up to 1.4.0 the renderer refuses masks, so it has to be asked
      drawable: false,
      clips: [
        { id: 101, name: 'Move', frames: 4 },
        { id: 102, name: 'Rest', frames: 1 },
      ],
    })
    // The file is walked section by section, so one that is a byte off would end elsewhere
    expect(file.toString('latin1').match(/MD[A-Z]{2}\d{4}/g)).toEqual([
      'MDLV0023',
      'MDLS0004',
      'MDAT0001',
      'MDLA0006',
      'MDMP0001',
      'MDLE0002',
    ])
  })
})
