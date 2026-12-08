// Page 9, on the left of the last spread: the President’s Club checklist.
// All six minimums in one place, each a row that turns to its own page,
// with a tick once it's met. Once all six are in, a big QUALIFIED entry
// stamp is on the page.

import { ACTIVITIES, ACTIVITY_NAMES, CLUB_EXPRESS, MINIMUMS, PROGRAM_YEAR, type Activity } from '../../config'
import { CHECKLIST_PAGE, pageForActivity } from '../../lib/book'
import { lineMessage, progressLabel, resultsWhen } from '../../lib/messages'
import type { Rep } from '../../lib/model'
import type { Context, RepStats } from '../../lib/rules'
import { Page } from './Page'
import './VisaPage.css'
import './ChecklistPage.css'

interface Props {
  rep: Rep
  stats: RepStats
  ctx: Context
  onGo: (page: number) => void
  still: boolean
}

// What each minimum takes, under its name.
function takes(activity: Activity): string {
  const n = MINIMUMS[activity]
  switch (activity) {
    case 'training':
      return `${n} in person, any supplier`
    case 'fair':
      return `${n} supplier fairs`
    case 'hub':
      return `${n} supplier courses on the Hub`
    case 'club':
      return n === CLUB_EXPRESS.length ? 'Both events' : `${n} events`
    case 'quota':
      return 'Hit it for the gold seal'
    case 'growth':
      return 'Met, as the supplier reports it'
  }
}

// "December 31, 2027" stays on one line.
const keepDate = (text: string) => text.replace(/ ([A-Z][a-z]+) (\d{1,2}), (\d{4})$/, ' $1\u00a0$2,\u00a0$3')

// "3 of 4 in person" may wrap, but only between the count and "in person".
const keepTogether = (text: string) => text.replace(/(\d) of (\d)/, '$1\u00a0of\u00a0$2').replace('in person', 'in\u00a0person')

export function ChecklistPage({ stats, ctx, onGo, still }: Props) {
  const { qualified } = stats
  const message = lineMessage(stats, ctx)
  const when = resultsWhen(stats, true)
  let note: { head?: string; sub: string } | null = null
  if (stats.outOfReach.length) note = message
  else if (!qualified && stats.activitiesDone) note = { head: 'On track', sub: `All four activities done. ${keepDate(when)}.` }
  else if (!qualified) note = { sub: `Meet all six to qualify.${when ? ` ${keepDate(when)}.` : ''}` }

  return (
    <Page kind="visa" label="President’s Club checklist" folio={CHECKLIST_PAGE} className="checklist">
      <header className="checklist__head">
        <h2 className="checklist__title">President’s Club {PROGRAM_YEAR}</h2>
        <p className="checklist__count">
          {stats.met} of {ACTIVITIES.length} met
        </p>
      </header>

      <ul className="checklist__list">
        {ACTIVITIES.map((activity) => {
          const p = stats.progress[activity]
          const done = p.met
          const lost = !done && !p.reachable
          const progress = progressLabel(p)
          const page = pageForActivity(activity)
          // The results' progress already says Achieved or Met, so they
          // skip the ", met".
          const state = done ? (activity === 'quota' || activity === 'growth' ? '' : ', met') : lost ? ', out of reach' : ''
          return (
            <li key={activity}>
              <button
                type="button"
                className={`checklist__row${done ? ' is-met' : ''}${lost ? ' is-lost' : ''}`}
                onClick={() => onGo(page)}
                tabIndex={still ? -1 : undefined}
                aria-label={`${ACTIVITY_NAMES[activity]}: ${progress}${state}. Go to page ${page}`}
              >
                <span className="checklist__tick" aria-hidden="true">
                  <svg viewBox="0 0 24 24">
                    {done ? <path d="m6.5 12.5 3.5 3.5 7.5-8" /> : lost ? <path d="m8 8 8 8m0-8-8 8" /> : null}
                  </svg>
                </span>
                <span className="checklist__what">
                  <span className="checklist__name">{ACTIVITY_NAMES[activity]}</span>
                  <span className="checklist__takes">{takes(activity)}</span>
                </span>
                <span className="checklist__progress">{keepTogether(progress)}</span>
                <svg className="checklist__go" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="m9 5 7 7-7 7" />
                </svg>
              </button>
            </li>
          )
        })}
      </ul>

      {/* The note and the stamp share one cell, so the stamp's room is
          always kept and qualifying never makes the book grow. */}
      <div className="checklist__foot">
        {note && (
          <div className={`checklist__note${stats.outOfReach.length ? ' is-lost' : ''}`}>
            {note.head && <p className="checklist__note-head">{note.head}</p>}
            <p>{note.sub}</p>
          </div>
        )}
        <svg
          className={`checklist__stamp${qualified ? '' : ' is-waiting'}`}
          viewBox="0 0 300 124"
          role={qualified ? 'img' : undefined}
          aria-label={qualified ? `Qualified for President’s Club ${PROGRAM_YEAR}` : undefined}
          aria-hidden={qualified ? undefined : true}
        >
          <rect x={4} y={4} width={292} height={116} rx={6} className="checklist__stamp-heavy" />
          <rect x={12} y={12} width={276} height={100} rx={3} className="checklist__stamp-light" />
          {/* The year sits at the bottom, the same as under every stamp, so the
              top line is the club alone, spaced out to the same width. */}
          <text x={150} y={36} textAnchor="middle" className="checklist__stamp-small" textLength={200} lengthAdjust="spacing">
            PRESIDENT’S CLUB
          </text>
          <text x={150} y={80} textAnchor="middle" className="checklist__stamp-big" textLength={248} lengthAdjust="spacingAndGlyphs">
            QUALIFIED
          </text>
          <text x={150} y={102} textAnchor="middle" className="checklist__stamp-small">
            {PROGRAM_YEAR}
          </text>
        </svg>
      </div>
    </Page>
  )
}
