// One slot on an activity page. A stamp the rep earned is a button that
// opens its detail slip. A slot still to fill is a dashed outline that says
// so. Neither names an event, a supplier, a date or a place: the passport
// only shows how many of each a rep has done.

import { ACTIVITY_NAMES } from '../../config'
import type { Stamp as StampData } from '../../lib/model'
import { stampLook } from '../../lib/stamps'
import { Stamp } from './Stamp'
import { Stamper } from './Stamper'
import './StampSlot.css'

interface Props {
  stamp: StampData | null // null for a slot that's still needed
  // Which stamp this is on the page, from 1.
  number: number
  repEmail: string
  // True while today's stamp is coming down on this slot.
  landing: boolean
  onOpen: (stamp: StampData, number: number) => void
  focusable: boolean
}

// The small line under a stamp: how a training was held, and that a Hub
// course is done online. A training with no format reads Virtual, since
// that's how the minimum counts it.
function stampCaption(stamp: StampData): string {
  switch (stamp.activity) {
    case 'training':
      return stamp.format === 'in person' ? 'In person' : 'Virtual'
    case 'hub':
      return 'Online course'
    default:
      return 'In person'
  }
}

// The button's name: which stamp it is and how it was done, then what it
// does. "Supplier trainings, stamp 2, in person. Show details"
function stampLabel(stamp: StampData, number: number): string {
  return `${ACTIVITY_NAMES[stamp.activity]}, stamp ${number}, ${stampCaption(stamp).toLowerCase()}. Show details`
}

// An empty stamp's worth of room, so a slot is the same size stamped or not
// and recording never makes the page grow.
const ROOM = (
  <span className="slot__stamp slot__room" aria-hidden="true">
    <svg className="stamp" viewBox="0 0 140 110" />
  </span>
)

export function StampSlot({ stamp, number, repEmail, landing, onOpen, focusable }: Props) {
  if (!stamp) {
    return (
      <div className="slot slot--empty">
        {ROOM}
        {/* A blank caption line, so it lines up with a stamped slot. */}
        <span className="slot__caption" aria-hidden="true">
          {'\u00a0'}
        </span>
        <span className="slot__needed">Still needed</span>
      </div>
    )
  }
  // The stamper uses the same ink and lands at the same tilt as the stamp.
  const look = stampLook(stamp.activity, repEmail, stamp.id)
  return (
    <button
      type="button"
      className={`slot slot--stamped${landing ? ' is-landing' : ''}`}
      onClick={() => onOpen(stamp, number)}
      aria-label={stampLabel(stamp, number)}
      tabIndex={focusable ? 0 : -1}
      data-stamp={stamp.id}
    >
      <span className="slot__stamp">
        <Stamp stamp={stamp} repEmail={repEmail} landing={landing} />
        {landing && <Stamper ink={look.ink} tilt={look.rotate} />}
      </span>
      <span className="slot__caption">{stampCaption(stamp)}</span>
    </button>
  )
}
