// Wallpaper Engine hides a setting while its condition, an Angular expression such as
// `clock.value == true && style.value == "digital"`, is false. The wallpaper's author wrote it, so
// it is read here and never run as code.

export type ConditionValue = string | number | boolean | null | undefined

type Expression = (values: ReadonlyMap<string, ConditionValue>) => ConditionValue

const TOKEN =
  /\s*(?:(\d+(?:\.\d+)?|\.\d+)|([A-Za-z_$][\w$]*)|"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|(===|!==|==|!=|<=|>=|&&|\|\||[-+*/%!<>().?:]))/y
const MAX_LENGTH = 2048
const CONSTANTS = new Map<string, ConditionValue>([
  ['true', true],
  ['false', false],
  ['null', null],
  ['undefined', undefined],
])

interface Token {
  kind: 'value' | 'name' | 'symbol'
  text: string
  value?: ConditionValue
}

function tokens(source: string): Token[] {
  const found: Token[] = []
  const text = source.trimEnd()
  TOKEN.lastIndex = 0
  while (TOKEN.lastIndex < text.length) {
    const match = TOKEN.exec(text)
    if (!match) throw new SyntaxError('Unexpected character')
    const [, number, name, double, single, symbol] = match
    const quoted = double ?? single
    if (number !== undefined) found.push({ kind: 'value', text: number, value: Number(number) })
    else if (name !== undefined) found.push({ kind: 'name', text: name })
    else if (quoted !== undefined)
      found.push({ kind: 'value', text: quoted, value: quoted.replace(/\\(.)/g, '$1') })
    else found.push({ kind: 'symbol', text: symbol })
  }
  return found
}

// JavaScript's `==` between primitives: `true == 1` and `"2" == 2` hold
const equals = (a: ConditionValue, b: ConditionValue): boolean => {
  if (typeof a === typeof b) return a === b
  if (a === null || a === undefined || b === null || b === undefined) return (a ?? b) == null
  return Number(a) === Number(b)
}

const compare = (a: ConditionValue, b: ConditionValue): number =>
  typeof a === 'string' && typeof b === 'string'
    ? a < b
      ? -1
      : Number(a > b)
    : Number(a) - Number(b)

const OPERATORS: Record<string, (a: ConditionValue, b: ConditionValue) => ConditionValue>[] = [
  {
    '===': (a, b) => a === b,
    '!==': (a, b) => a !== b,
    '==': equals,
    '!=': (a, b) => !equals(a, b),
  },
  {
    '<': (a, b) => compare(a, b) < 0,
    '>': (a, b) => compare(a, b) > 0,
    '<=': (a, b) => compare(a, b) <= 0,
    '>=': (a, b) => compare(a, b) >= 0,
  },
  {
    '+': (a, b) =>
      typeof a === 'string' || typeof b === 'string' ? `${a}${b}` : Number(a) + Number(b),
    '-': (a, b) => Number(a) - Number(b),
  },
  {
    '*': (a, b) => Number(a) * Number(b),
    '/': (a, b) => Number(a) / Number(b),
    '%': (a, b) => Number(a) % Number(b),
  },
]

/** Reads a condition, or throws when it is not one Wallpaper Engine's grammar has in common with this. */
function parse(source: string): Expression {
  if (source.length > MAX_LENGTH) throw new SyntaxError('Too long')
  const input = tokens(source)
  let at = 0
  let depth = 0
  const take = (symbol: string): boolean => {
    if (input[at]?.kind !== 'symbol' || input[at].text !== symbol) return false
    at += 1
    return true
  }
  const expect = (symbol: string) => {
    if (!take(symbol)) throw new SyntaxError(`Expected ${symbol}`)
  }

  const choice = (): Expression => {
    if (++depth > 32) throw new SyntaxError('Too deep')
    const test = either()
    let result = test
    if (take('?')) {
      const then = choice()
      expect(':')
      const otherwise = choice()
      result = (values) => (test(values) ? then(values) : otherwise(values))
    }
    depth -= 1
    return result
  }
  const either = (): Expression => {
    let left = both()
    while (take('||')) {
      const [first, second] = [left, both()]
      left = (values) => first(values) || second(values)
    }
    return left
  }
  const both = (): Expression => {
    let left = binary(0)
    while (take('&&')) {
      const [first, second] = [left, binary(0)]
      left = (values) => first(values) && second(values)
    }
    return left
  }
  const binary = (level: number): Expression => {
    if (level === OPERATORS.length) return unary()
    let left = binary(level + 1)
    for (;;) {
      const symbol = Object.keys(OPERATORS[level]).find(take)
      if (!symbol) return left
      const apply = OPERATORS[level][symbol]
      const [first, second] = [left, binary(level + 1)]
      left = (values) => apply(first(values), second(values))
    }
  }
  const unary = (): Expression => {
    let negations = 0
    let sign = 0
    for (;;) {
      if (sign === 0 && take('!')) negations += 1
      else if (take('-')) sign = sign === 0 ? -1 : -sign
      else if (take('+')) sign = sign || 1
      else break
    }
    const operand = primary()
    if (negations === 0 && sign === 0) return operand
    return (values) => {
      const value = operand(values)
      const signed = sign === 0 ? value : sign * Number(value)
      return negations === 0 ? signed : Boolean(signed) === (negations % 2 === 0)
    }
  }
  const primary = (): Expression => {
    if (take('(')) {
      const inner = choice()
      expect(')')
      return inner
    }
    const token = input[at++]
    if (token?.kind === 'value') return () => token.value
    if (token?.kind !== 'name') throw new SyntaxError('Expected a value')
    if (CONSTANTS.has(token.text)) return () => CONSTANTS.get(token.text)
    expect('.')
    if (input[at++]?.text !== 'value') throw new SyntaxError('Expected .value')
    return (values) => values.get(token.text)
  }

  const expression = choice()
  if (at < input.length) throw new SyntaxError('Unexpected end')
  return expression
}

const readCondition = (source: string): Expression | null => {
  try {
    return parse(source)
  } catch {
    return null
  }
}

/** Whether a condition can be read. One that cannot is ignored. */
export const isCondition = (source: string): boolean => readCondition(source) !== null

/** Whether a condition holds for the settings' values; null when it cannot be read. */
export function evaluateCondition(
  source: string,
  values: ReadonlyMap<string, ConditionValue>,
): boolean | null {
  const condition = readCondition(source)
  return condition && Boolean(condition(values))
}
