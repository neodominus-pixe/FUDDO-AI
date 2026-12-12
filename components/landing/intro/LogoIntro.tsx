import { AbsoluteFill, Easing, interpolate, useCurrentFrame } from 'remotion'

/* The landing intro as a Remotion composition: the FUDDO-AI logo draws itself.
   Plate → sauce → the dish lands → circuit lines grow out of the plate into the chef's hat → the wordmark.
   Played on the site by @remotion/player (Intro.tsx) and previewed in Remotion Studio (remotion/Root.tsx).
   Drawn in vector, so it is sharp at any size; `ink` is the logo's black, swapped to cream on dark pages. */

/** `font` is the wordmark's family: the site passes its next/font Montserrat, Studio a loaded Montserrat. */
export type LogoIntroProps = { ink: string; paper: string; font: string }

export const LOGO_INTRO = { fps: 30, durationInFrames: 132, width: 1000, height: 1000 } as const

const ORANGE = '#ff6a13'
const OUT = Easing.bezier(0.23, 1, 0.32, 1)
const MOVE = Easing.bezier(0.77, 0, 0.175, 1)

// 0→1 over [from, to] frames, clamped, eased.
function t(frame: number, from: number, to: number, easing = OUT) {
  return interpolate(frame, [from, to], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing })
}
// A stroke that draws itself: normalise its length to 1, then slide the dash from 1 to 0. Spread onto the path.
const draw = (p: number) => ({ pathLength: 1, strokeDasharray: 1, strokeDashoffset: 1 - p })

// Circuit traces: [path from the plate upward, node x, node y, colour key, start frame]
const TRACES: Array<[string, number, number, 'o' | 'k', number]> = [
  ['M500 560 V300', 500, 286, 'o', 44],
  ['M470 562 V470 L432 432 V372', 432, 358, 'k', 48],
  ['M530 562 V470 L568 432 V372', 568, 358, 'k', 48],
  ['M445 566 V512 L392 459 V430', 392, 416, 'k', 53],
  ['M555 566 V512 L608 459 V430', 608, 416, 'k', 53],
  ['M420 572 V548 L352 520 V476', 352, 462, 'o', 58],
  ['M580 572 V548 L648 520 V476', 648, 462, 'o', 58],
]

export function LogoIntro({ ink, paper, font }: LogoIntroProps) {
  const frame = useCurrentFrame()
  const color = (k: 'o' | 'k') => (k === 'o' ? ORANGE : ink)

  // The dish lands with one small settle: a spring on its drop and a squash on contact.
  const land = interpolate(frame, [22, 34], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.spring({ damping: 12 }),
  })

  return (
    <AbsoluteFill style={{ background: paper, alignItems: 'center', justifyContent: 'center' }}>
      <svg viewBox="0 0 1000 1000" width="100%" height="100%" fill="none" strokeLinecap="round" strokeLinejoin="round">
        {/* Plate: settles in, rim draws on, porcelain fills. */}
        <g
          style={{
            opacity: t(frame, 0, 8),
            translate: `0px ${interpolate(t(frame, 0, 16), [0, 1], [24, 0])}px`,
          }}
        >
          <ellipse cx="500" cy="728" rx="300" ry="34" fill={ink} opacity={0.12 * t(frame, 6, 18)} />
          <ellipse cx="500" cy="664" rx="350" ry="104" fill={paper} />
          <path d="M150 664 C 160 760 840 760 850 664" stroke={ink} strokeWidth="22" {...draw(t(frame, 4, 20))} />
          <ellipse cx="500" cy="660" rx="350" ry="104" stroke={ink} strokeWidth="16" {...draw(t(frame, 0, 18, MOVE))} />
          <path d="M175 690 C 200 742 330 768 470 770" stroke={ORANGE} strokeWidth="14" {...draw(t(frame, 12, 26))} />
        </g>

        {/* Sauce: one swoosh painted across the plate, with two dots. */}
        <path
          d="M300 690 C 360 610 520 600 640 640 C 700 660 690 700 620 708"
          stroke={ORANGE}
          strokeWidth="20"
          {...draw(t(frame, 12, 30, MOVE))}
        />
        {[
          [358, 704, 30],
          [652, 676, 33],
        ].map(([x, y, at]) => (
          <circle key={x} cx={x} cy={y} r="11" fill={ORANGE} style={{ scale: t(frame, at, at + 8), transformOrigin: `${x}px ${y}px` }} />
        ))}

        {/* The dish lands: dark base, orange mound, caviar and leaves. */}
        <g
          style={{
            opacity: t(frame, 22, 25),
            translate: `0px ${interpolate(land, [0, 1], [-70, 0])}px`,
            scale: `${interpolate(frame, [33, 36, 40], [1, 1.05, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })} ${interpolate(frame, [33, 36, 40], [1, 0.93, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })}`,
            transformOrigin: '500px 640px',
          }}
        >
          <ellipse cx="500" cy="640" rx="86" ry="30" fill={ink} />
          <path d="M418 626 C 418 560 582 560 582 626 C 560 640 440 640 418 626 Z" fill={ORANGE} />
          <path d="M440 600 C 470 585 530 585 560 600" stroke={paper} strokeWidth="6" opacity="0.6" />
        </g>
        {[
          [476, 566, 40],
          [500, 558, 42],
          [524, 566, 44],
          [512, 548, 46],
        ].map(([x, y, at]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="10" fill={ink} style={{ scale: t(frame, at, at + 7), transformOrigin: `${x}px ${y}px` }} />
        ))}
        <g style={{ scale: t(frame, 42, 54), transformOrigin: '556px 560px' }}>
          <path d="M556 560 C 560 520 600 500 620 494 C 616 520 596 552 556 560 Z" fill={ORANGE} />
          <path d="M556 560 C 548 530 556 500 574 482 C 584 508 578 540 556 560 Z" fill={ink} />
        </g>

        {/* Circuit lines grow out of the plate and end in nodes. */}
        {TRACES.map(([d, nx, ny, k, at]) => (
          <g key={d}>
            <path d={d} stroke={color(k)} strokeWidth="12" {...draw(t(frame, at, at + 16, MOVE))} />
            <circle
              cx={nx}
              cy={ny}
              r="14"
              stroke={color(k)}
              strokeWidth="10"
              fill={paper}
              style={{ scale: t(frame, at + 13, at + 20), transformOrigin: `${nx}px ${ny}px` }}
            />
          </g>
        ))}

        {/* The chef's hat, drawn in one stroke around the traces. */}
        <path
          d="M335 470 V350 C 270 340 262 250 330 230 C 330 150 430 125 470 175 C 500 118 600 122 618 178 C 680 140 760 205 705 268 C 745 300 722 352 665 350 V470"
          stroke={ORANGE}
          strokeWidth="22"
          {...draw(t(frame, 60, 86, MOVE))}
        />
      </svg>

      {/* Wordmark: FUDDO rises letter by letter, "-AI" follows in orange, the dot drops into the second O. */}
      <div
        style={{
          position: 'absolute',
          top: 815,
          left: 0,
          right: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 18,
          fontFamily: font,
        }}
      >
        <div style={{ display: 'flex', fontSize: 104, fontWeight: 800, letterSpacing: '0.005em', lineHeight: 1, color: ink }}>
          {'FUDDO-AI'.split('').map((ch, i) => {
            const at = 84 + i * (i < 5 ? 3 : 2) + (i >= 5 ? 4 : 0)
            const p = t(frame, at, at + 12)
            return (
              <span
                key={i}
                style={{
                  position: 'relative',
                  display: 'inline-block',
                  color: i >= 5 ? ORANGE : ink,
                  opacity: p,
                  translate: `0px ${interpolate(p, [0, 1], [28, 0])}px`,
                }}
              >
                {ch}
                {i === 4 ? (
                  <span
                    style={{
                      position: 'absolute',
                      left: '50%',
                      top: '50%',
                      width: 22,
                      height: 22,
                      marginLeft: -11,
                      marginTop: -11,
                      borderRadius: 11,
                      background: ORANGE,
                      opacity: t(frame, 104, 108),
                      translate: `0px ${interpolate(t(frame, 104, 114, Easing.bezier(0.34, 1.5, 0.64, 1)), [0, 1], [-60, 0])}px`,
                    }}
                  />
                ) : null}
              </span>
            )
          })}
        </div>
        <div style={{ fontFamily: 'system-ui, sans-serif', fontSize: 34, fontWeight: 500, color: ink, opacity: 0.7 * t(frame, 108, 120) }}>
          AI Plating Studio
        </div>
      </div>
    </AbsoluteFill>
  )
}
