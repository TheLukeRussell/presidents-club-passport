// The mapping between the app's activities and the names analytics and the
// seed use. A slip here would file a count under the wrong kind everywhere
// at once.

import { describe, expect, it } from 'vitest'
import { ACTIVITIES } from '../config'
import { ACTIVITY_TYPES, activityOf, activityTypeOf, analyticsType, isActivityType } from './activity-types'

describe('activity types', () => {
  it('splits trainings by format and maps everything else one to one', () => {
    expect(activityTypeOf('training', 'in person')).toBe('in_person_training')
    expect(activityTypeOf('training', 'virtual')).toBe('virtual_training')
    expect(activityTypeOf('fair', 'in person')).toBe('supplier_fair')
    expect(activityTypeOf('hub', '')).toBe('hub_training')
    expect(activityTypeOf('club', 'in person')).toBe('club_express')
    expect(activityTypeOf('quota', '')).toBe('quota')
  })

  it('treats a training with no format as virtual, like the sheet does', () => {
    expect(activityTypeOf('training', '')).toBe('virtual_training')
  })

  it('round-trips every type', () => {
    for (const type of ACTIVITY_TYPES) {
      const { activity, format } = activityOf(type)
      expect(activityTypeOf(activity, format)).toBe(type)
    }
  })

  it('covers every app activity but the growth target, which is a result, not a stamp', () => {
    const covered = new Set(ACTIVITY_TYPES.map((t) => activityOf(t).activity))
    expect([...covered].sort()).toEqual(ACTIVITIES.filter((a) => a !== 'growth').sort())
  })

  it('knows its own names', () => {
    expect(isActivityType('hub_training')).toBe(true)
    expect(isActivityType('hub')).toBe(false)
    expect(isActivityType(undefined)).toBe(false)
  })

  it('names the growth target for analytics, though it has no type', () => {
    expect(analyticsType('growth', '')).toBe('growth_target')
    expect(analyticsType('training', 'in person')).toBe('in_person_training')
  })
})
