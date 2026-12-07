// App-wide state: loads the data, layers the demo's recordings on top, and
// hands the passport and standings everything they need. Screens read it with useApp().
//
// In the demo the data is the sample JSON and today is DEMO_TODAY. In the
// live passport (runtime.mode 'live') the data is every rep's counts from
// Supabase, today is the real date, and the demo's recordings are left out.
// The live passport is public: nobody signs in.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ACTIVITIES, DEMO_REP, DEMO_SEED, DEMO_SHARE, DEMO_TODAY, type Activity } from '../config'
import { loadLiveData } from '../data/live'
import { DataError, loadData } from '../data/source'
import type { PassportData } from '../data/types'
import type { Span } from '../lib/board'
import { demoGrowth, demoStamp, demoStamps, GROUP_EVENTS, landingKey, pickAttendees, pickDefaultRep } from '../lib/demo'
import { buildModel, findRep, withGrowth, withStamps, type Model, type Rep } from '../lib/model'
import { standings, type StandingRow } from '../lib/ranking'
import { repStats, type Context } from '../lib/rules'
import { todayInProgram } from '../lib/today'
import { runtime } from '../runtime'
import { celebratedBefore, lastPassport, noteCelebrated, readSaved, rememberPassport, writeSaved, type SavedDemo } from './storage'
import { track } from '../analytics/posthog'
import { analyticsType } from '../data/activity-types'

export type LoadStatus = 'loading' | 'error' | 'empty' | 'ready'
export type Preview = 'live' | 'loading' | 'empty' | 'error'

// The board as it stood just before something was recorded, so Standings can
// slide each row from where it was: the order, and who had qualified.
export interface SlideFrom {
  order: string[]
  above: ReadonlySet<string>
}

// Gaps opened on the short board with Show more, for one team filter (the
// key). Standings drops them once it changes. They live here so they're
// still open when you come back from a passport.
export interface OpenedGaps {
  key: string
  spans: Span[]
}

interface Ready {
  model: Model
  ctx: Context
  board: StandingRow[]
  // The demo: who you're viewing as (View as). The live passport: the last
  // passport opened in this browser, or null before the first one. Nobody
  // signs in there, so it's never "you".
  viewAs: Rep | null
}

// Why Record can't run for a rep right now, or null when it can.
export type RecordBlock = 'recorded' | 'has-it' | 'nothing-left' | null

interface AppValue {
  // True for the live passport (reading Supabase), false for the demo.
  live: boolean
  status: LoadStatus
  error: string | null
  retry: () => void
  ready: Ready | null
  setViewAs: (repId: string) => void
  // The live passport: a passport just opened (see PassportScreen).
  openedPassport: (repId: string) => void
  // Stamps one activity, dated today. Pass the rep whose passport is open so
  // they get the stamp; with no rep it uses whoever you're viewing as. Quota
  // is the year-end results: it seals the quota and brings in the rep's
  // supplier growth-target result too.
  record: (activity: Activity, repId?: string) => void
  recordBlock: (activity: Activity, repId?: string) => RecordBlock
  recorded: ReadonlySet<Activity> // activities recorded at least once
  reset: () => void
  undoReset: () => void
  canUndo: boolean
  storageOk: boolean
  slideFrom: SlideFrom | null
  clearSlide: () => void
  landing: ReadonlySet<string>
  landed: (key: string) => void
  openedGaps: OpenedGaps
  openGap: (key: string, span: Span) => void
  closeGaps: () => void
  preview: Preview
  setPreview: (preview: Preview) => void
}

const AppContext = createContext<AppValue | null>(null)

const UNDO_MS = 10000
const CTX: Context = { today: DEMO_TODAY }

// What came back, and the day it's measured against.
interface Loaded {
  data: PassportData
  today: string
}

// The demo's model with its recordings on top, in activity order. Emails no
// longer in the data just drop out, and a rep who already has the stamp
// doesn't get it twice. Quota is the year-end results, so its recording
// brings in each rep's supplier growth-target result too.
function withRecordings(base: Model, recorded: SavedDemo['recorded']): Model {
  let model = base
  for (const activity of ACTIVITIES) {
    const emails = recorded?.[activity]
    if (!emails?.length) continue
    model = withStamps(model, demoStamps(base, activity, emails, CTX))
    if (activity === 'quota') model = withGrowth(model, demoGrowth(emails.filter((email) => base.reps.some((r) => r.email === email)), CTX.today))
  }
  return model
}

export function AppProvider({ children }: { children: ReactNode }) {
  const live = runtime.mode === 'live'
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [preview, setPreview] = useState<Preview>('live')

  // Read storage once, up front. If it throws, we know it is blocked.
  const [initial] = useState(readSaved)
  const [saved, setSaved] = useState<SavedDemo>(initial.saved)
  const storageOk = initial.ok
  const [undo, setUndo] = useState<SavedDemo | null>(null)
  const [slideFrom, setSlideFrom] = useState<SlideFrom | null>(null)
  const [landing, setLanding] = useState<ReadonlySet<string>>(new Set())
  const [openedGaps, setOpenedGaps] = useState<OpenedGaps>({ key: '', spans: [] })
  // The live passport's last-opened passport, from this browser.
  const [lastOpened, setLastOpened] = useState<string | null>(() => (live ? lastPassport() : null))

  useEffect(() => {
    const controller = new AbortController()
    const load: Promise<Loaded> = live
      ? loadLiveData(controller.signal).then((data) => ({ data, today: todayInProgram() }))
      : loadData(controller.signal).then((data) => ({ data, today: DEMO_TODAY }))
    load
      .then((next) => {
        if (!controller.signal.aborted) setLoaded(next)
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        setFailure(err instanceof DataError ? err.message : 'Something went wrong reading the passport data.')
      })
    return () => controller.abort()
  }, [attempt, live])
  const error = failure

  const data = loaded?.data ?? null
  const ctx = useMemo<Context>(() => (live ? { today: loaded?.today ?? todayInProgram() } : CTX), [live, loaded?.today])

  // Write-through to storage. A failed write is fine: the demo keeps working
  // from memory, it just won't survive a reload.
  useEffect(() => {
    writeSaved(saved)
  }, [saved])

  // The undo offer goes away on its own after a bit.
  useEffect(() => {
    if (!undo) return
    const timer = window.setTimeout(() => setUndo(null), UNDO_MS)
    return () => window.clearTimeout(timer)
  }, [undo])

  const baseModel = useMemo(() => (data ? buildModel(data) : null), [data])

  const ready = useMemo<Ready | null>(() => {
    if (!baseModel || baseModel.reps.length === 0) return null
    // Live: everyone's counts, nothing recorded on top.
    if (live) return { model: baseModel, ctx, board: standings(baseModel, ctx), viewAs: (lastOpened && findRep(baseModel, lastOpened)) || null }
    const model = withRecordings(baseModel, saved.recorded)
    const viewAs = (saved.viewAs && findRep(baseModel, saved.viewAs)) || pickDefaultRep(baseModel, CTX, DEMO_REP) || baseModel.reps[0]
    return { model, ctx: CTX, board: standings(model, CTX), viewAs }
  }, [baseModel, saved, live, ctx, lastOpened])

  const status: LoadStatus = preview !== 'live' ? preview : error ? 'error' : !data ? 'loading' : ready ? 'ready' : 'empty'

  const setViewAs = useCallback((repId: string) => setSaved((s) => ({ ...s, viewAs: repId })), [])

  // The live passport: remember the passport just opened, and the first time
  // this browser opens a qualified rep's passport, play the cover's
  // celebration. Nothing about who opened it: nobody signs in.
  const model = ready?.model
  const openedPassport = useCallback(
    (repId: string) => {
      if (!live || !model) return
      rememberPassport(repId)
      setLastOpened(repId)
      const rep = findRep(model, repId)
      if (!rep || celebratedBefore(repId) || !repStats(model, rep, ctx).qualified) return
      noteCelebrated(repId)
      setLanding((current) => new Set([...current, landingKey(rep.email, 'qualified')]))
    },
    [live, model, ctx],
  )

  // A group event (a training, a fair, Club Express) is one event today, so
  // it records once. A Hub course or the year-end results are one rep's own,
  // so each rep can get them. The growth target has no button of its own.
  const recordBlock = useCallback(
    (activity: Activity, repId?: string): RecordBlock => {
      // The live passport never records: stamps only come from Supabase.
      if (live || !ready?.viewAs || !baseModel || activity === 'growth') return 'nothing-left'
      const rep = (repId && findRep(baseModel, repId)) || ready.viewAs
      const emails = saved.recorded?.[activity] ?? []
      if (GROUP_EVENTS.includes(activity) ? emails.length > 0 : emails.includes(rep.email)) return 'recorded'
      if (demoStamp(ready.model, rep, activity, CTX)) return null
      return activity === 'hub' ? 'nothing-left' : 'has-it'
    },
    [ready, baseModel, saved, live],
  )

  const record = useCallback(
    (activity: Activity, repId?: string) => {
      if (!ready?.viewAs || !baseModel || recordBlock(activity, repId)) return
      // The rep being recorded is the one whose passport is open, when there
      // is one. They become the rep you're viewing as, so Standings highlights
      // the same person whose stamp just landed.
      const rep = (repId && findRep(baseModel, repId)) || ready.viewAs
      const emails = pickAttendees(ready.model, activity, rep, DEMO_SHARE, DEMO_SEED, CTX)
      // Remember the board order from right before, so Standings can slide
      // each row from where it was to where it lands.
      setSlideFrom({
        order: ready.board.map((row) => row.rep.id),
        above: new Set(ready.board.filter((row) => row.above).map((row) => row.rep.id)),
      })
      // Anyone this recording takes to all six also gets the cover's
      // celebration, which plays once their stamp has landed. Year-end
      // results press the growth seal too when the target was met.
      const stamped = withStamps(ready.model, demoStamps(baseModel, activity, emails, CTX))
      const growth = activity === 'quota' ? demoGrowth(emails, CTX.today) : []
      const after = withGrowth(stamped, growth)
      const qualified = emails.filter((email) => {
        const r = after.reps.find((x) => x.email === email)
        return r && !repStats(ready.model, r, CTX).qualified && repStats(after, r, CTX).qualified
      })
      setLanding(
        (current) =>
          new Set([
            ...current,
            ...emails.map((email) => landingKey(email, activity)),
            ...growth.filter((row) => row.met).map((row) => landingKey(row.rep_email, 'growth')),
            ...qualified.map((email) => landingKey(email, 'qualified')),
          ]),
      )
      // passport_completed, demo only: once for each sample rep this Record
      // takes to all six. The live passport never sends it; who qualified
      // comes from Supabase. Sample reps only, so nothing about who.
      for (let i = 0; i < qualified.length; i++) track('passport_completed', { source: 'demo', activity_type: analyticsType(activity, 'in person') })
      setUndo(null)
      setSaved((s) => ({
        ...s,
        viewAs: rep.id,
        recorded: { ...s.recorded, [activity]: [...(s.recorded?.[activity] ?? []), ...emails] },
      }))
    },
    [ready, baseModel, recordBlock],
  )

  const recorded = useMemo(
    () => new Set(ACTIVITIES.filter((a) => (saved.recorded?.[a]?.length ?? 0) > 0)) as ReadonlySet<Activity>,
    [saved],
  )

  // Reset keeps a copy of what it wiped so Undo can put it back.
  // A second press while Undo is still up has nothing new to wipe, so it
  // keeps the first copy instead of saving an empty one over it.
  const reset = useCallback(() => {
    setUndo((prev) => (saved.recorded || saved.viewAs ? saved : prev))
    setSaved({})
    setSlideFrom(null)
    setLanding(new Set())
  }, [saved])

  const undoReset = useCallback(() => {
    if (!undo) return
    setSaved(undo)
    setUndo(null)
  }, [undo])

  const clearSlide = useCallback(() => setSlideFrom(null), [])

  // Pressing See all twice opens the same run twice. Keep one copy.
  const openGap = useCallback(
    (key: string, span: Span) =>
      setOpenedGaps((current) => {
        if (current.key !== key) return { key, spans: [span] }
        if (current.spans.some((s) => s.start === span.start && s.end === span.end)) return current
        return { key, spans: [...current.spans, span] }
      }),
    [],
  )
  const closeGaps = useCallback(() => setOpenedGaps({ key: '', spans: [] }), [])

  const landed = useCallback((key: string) => {
    setLanding((current) => {
      if (!current.has(key)) return current
      const next = new Set(current)
      next.delete(key)
      return next
    })
  }, [])

  const value: AppValue = {
    live,
    status,
    error: preview === 'error' ? 'This is a preview of the error state. Nothing is actually broken.' : error,
    retry: () => {
      setPreview('live')
      setLoaded(null)
      setFailure(null)
      setAttempt((n) => n + 1)
    },
    ready: status === 'ready' ? ready : null,
    setViewAs,
    openedPassport,
    record,
    recordBlock,
    recorded,
    reset,
    undoReset,
    canUndo: undo !== null,
    storageOk,
    slideFrom,
    clearSlide,
    landing,
    landed,
    openedGaps,
    openGap,
    closeGaps,
    preview,
    setPreview,
  }

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppValue {
  const value = useContext(AppContext)
  if (!value) throw new Error('useApp needs to sit inside <AppProvider>')
  return value
}
