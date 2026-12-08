# President's Club Passport (demo)

Qualifying for President's Club in 2027 (the calendar year, January 1 to December 31) takes six things: four in-person supplier trainings, two supplier fairs, two Hub courses, both Club Express events, your sales growth quota and your supplier growth target. Reps need to know where they stand, and leadership needs one place to see everybody. This is a clickable mockup of how I want that to work: a passport for every rep with a stamp for everything they've done, and a standings board for the whole team.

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

The live passport is public: nobody signs in, and anyone with the link can open any rep's passport and the standings. What it shows is counts only, live and in the demo: how many of each kind of stamp a rep has, and whether their quota and supplier growth target came in. Never an event's name, a supplier, a place or a date. Supabase doesn't hold those either: it keeps a running tally, where each contributor's file adds what's new for each rep, so every number can be traced back to the file it came from, and the browser can't read the files' details. It opens on the last passport opened in that browser, or on the standings the first time.

`config.js` stays blank in the repo. The GitHub Pages deploy fills it in from the repository's secrets, so the keys never sit in git. Both keys still reach every visitor's browser, which is how they're meant to be used: Supabase's anon key is protected by row-level security, and PostHog's project key can only send events.

**Never put the Supabase service role key or a PostHog personal API key (`phx_`) in `config.js`, in front-end code, in a GitHub secret the deploy uses, or in a commit.** The app, the deploy script and the tests all refuse a service role key if one turns up where it shouldn't.

## Setup

Do these in order. Nothing here runs against Supabase or PostHog until you do it.

### 1. Create the Supabase project

Make a new, empty project at [supabase.com](https://supabase.com/dashboard). Note its project ref (the `abcdefgh` in `https://abcdefgh.supabase.co`) and keep the database password somewhere safe.

### 2. Run the migrations

The seven files in `supabase/migrations` create everything, in order. They only create, grant and revoke: nothing in them drops, truncates or deletes.

| File | Creates |
|---|---|
| `…190000_create_passport_tables.sql` | `reps`, `imports` (one row per file: who sent it, the day it covers up to, its fingerprints, the order it went in, and whether it was voided), `rep_listings` (which reps each file listed, with any name or team it gave), `contributions` (what a file added for one rep and one kind, negative to correct) and `growth_reports`, plus the views that add them up: `rep_details` (each rep's current name and team, and whether any file that isn't voided lists them), `rep_counts` and `growth_targets`. The rules: no file dated after today, no Club Express credited before the session, a voided file stays voided, and a file's numbers can't change once it's in. |
| `…190100_lock_down_passport_access.sql` | Row-level security. The browser can't read these tables at all, not even names: the public passport reads `passport_counts` instead. No writes from the browser. The service role can read everything and void a file, and that's all: it can't write a row directly or delete anything. Files go in only through `record_import`. |
| `…190200_create_rep_progress_view.sql` | `rep_progress`: for each rep on the passport, their count per kind vs the minimum, the growth target, minimums met (0 to 6), `completion_percent`, `qualified`. For PostHog and the service role, not the browser. |
| `…190300_create_passport_counts_view.sql` | `passport_counts`: what the public passport reads. One row per rep listed by a file that isn't voided, with their slug, current name and team, a count for each kind (plus how many of the Club Express ones are for Fall), and `growth_target_met`. The counting runs in a function in the `passport_internal` schema, which the Data API doesn't serve, so the counts are all that leave. |
| `…190400_create_posthog_reader.sql` | The `posthog_reader` login and the `posthog` schema it reads (no password set) |
| `…190500_create_record_import.sql` | `record_import`, which the importer calls to write a whole file in one transaction: all of it goes in, or none of it does. Only the service role can call it, and it's the only way in: it runs with its owner's rights, so every row has passed its checks. |
| `…190600_lock_down_rls_auto_enable.sql` | Nothing new. Newer Supabase projects come with their own `rls_auto_enable`, which switches row-level security on for every new table; anyone could call it through the API, and Supabase's security check warns about that. This takes that away from everyone but its owner. The automatic row-level security keeps working, and a project without it skips this. If Supabase ever recreates the function (turning its automatic row-level security off and on can), the grants come back: run this file again in the SQL Editor. |

Easiest: open the project's **SQL Editor**, paste each file in order and run it.

Or with the Supabase CLI, from the repo root:

```sh
npx supabase init          # once, if there's no supabase/config.toml
npx supabase link --project-ref <your-project-ref>
npx supabase db push       # applies supabase/migrations
```

Applied any other way (the SQL Editor, say), the project's migration history gets that day's timestamps instead of the ones in these file names. Before the first `npx supabase db push` on such a project, run `npx supabase migration list` and line the two up with `npx supabase migration repair`, so the CLI doesn't try to run them again.

### 3. Run the seed (test data, optional)

`supabase/seed.sql` holds the demo's 60 made-up reps (all `@example.com`) and their numbers, as pretend files from pretend contributors: a roster dated December 1, 2026 with every rep, then one file a month each from `seed-trainings`, `seed-fairs`, `seed-hub` and `seed-club-express`, January to October 2027. Each goes in through `record_import`, the same as a real file. Counts only: no event, supplier or course names.

To regenerate it from the sample data: `npm run seed`. That only writes the file. To load it, paste it into the SQL Editor and run it, once the migrations are in. Skip this on a project that will hold real reps.

Each month's file is dated the month's last day, and the database refuses a file dated after today, so only the months that are over go in. Until January 2027 has closed, that's just the roster: every rep on the passport with nothing stamped yet. Run the seed again later and the rest arrive as their months close; a file that's already in is skipped. It has no quota or supplier growth-target results.

Everything the seed adds is a file like any other, so on a project that later holds real reps the sample reps can be taken off the passport by voiding the `seed-*` files (`--list`, then `--void`).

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

### 6. Import a contributor's numbers (dry run first)

Four or five people each track part of the program (fairs, trainings, Hub courses, Club Express, the quota and growth target). Each sends a spreadsheet with one row per rep and **only what's new since their last file**. The importer adds it to each rep's running tally.

```sh
cp .env.example .env       # then fill in SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY
npm run import:passport -- --from fairs-team path/to/fairs-december.xlsx            # dry run: shows what it would do
npm run import:passport -- --from fairs-team path/to/fairs-december.xlsx --apply    # does it
npm run import:passport -- --list                                                   # every file so far, newest first
npm run import:passport -- --void 3d346fe3 --reason "Sent twice by mistake"         # dry run; add --apply to void it
```

`.env` is gitignored and is the only place the service role key goes. `--from` names who sent the file: lowercase words joined by hyphens, the same name every time.

**What a file needs.** `.xlsx` or `.csv`, with the headers anywhere in the first 20 rows:

| Column | Notes |
|---|---|
| Email | Required. How a rep is matched, lowercased on the way in. |
| First name, Last name (or one Name column) | Required for a rep the database hasn't seen. A different name for a known rep is listed and left alone unless you add `--update-names`, which is also how a misspelt name is put right. |
| Team | Optional. Communications, POSB, NetSec, Cisco or Federal. The latest file that has one wins. |
| In-person trainings, Virtual trainings, Supplier fairs, Hub courses | How many new since the last file. Blank is 0; `yes` or `x` is 1. Numbered columns (`Supplier fair 1`, `Supplier fair 2`) are added up. A negative number corrects an earlier over-count. Trainings at InfoXpress don't earn a stamp, so leave them out. |
| Club Express Spring (June 17, 2027), Club Express Fall (fall 2027, date to be confirmed) | `yes` or 1 once it happened. Each counts once, however many files say so. |
| Quota | `yes` or 1 once it's hit. Counts once. |
| Growth target | `Met` or `Not met`. |

A file with a password, or a sensitivity label that encrypts it, can't be read: save a copy without the password (or with a label that doesn't encrypt) and import that. A cell showing an error (`#N/A`) or a formula that was never calculated leaves its row out with the reason, so open such a file in Excel and save it first.

`templates/passport-import-template.xlsx` has these headers, a how-to sheet and an example. Anyone who'd rather keep their own headers gets a column map in `import-maps/` instead (see [import-maps/README.md](import-maps/README.md)); a file with the template's headers needs none.

**What it does:**
- The dry run reads the database and lists the new reps, team changes, every count that changes (before → after), the growth-target results and every row it left out and why. It writes nothing. `--apply` writes exactly that, in one transaction.
- `--as-of 2027-03-31` sets the day the file covers up to. It defaults to today and can't be after today. Club Express only counts from a file dated on or after the session.
- A new rep with the same name as someone already on file gets a `!!` warning: it's usually the same person under a mistyped email. Fix it before `--apply`, because a rep's passport address is theirs for good once they're added, even if their file is later voided.
- The same file twice is refused. A different file with the very same numbers is refused too unless you add `--allow-repeat`, since it's usually the same file saved again.
- A column that looks like a count but isn't one it knows ("Quota (Y/N)", "# of supplier fairs") gets a `!!` warning, and `--apply` refuses the file until it's in that person's column map (or you add `--allow-unread` to leave it out on purpose).
- A total never shows below zero, but the shortfall stays underneath, so the next +1 wouldn't show. The dry run flags any total a file would take below zero with `!!`.
- **Growth targets:** each rep has one result, and the latest report wins: the latest as-of date, and on the same day the later file. A file saying not met takes the target away from a rep who had it, and the dry run lists every such rep under a `!!` warning. Seals go out in July and December, so results can come in either month. Until December 31, 2027, a rep with no result shows it as due, like the quota. Once the year has closed, a missing result counts as not met, so import the results promptly.
- **A wrong file is voided, not deleted.** `--void` makes everything that file did stop counting: its numbers and growth results, the names and teams it gave, and any rep only it listed (a mistyped email, say), who leaves the passport. The dry run lists all of that. The file stays in `--list` with the reason. It can't be undone. To bring its numbers back, import them again in a new file: the same file can't go in twice, even once it's voided. For one wrong number, send a correction (`-1`) in the next file instead.
- It never deletes anything, makes no accounts and sends no email.

### 7. Link Supabase in PostHog

PostHog reads the passport data through `posthog_reader`, a login that can only read. It sees six views in the `posthog` schema, with every rep's data and no emails: `reps` (each rep's current name and team, and `listed`: false for a rep only voided files had), `imports` (who sent each file, the day it covers up to, the order it went in, and whether it was voided; no file names, fingerprints or void reasons), `contributions`, `growth_reports`, `growth_targets` and `rep_progress`. `contributions` keeps the numbers from voided files, so join `imports` and leave out the voided ones, or use `rep_progress`, which already does. That's where dashboards get who has qualified: the passport's own events never say who opened what.

1. Give it a password: a long random one of your own, never saved in the repo. Set it from `psql`, not the SQL Editor: Supabase's database logs record a password typed into an `alter role` statement in full. Connect with the connection string from Supabase's **Connect** dialog, run `\password posthog_reader`, and type the password when asked. `psql` sends only a hash, so the password itself never reaches the server or its logs.
2. Copy the connection details from Supabase's **Connect** dialog, under **Session pooler** (IPv4, port 5432).
3. In the PostHog project, go to **Data pipelines, Sources, New source, Postgres** and enter:
   - Host: the session pooler host
   - Port: `5432`
   - Database: `postgres`
   - User: `posthog_reader.<project-ref>`. The pooler wants the project ref after a dot.
   - Password: the one from step 1
   - Schema: `posthog`
4. Pick the six views to sync. They're small, so a full refresh is fine.
5. If the Supabase project has network restrictions turned on, allow PostHog's US Cloud addresses: `44.205.89.55`, `52.4.194.122`, `44.208.188.173` and `3.41.215.48/28`.

### Recommended PostHog project settings

- **Drop other sites' events.** The project key is public by design, and PostHog accepts events from anywhere that has it. Authorized URLs don't stop that. A **Drop events** transformation (Data pipelines, Transformations) that drops anything whose `$host` isn't `thelukerussell.github.io` keeps the data clean.
- **Discard client IP data**, in project settings. Turn it on: without it PostHog stores each visitor's IP address with their events, and posthog-js has no switch to stop that from the browser. The cookie banner only promises a random ID and never a name or email, so it stays true either way, but there's no reason to keep IP addresses.
- **Billing limit.** Limits are set per product for the whole organization, so an org admin should set one.

The code already turns off autocapture, pageviews, session replay, surveys, heatmaps, feature flags and outside scripts, whatever the project's own settings say.

## What PostHog gets

Three events, and nothing until the visitor says yes. Nothing that names a rep is sent: rep IDs in addresses (`#/passport/jo-smith`) become `#/passport/:rep`. Nor does anything say which event or supplier a stamp was for.

| Event | When | Properties |
|---|---|---|
| `passport_viewed` | A passport opens (not on every page turn) | `own_passport` (demo only: is it the rep you're viewing as; `null` live, where nobody signs in), `minimums_met`, `stamps_total`, `qualified`, `status`, `opened_on_page` |
| `activity_clicked` | A checklist row is tapped | `activity_type` (`growth_target` for the growth target), `counted`, `minimum`, `met`, `from` |
| `passport_completed` | Demo only: each time a Record takes a sample rep to all six | `source` = `demo`, `activity_type` |

Every event also has `app_mode` (`demo` or `live`). `activity_type` uses the same names as the database's kinds (`in_person_training`, `supplier_fair` and so on), except that Club Express is one `club_express` there rather than Fall and Spring.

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

Other scripts: `npm run data` rebuilds the sample `passport-2027.json`, `npm run import` checks a real tracking-sheet export locally (it stays on your machine), `npm run seed` rebuilds `supabase/seed.sql`, and `npm run import:passport` brings in a contributor's file (see step 6).

The demo runs on `public/data/passport-2027.json`, sample data for the 2027 calendar year. The July 2026 to June 2027 sample it replaced, `public/data/passport.json`, is still in the repo, unchanged.
