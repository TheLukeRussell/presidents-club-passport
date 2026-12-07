// Page 7: the suppliers sponsoring President’s Club, by tier, after the
// activity pages. The list is src/data/sponsors.json (see lib/sponsors.ts).
// A sponsor with a logo shows it; one without gets a tile with its name.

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

export function SponsorsPage() {
  return (
    <Page kind="visa" label="Sponsoring suppliers" folio={SPONSORS_PAGE} className="sponsors">
      <h2 className="visa__title">Sponsoring suppliers</h2>
      <p className="sponsors__lead">The suppliers behind President’s Club {PROGRAM_YEAR}.</p>
      {GROUPS.length === 0 ? (
        <p className="sponsors__none">Sponsors will be listed here.</p>
      ) : (
        GROUPS.map(([tier, sponsors]) => (
          <section key={tier} className={`sponsors__tier sponsors__tier--${tier.toLowerCase()}`} aria-labelledby={`sponsors-${tier.toLowerCase()}`}>
            <h3 id={`sponsors-${tier.toLowerCase()}`} className="sponsors__tier-name">
              {tier}
            </h3>
            <ul className="sponsors__grid">
              {sponsors.map((sponsor) => (
                <Tile key={sponsor.name} sponsor={sponsor} />
              ))}
            </ul>
          </section>
        ))
      )}
    </Page>
  )
}
