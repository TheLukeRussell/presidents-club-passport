// The app shell: top bar, the demo panel, and the two screens. Routes are
// #/passport/<rep-id> and #/standings, with filters in the query string.
// The live passport has no demo panel. It's public, so it has both screens
// for everyone: any rep's passport, and the board with its team filter.

import { useEffect, useRef, useState } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router'
import { ConsentBanner } from './components/shell/ConsentBanner'
import { DemoPanel } from './components/shell/DemoPanel'
import { LoadState } from './components/shell/LoadState'
import { TopBar } from './components/shell/TopBar'
import { PassportScreen } from './components/passport/PassportScreen'
import { StandingsScreen } from './components/standings/StandingsScreen'
import { PROGRAM_YEAR } from './config'
import { findRep, type Model } from './lib/model'
import { useApp } from './state/AppState'
import { lastPassport } from './state/storage'

// Short, for the end of every tab title. The full name is in index.html.
const PRODUCT = `President’s Club ${PROGRAM_YEAR}`
// The two real screens. Anything else redirects to one of them.
const SCREEN = /^\/(passport\/[^/]+|standings)$/

// The tab title says which screen you're on, so a screen reader (and a tab
// strip full of them) can tell them apart.
function titleFor(pathname: string, model: Model | null): string {
  if (pathname === '/standings') return `Standings · ${PRODUCT}`
  const repId = /^\/passport\/([^/]+)$/.exec(pathname)?.[1]
  if (!repId) return `President’s Club Passport ${PROGRAM_YEAR}`
  if (!model) return `Passport · ${PRODUCT}`
  const rep = findRep(model, repId)
  return rep ? `${rep.name}’s passport · ${PRODUCT}` : `No passport found · ${PRODUCT}`
}

export function App() {
  const app = useApp()
  const [demoOpen, setDemoOpen] = useState(false)
  // The demo opens as whoever you're viewing as. The live passport opens on
  // the last passport opened here, or on the board, where a rep finds their
  // name, before that.
  const viewAs = app.ready?.viewAs
  const home = viewAs ? `/passport/${viewAs.id}` : app.ready ? '/standings' : '/passport'
  const { pathname } = useLocation()

  // A new screen starts at the top. Opening a passport from far down the
  // board used to leave the page scrolled, with the top bar out of view.
  // Not Standings while rows are about to slide, though: the board scrolls
  // your row into view itself, and this runs after it.
  const slide = useRef(app.slideFrom)
  useEffect(() => {
    slide.current = app.slideFrom
  })
  useEffect(() => {
    if (pathname === '/standings' && slide.current) return
    window.scrollTo(0, 0)
  }, [pathname])

  const model = app.ready?.model ?? null
  useEffect(() => {
    document.title = titleFor(pathname, model)
  }, [pathname, model])

  // A new screen also moves focus to the top of it, the way a page load
  // would, so the next Tab starts there and a screen reader hears the
  // change. Not on the first screen, not on a page turn (?page= isn't part
  // of the path), and not while you're using a select or a box that changed
  // the screen, like View as: that would pull focus out from under you.
  const lastPath = useRef(pathname)
  useEffect(() => {
    const from = lastPath.current
    lastPath.current = pathname
    if (from === pathname || !SCREEN.test(from)) return
    const active = document.activeElement
    if (active && active !== document.body && active.matches('select, input, textarea')) return
    document.getElementById('main')?.focus({ preventScroll: true })
  }, [pathname])

  return (
    <div className="app">
      {/* The router owns the hash, so the link moves focus itself instead of
          following #main, which the router would read as a page. */}
      <a
        className="skip"
        href="#main"
        onClick={(event) => {
          event.preventDefault()
          document.getElementById('main')?.focus()
        }}
      >
        Skip to content
      </a>
      <TopBar demoOpen={demoOpen} onToggleDemo={() => setDemoOpen((open) => !open)} />
      {!app.live && <DemoPanel open={demoOpen} onClose={() => setDemoOpen(false)} />}
      <main id="main" className="main" tabIndex={-1}>
        <Routes>
          <Route path="/passport/:repId" element={app.ready ? <PassportScreen /> : <LoadState screen="passport" />} />
          <Route path="/standings" element={app.ready ? <StandingsScreen /> : <LoadState screen="standings" />} />
          {/* Home's outline is where home will go: the live site opens on
              Standings until a passport has been opened in this browser. */}
          <Route path="*" element={app.ready ? <Navigate to={home} replace /> : <LoadState screen={app.live && !lastPassport() ? 'standings' : 'passport'} />} />
        </Routes>
      </main>
      <ConsentBanner />
    </div>
  )
}
