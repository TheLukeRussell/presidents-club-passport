// How each stamp looks. Every kind of stamp has one shape and one ink, the
// same for every rep, so a page reads at a glance: the shape, the ink and the
// emblem (Stamp.tsx) all say the same thing. Only the tilt varies, seeded by
// the rep and the stamp's id, so it looks hand-stamped but never jumps around
// between reloads.
//
// Trainings used to vary their shape and ink by supplier, so a page of them
// looked like entry stamps from different countries. The passport only shows
// counts now, so that variety stood for nothing, and trainings got a look of
// their own like the rest.

import type { Activity } from '../config'
import { unitFor } from './random'

export type StampShape = 'circle' | 'banner' | 'shield' | 'diamond'
// The four stamp inks, --color-stamp-1 to --color-stamp-4 in tokens.css.
export type StampInk = 1 | 2 | 3 | 4

export interface StampLook {
  shape: StampShape
  ink: StampInk
  rotate: number // degrees
}

const MAX_TILT = 9

// One shape and ink per kind:
//   training      a circle, the classic entry stamp, in Royal purple (4)
//   supplier fair a ribbon with notched ends, in navy (2)
//   Hub course    a crest, in teal (1)
//   Club Express  a diamond on its point, in Charcoal (3)
// The two year-end results are seals, not stamps, so theirs are never drawn;
// they're here so every activity has an answer.
const LOOKS: Record<Activity, Pick<StampLook, 'shape' | 'ink'>> = {
  training: { shape: 'circle', ink: 4 },
  fair: { shape: 'banner', ink: 2 },
  hub: { shape: 'shield', ink: 1 },
  club: { shape: 'diamond', ink: 3 },
  quota: { shape: 'circle', ink: 4 },
  growth: { shape: 'circle', ink: 4 },
}

export function stampLook(activity: Activity, repEmail: string, stampId: string): StampLook {
  const tilt = unitFor(`${repEmail}|${stampId}`, 0x5a17) * 2 - 1
  const rotate = Math.round(tilt * MAX_TILT * 10) / 10
  return { ...LOOKS[activity], rotate }
}
