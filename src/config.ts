// Every rule and knob for the passport lives here, so changing a minimum or
// the demo date is a one-line edit. The data script imports this file too.

// The six things a rep does to qualify for President's Club. The order here
// is the order they show up everywhere: the pages, the checklist, the board.
// The last two aren't events: the sales growth quota and the supplier growth
// target are results, final once the year closes.
export const ACTIVITIES = ['training', 'fair', 'hub', 'club', 'quota', 'growth'] as const
export type Activity = (typeof ACTIVITIES)[number]

// The two year-end results. Each gets a seal page instead of stamps, and
// neither is something a rep can schedule.
export const RESULTS = ['quota', 'growth'] as const
export type Result = (typeof RESULTS)[number]
export const isResult = (activity: Activity): activity is Result => activity === 'quota' || activity === 'growth'

// What each one is called on the page.
export const ACTIVITY_NAMES: Record<Activity, string> = {
  training: 'Supplier trainings',
  fair: 'Supplier fairs',
  hub: 'Hub training',
  club: 'Club Express',
  quota: 'Sales growth quota',
  growth: 'Supplier growth target',
}

// The minimum for each, straight from the director's brief. Trainings count
// in-person sessions only; virtual ones still earn a stamp.
export const MINIMUMS: Record<Activity, number> = {
  training: 4,
  fair: 2,
  hub: 2,
  club: 2,
  quota: 1,
  growth: 1,
}

// Stamp slots on each activity's page. Anything past these is counted under
// the slots ("Also attended", or "Also finished" for Hub). The two results
// have seal pages instead.
export const SLOTS = { training: 4, fair: 2, hub: 2, club: 2 } as const
export type SlotActivity = keyof typeof SLOTS

// Club Express is two set events and a rep has to make both, so the passport
// needs to know when they are: miss one that's passed and it's out of reach.
// Keep them in the order they happen: the rules list events in this order
// and, when a stamp is named for one session but dated on the other's day,
// match it in this order. `season` is how the rest of the code (and the
// database's club_express_spring / club_express_fall kinds) picks one out.
// TODO: the Fall 2027 date is a placeholder (the same day as Fall 2026) until
// it's confirmed. It's also in the create_passport_tables migration.
export const CLUB_EXPRESS = [
  { title: 'Club Express Spring', date: '2027-06-17', season: 'spring' },
  { title: 'Club Express Fall', date: '2027-10-14', season: 'fall' },
] as const
export type ClubSeason = (typeof CLUB_EXPRESS)[number]['season']
export const clubExpress = (season: ClubSeason) => CLUB_EXPRESS.find((e) => e.season === season)!

// The program runs on the calendar year, January 1 to December 31, 2027.
// Quota and supplier growth-target seals are handed out in July and
// December; the results are final on December 31. The passport says "2027"
// wherever it used to say FY27.
export const PROGRAM_YEAR = 2027
export const ISSUE_DATE = '2027-01-01'
export const EXPIRY_DATE = '2027-12-31'
export const QUOTA_DATE = EXPIRY_DATE

// The demo pretends today is this date: Club Express Fall in Greenville,
// with a supplier fair and an in-person training the same day. Spring is
// behind it, so the demo reps are three-quarters through the year.
export const DEMO_TODAY = '2027-10-14'

// The live passport (reading Supabase) uses the real date in this time
// zone, where the program is run from. Supabase uses the same zone, so the
// two agree on what "today" is.
export const PROGRAM_TIME_ZONE = 'America/New_York'

// Teams are business units, each selling its own set of suppliers.
export const TEAMS = ['Communications', 'POSB', 'NetSec', 'Cisco', 'Federal'] as const

// Suppliers running trainings and Hub courses in the sample data. Keep them
// in this one array, and add new ones at the end: the seed script names each
// one Supplier A, B, C… by its place here, so moving one renames the rest.
// The passport never shows a supplier, and a stamp's look doesn't use them.
export const SUPPLIERS = [
  'Zebra',
  'Honeywell',
  'HP Poly',
  'HPE Aruba',
  'Juniper',
  'Extreme Networks',
  'Cambium',
  'Datalogic',
  'ASSA ABLOY',
  'Panasonic',
  'Brady',
  'Pioneer',
  'Cisco',
] as const

// Standings draws a short board once a view has more than `fullUpTo` reps:
// the top `top`, `aroundLine` reps either side of the President's Club line
// and `aroundYou` either side of you. The rest fold into gap rows that open
// `step` at a time. A gap smaller than `minGap` just gets drawn, since its
// row would take as much room as the rep it hides.
export const BOARD = { fullUpTo: 25, top: 10, aroundLine: 2, aroundYou: 3, step: 50, minGap: 2 } as const

// The demo opens as this rep when they're in the data. Otherwise it picks
// whoever is furthest from qualifying who could still get there today.
export const DEMO_REP = 'hannah-kowalski'

// What the demo's Record buttons stamp, all dated DEMO_TODAY. The Hub course
// is picked per rep (the first one in HUB_COURSES they haven't done). Quota
// is the year-end results button: it seals the quota and brings in the rep's
// supplier growth-target result from src/data/demo-growth-targets.json.
export const DEMO_EVENTS = {
  training: { event: 'Pioneer solutions workshop', supplier: 'Pioneer', format: 'in person', location: 'Greenville' },
  fair: { event: 'Fall Supplier Fair', supplier: '', format: 'in person', location: 'Greenville' },
  club: { event: 'Club Express Fall', supplier: '', format: 'in person', location: 'Greenville' },
  quota: { event: `${PROGRAM_YEAR} sales growth quota`, supplier: '', format: '', location: '' },
} as const

// The supplier-hosted courses on the Hub. The sample data and the demo pick
// from these.
export const HUB_COURSES = [
  { supplier: 'Zebra', event: 'Mobile computing essentials' },
  { supplier: 'Cisco', event: 'Meraki fundamentals' },
  { supplier: 'HPE Aruba', event: 'Instant On basics' },
  { supplier: 'Honeywell', event: 'Scanning portfolio tour' },
  { supplier: 'HP Poly', event: 'Video room design' },
  { supplier: 'Extreme Networks', event: 'Fabric networking 101' },
  { supplier: 'Panasonic', event: 'Toughbook lineup' },
  { supplier: 'Juniper', event: 'Mist wireless overview' },
] as const

// When the demo records a group event (a training, a fair, Club Express),
// roughly this share of everyone else who doesn't have it yet gets stamped too.
export const DEMO_SHARE = 0.65

// Seeds for anything random. Same seed, same sample data, every time.
export const DATA_SEED = 2027
// DEMO_SEED picks who else shows up to today's events. With 96, Jordan,
// Marcus and Priya make all three, and recording Club Express Fall takes
// "Activities done" from 0 to 18 of 60.
export const DEMO_SEED = 96

// Key for demo changes in localStorage. A saved recording keeps the emails of
// who got stamped, so bump this when DEMO_SEED or the data changes.
export const STORAGE_KEY = 'pcp-demo-v2'
