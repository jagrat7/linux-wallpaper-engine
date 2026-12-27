// 4×4 matrices as models hold them: 16 numbers, the place in elements 12 to 14, and `multiply(a, b)`
// taking a point through `b` first.

export type Matrix = number[]

export const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

export const multiply = (a: ArrayLike<number>, b: ArrayLike<number>): Matrix =>
  IDENTITY.map((_, index) => {
    const [column, row] = [Math.floor(index / 4), index % 4]
    return [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + row] * b[column * 4 + k], 0)
  })

/** The way back from a matrix that turns, moves and scales. */
export function invert(m: ArrayLike<number>): Matrix {
  const [a, b, c, d, e, f, g, h, i] = [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]]
  const scale = 1 / (a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g))
  const rows = [
    [e * i - f * h, c * h - b * i, b * f - c * e],
    [f * g - d * i, a * i - c * g, c * d - a * f],
    [d * h - e * g, b * g - a * h, a * e - b * d],
  ].map((row) => row.map((part) => part * scale))
  const place = rows.map((row) => -(row[0] * m[12] + row[1] * m[13] + row[2] * m[14]))
  return [0, 1, 2]
    .flatMap((column) => [rows[0][column], rows[1][column], rows[2][column], 0])
    .concat(place, 1)
}

/** Turns by `angles` in radians about X, then Y, then Z, and moves to `origin`. */
export function placed(origin: ArrayLike<number>, [x, y, z]: number[] = [0, 0, 0]): Matrix {
  const turn = (angle: number, from: number, to: number) => {
    const matrix = [...IDENTITY]
    matrix[from * 5] = matrix[to * 5] = Math.cos(angle)
    matrix[from * 4 + to] = Math.sin(angle)
    matrix[to * 4 + from] = -Math.sin(angle)
    return matrix
  }
  const matrix = multiply(turn(z, 0, 1), multiply(turn(y, 2, 0), turn(x, 1, 2)))
  return [...matrix.slice(0, 12), origin[0], origin[1], origin[2], 1]
}

export const transform = (m: ArrayLike<number>, [x, y, z]: number[]): number[] =>
  [0, 1, 2].map((row) => m[row] * x + m[4 + row] * y + m[8 + row] * z + m[12 + row])
