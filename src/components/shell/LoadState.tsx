// What the screens show before the data is ready: a skeleton in the shape of
// what's coming, an empty state if there are no reps, and an error with a
// way to try again.

import { useSearchParams } from 'react-router'
import { BACK_COVER, parsePage } from '../../lib/book'
import { useApp } from '../../state/AppState'
import './LoadState.css'

interface Props {
  screen: 'passport' | 'standings'
}

export function LoadState({ screen }: Props) {
  const { status, error, retry, live } = useApp()
  const [params] = useSearchParams()
  // A passport link to a cover opens on the closed book, so its outline is
  // one cover, not an open spread.
  const page = parsePage(params.get('page'))
  const closed = page === 0 || page === BACK_COVER

  if (status === 'error') {
    return (
      <div className="container">
        <section className="state" role="alert" aria-labelledby="state-title">
          <h1 id="state-title" className="state__title">
            Couldn’t load the passport data
          </h1>
          <p className="state__text">{error}</p>
          <p className="state__text">
            {live ? 'Passports and standings both read from that data. Nothing is lost: every stamp is still there.' : 'Passports and standings both read from that data. Nothing you changed in the demo is lost.'}
          </p>
          <button type="button" className="btn" onClick={retry}>
            Try again
          </button>
        </section>
      </div>
    )
  }

  if (status === 'empty') {
    return (
      <div className="container">
        <section className="state" aria-labelledby="state-title">
          <h1 id="state-title" className="state__title">
            No passports yet
          </h1>
          <p className="state__text">
            {live
              ? 'The passport data loaded, but it doesn’t list any reps yet. Once the attendance import adds them, every rep gets a passport and the board ranks everyone.'
              : 'The passport data loaded, but it doesn’t list any reps yet. Once the sheet has them, every rep gets a passport and the board ranks everyone.'}
          </p>
          <button type="button" className="btn" onClick={retry}>
            Load it again
          </button>
        </section>
      </div>
    )
  }

  // Loading: the outline of whatever screen is on its way.
  return (
    <div className="container" aria-busy="true">
      <p className="visually-hidden" role="status">
        Loading passport data
      </p>
      {screen === 'passport' ? (
        <div className={`skeleton skeleton--book${closed ? ' skeleton--closed' : ''}`} aria-hidden="true">
          <div className="skeleton__bar skeleton__bar--picker" />
          {closed ? (
            <div className="skeleton__page skeleton__page--cover" />
          ) : (
            <div className="skeleton__spread">
              <div className="skeleton__page" />
              <div className="skeleton__page" />
            </div>
          )}
        </div>
      ) : (
        <div className="skeleton skeleton--board" aria-hidden="true">
          <div className="skeleton__bar skeleton__bar--title" />
          <div className="skeleton__figures">
            <div className="skeleton__bar" />
            <div className="skeleton__bar" />
            <div className="skeleton__bar" />
          </div>
          <div className="skeleton__panel">
            {Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="skeleton__row" />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
