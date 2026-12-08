// How the app's activities (src/config.ts) line up with the names the rest
// of the system uses for them. The app keeps one "training" activity and
// tells in-person from virtual by each stamp's format; everywhere else they
// are two names, so a virtual training can never be counted toward the
// in-person four by something that forgets to check the format.
//
// These are the names analytics sends (activity_type) and the names the
// seed script maps the sample's stamps through. Supabase's tally uses the
// same names for its kinds (src/lib/imports.ts), except that Club Express is
// two kinds there, Fall and Spring. The supplier growth target isn't one:
// it's a met/not met result with a table of its own. Imports carry .ts
// extensions so the Node scripts can load this file directly.

import type { Activity } from '../config.ts'
import type { TrainingFormat } from './types.ts'

export const ACTIVITY_TYPES = [
  'in_person_training',
  'virtual_training',
  'supplier_fair',
  'hub_training',
  'club_express',
  'quota',
] as const

export type ActivityType = (typeof ACTIVITY_TYPES)[number]

export const isActivityType = (value: unknown): value is ActivityType =>
  typeof value === 'string' && (ACTIVITY_TYPES as readonly string[]).includes(value)

// The name analytics uses for an activity: its type, or
// growth_target for the supplier growth target, which has a table of its own.
export function analyticsType(activity: Activity, format: TrainingFormat | ''): string {
  return activity === 'growth' ? 'growth_target' : activityTypeOf(activity, format)
}

// The type for a stamp the app knows. A training with no format is
// virtual, the same rule the sheet parser uses: it can't count toward the
// in-person four, so it shouldn't be stored as in person either.
export function activityTypeOf(activity: Exclude<Activity, 'growth'>, format: TrainingFormat | ''): ActivityType {
  switch (activity) {
    case 'training':
      return format === 'in person' ? 'in_person_training' : 'virtual_training'
    case 'fair':
      return 'supplier_fair'
    case 'hub':
      return 'hub_training'
    case 'club':
      return 'club_express'
    case 'quota':
      return 'quota'
  }
}

// And back: the app activity and format for a type. Only the tests call it
// now (data/live.ts maps passport_counts' columns itself). Fairs and
// Club Express happen in a room, Hub courses and the quota have no format.
// The growth target is never a stamp, so no type maps to it.
export function activityOf(type: ActivityType): { activity: Exclude<Activity, 'growth'>; format: TrainingFormat | '' } {
  switch (type) {
    case 'in_person_training':
      return { activity: 'training', format: 'in person' }
    case 'virtual_training':
      return { activity: 'training', format: 'virtual' }
    case 'supplier_fair':
      return { activity: 'fair', format: 'in person' }
    case 'hub_training':
      return { activity: 'hub', format: '' }
    case 'club_express':
      return { activity: 'club', format: 'in person' }
    case 'quota':
      return { activity: 'quota', format: '' }
  }
}
