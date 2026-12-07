// The sponsoring suppliers, from src/data/sponsors.json, grouped by tier for
// the passport's sponsors page. Each entry is a name (printed on its tile
// and read out as the logo's text), a tier, and a logo: a path under public/
// (like "sponsors/supplier-a.svg"), or "" to show the name on a plain tile
// until the logo is in. Anything malformed is skipped, not shown broken.

export const TIERS = ['Platinum', 'Gold', 'Silver'] as const
export type Tier = (typeof TIERS)[number]

export interface Sponsor {
  name: string
  tier: Tier
  logo: string // '' for a name tile
}

const isTier = (value: unknown): value is Tier => (TIERS as readonly unknown[]).includes(value)

export function cleanSponsors(value: unknown): Sponsor[] {
  const list = (value as { sponsors?: unknown } | null)?.sponsors
  if (!Array.isArray(list)) return []
  return list.flatMap((entry): Sponsor[] => {
    const { name, tier, logo } = (entry ?? {}) as Record<string, unknown>
    if (typeof name !== 'string' || !name.trim() || !isTier(tier)) return []
    return [{ name: name.trim(), tier, logo: typeof logo === 'string' ? logo.trim().replace(/^\/+/, '') : '' }]
  })
}

// Platinum first, then Gold, then Silver, each in the file's order. Tiers
// with nobody in them are left out.
export function byTier(sponsors: Sponsor[]): [Tier, Sponsor[]][] {
  return TIERS.map((tier): [Tier, Sponsor[]] => [tier, sponsors.filter((s) => s.tier === tier)]).filter(([, list]) => list.length > 0)
}
