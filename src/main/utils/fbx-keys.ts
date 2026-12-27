import { inflateSync } from 'node:zlib'

// three.js reads a bone's turns only when its X, Y and Z have as many keys as each other, and
// Blender leaves out the keys of an axis that stays still, so its animations came in frozen
// (`interpolateRotations` in FBXLoader.js, 0.183). This gives the axes the same keys.

const MAGIC = 'Kaydara FBX Binary  '
const HEADER = 27
const CURVES = ['KeyTime', 'KeyValueFloat'] as const

interface Node {
  name: string
  count: number
  properties: Buffer
  children: Node[]
}

/** An FBX file, with the axes of each animated value sampled at the same times. */
export function alignFbxKeys(file: Buffer): Buffer {
  // The text form is left to three.js, as is anything that is not one
  if (!file.toString('latin1', 0, MAGIC.length).startsWith(MAGIC)) return file
  const wide = file.readUInt32LE(23) >= 7500
  const word = wide ? 8 : 4
  const empty = word * 3 + 1
  const number = (at: number) => (wide ? Number(file.readBigUInt64LE(at)) : file.readUInt32LE(at))

  let offset = HEADER
  const read = (limit: number): Node | null => {
    const [end, count, bytes] = [0, 1, 2].map((slot) => number(offset + slot * word))
    const nameBytes = file.readUInt8(offset + word * 3)
    offset += empty
    if (end === 0) return null
    if (end < offset || end > limit) throw new RangeError('The model file is cut short')
    const name = file.toString('latin1', offset, offset + nameBytes)
    offset += nameBytes
    const properties = file.subarray(offset, offset + bytes)
    offset += bytes
    const children: Node[] = []
    while (offset < end) {
      const child = read(end)
      if (!child) break
      children.push(child)
    }
    offset = end
    return { name, count, properties, children }
  }
  const nodes: Node[] = []
  for (let node = read(file.length); node; node = read(file.length)) nodes.push(node)
  if (!align(nodes)) return file

  const write = ({ name, count, properties, children }: Node, start: number): Buffer => {
    const head = Buffer.alloc(empty)
    const parts = [head, Buffer.from(name, 'latin1'), properties]
    let end = start + empty + name.length + properties.length
    for (const child of children) {
      const data = write(child, end)
      parts.push(data)
      end += data.length
    }
    if (children.length > 0) {
      parts.push(Buffer.alloc(empty))
      end += empty
    }
    const values = [end, count, properties.length]
    values.forEach((value, slot) => {
      if (wide) head.writeBigUInt64LE(BigInt(value), slot * word)
      else head.writeUInt32LE(value, slot * word)
    })
    head.writeUInt8(name.length, word * 3)
    return Buffer.concat(parts)
  }
  const parts = [file.subarray(0, HEADER)]
  let length = HEADER
  for (const node of nodes) {
    const data = write(node, length)
    parts.push(data)
    length += data.length
  }
  // The empty record that ends the nodes, and the footer
  return Buffer.concat([...parts, file.subarray(offset - empty)])
}

/** Samples curves that belong together at all of their times. Whether any changed. */
function align(nodes: Node[]): boolean {
  const inside = (name: string) => nodes.find((node) => node.name === name)?.children ?? []
  const curves = new Map(
    inside('Objects')
      .filter(({ name }) => name === 'AnimationCurve')
      .map((node) => [node.properties.readBigInt64LE(1), node]),
  )
  const together = new Map<bigint, Node[]>()
  for (const { properties } of inside('Connections')) {
    // "OP", the curve, what it moves, and which axis of it
    const at = 5 + properties.readUInt32LE(1)
    const curve = properties.length > at + 18 ? curves.get(properties.readBigInt64LE(at + 1)) : null
    if (!curve) continue
    const moved = properties.readBigInt64LE(at + 10)
    together.set(moved, [...(together.get(moved) ?? []), curve])
  }

  let changed = false
  for (const group of together.values()) {
    const keys = group.map((curve) =>
      CURVES.map((name) => curve.children.find((child) => child.name === name)),
    )
    if (keys.some(([times, values]) => !times || !values)) continue
    const times = keys.map(([node]) => longs(node!))
    if (new Set(times.map((own) => own.join())).size < 2) continue
    const all = [...new Set(times.flat())].toSorted((a, b) => (a < b ? -1 : 1))
    keys.forEach(([timeNode, valueNode], index) => {
      const values = floats(valueNode!)
      const sampled = all.map((time) => valueAt(times[index], values, time))
      timeNode!.properties = array('l', all.length, Buffer.from(BigInt64Array.from(all).buffer))
      valueNode!.properties = array('f', all.length, Buffer.from(Float32Array.from(sampled).buffer))
    })
    changed = true
  }
  return changed
}

function valueAt(times: bigint[], values: Float32Array, time: bigint): number {
  const next = times.findIndex((own) => own >= time)
  if (next < 0) return values[values.length - 1]
  if (next === 0 || times[next] === time) return values[next]
  const share = Number(time - times[next - 1]) / Number(times[next] - times[next - 1])
  return values[next - 1] + share * (values[next] - values[next - 1])
}

// An array property: its type, how many, whether it is deflated, and its bytes
const array = (type: string, count: number, data: Buffer) => {
  const head = Buffer.alloc(13)
  head.write(type, 0, 'latin1')
  head.writeUInt32LE(count, 1)
  head.writeUInt32LE(data.length, 9)
  return Buffer.concat([head, data])
}
const bytesOf = ({ properties }: Node): ArrayBuffer => {
  const data = properties.subarray(13)
  // A copy, as numbers must start at a multiple of their size
  return Uint8Array.from(properties.readUInt32LE(5) ? inflateSync(data) : data).buffer
}
const longs = (node: Node) => [...new BigInt64Array(bytesOf(node))]
const floats = (node: Node) => new Float32Array(bytesOf(node))
