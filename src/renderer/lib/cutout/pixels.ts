import { trim, type Bitmap, type PlacedBitmap, type SheetPart } from '@wallpaperx/puppet/sheet'

// Cutting a picture into parts. Pure pixel work, so it runs the same in a test as in the app.

/** How much of each pixel is picked, 0 to 255, for a picture that may be larger than it. */
export interface Selection {
  width: number
  height: number
  pixels: Uint8Array
}

export interface CutPart {
  id: number
  name: string
  picked: Uint8Array
  /** For a character: the part it hangs on, and what it turns around, in the picture's pixels. */
  parent?: number
  joint: readonly [number, number]
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

/** A map read smoothly at a size of its own. */
export function resize(
  from: ArrayLike<number>,
  [fromWidth, fromHeight]: readonly [number, number],
  [width, height]: readonly [number, number],
): Float32Array {
  const to = new Float32Array(width * height)
  for (let y = 0; y < height; y++) {
    const v = clamp(((y + 0.5) * fromHeight) / height - 0.5, 0, fromHeight - 1)
    const [top, down] = [Math.floor(v), v % 1]
    const bottom = Math.min(top + 1, fromHeight - 1)
    for (let x = 0; x < width; x++) {
      const u = clamp(((x + 0.5) * fromWidth) / width - 0.5, 0, fromWidth - 1)
      const [left, along] = [Math.floor(u), u % 1]
      const right = Math.min(left + 1, fromWidth - 1)
      const above =
        from[top * fromWidth + left] * (1 - along) + from[top * fromWidth + right] * along
      const below =
        from[bottom * fromWidth + left] * (1 - along) + from[bottom * fromWidth + right] * along
      to[y * width + x] = above * (1 - down) + below * down
    }
  }
  return to
}

/** The mean around every pixel, whatever the radius costs. */
function boxMean(values: Float32Array, width: number, height: number, radius: number) {
  const pass = (
    source: Float32Array,
    length: number,
    lines: number,
    step: number,
    line: number,
  ) => {
    const out = new Float32Array(source.length)
    for (let row = 0; row < lines; row++) {
      let [sum, count] = [0, 0]
      for (let at = 0; at < Math.min(radius, length); at++, count++)
        sum += source[row * line + at * step]
      for (let at = 0; at < length; at++) {
        if (at + radius < length)
          [sum, count] = [sum + source[row * line + (at + radius) * step], count + 1]
        if (at - radius - 1 >= 0) {
          ;[sum, count] = [sum - source[row * line + (at - radius - 1) * step], count - 1]
        }
        out[row * line + at * step] = sum / count
      }
    }
    return out
  }
  return pass(pass(values, width, height, 1, width), height, width, width, 1)
}

/**
 * Pulls the edge of a rough selection to the edges of the picture under it (a guided filter), as
 * the model answers far more coarsely than the picture is drawn. `light` is the picture in greys
 * from 0 to 1, as large as `rough`.
 */
export function followEdges(
  rough: Float32Array,
  light: Float32Array,
  width: number,
  height: number,
  radius: number,
): Uint8Array {
  const mean = (values: Float32Array) => boxMean(values, width, height, radius)
  const [meanLight, meanRough] = [mean(light), mean(rough)]
  const both = mean(light.map((value, at) => value * rough[at]))
  const square = mean(light.map((value) => value * value))
  const slope = both.map(
    (value, at) =>
      (value - meanLight[at] * meanRough[at]) / (square[at] - meanLight[at] ** 2 + 1e-4),
  )
  const base = meanRough.map((value, at) => value - slope[at] * meanLight[at])
  const [slopes, bases] = [mean(slope), mean(base)]
  // Steeper than it comes out, so the inside is all there and the outside all gone
  return Uint8Array.from(light, (value, at) =>
    clamp(((slopes[at] * value + bases[at] - 0.5) * 2 + 0.5) * 255, 0, 255),
  )
}

/** Closes holes in a selection too small to be meant, and drops specks as small beside it. */
export function withoutSpecks(pixels: Uint8Array, width: number, height: number): Uint8Array {
  const least = (width * height) / 1500
  const clean = pixels.slice()
  const seen = new Uint8Array(pixels.length)
  const waiting: number[] = []
  for (let start = 0; start < pixels.length; start++) {
    if (seen[start]) continue
    const picked = pixels[start] >= 128
    const patch: number[] = []
    let size = 0
    const visit = (at: number) => {
      if (seen[at] || pixels[at] >= 128 !== picked) return
      seen[at] = 1
      waiting.push(at)
    }
    visit(start)
    for (let at = waiting.pop(); at !== undefined; at = waiting.pop()) {
      if (size++ < least) patch.push(at)
      const x = at % width
      if (x > 0) visit(at - 1)
      if (x < width - 1) visit(at + 1)
      if (at >= width) visit(at - width)
      if (at < pixels.length - width) visit(at + width)
    }
    if (size < least) for (const at of patch) clean[at] = picked ? 0 : 255
  }
  return clean
}

/** A selection at the size of the picture. */
export const selectionAt = (
  { width, height, pixels }: Selection,
  picture: { width: number; height: number },
): Uint8Array =>
  width === picture.width && height === picture.height
    ? pixels
    : Uint8Array.from(resize(pixels, [width, height], [picture.width, picture.height]))

/** Grows a selection by `radius` pixels. */
export function grow(
  pixels: Uint8Array,
  width: number,
  height: number,
  radius: number,
): Uint8Array {
  const pass = (source: Uint8Array, length: number, lines: number, step: number, line: number) => {
    const out = new Uint8Array(source.length)
    for (let row = 0; row < lines; row++) {
      for (let at = 0; at < length; at++) {
        let most = 0
        const end = Math.min(length - 1, at + radius)
        for (let near = Math.max(0, at - radius); near <= end && most < 255; near++) {
          most = Math.max(most, source[row * line + near * step])
        }
        out[row * line + at * step] = most
      }
    }
    return out
  }
  return pass(pass(pixels, width, height, 1, width), height, width, width, 1)
}

/**
 * Fills the pixels `hole` picks from the ones around it, smoothly: every hole is as its
 * surroundings are at half the size, and theirs at half of that. Opacity is filled in too.
 */
export function fillSmoothly({ width, height, rgba }: Bitmap, hole: Uint8Array): Uint8Array {
  // Colours count by how much of them is known, and see-through ones not at all
  interface Level {
    width: number
    height: number
    /** Red, green, blue and opacity, times how much is known, and that. */
    sums: Float32Array
  }
  const first: Level = { width, height, sums: new Float32Array(width * height * 5) }
  for (let pixel = 0; pixel < hole.length; pixel++) {
    const known = 1 - hole[pixel] / 255
    if (known === 0) continue
    const alpha = rgba[pixel * 4 + 3] / 255
    for (let part = 0; part < 3; part++) {
      first.sums[pixel * 5 + part] = rgba[pixel * 4 + part] * alpha * known
    }
    first.sums[pixel * 5 + 3] = alpha * known
    first.sums[pixel * 5 + 4] = known
  }
  const levels = [first]
  for (let level = first; level.width > 1 || level.height > 1;) {
    const [w, h] = [Math.ceil(level.width / 2), Math.ceil(level.height / 2)]
    const next: Level = { width: w, height: h, sums: new Float32Array(w * h * 5) }
    for (let y = 0; y < level.height; y++) {
      for (let x = 0; x < level.width; x++) {
        const from = (y * level.width + x) * 5
        const to = ((y >> 1) * w + (x >> 1)) * 5
        for (let part = 0; part < 5; part++) next.sums[to + part] += level.sums[from + part]
      }
    }
    // What is known at all is as good as known, or thin rims would fade with every level
    for (let at = 0; at < next.sums.length; at += 5) {
      const known = next.sums[at + 4]
      if (known > 1) for (let part = 0; part < 5; part++) next.sums[at + part] /= known
    }
    levels.push(next)
    level = next
  }
  for (let index = levels.length - 2; index >= 0; index--) {
    const [fine, coarse] = [levels[index], levels[index + 1]]
    for (let y = 0; y < fine.height; y++) {
      const v = clamp((y + 0.5) / 2 - 0.5, 0, coarse.height - 1)
      const [top, down] = [Math.floor(v), v % 1]
      const bottom = Math.min(top + 1, coarse.height - 1)
      for (let x = 0; x < fine.width; x++) {
        const at = (y * fine.width + x) * 5
        const missing = 1 - fine.sums[at + 4]
        if (missing <= 0) continue
        const u = clamp((x + 0.5) / 2 - 0.5, 0, coarse.width - 1)
        const [left, along] = [Math.floor(u), u % 1]
        const right = Math.min(left + 1, coarse.width - 1)
        for (let part = 0; part < 5; part++) {
          const read = (row: number, column: number) =>
            coarse.sums[(row * coarse.width + column) * 5 + part]
          const above = read(top, left) * (1 - along) + read(top, right) * along
          const below = read(bottom, left) * (1 - along) + read(bottom, right) * along
          fine.sums[at + part] += (above * (1 - down) + below * down) * missing
        }
      }
    }
  }
  const filled = Uint8Array.from(rgba)
  for (let pixel = 0; pixel < hole.length; pixel++) {
    if (hole[pixel] === 0) continue
    const at = pixel * 5
    const [alpha, known] = [first.sums[at + 3], first.sums[at + 4]]
    if (known <= 0) continue
    for (let part = 0; part < 3; part++) {
      filled[pixel * 4 + part] = alpha > 0 ? clamp(first.sums[at + part] / alpha, 0, 255) : 0
    }
    filled[pixel * 4 + 3] = clamp((alpha / known) * 255, 0, 255)
  }
  return filled
}

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/**
 * The squares of a picture to fill one at a time, each with enough around its hole to tell what
 * goes in it. Holes close to one another share one.
 */
export function holeBoxes(hole: Uint8Array, width: number, height: number): Box[] {
  // Coarse cells joined up are fast and close enough
  const cell = Math.max(1, Math.round(Math.max(width, height) / 64))
  const [columns, rows] = [Math.ceil(width / cell), Math.ceil(height / cell)]
  const cells = new Uint8Array(columns * rows)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (hole[y * width + x] > 0) cells[Math.floor(y / cell) * columns + Math.floor(x / cell)] = 1
    }
  }
  const boxes: Box[] = []
  for (let start = 0; start < cells.length; start++) {
    if (!cells[start]) continue
    let [left, top, right, bottom] = [columns, rows, 0, 0]
    const waiting = [start]
    cells[start] = 0
    for (let at = waiting.pop(); at !== undefined; at = waiting.pop()) {
      const [x, y] = [at % columns, Math.floor(at / columns)]
      ;[left, right] = [Math.min(left, x), Math.max(right, x)]
      ;[top, bottom] = [Math.min(top, y), Math.max(bottom, y)]
      for (let near = Math.max(0, y - 1); near <= Math.min(rows - 1, y + 1); near++) {
        for (let next = Math.max(0, x - 1); next <= Math.min(columns - 1, x + 1); next++) {
          if (!cells[near * columns + next]) continue
          cells[near * columns + next] = 0
          waiting.push(near * columns + next)
        }
      }
    }
    const [w, h] = [(right - left + 1) * cell, (bottom - top + 1) * cell]
    const side = Math.max(w, h) * 1.8
    const [boxWidth, boxHeight] = [
      Math.min(width, Math.ceil(side)),
      Math.min(height, Math.ceil(side)),
    ]
    boxes.push({
      x: Math.round(clamp(left * cell + w / 2 - boxWidth / 2, 0, width - boxWidth)),
      y: Math.round(clamp(top * cell + h / 2 - boxHeight / 2, 0, height - boxHeight)),
      width: boxWidth,
      height: boxHeight,
    })
  }
  // One that lies in another is filled with it
  return boxes.filter(
    (box, index) =>
      !boxes.some(
        (other, place) =>
          place !== index &&
          other.x <= box.x &&
          other.y <= box.y &&
          other.x + other.width >= box.x + box.width &&
          other.y + other.height >= box.y + box.height &&
          (other.width > box.width || other.height > box.height || place < index),
      ),
  )
}

/** What each part has for itself: where parts are picked over one another, the first has it. */
export function shares(parts: readonly CutPart[], pixels: number): Uint8Array[] {
  const free = new Uint8Array(pixels).fill(255)
  return parts.map(({ picked }) =>
    picked.map((value, at) => {
      const own = Math.min(value, free[at])
      free[at] -= own
      return own
    }),
  )
}

const cut = (picture: Bitmap, share: Uint8Array): PlacedBitmap => {
  const rgba = Uint8Array.from(picture.rgba)
  for (let at = 0; at < share.length; at++) {
    rgba[at * 4 + 3] = Math.round((rgba[at * 4 + 3] * share[at]) / 255)
  }
  return { x: 0, y: 0, width: picture.width, height: picture.height, rgba }
}

/** The parts of a picture on their own, front to back as given. Ones with nothing in them go. */
export function cutLayers(picture: Bitmap, parts: readonly CutPart[]) {
  const own = shares(parts, picture.width * picture.height)
  return parts.flatMap((part, index) => {
    const bitmap = trim(cut(picture, own[index]))
    return bitmap ? [{ part, bitmap }] : []
  })
}

/** Drops lines too thin to be drawn on purpose, such as the rim left around a part in front. */
function withoutSlivers(share: Uint8Array, width: number, height: number): Uint8Array {
  const radius = Math.max(1, Math.round(Math.max(width, height) / 400))
  const outside = grow(
    share.map((value) => (value < 128 ? 255 : 0)),
    width,
    height,
    radius,
  )
  // Grown back by a little more, to keep the soft edge of what is left
  const solid = grow(
    outside.map((value) => 255 - value),
    width,
    height,
    radius + 1,
  )
  return share.map((value, at) => (solid[at] > 0 ? value : 0))
}

/**
 * Where a part goes on under what covers it: with the part on three sides or more, as a chest does
 * under an arm across it. An arm held away from the body has it on one side only.
 */
function continued(share: Uint8Array, covered: Uint8Array, width: number, height: number) {
  const edges = (length: number) => ({
    from: new Int32Array(length).fill(1e9),
    to: new Int32Array(length).fill(-1),
  })
  const [rows, columns] = [edges(height), edges(width)]
  for (let at = 0; at < share.length; at++) {
    if (share[at] < 128) continue
    const [x, y] = [at % width, Math.floor(at / width)]
    rows.from[y] = Math.min(rows.from[y], x)
    rows.to[y] = Math.max(rows.to[y], x)
    columns.from[x] = Math.min(columns.from[x], y)
    columns.to[x] = Math.max(columns.to[x], y)
  }
  return covered.map((value, at) => {
    if (value === 0) return 0
    const [x, y] = [at % width, Math.floor(at / width)]
    const sides =
      Number(rows.from[y] < x) +
      Number(rows.to[y] > x) +
      Number(columns.from[x] < y) +
      Number(columns.to[x] > y)
    return sides >= 3 ? value : 0
  })
}

/**
 * The parts of a character, to make its sheet of. A part goes on under the one in front of it, also
 * around the joint they share, so turning one leaves no gap.
 */
export function cutCharacter(picture: Bitmap, parts: readonly CutPart[]): SheetPart[] {
  const { width, height } = picture
  const own = shares(parts, width * height).map((share) => withoutSlivers(share, width, height))
  const inOrder: CutPart[] = []
  const add = (part: CutPart) => {
    if (inOrder.includes(part)) return
    inOrder.push(part)
    for (const next of parts) if (next.parent === part.id) add(next)
  }
  const known = new Set(parts.map(({ id }) => id))
  for (const part of parts) if (part.parent === undefined || !known.has(part.parent)) add(part)
  // What hangs on itself through others hangs on nothing
  for (const part of parts) add(part)

  return inOrder.flatMap((part, place) => {
    const index = parts.indexOf(part)
    const share = own[index]
    const covered = new Uint8Array(share.length)
    for (let front = 0; front < index; front++) {
      for (let at = 0; at < covered.length; at++)
        covered[at] = Math.max(covered[at], own[front][at])
    }
    const under = continued(share, covered, width, height)
    const joints = parts.flatMap((other) =>
      other.parent === part.id
        ? [{ at: other.joint, beside: other }]
        : other.id === part.parent
          ? [{ at: part.joint, beside: other }]
          : [],
    )
    for (const joint of joints) {
      const [x, y] = joint.at
      const beside = own[parts.indexOf(joint.beside)]
      // The largest round joint that stays inside the two parts it holds together
      let radius = Infinity
      for (let at = 0; at < share.length; at++) {
        if (share[at] >= 128 || beside[at] >= 128) continue
        radius = Math.min(radius, Math.hypot((at % width) - x, Math.floor(at / width) - y))
      }
      if (radius === Infinity) continue
      for (
        let row = Math.max(0, Math.floor(y - radius));
        row < Math.min(height, y + radius);
        row++
      ) {
        for (
          let column = Math.max(0, Math.floor(x - radius));
          column < Math.min(width, x + radius);
          column++
        ) {
          const away = Math.hypot(column - x, row - y)
          const reach = clamp((radius - away) / 2, 0, 1) * 255
          const at = row * width + column
          under[at] = Math.max(under[at], Math.min(reach, covered[at]))
        }
      }
    }
    // Painted on from its own colours, as what is in front of it hides the real ones
    const hidden = under.some((value) => value > 0)
    const rgba = hidden
      ? fillSmoothly(
          picture,
          share.map((value) => (value > 200 ? 0 : 255)),
        )
      : picture.rgba
    const whole = share.map((value, at) => Math.min(255, value + under[at]))
    const mixed = Uint8Array.from(picture.rgba)
    for (let at = 0; at < under.length; at++) {
      if (under[at] === 0) continue
      const [from, share4] = [at * 4, share[at] / Math.max(1, whole[at])]
      for (let channel = 0; channel < 4; channel++) {
        mixed[from + channel] = Math.round(
          picture.rgba[from + channel] * share4 + rgba[from + channel] * (1 - share4),
        )
      }
    }
    const drawing = trim(cut({ width, height, rgba: mixed }, whole))
    const parent = inOrder.findIndex(({ id }) => id === part.parent)
    return [
      {
        key: String(part.id),
        name: part.name,
        ...(parent >= 0 && parent < place && { parent: String(part.parent), smooth: true }),
        joint: part.joint,
        ...(drawing && { drawing }),
        order: parts.length - index,
      },
    ]
  })
}

/** What has to be filled in behind the parts, with the rim their soft edges leave. */
export function holeBehind(parts: readonly CutPart[], width: number, height: number): Uint8Array {
  const all = new Uint8Array(width * height)
  for (const { picked } of parts) {
    for (let at = 0; at < all.length; at++) all[at] = Math.max(all[at], picked[at])
  }
  const rim = Math.max(2, Math.round(Math.max(width, height) / 250))
  return grow(all, width, height, rim).map((value) => (value > 8 ? 255 : 0))
}
