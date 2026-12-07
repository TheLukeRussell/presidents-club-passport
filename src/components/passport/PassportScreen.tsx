// The Passport screen: the book for one rep, the page controls under it, and
// the stamp detail slip. The page lives in the URL (?page=4), so a link can
// open straight to an activity's page. The book can be picked up and tilted
// too (see useTilt.ts).

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { track } from '../../analytics/posthog'
import { usePassportViewed } from '../../analytics/usePassportViewed'
import { ACTIVITIES, type Activity, type SlotActivity } from '../../config'
import { activityTypeOf, analyticsType } from '../../data/activity-types'
import {
  BACK_COVER,
  CHECKLIST_PAGE,
  DATA_PAGE,
  GROWTH_PAGE,
  PAGES,
  QUOTA_PAGE,
  SPONSORS_PAGE,
  pageForActivity,
  pageForView,
  pagesInView,
  parsePage,
  viewCount,
  viewForPage,
  viewLabel,
} from '../../lib/book'
import { findRep } from '../../lib/model'
import { landingKey } from '../../lib/demo'
import { useApp } from '../../state/AppState'
import { useReducedMotion, useSpread } from '../../state/useMedia'
import { ActivityPage } from './ActivityPage'
import { BackCover } from './BackCover'
import { Book } from './Book'
import { ChecklistPage } from './ChecklistPage'
import { Cover } from './Cover'
import { DataPage } from './DataPage'
import { NotesPage } from './NotesPage'
import { PassportPicker } from './PassportPicker'
import { SealPage } from './SealPage'
import { SponsorsPage } from './SponsorsPage'
import { StampDetail, type OpenStamp } from './StampDetail'
import { isPinchZoomed, usePinchZoom } from './usePinchZoom'
import { useTilt } from './useTilt'
import './PassportScreen.css'

// How far a finger has to travel sideways before it counts as a swipe.
const SWIPE_PX = 48
// After the last stamp or seal of the six lands, a beat to read its endorsement
// before the book turns to the cover for the celebration.
const READ_MS = 1100
// Places where the arrow keys move a text cursor, so they keep them.
const TYPING = 'textarea, [contenteditable="true"], input:not([type="radio"], [type="checkbox"], [type="button"], [type="submit"], [type="reset"])'

export function PassportScreen() {
  const app = useApp()
  const { model, ctx, board, viewAs } = app.ready!
  const { repId = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const spread = useSpread()
  const reduced = useReducedMotion()
  const zoomed = usePinchZoom()
  const [detail, setDetail] = useState<OpenStamp | null>(null)
  const swipe = useRef<{ x: number; y: number; id: number } | null>(null)
  const swiped = useRef(false)
  const tilt = useTilt(reduced)
  const { ref: tiltRef, onPointerMove: onTiltMove, onLostPointerCapture: onTiltLost } = tilt

  const rep = findRep(model, repId)
  // One per activity, and stable, so a stamp moment's timer isn't restarted
  // by every re-render.
  const repEmail = rep?.email
  const { landed } = app
  const onLanded = useMemo(
    () =>
      Object.fromEntries(
        ACTIVITIES.map((a) => [
          a,
          () => {
            if (repEmail) landed(landingKey(repEmail, a))
          },
        ]),
      ) as Record<Activity, () => void>,
    [landed, repEmail],
  )
  const page = parsePage(params.get('page'))
  const view = viewForPage(page, spread)
  const last = viewCount(spread) - 1

  // In the demo you're viewing as someone, so a passport is yours or not.
  // The live passport is public and nobody signs in, so it's neither.
  usePassportViewed(rep?.id, board, app.live ? null : (viewAs?.id ?? null), page)

  // The live passport remembers the last one opened here, for the top bar's
  // Passport link and the next visit, and plays a qualified rep's cover
  // celebration the first time this browser opens it.
  const { live, openedPassport } = app
  const openId = rep?.id
  useEffect(() => {
    if (live && openId) openedPassport(openId)
  }, [live, openId, openedPassport])

  const goToView = useCallback(
    (next: number) => {
      const target = Math.max(0, Math.min(last, next))
      setParams(
        (current) => {
          const out = new URLSearchParams(current)
          const p = pageForView(target, spread)
          if (p === 0) out.delete('page')
          else out.set('page', String(p))
          return out
        },
        { replace: true },
      )
    },
    [last, setParams, spread],
  )

  // Left and right arrow keys turn pages, unless you're typing somewhere or
  // the detail slip is open. On a button, a radio or a select (the demo
  // panel, the passport picker) they still turn pages, and preventDefault
  // stops them from changing the choice or the rep on the way.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (detail || event.altKey || event.metaKey || event.ctrlKey) return
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
      const target = event.target as HTMLElement | null
      if (target?.closest(TYPING)) return
      goToView(event.key === 'ArrowRight' ? view + 1 : view - 1)
      event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [detail, goToView, view])

  // A Record that met the sixth minimum leaves the cover's celebration to
  // play. Once the stamp moment on the page in front of you has landed, the
  // book turns to the front cover, and it plays there (Cover.tsx). Only a
  // moment that's showing holds it back: a rep recorded from Standings gets
  // the celebration as soon as their passport opens.
  const celebrate = Boolean(repEmail && app.landing.has(landingKey(repEmail, 'qualified')))
  const showing = pagesInView(view, spread)
  const stampsPending = Boolean(
    repEmail && ACTIVITIES.some((a) => app.landing.has(landingKey(repEmail, a)) && showing.includes(pageForActivity(a))),
  )
  const cheering = celebrate && !stampsPending
  useEffect(() => {
    if (!cheering || view === 0) return
    const timer = window.setTimeout(() => goToView(0), reduced ? 0 : READ_MS)
    return () => window.clearTimeout(timer)
  }, [cheering, view, goToView, reduced])
  const onCelebrated = useCallback(() => {
    if (repEmail) landed(landingKey(repEmail, 'qualified'))
  }, [landed, repEmail])

  // A checklist row turns to its page and puts focus on that page, not on
  // whichever page of the spread comes first. When the page is already
  // showing, focus goes there now.
  const focusPage = useRef<number | null>(null)
  const takeFocusPage = useCallback(() => {
    const page = focusPage.current
    focusPage.current = null
    return page
  }, [])
  const goToPage = (target: number) => {
    if (viewForPage(target, spread) !== view) {
      focusPage.current = target
      goToView(viewForPage(target, spread))
      return
    }
    const page = document.querySelector<HTMLElement>(`.book__slot .book__sheet > [data-folio="${target}"]`)
    if (!page) return
    page.tabIndex = -1
    page.focus({ preventScroll: true })
  }

  if (!rep) {
    return (
      <div className="container">
        <section className="passport-missing" aria-labelledby="missing-title">
          <h1 id="missing-title" className="passport-missing__title">
            No passport for “{repId}”
          </h1>
          <p>
            That rep ID isn’t in the passport data. It may have a typo, or {app.live ? 'the attendance import may not have added the rep yet' : 'the rep may not be on the sheet'}.
          </p>
          <p>
            <Link to="/standings">Find them on the standings</Link>
            {viewAs && viewAs.id !== repId ? (
              <>
                {' '}
                or <Link to={`/passport/${viewAs.id}`}>open {viewAs.name}’s passport</Link>
              </>
            ) : null}
            .
          </p>
        </section>
      </div>
    )
  }

  const row = board.find((r) => r.rep.id === rep.id)!
  const { stats } = row
  const landing = (activity: Activity) => app.landing.has(landingKey(rep.email, activity))

  const render = (p: number, still: boolean) => {
    if (p === 0) {
      // Until the celebration plays, the cover keeps its blind ring, even on
      // the turning leaf, so the seal arrives with the burst and not before.
      const playing = cheering && !still
      return (
        <Cover
          rep={rep}
          qualified={stats.qualified && (!celebrate || playing)}
          celebrating={playing}
          onCelebrated={onCelebrated}
          still={still}
          onOpen={() => goToView(viewForPage(DATA_PAGE, spread))}
        />
      )
    }
    if (p === 1) return <NotesPage />
    if (p === BACK_COVER) return <BackCover rep={rep} still={still} onFront={() => goToView(0)} />
    if (p === DATA_PAGE) return <DataPage rep={rep} row={row} repCount={board.length} ctx={ctx} />
    if (p === SPONSORS_PAGE) return <SponsorsPage />
    if (p === CHECKLIST_PAGE) {
      // activity_clicked: a checklist row, the one place an activity is a
      // button. Named by the stamp type its minimum counts, the same names
      // as Supabase's activities.type, or growth_target for the supplier
      // growth target, which has a table of its own.
      const onGo = (target: number) => {
        const activity = PAGES[target - 1]?.activity
        if (activity) {
          const progress = stats.progress[activity]
          track('activity_clicked', {
            activity_type: analyticsType(activity, 'in person'),
            counted: progress.counted,
            minimum: progress.minimum,
            met: progress.met,
            from: 'checklist',
          })
        }
        goToPage(target)
      }
      return <ChecklistPage rep={rep} stats={stats} ctx={ctx} still={still} onGo={onGo} />
    }
    if (p === QUOTA_PAGE || p === GROWTH_PAGE) {
      const result = p === QUOTA_PAGE ? 'quota' : 'growth'
      return <SealPage result={result} rep={rep} stats={stats} landing={landing(result)} onLanded={onLanded[result]} still={still} />
    }
    const activity = PAGES[p - 1].activity as SlotActivity
    return (
      <ActivityPage
        page={p}
        activity={activity}
        rep={rep}
        stats={stats}
        ctx={ctx}
        landing={landing(activity)}
        onLanded={onLanded[activity]}
        onOpen={(stamp, number) => {
          // stamp_viewed: the detail slip opens. What kind of stamp it is and
          // where it sits, not who has it or what the event was.
          track('stamp_viewed', {
            activity_type: activityTypeOf(activity, stamp.format),
            stamp_number: number,
            page: p,
          })
          setDetail({ stamp, number })
        }}
        still={still}
      />
    )
  }

  // The click a swipe or a tilt leaves behind arrives right away. Swallow it
  // so a slot doesn't open, and if none comes, forget about it so the next
  // real tap still works.
  const swallowClick = () => {
    swiped.current = true
    window.setTimeout(() => (swiped.current = false), 350)
  }

  // Swipes: track one pointer, and on release decide if it was a sideways
  // drag. The same pointer can pick the book up and tilt it (useTilt), and a
  // tilt is never a swipe.
  const onPointerDown = (event: PointerEvent) => {
    swiped.current = false
    tilt.onPointerDown(event)
    if (event.pointerType === 'mouse') return
    swipe.current = { x: event.clientX, y: event.clientY, id: event.pointerId }
  }
  const onPointerUp = (event: PointerEvent) => {
    const start = swipe.current
    swipe.current = null
    if (tilt.onPointerUp(event)) {
      swallowClick()
      return
    }
    if (!start || start.id !== event.pointerId) return
    // Pinched in, a sideways drag is someone panning across a stamp.
    if (isPinchZoomed()) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return
    swallowClick()
    goToView(dx < 0 ? view + 1 : view - 1)
  }

  return (
    <div className={`passport container${spread && (view === 0 || view === last) ? ' is-closed' : ''}${zoomed ? ' is-zoomed' : ''}`}>
      <h1 className="visually-hidden">{rep.name}’s passport</h1>
      <PassportPicker model={model} rep={rep} page={page} />
      <div
        ref={tiltRef}
        className="passport__stage"
        onPointerDown={onPointerDown}
        onPointerMove={onTiltMove}
        onPointerUp={onPointerUp}
        onPointerCancel={(event) => {
          swipe.current = null
          tilt.onPointerCancel(event)
        }}
        onLostPointerCapture={onTiltLost}
        onClickCapture={(event) => {
          if (swiped.current) {
            event.preventDefault()
            event.stopPropagation()
            swiped.current = false
          }
        }}
      >
        <Book view={view} spread={spread} reduced={reduced} render={render} takeFocusPage={takeFocusPage} />
      </div>

      {/* At either end the button stays focusable (aria-disabled, not
          disabled), so keyboard focus doesn't fall off the page. */}
      <nav className="passport__controls" aria-label="Pages">
        <button
          type="button"
          className="passport__turn"
          onClick={() => view > 0 && goToView(view - 1)}
          aria-disabled={view === 0 || undefined}
          aria-label="Previous page"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15 5 8 12l7 7" />
          </svg>
        </button>
        <p className="passport__where" aria-live="polite">
          {viewLabel(view, spread)}
        </p>
        <button
          type="button"
          className="passport__turn"
          onClick={() => view < last && goToView(view + 1)}
          aria-disabled={view === last || undefined}
          aria-label="Next page"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m9 5 7 7-7 7" />
          </svg>
        </button>
      </nav>

      <StampDetail open={detail} model={model} rep={rep} onClose={() => setDetail(null)} />
    </div>
  )
}
