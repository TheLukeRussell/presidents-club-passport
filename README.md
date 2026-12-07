# President's Club Passport (demo)

Qualifying for President's Club in FY27 takes six things: four in-person supplier trainings, two supplier fairs, two Hub courses, both Club Express events, your sales growth quota and your supplier growth target. Reps need to know where they stand, and leadership needs one place to see everybody. This is a clickable mockup of how I want that to work: a passport for every rep with a stamp for everything they've done, and a standings board for the whole team.

Out of the box it runs on sample data. There's no login and no backend, and every name and number is made up. It's branded ScanSource (the logo up top and in gold on the back cover, brand colors and type on the pages and the standings). The covers are navy leather with gold foil instead of brand colors, because that's what a passport looks like.

Live demo: https://thelukerussell.github.io/presidents-club-passport/

## Supabase and PostHog (proof of concept)

The same site can also run as the real thing, read from Supabase. PostHog counts how it gets used, once someone says yes to cookies. Which one you get depends on `public/config.js`:

| `config.js` | What runs |
|---|---|
| Blank (as committed) | The demo, exactly as before: sample data, the demo panel, standings. |
| Supabase filled in | The live passport: public, every rep's passport and the standings, today's real date (Eastern time). |
| Supabase filled in, and `?demo` in the address | The demo again, for showing people how it works. |

PostHog is separate. It's on whenever `config.js` has its key, in either mode, and still sends nothing until the visitor agrees.

The live passport is public: nobody signs in, and anyone with the link can open any rep's passport and the standings. What it shows is counts only, live and in the demo: how many of each kind of stamp a rep has, and whether their quota and supplier growth target came in. Never an event's name, a supplier, a place or a date. Supabase keeps those, so every stamp can still be traced back to the event it came from, but the browser can't read them. It opens on the last passport opened in that browser, or on the standings the first time.

`config.js` stays blank in the repo. The GitHub Pages deploy fills it in from the repository's secrets, so the keys never sit in git. Both keys still reach every visitor's browser, which is how they're meant to be used: Supabase's anon key is protected by row-level security, and PostHog's project key can only send events.

**Never put the Supabase service role key or a PostHog personal API key (`phx_`) in `config.js`, in front-end code, in a GitHub secret the deploy uses, or in a commit.** The app, the deploy script and the tests all refuse a service role key if one turns up where it shouldn't.

## Setup

Do these in order. Nothing here runs against Supabase or PostHog until you do it.

### 1. Create the Supabase project

Make a new, empty project at [supabase.com](https://supabase.com/dashboard). Note its project ref (the `abcdefgh` in `https://abcdefgh.supabase.co`) and keep the database password somewhere safe.

### 2. Run the migrations

The five files in `supabase/migrations` create everything, in order. They only create and grant: nothing in them drops, truncates or deletes.

| File | Creates |
|---|---|
| `…190000_create_passport_tables.sql` | `reps`, `activities`, `stamps` and `growth_targets`, and the rules every stamp follows: quota stamps are set by an admin, and no stamp is dated before its event or after today |
| `…190100_lock_down_passport_access.sql` | Row-level security. The browser can't read these tables at all, not even names: the public passport reads `passport_counts` instead. No writes from the browser. The service role can read, add and update, but not delete. |
| `…190200_create_rep_progress_view.sql` | `rep_progress`: each rep's count per type vs the minimum, the growth target, minimums met (0 to 6), `completion_percent`, `qualified`. For PostHog and the service role, not the browser. |
| `…190300_create_passport_counts_view.sql` | `passport_counts`: what the public passport reads. One row per rep with their slug, name, team, a count for each kind of stamp (plus how many of the Club Express ones are for Fall), and `growth_target_met`. The counting runs in a function in the `passport_internal` schema, which the Data API doesn't serve, so the counts are all that leave: not which event a stamp is for, so nobody can work out who was at the same one. |
| `…190400_create_posthog_reader.sql` | The `posthog_reader` login and the `posthog` schema it reads (no password set) |

Easiest: open the project's **SQL Editor**, paste each file in order and run it.

Or with the Supabase CLI, from the repo root:

```sh
npx supabase init          # once, if there's no supabase/config.toml
npx supabase link --project-ref <your-project-ref>
npx supabase db push       # applies supabase/migrations
```

### 3. Run the seed (test data, optional)

`supabase/seed.sql` holds the demo's 60 made-up reps (all `@example.com`) and 605 stamps, with every supplier swapped for "Supplier A", "Supplier B" and so on. It only inserts, and skips what's already there.

To regenerate it from the sample data: `npm run seed`. That only writes the file. To load it, paste it into the SQL Editor and run it, once the migrations are in. Skip this on a project that will hold real reps.

The sample stamps run from July 2026 to June 2027, and the database refuses a stamp dated after today, so only the ones whose day has come go in. Run the seed again later and the rest arrive as their days come round. It has no supplier growth-target results: those only come once the year closes.

### 4. Turn off sign-ups

The passport never signs anyone in, so nobody needs an account. In the Supabase dashboard, under **Authentication, Sign In / Providers**, turn **Allow new users to sign up** off. A signed-in account couldn't read or change any more than a visitor can, but there's no reason to let anyone make one.

The API returns at most 1,000 rows per request by default (**Project Settings, Data API, Max rows**). The passport reads `passport_counts` in one request, one row per rep, so if the roster ever passes 1,000 reps, raise that limit.

### 5. Fill in config.js

Leave `public/config.js` blank in git. The deploy fills it in from Actions secrets. In GitHub, go to the repo's **Settings, Secrets and variables, Actions, New repository secret**, and add:

| Secret | Value |
|---|---|
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `SUPABASE_ANON_KEY` | Project Settings, API Keys: the **anon** / publishable key |
| `POSTHOG_PROJECT_KEY` | The PostHog project key (`phc_…`) |
| `POSTHOG_HOST` | `https://us.i.posthog.com` (US Cloud) |

The next deploy picks them up. Pages only deploys from `main`, on a push or with **Actions, Deploy to Pages, Run workflow**. With no secrets set, the deploy writes a blank `config.js` and the site runs the demo.

For local testing, fill in `public/config.js` on your machine and run `npm run dev`. Don't commit it: `npm test` fails if `config.js` isn't blank, and CI runs `npm test` before every deploy.

### 6. Import attendance (dry run first)

```sh
cp .env.example .env       # then fill in SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
npm run import:attendance -- path/to/attendance.csv           # dry run: shows what it would do
npm run import:attendance -- path/to/attendance.csv --apply   # does it
```

`.env` is gitignored and is the only place the service role key goes.

The dry run reads the database and lists exactly which reps, activities, stamps and growth-target results are new, and which rep names, teams or companies would change. It writes nothing. `--apply` makes those changes and nothing else. It never deletes, never blanks a field, and running the same file twice adds nothing the second time. It makes no accounts and sends no email.

| Column | Needed | Notes |
|---|---|---|
| `email` | Yes | Lowercased on the way in |
| `name` | Yes | |
| `date` | Yes, except growth target | `2026-09-24` or `9/24/2026`. Stamp rows dated after today, or outside FY27, are left out. On a growth-target row it's the day the result was reported: it defaults to today and can't be after today, but it isn't held to FY27, since results come in after the year closes. |
| `type` | Yes for the quota, the growth target and most Hub courses | `in_person_training`, `virtual_training`, `supplier_fair`, `hub_training`, `club_express`, `quota` or `growth_target` ("Supplier growth target" and other spellings with "growth target" or "supplier growth" in them work too; plain "growth" is the quota). If it's missing, the importer guesses from clear words in the title ("Fall Supplier Fair" is a fair, "Hub: …" a Hub course, "… workshop" a training) and notes every guess. It never guesses the quota or the growth target. |
| `title` (or `Activity title`) | Yes, except quota and growth target | The event or course |
| `met` | Growth-target rows | `true` or `false` (`yes` and `no` work too). A quota row means the quota was met, so leave out reps who missed it: a quota row that says not met is left out. |
| `format` | Yes for trainings to count | `In person` or `Virtual`. A training with no format, and no `in_person_training` type, is stored as virtual and won't count toward the in-person four. |
| `team`, `company`, `supplier`, `location` | No | |

**Get the type and format right before `--apply`.** The CSV in the original brief (email, name, company, activity title, date) has neither, so on its own it stores every training as virtual and skips Hub courses whose title doesn't say "Hub". Importing again with the columns fixed adds a second activity rather than correcting the first. To correct one that's already in, change its `type` in the Table Editor (`activities` table) before re-importing. The dry run puts these warnings at the top.

Club Express rows have to be one of the two sessions in `src/config.ts`, dated that day. A Hub course is one activity however many days people finish it on. Quota rows are stored as set by an admin.

**Supplier growth targets** come once, at year end, as one row per rep with `type` = `growth_target` and `met` = `true` or `false`. Each rep has one result, and the latest report wins: the one with the latest `date`, and on the same day the later file. So a newer report saying not met takes the target away from a rep who had it, and the dry run lists every such rep under a `!!` warning. A report dated before the one already in is left as it is, so re-running an old file can't undo a correction. Until June 30, a rep with no result yet shows it as due June 30, like the quota. Once the year has closed, a result that hasn't come in counts as not met, again like the quota, so import the results promptly: until then, every rep without one shows as out of reach.

### 7. Link Supabase in PostHog

PostHog reads the passport data through `posthog_reader`, a login that can only read. It sees five views in the `posthog` schema (`reps`, `activities`, `stamps`, `growth_targets`, `rep_progress`), with every rep's data and no emails. That's where dashboards get who has qualified: the passport's own events never say who opened what.

1. Give it a password: a long random one of your own, never saved in the repo. Set it from `psql`, not the SQL Editor: Supabase's database logs record a password typed into an `alter role` statement in full. Connect with the connection string from Supabase's **Connect** dialog, run `\password posthog_reader`, and type the password when asked. `psql` sends only a hash, so the password itself never reaches the server or its logs.
2. Copy the connection details from Supabase's **Connect** dialog, under **Session pooler** (IPv4, port 5432).
3. In the PostHog project, go to **Data pipelines, Sources, New source, Postgres** and enter:
   - Host: the session pooler host
   - Port: `5432`
   - Database: `postgres`
   - User: `posthog_reader.<project-ref>`. The pooler wants the project ref after a dot.
   - Password: the one from step 1
   - Schema: `posthog`
4. Pick the five views to sync. They're small, so a full refresh is fine.
5. If the Supabase project has network restrictions turned on, allow PostHog's US Cloud addresses: `44.205.89.55`, `52.4.194.122`, `44.208.188.173` and `3.41.215.48/28`.

### Recommended PostHog project settings

- **Drop other sites' events.** The project key is public by design, and PostHog accepts events from anywhere that has it. Authorized URLs don't stop that. A **Drop events** transformation (Data pipelines, Transformations) that drops anything whose `$host` isn't `thelukerussell.github.io` keeps the data clean.
- **Discard client IP data**, in project settings. Turn it on: without it PostHog stores each visitor's IP address with their events, and posthog-js has no switch to stop that from the browser. The cookie banner only promises a random ID and never a name or email, so it stays true either way, but there's no reason to keep IP addresses.
- **Billing limit.** Limits are set per product for the whole organization, so an org admin should set one.

The code already turns off autocapture, pageviews, session replay, surveys, heatmaps, feature flags and outside scripts, whatever the project's own settings say.

## What PostHog gets

Four events, and nothing until the visitor says yes. Nothing that names a rep is sent: rep IDs in addresses (`#/passport/jo-smith`) become `#/passport/:rep`. Nor does anything say which event or supplier a stamp was for.

| Event | When | Properties |
|---|---|---|
| `passport_viewed` | A passport opens (not on every page turn) | `own_passport` (demo only: is it the rep you're viewing as; `null` live, where nobody signs in), `minimums_met`, `stamps_total`, `qualified`, `status`, `opened_on_page` |
| `stamp_viewed` | A stamp's detail slip opens | `activity_type`, `stamp_number`, `page` |
| `activity_clicked` | A checklist row is tapped | `activity_type` (`growth_target` for the growth target), `counted`, `minimum`, `met`, `from` |
| `passport_completed` | Demo only: each time a Record takes a sample rep to all six | `source` = `demo`, `activity_type` |

Every event also has `app_mode` (`demo` or `live`). `activity_type` uses the same names as the `activities.type` column.

Alongside those:
- **No identity.** Nobody signs in, so nobody is identified: every visitor is an anonymous browser id, and PostHog makes no person profiles. Who has qualified comes from Supabase through the `posthog` schema, not from who happened to open a passport, so the live passport doesn't send `passport_completed`.
- **What every PostHog event carries anyway:** a random device id, browser, operating system, screen size and the page address (scrubbed as above). PostHog also records the IP address on its side unless **Discard client IP data** is on in the project settings.

## The sponsors page

Page 10, the last inside page (the right of the last spread, facing the President's Club checklist), shows the sponsoring suppliers by tier. They come from `src/data/sponsors.json`:

```json
{ "sponsors": [{ "name": "Supplier A", "tier": "Platinum", "logo": "sponsors/supplier-a.svg" }] }
```

- `tier` is `Platinum`, `Gold` or `Silver`. The page shows them in that order, each tier in the file's order.
- `logo` is a path under `public/`, so put the file in `public/sponsors/`. Leave it `""` and the sponsor gets a tile with their name until the logo is in. The name doubles as the logo's alt text.
- An entry with no name or an unknown tier is skipped rather than shown broken.

It's built into the site, so a change goes live with the next deploy. The file holds placeholders (Supplier A to I) for now.

## Demo: year-end results

In the demo panel, **Year-end results** stands in for the end of the year: it seals the rep's quota and brings in their supplier growth target from `src/data/demo-growth-targets.json`, made-up results for the 60 sample reps (Hannah Kowalski, the rep the demo opens as, meets hers). A rep marked not met there gets "The supplier growth target wasn’t met this year." on the growth target's page and can't qualify.

## Running it

```sh
npm install
npm run dev          # the demo, unless public/config.js is filled in
npm test             # unit tests (also run before every deploy)
npm run test:e2e     # browser tests: the demo, the live passport and analytics, against faked Supabase and PostHog
npm run build        # what Pages deploys
```

Other scripts: `npm run data` rebuilds the sample `passport.json`, `npm run import` checks a real tracking-sheet export locally (it stays on your machine), `npm run seed` rebuilds `supabase/seed.sql`.

The demo's sample data in `public/data/passport.json` is unchanged and stays the fallback.
