// The shape of the data, matching the two tabs of the tracking sheet: one row
// per rep, and one row per stamp a rep has earned. Column names are the keys.
// lib/sheet.ts turns a tab (or a CSV export of one) into these. The live
// passport builds the same shape from Supabase's counts (data/live.ts).

import type { Activity } from '../config.ts'

export type TrainingFormat = 'virtual' | 'in person'

// The Reps tab.
export interface RepRow {
  // What ties a rep to their stamps. The live passport never sees emails, so
  // there it's the rep's slug from Supabase instead.
  rep_email: string
  rep_name: string
  team: string
  start_date: string // YYYY-MM-DD, or '' when they were here all year
}

// The Stamps tab. Only things a rep actually did go in here: nothing upcoming,
// nothing missed.
export interface StampRow {
  rep_email: string
  activity: Activity
  event: string // "Zebra partner training", "Fall Supplier Fair", a Hub course's title
  supplier: string // trainings and Hub courses; '' for the rest
  date: string // YYYY-MM-DD, the day they attended or finished it
  format: TrainingFormat | '' // trainings; fairs and Club Express are in person
  location: string // city, when there is one
}

// A supplier growth-target result, once it has come in: met or not met.
// Reps with no result yet have no row. The demo dates its results the day
// Record brings them in, so the board's change column can tell before from
// after; live results have no date and count from the start.
export interface GrowthRow {
  rep_email: string
  met: boolean
  date?: string // YYYY-MM-DD, or absent
}

export interface PassportData {
  reps: RepRow[]
  stamps: StampRow[]
  growth?: GrowthRow[]
}
