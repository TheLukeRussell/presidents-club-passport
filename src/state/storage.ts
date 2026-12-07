// Demo changes survive a reload through localStorage. Some browsers block
// storage (private windows, locked-down work laptops) and throw on access,
// so every read and write is wrapped and the app just runs in memory instead.

import { ACTIVITIES, STORAGE_KEY, type Activity } from '../config'

export interface SavedDemo {
  viewAs?: string // rep id
  // Who the demo's Record stamped, by activity.
  recorded?: Partial<Record<Activity, string[]>>
}

export function readSaved(): { saved: SavedDemo; ok: boolean } {
  let raw: string | null
  try {
    raw = window.localStorage.getItem(STORAGE_KEY)
  } catch {
    // Only a read that throws means storage is blocked.
    return { saved: {}, ok: false }
  }
  if (!raw) return { saved: {}, ok: true }
  try {
    return { saved: clean(JSON.parse(raw)), ok: true }
  } catch {
    // Junk that won't parse. Start fresh; the next write replaces it.
    return { saved: {}, ok: true }
  }
}

// Keep only fields of the right shape. A half-written or hand-edited value
// used to crash the app on every load until the site data was cleared.
function clean(value: unknown): SavedDemo {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const { viewAs, recorded } = value as Record<string, unknown>
  const out: SavedDemo = {}
  if (typeof viewAs === 'string') out.viewAs = viewAs
  if (recorded && typeof recorded === 'object' && !Array.isArray(recorded)) {
    const kept: Partial<Record<Activity, string[]>> = {}
    for (const activity of ACTIVITIES) {
      const emails = (recorded as Record<string, unknown>)[activity]
      if (Array.isArray(emails) && emails.every((e) => typeof e === 'string')) kept[activity] = emails
    }
    if (Object.keys(kept).length) out.recorded = kept
  }
  return out
}

export function writeSaved(saved: SavedDemo): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved))
    return true
  } catch {
    return false
  }
}

// The live passport remembers two things in this browser, under its own key
// (the demo's Reset wipes pcp-demo-v1, and this isn't demo state): the last
// passport opened, so the top bar's Passport link and the next visit go
// back to it, and which reps' cover celebrations have played here, so each
// plays once rather than on every visit. Rep ids, nothing more. Blocked
// storage just means it's forgotten.
const LIVE_KEY = 'pcp-live-v1'

interface LiveMemory {
  celebrated: string[]
  lastPassport: string | null
}

function readLive(): LiveMemory {
  try {
    const value = JSON.parse(window.localStorage.getItem(LIVE_KEY) ?? '{}') as { celebrated?: unknown; lastPassport?: unknown }
    return {
      celebrated: Array.isArray(value.celebrated) ? value.celebrated.filter((id): id is string => typeof id === 'string') : [],
      lastPassport: typeof value.lastPassport === 'string' ? value.lastPassport : null,
    }
  } catch {
    return { celebrated: [], lastPassport: null }
  }
}

function writeLive(change: Partial<LiveMemory>) {
  try {
    window.localStorage.setItem(LIVE_KEY, JSON.stringify({ ...readLive(), ...change }))
  } catch {
    // Blocked or full. A celebration may play again, which is harmless.
  }
}

export const celebratedBefore = (repId: string) => readLive().celebrated.includes(repId)
export const noteCelebrated = (repId: string) => writeLive({ celebrated: [...new Set([...readLive().celebrated, repId])] })
export const lastPassport = () => readLive().lastPassport
export const rememberPassport = (repId: string) => writeLive({ lastPassport: repId })
