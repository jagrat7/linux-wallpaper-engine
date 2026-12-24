import { Cause, Console, Logger, References, type LogLevel } from 'effect'

const pad = (value: number, length = 2) => String(value).padStart(length, '0')

const formatTime = (date: Date) =>
  `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`

const write = (
  console: Console.Console,
  level: LogLevel.LogLevel,
  parts: ReadonlyArray<unknown>,
): void => {
  switch (level) {
    case 'Fatal':
    case 'Error':
      return console.error(...parts)
    case 'Warn':
      return console.warn(...parts)
    case 'Debug':
    case 'Trace':
      return console.debug(...parts)
    default:
      return console.log(...parts)
  }
}

const appLogger = Logger.make<unknown, void>(({ cause, date, fiber, logLevel, message }) => {
  const now = date.getTime()
  const spans = fiber
    .getRef(References.CurrentLogSpans)
    .map(([label, start]) => `${label}=${now - start}ms`)
  const parts: unknown[] = [
    [`[${formatTime(date)}]`, logLevel.toUpperCase(), ...spans].join(' '),
    ...(Array.isArray(message) ? message : [message]),
  ]
  if (cause.reasons.length > 0) parts.push(Cause.pretty(cause))
  const annotations = fiber.getRef(References.CurrentLogAnnotations)
  if (Object.keys(annotations).length > 0) parts.push(annotations)
  write(fiber.getRef(Console.Console), logLevel, parts)
})

/**
 * The runtime's logger, in place of Effect's default one: one line per log,
 * `[time] LEVEL message`, on stdout for Info and Debug and on stderr for Warn and
 * Error. The parts of a message reach the console as they are, so an Error prints
 * with its stack. A cause, the log's spans and its annotations follow.
 */
export const AppLoggerLayer = Logger.layer([appLogger])
