// One slot on an activity page. A stamp the rep earned is just the stamp on
// the page: a picture with a name for screen readers, not a button. Nothing
// opens from it; the passport only keeps counts, so there's nothing more to
// show. A slot still to fill is a dashed outline that says so. Neither names
// an event, a supplier, a date or a place.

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
}

// What a screen reader hears for a stamp: its kind and which one it is,
// "Supplier trainings, stamp 2". In person and virtual look the same, so the
// name doesn't tell them apart either; the page's count line does.
function stampLabel(stamp: StampData, number: number): string {
  return `${ACTIVITY_NAMES[stamp.activity]}, stamp ${number}`
}

// An empty stamp's worth of room, so a slot is the same size stamped or not
// and recording never makes the page grow.
const ROOM = (
  <span className="slot__stamp slot__room" aria-hidden="true">
    <svg className="stamp" viewBox="0 0 140 110" />
  </span>
)

export function StampSlot({ stamp, number, repEmail, landing }: Props) {
  if (!stamp) {
    return (
      <div className="slot slot--empty">
        {ROOM}
        <span className="slot__needed">Still needed</span>
      </div>
    )
  }
  // The stamper uses the same ink and lands at the same tilt as the stamp.
  const look = stampLook(stamp.activity, repEmail, stamp.id)
  return (
    <div className={`slot slot--stamped${landing ? ' is-landing' : ''}`} role="img" aria-label={stampLabel(stamp, number)} data-stamp={stamp.id}>
      <span className="slot__stamp">
        <Stamp stamp={stamp} repEmail={repEmail} landing={landing} />
        {landing && <Stamper ink={look.ink} tilt={look.rotate} />}
      </span>
    </div>
  )
}
