// How each stamp looks. Trainings vary their shape and ink from stamp to
// stamp, so a full page looks like a well-used passport. Fairs, Hub courses
// and Club Express each have a shape of their own, so a page reads at a
// glance. Both come from a seed, as does the tilt, so it looks hand-stamped
// but never jumps around between reloads. The seed is the rep and the stamp's
// id, so a look never stands for a supplier or an event: the passport only
// shows counts.

import type { Activity } from '../config'
import { hashString, unitFor } from './random'

export const STAMP_SHAPES = ['circle', 'rect', 'oval', 'hexagon', 'ticket', 'octagon'] as const
export const STAMP_INKS = 3
export type StampShape = (typeof STAMP_SHAPES)[number] | 'banner' | 'shield' | 'diamond'

export interface StampLook {
  shape: StampShape
  ink: 1 | 2 | 3
  rotate: number // degrees
}

const MAX_TILT = 9

// Each of the other activities gets one shape and one ink, the same for every rep.
const ACTIVITY_LOOK: Partial<Record<Activity, Pick<StampLook, 'shape' | 'ink'>>> = {
  fair: { shape: 'banner', ink: 2 },
  hub: { shape: 'shield', ink: 1 },
  club: { shape: 'diamond', ink: 3 },
}

// Six shapes and three inks make 18 training looks. Stepping the ink by one
// extra each time the shapes come round again means 18 looks in a row never
// repeat a shape and ink. A training's look is picked from its stamp id.
export function stampLook(activity: Activity, repEmail: string, stampId: string): StampLook {
  const tilt = unitFor(`${repEmail}|${stampId}`, 0x5a17) * 2 - 1
  const rotate = Math.round(tilt * MAX_TILT * 10) / 10
  const fixed = ACTIVITY_LOOK[activity]
  if (fixed) return { ...fixed, rotate }
  const index = hashString(`${repEmail}|${stampId}`) % 18
  const shape = STAMP_SHAPES[index % STAMP_SHAPES.length]
  const ink = (((index + Math.floor(index / STAMP_SHAPES.length)) % STAMP_INKS) + 1) as StampLook['ink']
  return { shape, ink, rotate }
}
