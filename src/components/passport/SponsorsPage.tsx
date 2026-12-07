// Page 10, the last inside page: the suppliers sponsoring President’s Club,
// by tier, on the right of the last spread, facing the checklist. The list is src/data/sponsors.json (see lib/sponsors.ts).
// A sponsor with a logo shows it; one without gets a tile with its name.

import { useId } from 'react'
import { PROGRAM_YEAR } from '../../config'
import { SPONSORS_PAGE } from '../../lib/book'
import { byTier, cleanSponsors, type Sponsor } from '../../lib/sponsors'
import sponsorsFile from '../../data/sponsors.json'
import { Page } from './Page'
import './VisaPage.css'
import './SponsorsPage.css'

const GROUPS = byTier(cleanSponsors(sponsorsFile))

function Tile({ sponsor }: { sponsor: Sponsor }) {
  return (
    <li className="sponsors__tile">
      {sponsor.logo ? (
        <img className="sponsors__logo" src={`${import.meta.env.BASE_URL}${sponsor.logo}`} alt={sponsor.name} loading="lazy" decoding="async" />
      ) : (
        <span className="sponsors__name">{sponsor.name}</span>
      )}
    </li>
  )
}

// One tier, named by its heading. The id comes from useId because the book
// draws every page twice (once, hidden, to measure it), and a fixed id would
// then be on the page twice, with the label pointing into the hidden copy.
function Tier({ tier, sponsors }: { tier: string; sponsors: Sponsor[] }) {
  const id = useId()
  return (
    <section className={`sponsors__tier sponsors__tier--${tier.toLowerCase()}`} aria-labelledby={id}>
      <h3 id={id} className="sponsors__tier-name">
        {tier}
      </h3>
      <ul className="sponsors__grid">
        {sponsors.map((sponsor) => (
          <Tile key={sponsor.name} sponsor={sponsor} />
        ))}
      </ul>
    </section>
  )
}

export function SponsorsPage() {
  return (
    <Page kind="visa" label="Sponsoring suppliers" folio={SPONSORS_PAGE} className="sponsors">
      <h2 className="visa__title">Sponsoring suppliers</h2>
      <p className="sponsors__lead">The suppliers behind President’s Club {PROGRAM_YEAR}.</p>
      {GROUPS.length === 0 ? (
        <p className="sponsors__none">Sponsors will be listed here.</p>
      ) : (
        GROUPS.map(([tier, sponsors]) => <Tier key={tier} tier={tier} sponsors={sponsors} />)
      )}
    </Page>
  )
}
