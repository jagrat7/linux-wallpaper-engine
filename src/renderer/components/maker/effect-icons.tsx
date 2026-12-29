import { useId, type CSSProperties, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

type Ids = (name: string) => string

interface Motion {
  ease?: string
  delay?: number
  direction?: 'alternate' | 'normal'
  vars?: Record<`--${string}`, string | number>
  origin?: string
  box?: 'view-box'
}

function fx(name: string, seconds: number, motion: Motion = {}) {
  const { ease = 'ease-in-out', delay = 0, direction = 'alternate', vars, origin, box } = motion
  const style: CSSProperties = {
    animation: `fx-${name} ${seconds}s ${ease} ${delay}s infinite ${direction}`,
    ...(origin && { transformOrigin: origin }),
    ...(box && { transformBox: box }),
    ...vars,
  }
  return { className: 'fx', style }
}

const url = (id: Ids, name: string) => `url(#${id(name)})`

const MOUNTAIN = 'M0 39 L17 23 L24 31 L30 25 L48 39 Z'
const SKY = { x: 5, y: 9, width: 38, height: 30 }
const STAR = 'M0 -4 Q0.6 -0.6 4 0 Q0.6 0.6 0 4 Q-0.6 0.6 -4 0 Q-0.6 -0.6 0 -4 Z'
const CURSOR = 'M0 0 L0 9 L2.6 6.6 L4.4 10.4 L6 9.6 L4.2 6 L7.5 6 Z'

function picture({ sun = true, mountain = true }: { sun?: boolean; mountain?: boolean } = {}) {
  return (
    <>
      <rect {...SKY} fill="var(--card)" />
      {sun && <circle cx={32} cy={18} r={4} fill="var(--fx-sun)" />}
      {mountain && <path d={MOUNTAIN} fill="currentColor" fillOpacity={0.5} />}
    </>
  )
}

function framed(id: Ids, children: ReactNode) {
  return (
    <>
      <g clipPath={url(id, 'clip')}>{children}</g>
      <rect
        x={5.5}
        y={9.5}
        width={37}
        height={29}
        rx={4.5}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.3}
      />
    </>
  )
}

function cloud(x: number, y: number) {
  return (
    <path
      transform={`translate(${x} ${y})`}
      d="M0 0 h10 a3 3 0 0 0 0 -6 a4.2 4.2 0 0 0 -7.8 -1.4 A3.2 3.2 0 0 0 0 0 Z"
      fill="var(--fx-light)"
      stroke="currentColor"
      strokeOpacity={0.25}
      strokeWidth={0.6}
    />
  )
}

function cursor(x: number, y: number) {
  return (
    <path
      transform={`translate(${x} ${y})`}
      d={CURSOR}
      fill="var(--card)"
      stroke="currentColor"
      strokeWidth={1}
      strokeLinejoin="round"
    />
  )
}

function wave(y: number, from: number, to: number) {
  let d = `M${from} ${y} q3 -2.5 6 0`
  for (let x = from + 6; x < to; x += 6) d += ' t6 0'
  return `${d} V40 H${from} Z`
}

function spokes(cx: number, cy: number, inner: number, outer: number, count: number) {
  return Array.from({ length: count }, (_, index) => {
    const angle = (index / count) * Math.PI * 2
    const [x, y] = [Math.cos(angle), Math.sin(angle)]
    return `M${cx + x * inner} ${cy + y * inner} L${cx + x * outer} ${cy + y * outer}`
  }).join(' ')
}

const parallax = (distance: number) =>
  fx('move', 2.4, { vars: { '--x0': `${-distance}px`, '--dx': `${distance}px` } })

const checker = (id: Ids) => (
  <pattern id={id('checker')} width={4} height={4} patternUnits="userSpaceOnUse">
    <rect width={4} height={4} fill="var(--card)" />
    <path d="M0 0 h2 v2 h-2 Z M2 2 h2 v2 h-2 Z" fill="currentColor" fillOpacity={0.22} />
  </pattern>
)

const ICONS = {
  blur: (id) =>
    framed(
      id,
      <>
        {picture()}
        <g filter={url(id, 'blur')} {...fx('fade', 1.8, { vars: { '--from': 0, '--to': 1 } })}>
          {picture()}
        </g>
      </>,
    ),
  blurprecise: (id) => {
    const lens = fx('move', 2.4, { vars: { '--x0': '-7px', '--dx': '7px' } })
    return (
      <>
        <defs>
          <clipPath id={id('lens')}>
            <circle cx={24} cy={22} r={7} {...lens} />
          </clipPath>
        </defs>
        {framed(
          id,
          <>
            {picture()}
            <g clipPath={url(id, 'lens')}>
              <g filter={url(id, 'blur')}>{picture()}</g>
            </g>
          </>,
        )}
        <g {...lens}>
          <circle cx={24} cy={22} r={7} fill="none" stroke="currentColor" strokeWidth={1.5} />
          <path d="M29 27 L34 32" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" />
        </g>
      </>
    )
  },
  blurradial: (id) =>
    framed(
      id,
      <>
        <g filter={url(id, 'blur')}>{picture()}</g>
        <path
          d={spokes(24, 24, 5, 15, 10)}
          stroke="currentColor"
          strokeWidth={1.2}
          strokeLinecap="round"
          {...fx('ring', 1.6, { ease: 'ease-out', direction: 'normal' })}
        />
      </>,
    ),
  motionblur: (id) =>
    framed(
      id,
      <>
        {picture({ sun: false })}
        {[0.15, 0.3, 0.5, 1].map((opacity, index) => (
          <circle
            key={opacity}
            cx={20 + index * 3.5}
            cy={18}
            r={4}
            fill="var(--fx-sun)"
            fillOpacity={opacity}
            {...fx('move', 1.2, {
              delay: (3 - index) * 0.07,
              vars: { '--x0': '-4px', '--dx': '4px' },
            })}
          />
        ))}
      </>,
    ),

  blend: (id) =>
    framed(
      id,
      <>
        {picture()}
        <circle
          cx={19}
          cy={24}
          r={9}
          fill="var(--fx-warm)"
          fillOpacity={0.65}
          {...fx('move', 2, { vars: { '--x0': '-3px', '--dx': '2px' } })}
        />
        <circle
          cx={29}
          cy={24}
          r={9}
          fill="var(--fx-cool)"
          fillOpacity={0.65}
          {...fx('move', 2, { vars: { '--x0': '3px', '--dx': '-2px' } })}
        />
      </>,
    ),
  blendgradient: (id) =>
    framed(
      id,
      <>
        {picture()}
        <defs>
          <linearGradient id={id('g')} x1="0" x2="1" y1="0" y2="0">
            <stop offset="0%" stopColor="var(--fx-warm)" stopOpacity={0.9} />
            <stop offset="55%" stopColor="var(--fx-cool)" stopOpacity={0.75} />
            <stop offset="100%" stopColor="var(--fx-cool)" stopOpacity={0} />
          </linearGradient>
        </defs>
        <rect
          x={-16}
          y={10}
          width={48}
          height={28}
          fill={url(id, 'g')}
          {...fx('move', 2.2, { vars: { '--x0': '-6px', '--dx': '18px' } })}
        />
      </>,
    ),
  chromaticaberration: (id) =>
    framed(
      id,
      <>
        <rect {...SKY} fill="var(--card)" />
        <g transform="translate(-1.5 0)">
          <g {...fx('move', 1.4, { vars: { '--dx': '-1.5px' } })}>
            <circle cx={32} cy={18} r={4} fill="var(--fx-red)" fillOpacity={0.7} />
            <path d={MOUNTAIN} fill="var(--fx-red)" fillOpacity={0.6} />
          </g>
        </g>
        <g transform="translate(1.5 0)">
          <g {...fx('move', 1.4, { vars: { '--dx': '1.5px' } })}>
            <circle cx={32} cy={18} r={4} fill="var(--fx-blue)" fillOpacity={0.7} />
            <path d={MOUNTAIN} fill="var(--fx-blue)" fillOpacity={0.6} />
          </g>
        </g>
        <circle cx={32} cy={18} r={4} fill="var(--fx-sun)" fillOpacity={0.8} />
        <path d={MOUNTAIN} fill="currentColor" fillOpacity={0.4} />
      </>,
    ),
  clouds: (id) =>
    framed(
      id,
      <>
        {picture()}
        <g {...fx('move', 2.6, { vars: { '--x0': '-3px', '--dx': '3px' } })}>
          <g {...fx('fade', 2.6, { vars: { '--from': 0.35, '--to': 1 } })}>
            {cloud(9, 21)}
            {cloud(24, 17)}
          </g>
        </g>
      </>,
    ),
  colorkey: (id) => (
    <>
      <defs>{checker(id)}</defs>
      {framed(
        id,
        <>
          {picture({ mountain: false })}
          <rect
            {...SKY}
            height={30}
            fill={url(id, 'checker')}
            {...fx('fade', 1.6, { vars: { '--from': 0, '--to': 1 } })}
          />
          <path d={MOUNTAIN} fill="currentColor" fillOpacity={0.5} />
        </>,
      )}
      <g stroke="currentColor" strokeLinecap="round">
        <path d="M9 21 L15 15" strokeWidth={1.6} />
        <path d="M14 12.5 L18 16.5" strokeWidth={3} />
      </g>
    </>
  ),
  filmgrain: (id) => (
    <>
      <defs>
        <pattern id={id('grain')} width={7} height={7} patternUnits="userSpaceOnUse">
          {[
            [1, 1],
            [4.5, 2],
            [2.5, 4.5],
            [6, 5.5],
            [0.5, 6],
          ].map(([cx, cy]) => (
            <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={0.55} fill="currentColor" />
          ))}
        </pattern>
      </defs>
      {framed(
        id,
        <>
          {picture()}
          <rect
            x={-2}
            y={2}
            width={52}
            height={44}
            fill={url(id, 'grain')}
            fillOpacity={0.7}
            {...fx('move', 0.5, {
              ease: 'steps(3)',
              direction: 'normal',
              vars: { '--dx': '3px', '--dy': '5px' },
            })}
          />
        </>,
      )}
    </>
  ),
  fire: (id) =>
    framed(
      id,
      <>
        {picture()}
        {[15, 24, 33].map((x, index) => (
          <g key={x} transform={`translate(${x} 40)`}>
            <g
              {...fx('grow', 0.45 + index * 0.08, {
                delay: index * 0.15,
                origin: '50% 100%',
                vars: { '--s0': '1 0.7', '--s1': '1 1.1' },
              })}
            >
              <path d="M0 0 C-5 -3 -4 -9 0 -14 C4 -9 5 -3 0 0 Z" fill="var(--fx-warm)" />
              <path d="M0 0 C-2.5 -2 -2 -5 0 -8 C2 -5 2.5 -2 0 0 Z" fill="var(--fx-sun)" />
            </g>
          </g>
        ))}
      </>,
    ),
  glitter: (id) =>
    framed(
      id,
      <>
        {picture()}
        {[
          [13, 16, 0],
          [22, 29, 0.5],
          [34, 31, 1],
          [27, 14, 1.5],
        ].map(([x, y, delay]) => (
          <g key={`${x}-${y}`} transform={`translate(${x} ${y})`}>
            <path
              d={STAR}
              fill="var(--fx-light)"
              stroke="var(--fx-sun)"
              strokeWidth={0.6}
              {...fx('twinkle', 2, { delay, direction: 'normal' })}
            />
          </g>
        ))}
      </>,
    ),
  lightshafts: (id) =>
    framed(
      id,
      <>
        {picture()}
        <g {...fx('move', 2.6, { vars: { '--x0': '-1.5px', '--dx': '1.5px' } })}>
          <path
            d="M7 9 L13 9 L30 40 L17 40 Z M17 9 L21 9 L38 40 L31 40 Z"
            fill="var(--fx-sun)"
            {...fx('fade', 1.3, { vars: { '--from': 0.25, '--to': 0.6 } })}
          />
        </g>
      </>,
    ),
  nitro: (id) =>
    framed(
      id,
      <>
        {picture()}
        <path
          d="M26 10 L17 26 L23 26 L19 40 L31 21 L25 21 L29 10 Z"
          fill="var(--fx-cool)"
          stroke="var(--fx-light)"
          strokeWidth={0.8}
          strokeLinejoin="round"
          {...fx('flash', 2.2, { ease: 'linear', direction: 'normal' })}
        />
      </>,
    ),
  opacity: (id) => (
    <>
      <defs>{checker(id)}</defs>
      {framed(
        id,
        <>
          <rect {...SKY} fill={url(id, 'checker')} />
          <g opacity={0.55} {...fx('fade', 1.8, { vars: { '--from': 1, '--to': 0.25 } })}>
            {picture()}
          </g>
        </>,
      )}
    </>
  ),
  reflection: (id) => {
    const scene = (
      <>
        <circle cx={31} cy={15} r={3.5} fill="var(--fx-sun)" />
        <path d="M0 27 L16 17 L22 22 L28 18 L48 27 Z" fill="currentColor" fillOpacity={0.5} />
      </>
    )
    return framed(
      id,
      <>
        <rect {...SKY} fill="var(--card)" />
        <rect x={5} y={27} width={38} height={12} fill="var(--fx-water)" fillOpacity={0.3} />
        {scene}
        <g transform="translate(0 54) scale(1 -1)" opacity={0.4}>
          <g {...fx('grow', 1.2, { vars: { '--s0': '1 1', '--s1': '1.06 0.92' } })}>{scene}</g>
        </g>
        <path d="M5 27 H43" stroke="currentColor" strokeOpacity={0.3} strokeWidth={0.8} />
      </>,
    )
  },
  shimmer: (id) => (
    <>
      <defs>
        <linearGradient id={id('band')}>
          <stop offset="0" stopColor="var(--fx-sun)" stopOpacity={0} />
          <stop offset="0.5" stopColor="var(--fx-sun)" stopOpacity={0.85} />
          <stop offset="1" stopColor="var(--fx-sun)" stopOpacity={0} />
        </linearGradient>
      </defs>
      {framed(
        id,
        <>
          {picture()}
          <g
            {...fx('sweep', 2.4, {
              direction: 'normal',
              vars: { '--x0': '-30px', '--dx': '32px' },
            })}
          >
            <rect
              x={18}
              y={0}
              width={12}
              height={48}
              fill={url(id, 'band')}
              transform="rotate(20 24 24)"
            />
          </g>
        </>,
      )}
    </>
  ),
  tint: (id) =>
    framed(
      id,
      <>
        {picture()}
        <rect
          {...SKY}
          fill="var(--fx-warm)"
          fillOpacity={0.5}
          {...fx('tint', 4.5, { ease: 'linear', direction: 'normal' })}
        />
      </>,
    ),
  vhs: (id) => (
    <>
      <defs>
        <pattern id={id('scan')} width={48} height={2} patternUnits="userSpaceOnUse">
          <rect width={48} height={0.7} fill="currentColor" fillOpacity={0.2} />
        </pattern>
      </defs>
      {framed(
        id,
        <>
          <g {...fx('shake', 2.2, { ease: 'linear', direction: 'normal' })}>
            {picture({ mountain: false })}
            <path
              d={MOUNTAIN}
              transform="translate(-1.2 0)"
              fill="var(--fx-red)"
              fillOpacity={0.5}
            />
            <path
              d={MOUNTAIN}
              transform="translate(1.2 0)"
              fill="var(--fx-blue)"
              fillOpacity={0.5}
            />
            <path d={MOUNTAIN} fill="currentColor" fillOpacity={0.3} />
          </g>
          <rect {...SKY} fill={url(id, 'scan')} />
          <rect
            x={5}
            y={7}
            width={38}
            height={4}
            fill="var(--fx-light)"
            fillOpacity={0.45}
            {...fx('move', 2.2, { ease: 'linear', direction: 'normal', vars: { '--dy': '32px' } })}
          />
        </>,
      )}
    </>
  ),
  watercaustics: (id) =>
    framed(
      id,
      <>
        {picture()}
        <rect {...SKY} fill="var(--fx-water)" fillOpacity={0.35} />
        <g {...fx('move', 2.4, { vars: { '--x0': '-1.5px', '--dx': '1.5px', '--dy': '1px' } })}>
          <path
            d="M2 18 Q9 14 15 19 T28 18 T41 19 T54 18 M2 28 Q8 24 14 29 T27 28 T40 29 T53 28 M12 6 Q9 13 13 19 T12 32 T13 44 M24 6 Q21 13 25 19 T24 32 T25 44 M35 6 Q32 13 36 19 T35 32 T36 44"
            fill="none"
            stroke="var(--fx-light)"
            strokeWidth={1.1}
            {...fx('fade', 1.2, { vars: { '--from': 0.45, '--to': 1 } })}
          />
        </g>
      </>,
    ),

  cloudmotion: (id) =>
    framed(
      id,
      <>
        {picture()}
        <g
          {...fx('move', 3.6, {
            ease: 'linear',
            direction: 'normal',
            vars: { '--x0': '-22px', '--dx': '30px' },
          })}
        >
          {cloud(16, 20)}
        </g>
      </>,
    ),
  foliagesway: (id) =>
    framed(
      id,
      <>
        {picture({ mountain: false })}
        <path d="M0 39 Q24 31 48 39 Z" fill="currentColor" fillOpacity={0.5} />
        <g
          {...fx('turn', 1.5, {
            origin: '50% 100%',
            vars: { '--r0': '-7deg', '--r1': '7deg' },
          })}
        >
          <rect x={22.8} y={25} width={2.4} height={11} fill="currentColor" fillOpacity={0.6} />
          <circle cx={24} cy={21} r={7} fill="var(--fx-leaf)" />
          <circle cx={19.5} cy={25} r={4.5} fill="var(--fx-leaf)" />
          <circle cx={28.5} cy={25} r={4.5} fill="var(--fx-leaf)" />
        </g>
      </>,
    ),
  iris: (id) => (
    <>
      <defs>
        <clipPath id={id('eye')}>
          <path d="M5 24 Q24 7 43 24 Q24 41 5 24 Z" />
        </clipPath>
      </defs>
      <path d="M5 24 Q24 7 43 24 Q24 41 5 24 Z" fill="var(--card)" />
      <g clipPath={url(id, 'eye')}>
        <g {...fx('look', 3.6, { ease: 'ease-in-out', direction: 'normal' })}>
          <circle cx={24} cy={24} r={7} fill="var(--fx-cool)" />
          <circle cx={24} cy={24} r={3} fill="oklch(0.2 0 0)" />
          <circle cx={26} cy={22} r={1.2} fill="var(--fx-light)" />
        </g>
      </g>
      <path
        d="M5 24 Q24 7 43 24 Q24 41 5 24 Z"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
    </>
  ),
  pulse: (id) =>
    framed(
      id,
      <>
        {picture({ sun: false, mountain: false })}
        <circle
          cx={32}
          cy={18}
          r={12}
          fill="var(--fx-sun)"
          fillOpacity={0.5}
          {...fx('ring', 1.4, { ease: 'ease-out', direction: 'normal' })}
        />
        <circle
          cx={32}
          cy={18}
          r={4}
          fill="var(--fx-sun)"
          {...fx('grow', 0.7, { vars: { '--s0': 0.9, '--s1': 1.15 } })}
        />
        <path d={MOUNTAIN} fill="currentColor" fillOpacity={0.5} />
      </>,
    ),
  scroll: (id) =>
    framed(
      id,
      <>
        <g transform="translate(-12 0)">
          <g {...fx('move', 3, { ease: 'linear', direction: 'normal', vars: { '--dx': '-38px' } })}>
            {[0, 38, 76].map((x) => (
              <g key={x} transform={`translate(${x} 0)`}>
                <rect {...SKY} fill="var(--card)" />
                <circle cx={32} cy={18} r={4} fill="var(--fx-sun)" />
                <path
                  d="M5 39 L17 23 L24 31 L30 25 L43 39 Z"
                  fill="currentColor"
                  fillOpacity={0.5}
                />
              </g>
            ))}
          </g>
        </g>
      </>,
    ),
  shake: (id) => (
    <>
      <g {...fx('shake', 1.6, { ease: 'linear', direction: 'normal' })}>
        <>{framed(id, <>{picture()}</>)}</>
      </g>
      <path
        d="M2.5 18 Q0.5 24 2.5 30 M45.5 18 Q47.5 24 45.5 30"
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.5}
        strokeLinecap="round"
      />
    </>
  ),
  spin: (id) => (
    <>
      <path
        d="M24 3.5 A20.5 20.5 0 1 1 6.2 13.8"
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.45}
        strokeWidth={1.4}
        strokeLinecap="round"
      />
      <path
        d="M3.4 11.2 L6.2 13.8 L9.6 12.4"
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.45}
        strokeWidth={1.4}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <g {...fx('turn', 5, { ease: 'linear', direction: 'normal' })}>
        <g transform="translate(24 24) scale(0.7) translate(-24 -24)">
          <>{framed(id, <>{picture()}</>)}</>
        </g>
      </g>
    </>
  ),
  swing: (id) => (
    <g
      {...fx('turn', 1.4, {
        origin: '24px 4px',
        box: 'view-box',
        vars: { '--r0': '-9deg', '--r1': '9deg' },
      })}
    >
      <path d="M24 4 L9 14 M24 4 L39 14" stroke="currentColor" strokeOpacity={0.5} />
      <circle cx={24} cy={4} r={1.6} fill="currentColor" />
      <g transform="translate(0 5)">
        <>{framed(id, <>{picture()}</>)}</>
      </g>
    </g>
  ),
  twirl: (id) =>
    framed(
      id,
      <>
        {picture()}
        <path
          d="M24 24 a2 2 0 0 1 2 2 a4 4 0 0 1 -4 4 a6 6 0 0 1 -6 -6 a8 8 0 0 1 8 -8 a10 10 0 0 1 10 10"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          {...fx('turn', 2.4, {
            ease: 'linear',
            direction: 'normal',
            origin: '24px 24px',
            box: 'view-box',
          })}
        />
      </>,
    ),
  waterflow: (id) =>
    framed(
      id,
      <>
        {picture()}
        {[20, 27, 34].map((y, index) => (
          <path
            key={y}
            d={`M0 ${y} q4 -2.5 8 0 t8 0 t8 0 t8 0 t8 0 t8 0`}
            fill="none"
            stroke="var(--fx-water)"
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeDasharray="6 4"
            {...fx('dash', 0.9, {
              ease: 'linear',
              direction: 'normal',
              delay: index * 0.2,
              vars: { '--len': -10 },
            })}
          />
        ))}
      </>,
    ),
  waterripple: (id) =>
    framed(
      id,
      <>
        {picture()}
        <rect x={5} y={28} width={38} height={11} fill="var(--fx-water)" fillOpacity={0.3} />
        {[0, 0.8, 1.6].map((delay) => (
          <ellipse
            key={delay}
            cx={24}
            cy={32}
            rx={15}
            ry={5.5}
            fill="none"
            stroke="var(--fx-water)"
            strokeWidth={1.5}
            {...fx('ring', 2.4, { ease: 'ease-out', direction: 'normal', delay })}
          />
        ))}
        <circle cx={24} cy={32} r={1.2} fill="var(--fx-water)" />
      </>,
    ),
  waterwaves: (id) =>
    framed(
      id,
      <>
        {picture()}
        <path
          d={wave(30, -12, 60)}
          fill="var(--fx-water)"
          fillOpacity={0.5}
          {...fx('move', 1.6, { ease: 'linear', direction: 'normal', vars: { '--dx': '12px' } })}
        />
        <path
          d={wave(34, -12, 60)}
          fill="var(--fx-water)"
          fillOpacity={0.8}
          {...fx('move', 1.2, { ease: 'linear', direction: 'normal', vars: { '--dx': '-12px' } })}
        />
      </>,
    ),

  fisheye: (id) =>
    framed(
      id,
      <>
        <g {...fx('grow', 1.6, { vars: { '--s0': 0.95, '--s1': 1.12 } })}>
          {picture()}
          <path
            d="M15 9 Q10 24 15 39 M24 9 V39 M33 9 Q38 24 33 39 M5 16.5 Q24 10 43 16.5 M5 24 H43 M5 31.5 Q24 38 43 31.5"
            fill="none"
            stroke="currentColor"
            strokeOpacity={0.4}
            strokeWidth={0.8}
          />
        </g>
      </>,
    ),
  perspective: (id) => (
    <>
      <defs>
        <clipPath id={id('plane')}>
          <path d="M7 8 L41 14 L41 34 L7 40 Z" />
        </clipPath>
      </defs>
      <g
        {...fx('grow', 1.8, {
          origin: '0% 50%',
          vars: { '--s0': '1 1', '--s1': '0.72 1' },
        })}
      >
        <g clipPath={url(id, 'plane')}>
          <rect x={7} y={8} width={34} height={32} fill="var(--card)" />
          <circle cx={31} cy={19} r={3.5} fill="var(--fx-sun)" />
          <path d="M0 40 L17 24 L24 31 L30 26 L48 36 Z" fill="currentColor" fillOpacity={0.5} />
        </g>
        <path
          d="M7.5 8.6 L40.5 14.4 L40.5 33.6 L7.5 39.4 Z"
          fill="none"
          stroke="currentColor"
          strokeOpacity={0.35}
          strokeLinejoin="round"
        />
      </g>
    </>
  ),
  refraction: (id) => {
    const glass = fx('move', 2.4, { vars: { '--x0': '-8px', '--dx': '8px' } })
    return (
      <>
        <defs>
          <clipPath id={id('glass')}>
            <rect x={18} y={14} width={12} height={20} rx={3} {...glass} />
          </clipPath>
        </defs>
        {framed(
          id,
          <>
            {picture()}
            <g clipPath={url(id, 'glass')}>
              <g transform="translate(3 -2.5)">{picture()}</g>
            </g>
          </>,
        )}
        <rect
          x={18}
          y={14}
          width={12}
          height={20}
          rx={3}
          fill="var(--fx-light)"
          fillOpacity={0.15}
          stroke="currentColor"
          strokeOpacity={0.7}
          {...glass}
        />
      </>
    )
  },
  skew: (id) => (
    <g
      transform="translate(4.2 0) skewX(-10)"
      {...fx('skew', 1.6, { vars: { '--k0': '-12deg', '--k1': '12deg' } })}
    >
      <>{framed(id, <>{picture()}</>)}</>
    </g>
  ),
  transform: (id) => (
    <>
      <rect
        x={5.5}
        y={9.5}
        width={37}
        height={29}
        rx={4.5}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.3}
        strokeDasharray="2 2"
      />
      <g {...fx('pose', 3, { direction: 'normal' })}>
        <>{framed(id, <>{picture()}</>)}</>
        {[
          [5, 9],
          [43, 9],
          [5, 39],
          [43, 39],
        ].map(([x, y]) => (
          <rect
            key={`${x}-${y}`}
            x={x - 1.8}
            y={y - 1.8}
            width={3.6}
            height={3.6}
            fill="var(--card)"
            stroke="currentColor"
          />
        ))}
      </g>
    </>
  ),

  edgedetection: (id) =>
    framed(
      id,
      <>
        <rect {...SKY} fill="var(--card)" />
        <g opacity={0.25} {...fx('fade', 1.6, { vars: { '--from': 1, '--to': 0 } })}>
          {picture()}
        </g>
        <g fill="none" stroke="currentColor" strokeWidth={1.3} strokeLinejoin="round">
          <circle cx={32} cy={18} r={4} />
          <path d={MOUNTAIN} />
        </g>
      </>,
    ),
  godrays: (id) =>
    framed(
      id,
      <>
        {picture()}
        <g
          {...fx('turn', 12, {
            ease: 'linear',
            direction: 'normal',
            origin: '32px 18px',
            box: 'view-box',
          })}
        >
          <path
            d={spokes(32, 18, 6, 34, 9)}
            stroke="var(--fx-sun)"
            strokeWidth={2.2}
            strokeLinecap="round"
            {...fx('fade', 1.2, { vars: { '--from': 0.25, '--to': 0.75 } })}
          />
        </g>
        <circle cx={32} cy={18} r={4.5} fill="var(--fx-sun)" />
      </>,
    ),
  localcontrast: (id) =>
    framed(
      id,
      <>
        <rect {...SKY} fill="var(--card)" />
        <circle cx={32} cy={18} r={4} fill="var(--fx-sun)" />
        <path d={MOUNTAIN} fill="currentColor" fillOpacity={0.8} />
        <rect
          x={5}
          y={9}
          width={19}
          height={30}
          fill="var(--card)"
          fillOpacity={0.6}
          {...fx('grow', 2.2, { origin: '0% 50%', vars: { '--s0': '0.6 1', '--s1': '1.4 1' } })}
        />
        <g {...fx('move', 2.2, { vars: { '--x0': '-7.6px', '--dx': '7.6px' } })}>
          <path d="M24 9 V39" stroke="currentColor" strokeWidth={1.2} />
          <circle cx={24} cy={24} r={2.2} fill="var(--card)" stroke="currentColor" />
        </g>
      </>,
    ),
  shine: (id) =>
    framed(
      id,
      <>
        {picture()}
        <g transform="translate(32 18)">
          <g {...fx('turn', 2.4, { vars: { '--r0': '0deg', '--r1': '45deg' } })}>
            <path
              d="M0 -13 Q1.3 -1.3 13 0 Q1.3 1.3 0 13 Q-1.3 1.3 -13 0 Q-1.3 -1.3 0 -13 Z"
              fill="var(--fx-light)"
              stroke="var(--fx-warm)"
              strokeWidth={0.9}
              {...fx('twinkle', 2.4, { direction: 'normal' })}
            />
          </g>
        </g>
      </>,
    ),

  cursorripple: (id) => (
    <>
      {framed(
        id,
        <>
          {picture()}
          {[16, 24, 32].map((cx, index) => (
            <circle
              key={cx}
              cx={cx}
              cy={26}
              r={5}
              fill="none"
              stroke="var(--fx-water)"
              strokeWidth={1.4}
              {...fx('ring', 1.6, { ease: 'ease-out', direction: 'normal', delay: index * 0.5 })}
            />
          ))}
        </>,
      )}
      <g {...fx('move', 1.6, { vars: { '--x0': '-8px', '--dx': '8px' } })}>{cursor(24, 26)}</g>
    </>
  ),
  depthshimmer: (id) =>
    framed(
      id,
      <>
        <defs>
          <clipPath id={id('hills')}>
            <path d={MOUNTAIN} />
          </clipPath>
        </defs>
        {picture()}
        <g clipPath={url(id, 'hills')}>
          <rect
            x={0}
            y={18}
            width={48}
            height={5}
            fill="var(--fx-light)"
            fillOpacity={0.85}
            {...fx('move', 1.8, { direction: 'normal', vars: { '--y0': '22px', '--dy': '-30px' } })}
          />
        </g>
      </>,
    ),
  wateroverlay: (id) =>
    framed(
      id,
      <>
        <g {...fx('move', 1.8, { vars: { '--x0': '-1.5px', '--dx': '1.5px', '--dy': '1px' } })}>
          {picture()}
        </g>
        <rect {...SKY} height={48} fill="var(--fx-water)" fillOpacity={0.4} />
        <path
          d="M-4 14 Q4 10 12 14 T28 14 T44 14 T60 14 M-4 28 Q4 24 12 28 T28 28 T44 28 T60 28"
          fill="none"
          stroke="var(--fx-light)"
          strokeOpacity={0.7}
          strokeWidth={1.2}
          {...fx('move', 2.4, { vars: { '--x0': '-3px', '--dx': '3px' } })}
        />
      </>,
    ),
  depthparallax: (id) => {
    return (
      <>
        {framed(
          id,
          <>
            <rect {...SKY} fill="var(--card)" />
            <circle cx={32} cy={18} r={4} fill="var(--fx-sun)" {...parallax(0.6)} />
            <path d={MOUNTAIN} fill="currentColor" fillOpacity={0.35} {...parallax(2)} />
            <path
              d="M-6 40 Q8 29 22 40 Z M18 40 Q34 30 54 40 Z"
              fill="currentColor"
              fillOpacity={0.75}
              {...parallax(4.5)}
            />
          </>,
        )}
        <g {...parallax(7)}>{cursor(27, 22)}</g>
      </>
    )
  },
  xray: (id) => {
    const lens = fx('move', 2.4, { vars: { '--x0': '-8px', '--dx': '8px', '--dy': '-2px' } })
    return (
      <>
        <defs>
          <clipPath id={id('lens')}>
            <circle cx={24} cy={26} r={8} {...lens} />
          </clipPath>
        </defs>
        {framed(
          id,
          <>
            {picture()}
            <g clipPath={url(id, 'lens')}>
              <rect {...SKY} fill="currentColor" fillOpacity={0.85} />
              <g fill="none" stroke="var(--card)" strokeWidth={1.2}>
                <circle cx={32} cy={18} r={4} />
                <path d={MOUNTAIN} />
              </g>
            </g>
          </>,
        )}
        <circle
          cx={24}
          cy={26}
          r={8}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.4}
          {...lens}
        />
      </>
    )
  },
} satisfies Record<string, (id: Ids) => ReactNode>

/** Ids of the effects that have their own icon. */
export const EFFECT_ICON_IDS = Object.keys(ICONS)

const fallback = (id: Ids) =>
  framed(
    id,
    <>
      {picture()}
      <g transform="translate(15 18)">
        <path d={STAR} fill="var(--fx-light)" stroke="var(--fx-sun)" strokeWidth={0.6} />
      </g>
    </>,
  )

/**
 * The animated icon of a built-in effect, by its catalog id: the same framed picture with the
 * effect acting on it. Its parents' `data-play` decides when it moves; with motion reduced it
 * holds a still frame that still shows the effect. Unknown ids get a generic icon.
 */
export function EffectIcon({ effect, className }: { effect: string; className?: string }) {
  const base = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const id: Ids = (name) => `fx${base}-${name}`
  const draw = (ICONS as Record<string, (id: Ids) => ReactNode>)[effect] ?? fallback
  return (
    <svg
      viewBox="0 0 48 48"
      className={cn('overflow-visible', className)}
      aria-hidden
      data-effect={effect}
    >
      <defs>
        <clipPath id={id('clip')}>
          <rect {...SKY} rx={5} />
        </clipPath>
        <filter id={id('blur')} x="-10%" y="-10%" width="120%" height="120%">
          <feGaussianBlur stdDeviation={1.6} />
        </filter>
      </defs>
      {draw(id)}
    </svg>
  )
}
