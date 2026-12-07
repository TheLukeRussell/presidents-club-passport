// Details for one stamp, opened by tapping it: what kind it is, how it was
// done, and what it counts toward. No event, supplier, date or place: the
// passport only keeps counts. A native <dialog>, so focus, Escape and the
// backdrop come for free, and you never leave the page.

import { useEffect, useRef } from 'react'
import { MINIMUMS, type Activity } from '../../config'
import { firstName } from '../../lib/format'
import { stampsOf, type Model, type Rep, type Stamp } from '../../lib/model'
import './StampDetail.css'

// The stamp that's open, and which one it is on its page, from 1.
export interface OpenStamp {
  stamp: Stamp
  number: number
}

interface Props {
  open: OpenStamp | null
  model: Model
  rep: Rep
  onClose: () => void
}

const KINDS: Record<Activity, string> = {
  training: 'Supplier training',
  fair: 'Supplier fair',
  hub: 'Hub course',
  club: 'Club Express',
  quota: 'Sales growth quota',
  growth: 'Supplier growth target',
}

// What the minimum counts, for the status line.
const COUNTS: Record<Activity, string> = {
  training: 'in-person trainings',
  fair: 'supplier fairs',
  hub: 'Hub courses',
  club: 'Club Express events',
  quota: 'quota',
  growth: 'growth target',
}

// A training with no format reads Virtual everywhere, since only an
// in-person one counts toward the minimum.
function format(stamp: Stamp): string {
  if (stamp.activity === 'hub') return 'Online, on the Hub'
  if (stamp.activity === 'training' && stamp.format !== 'in person') return 'Virtual'
  return 'In person'
}

// One line on what this stamp counts toward. A virtual training still earns
// a stamp, and anything past the minimum still adds to the total that
// breaks ties on Standings.
function statusOf(model: Model, rep: Rep, stamp: Stamp): string {
  const { activity } = stamp
  if (activity === 'quota') return 'Quota hit.'
  if (activity === 'training' && stamp.format !== 'in person') {
    return 'A virtual training earns a stamp, but the minimum counts in-person sessions only.'
  }
  const min = MINIMUMS[activity]
  const counted = stampsOf(model, rep).filter((s) => s.activity === activity && (activity !== 'training' || s.format === 'in person'))
  const place = counted.findIndex((s) => s.id === stamp.id)
  if (place >= min) {
    return `An extra: ${firstName(rep.name)} already had the ${min} ${COUNTS[activity]}. It still adds to the stamp total on Standings.`
  }
  if (activity === 'training') return `In person, so it counts toward the ${min} in-person trainings.`
  if (activity === 'club') return 'Counts toward Club Express, which takes both events.'
  return `Counts toward the ${min} ${COUNTS[activity]}.`
}

export function StampDetail({ open, model, rep, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const stamp = open?.stamp ?? null

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (stamp && !dialog.open) {
      dialog.showModal()
      // Start on the heading, not Close. On a short screen (200% zoom, a
      // phone on its side) focusing Close scrolled the slip past its title.
      dialog.querySelector<HTMLElement>('#slip-title')?.focus()
      dialog.scrollTop = 0
    }
    if (!stamp && dialog.open) dialog.close()
  }, [stamp])

  // How many of this kind the rep has, so the slip can say "Stamp 2 of 5".
  const ofKind = stamp ? stampsOf(model, rep).filter((s) => s.activity === stamp.activity).length : 0

  return (
    <dialog
      ref={ref}
      className="slip"
      aria-labelledby="slip-title"
      onClose={onClose}
      // A click that lands on the dialog itself (not its contents) is a click
      // on the backdrop, so close. Not the second click of a double-click,
      // though: that's the same click that opened it, landing on the backdrop.
      onClick={(event) => {
        if (event.target === event.currentTarget && event.detail < 2) event.currentTarget.close()
      }}
    >
      {stamp && (
        <div className="slip__inner">
          <div className="slip__head">
            <h2 id="slip-title" className="slip__title" tabIndex={-1}>
              {KINDS[stamp.activity]}
            </h2>
            <p className="slip__lead">
              Stamp {open!.number} of {ofKind}
            </p>
          </div>
          <dl className="slip__facts">
            <div>
              <dt>Format</dt>
              <dd>{format(stamp)}</dd>
            </div>
            <div>
              <dt>Passport</dt>
              <dd>{rep.name}</dd>
            </div>
          </dl>
          <p className="slip__status">{statusOf(model, rep, stamp)}</p>
          <form method="dialog" className="slip__actions">
            <button type="submit" className="btn">
              Close
            </button>
          </form>
        </div>
      )}
    </dialog>
  )
}
