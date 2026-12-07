// One stamp: a shape in its ink, tilted a little, with an emblem for the
// kind of stamp in the middle (a presentation easel for a training, a market
// stall for a fair, a laptop and mortarboard for a Hub course, a locomotive
// for Club Express), its name under that, and the program year at the foot.
// No supplier, event, date or place: the passport only counts what a rep has
// done, so the emblem is what makes each kind its own. Drawn as SVG so the
// shape, the emblem, the text and the tilt all scale together.

import { useEffect, useLayoutEffect, useRef, type CSSProperties } from 'react'
import { FISCAL_YEAR, type Activity } from '../../config'
import type { Stamp as StampData } from '../../lib/model'
import { stampLook, type StampShape } from '../../lib/stamps'
import './Stamp.css'

interface Props {
  stamp: StampData
  repEmail: string
  landing?: boolean
}

const W = 140
const H = 110
// How far above the stamp the stamper starts its swing, in pixels, so it
// should be on screen too when the stamp lands.
const STAMPER_ROOM = 110
// A little air between the endorsement and the sticky page bar.
const BAR_GAP = 8

// Bold Gotham or Helvetica capitals average about two thirds of an em wide.
// Close enough to pick a size; the effect below measures the real thing and
// squeezes anything that still spills.
const CHAR = 0.64

// The biggest size, no bigger than max and no smaller than min, that fits a
// line of capitals into room.
const fitSize = (text: string, room: number, max: number, min: number) => Math.min(max, Math.max(min, room / (text.length * CHAR)))

interface Line {
  text: string
  y: number
  size: number
  room: number
  kind: 'name' | 'sub'
}

interface Layout {
  // The emblem's centre and size, in the stamp's 140 by 110 units.
  icon: { cy: number; size: number }
  // The name, on one line or two, then the year.
  lines: Line[]
  // How far the short rules either side of the year reach from the middle,
  // or null where the shape is too narrow down there for them.
  rules: number | null
}

const name = (text: string, y: number, room: number, max: number, min = 11): Line => ({ text, y, room, size: fitSize(text, room, max, min), kind: 'name' })
const year = (y: number, size: number, room: number): Line => ({ text: FISCAL_YEAR, y, size, room, kind: 'sub' })

// The widest a training's name can run in each of its shapes, where the name
// sits, a little under the middle. Round, angled and pointed shapes are
// narrower there than a rectangle.
const TRAINING_ROOM: Partial<Record<StampShape, number>> = { circle: 78, rect: 108, oval: 92, hexagon: 96, ticket: 104, octagon: 100 }
// How far the year's rules reach in each training shape, down near its foot.
const TRAINING_RULES: Partial<Record<StampShape, number>> = { circle: 31, rect: 44, oval: 34, hexagon: 38, ticket: 42, octagon: 40 }

// Each kind's emblem, name and year, placed so nothing crowds a point, a
// notch or the narrow end of a shape. The emblem is the biggest thing on the
// stamp: with no supplier or date, it's what makes each kind its own.
// Trainings take one of six shapes (lib/stamps.ts); the other three kinds
// always have their own.
function layoutFor(activity: Activity, shape: StampShape): Layout {
  switch (activity) {
    case 'fair':
      // A ribbon with notched ends: wide, but short top to bottom, so the
      // emblem is a little smaller and the name a little smaller again.
      return { icon: { cy: 35, size: 34 }, lines: [name('SUPPLIER FAIR', 67, 94, 14, 12), year(82, 11, 40)], rules: 30 }
    case 'hub':
      // A crest that narrows to a point: the year sits in the point, with no
      // room for rules beside it.
      return { icon: { cy: 34, size: 38 }, lines: [name('HUB COURSE', 67, 84, 15, 12), year(82, 11, 40)], rules: null }
    case 'club':
      // A diamond on its point is narrow top and bottom, so the name runs
      // across its wide middle on one line, and the year sits small in the
      // narrowing below with no rules.
      return { icon: { cy: 37, size: 34 }, lines: [name('CLUB EXPRESS', 67, 86, 12, 11), year(81, 9.5, 36)], rules: null }
    case 'quota':
    case 'growth':
      // Never drawn: the results get seals, not stamps.
      return { icon: { cy: 33, size: 40 }, lines: [name(activity === 'quota' ? 'QUOTA' : 'GROWTH', 70, 100, 16), year(88, 12, 40)], rules: 36 }
    case 'training':
      return {
        icon: { cy: 33, size: 40 },
        lines: [name('TRAINING', 70, TRAINING_ROOM[shape] ?? 92, 16, 12), year(88, 12, 40)],
        rules: TRAINING_RULES[shape] ?? 34,
      }
  }
}

// The emblems, each drawn on a 24-unit grid in strokes, like the stamps'
// own outlines, with a few solid areas the way a rubber stamp has them. They
// take the ink and the tilt with everything else.
function Icon({ activity }: { activity: Activity }) {
  switch (activity) {
    case 'training':
      // A presentation easel with a chart that climbs to an arrowhead.
      return (
        <>
          <rect x="2" y="2.5" width="20" height="2.4" rx=".6" className="stamp__fill" />
          <path d="M3.5 4.9v9.6h17V4.9" />
          <path d="M12 14.5v2.5M8 22l4-5 4 5" />
          <path d="M6.5 12.5 10 9l2.5 2 4.5-4.5" />
          <path d="m19.2 4.8-.2 4.6-4.4-4.4z" className="stamp__fill" />
        </>
      )
    case 'fair':
      // A fair's big striped tent, a pennant flying from its peak.
      return (
        <>
          <path d="M12 5V1l3.4 1.1L12 3.2" className="stamp__fill" />
          <path d="M12 5 2.5 11h19z" />
          <path d="M12 5 2.5 11h4.75zM12 5v6h4.75z" className="stamp__fill" />
          <path d="M4 11v10h16V11" />
          <path d="M9.5 21v-4.5a2.5 2.5 0 0 1 5 0V21" />
          <path d="M1.5 21h21" />
        </>
      )
    case 'hub':
      // A laptop with a mortarboard on its screen: a course, done online.
      return (
        <>
          <rect x="4.5" y="3.5" width="15" height="11" rx="1" />
          <path d="M2.5 19h19l-1.5-4.5h-16z" />
          <path d="M12 5.8 6.8 8.2l5.2 2.4 5.2-2.4z" className="stamp__fill" />
          <path d="M9.3 9.4v2.2c1.7 1 3.7 1 5.4 0V9.4" />
          <path d="M17.2 8.2v3.3" />
        </>
      )
    case 'club':
      // A steam locomotive heading left, with a puff of steam: the Express.
      return (
        <>
          <path d="M14 6.5h7v9.5h-7z" />
          <rect x="12.8" y="4.9" width="9.6" height="2" rx=".5" className="stamp__fill" />
          <path d="M16 8.5h3v3h-3z" />
          <path d="M5 10.5h9V16H5a1.5 1.5 0 0 1-1.5-1.5V12A1.5 1.5 0 0 1 5 10.5z" />
          <path d="M6.6 10.5V7.2h2.8v3.3z" className="stamp__fill" />
          <path d="M3.5 16 1.5 19.5h3" />
          <path d="M3 16h19" />
          <circle cx="7.5" cy="19" r="2" />
          <circle cx="12.5" cy="19" r="2" />
          <circle cx="18" cy="18.5" r="2.5" />
          <circle cx="18" cy="18.5" r=".8" className="stamp__fill" />
          <circle cx="6.5" cy="4" r="1.3" />
          <circle cx="3.6" cy="2.4" r=".9" />
        </>
      )
    default:
      return null
  }
}

function Shape({ shape }: { shape: StampShape }) {
  switch (shape) {
    case 'circle':
      return (
        <>
          <circle cx={70} cy={55} r={54} className="stamp__line--heavy" />
          <circle cx={70} cy={55} r={48} className="stamp__line--light" />
        </>
      )
    case 'rect':
      return (
        <>
          <rect x={3} y={6} width={134} height={98} rx={3} className="stamp__line--heavy" />
          <rect x={9} y={12} width={122} height={86} rx={1} className="stamp__line--light" />
        </>
      )
    case 'oval':
      return (
        <>
          <ellipse cx={70} cy={55} rx={66} ry={51} className="stamp__line--heavy" />
          <ellipse cx={70} cy={55} rx={60} ry={45} className="stamp__line--light" />
        </>
      )
    case 'hexagon':
      return (
        <>
          <polygon points="36,4 104,4 137,55 104,106 36,106 3,55" className="stamp__line--heavy" />
          <polygon points="39,10 101,10 130,55 101,100 39,100 10,55" className="stamp__line--light" />
        </>
      )
    case 'ticket':
      // A rectangle with the corners bitten out, like an admission ticket.
      return (
        <>
          <path d="M14 5 H126 A9 9 0 0 0 135 14 V96 A9 9 0 0 0 126 105 H14 A9 9 0 0 0 5 96 V14 A9 9 0 0 0 14 5 Z" className="stamp__line--heavy" />
          <path d="M16 11 H124 A6 6 0 0 0 129 16 V94 A6 6 0 0 0 124 99 H16 A6 6 0 0 0 11 94 V16 A6 6 0 0 0 16 11 Z" className="stamp__line--light" />
        </>
      )
    case 'octagon':
      return (
        <>
          <polygon points="40,3 100,3 137,32 137,78 100,107 40,107 3,78 3,32" className="stamp__line--heavy" />
          <polygon points="42,9 98,9 131,35 131,75 98,101 42,101 9,75 9,35" className="stamp__line--light" />
        </>
      )
    case 'banner':
      // A ribbon with a V cut into each end, for supplier fairs.
      return (
        <>
          <path d="M3 12 H137 L121 55 L137 98 H3 L19 55 Z" className="stamp__line--heavy" />
          <path d="M11.6 18 H128.4 L114.6 55 L128.4 92 H11.6 L25.4 55 Z" className="stamp__line--light" />
        </>
      )
    case 'shield':
      // A crest, for Hub courses.
      return (
        <>
          <path d="M8 6 H132 V44 C132 74 104 94 70 106 C36 94 8 74 8 44 Z" className="stamp__line--heavy" />
          <path d="M14 12 H126 V44 C126 70 100 88 70 99 C40 88 14 70 14 44 Z" className="stamp__line--light" />
        </>
      )
    case 'diamond':
      // On its point, for Club Express.
      return (
        <>
          <polygon points="70,3 137,55 70,107 3,55" className="stamp__line--heavy" />
          <polygon points="70,11 129,55 70,99 11,55" className="stamp__line--light" />
        </>
      )
  }
}

export function Stamp({ stamp, repEmail, landing = false }: Props) {
  const look = stampLook(stamp.activity, repEmail, stamp.id)
  const { icon, lines, rules } = layoutFor(stamp.activity, look.shape)
  const yearLine = lines.find((l) => l.kind === 'sub')
  const ref = useRef<SVGSVGElement>(null)
  const words = lines.map((l) => l.text).join('|')

  // Measure every line once it's drawn. Anything wider than its room gets
  // squeezed to fit with textLength, so a long name or a wider fallback font
  // never runs over the stamp's border. Runs again once web fonts settle.
  useLayoutEffect(() => {
    const svg = ref.current
    if (!svg) return
    const fit = () => {
      for (const text of svg.querySelectorAll<SVGTextElement>('text[data-room]')) {
        text.removeAttribute('textLength')
        text.removeAttribute('lengthAdjust')
        const room = Number(text.dataset.room)
        if (text.getComputedTextLength() > room) {
          text.setAttribute('textLength', String(room))
          text.setAttribute('lengthAdjust', 'spacingAndGlyphs')
        }
      }
    }
    fit()
    let live = true
    document.fonts?.ready.then(() => live && fit())
    return () => {
      live = false
    }
  }, [words])

  // Make sure the stamp is on screen when it lands, with room above it for
  // the stamper coming down, and the endorsement that writes in under it a
  // moment later too, both clear of the sticky page bar on a phone. A jump,
  // not a smooth scroll, and only when it's needed: centring a stamp that
  // was already in view made the page lurch as the stamper arrived. On a
  // short screen (200% zoom, a phone on its side) the endorsement used to
  // land under the bar.
  useEffect(() => {
    const el = ref.current
    if (!landing || !el) return
    const box = el.getBoundingClientRect()
    const bar = document.querySelector('.passport__controls')
    const floor = Math.min(window.innerHeight, bar && getComputedStyle(bar).position === 'sticky' ? bar.getBoundingClientRect().top - BAR_GAP : Infinity)
    const note = el.closest('.page')?.querySelector('.visa__endorse')
    const top = box.top - STAMPER_ROOM
    const bottom = Math.max(box.bottom, note?.getBoundingClientRect().bottom ?? -Infinity)
    if (top >= 0 && bottom <= floor) return
    // All of it fits: scroll just far enough. Stamp and endorsement fit but
    // not the stamper's full swing: sit the endorsement on the bar and give
    // the stamper what's left. Neither: the stamp wins.
    if (bottom - top <= floor) window.scrollBy(0, top < 0 ? top : bottom - floor)
    else if (bottom - box.top <= floor) window.scrollBy(0, bottom - floor)
    else el.scrollIntoView({ block: 'center' })
  }, [landing])

  return (
    <svg
      ref={ref}
      className={`stamp stamp--ink-${look.ink} stamp--${look.shape}${landing ? ' is-landing' : ''}`}
      viewBox={`0 0 ${W} ${H}`}
      style={{ '--tilt': `${look.rotate}deg` } as CSSProperties}
      aria-hidden="true"
    >
      <g className="stamp__shape">
        <Shape shape={look.shape} />
      </g>
      <g className="stamp__icon" transform={`translate(${W / 2 - icon.size / 2} ${icon.cy - icon.size / 2}) scale(${icon.size / 24})`}>
        <Icon activity={stamp.activity} />
      </g>
      {lines.map((line, i) => (
        <text
          key={i}
          x={W / 2}
          y={line.y}
          className={line.kind === 'name' ? 'stamp__name' : 'stamp__sub'}
          style={{ fontSize: line.size }}
          textAnchor="middle"
          data-room={line.room}
        >
          {line.text}
        </text>
      ))}
      {/* Short rules either side of the year, clear of its digits. */}
      {rules !== null && yearLine && (
        <>
          <line x1={W / 2 - rules} x2={W / 2 - 20} y1={yearLine.y - yearLine.size * 0.36} y2={yearLine.y - yearLine.size * 0.36} className="stamp__line--light" />
          <line x1={W / 2 + 20} x2={W / 2 + rules} y1={yearLine.y - yearLine.size * 0.36} y2={yearLine.y - yearLine.size * 0.36} className="stamp__line--light" />
        </>
      )}
    </svg>
  )
}
