// The top bar: the logo and program name, the two screens, and the switch
// that opens the demo panel. The live passport has no demo panel. Its
// Passport link goes to the last passport opened in this browser, and
// waits until there is one.

import { Link, NavLink, useLocation } from 'react-router'
import { PROGRAM_YEAR } from '../../config'
import { useApp } from '../../state/AppState'
import './TopBar.css'

interface Props {
  demoOpen: boolean
  onToggleDemo: () => void
}

// The logo file is used exactly as supplied. BASE_URL keeps the path right on Pages.
const LOGO = `${import.meta.env.BASE_URL}brand/scansource-logo.svg`

export function TopBar({ demoOpen, onToggleDemo }: Props) {
  const { ready, live } = useApp()
  const { pathname } = useLocation()
  const passportPath = ready?.viewAs ? `/passport/${ready.viewAs.id}` : null
  const onPassport = pathname.startsWith('/passport')

  return (
    <header className="topbar">
      <div className="topbar__inner container">
        <Link to={passportPath ?? '/standings'} className="topbar__home">
          <img src={LOGO} alt="ScanSource" width={142} height={28} className="topbar__logo" />
          <span className="topbar__product">President’s Club {PROGRAM_YEAR}</span>
        </Link>
        <nav className="topbar__tabs" aria-label="Screens">
          {/* Passport links to whoever you’re viewing as (the last passport
              opened, live), so it counts as current on any passport, not
              just that one URL. */}
          {(passportPath || onPassport) && (
            <Link
              to={passportPath ?? pathname}
              className={`topbar__tab${onPassport ? ' is-current' : ''}`}
              aria-current={onPassport ? 'page' : undefined}
            >
              Passport
            </Link>
          )}
          <NavLink to="/standings" className={({ isActive }) => `topbar__tab${isActive ? ' is-current' : ''}`}>
            Standings
          </NavLink>
        </nav>
        {!live && (
          <button
            type="button"
            className="topbar__demo"
            aria-expanded={demoOpen}
            aria-controls="demo-panel"
            onClick={onToggleDemo}
          >
            {demoOpen ? 'Hide demo' : 'Demo'}
          </button>
        )}
      </div>
    </header>
  )
}
