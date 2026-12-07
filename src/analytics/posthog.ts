// PostHog for the passport: three events, nothing automatic, nothing before
// consent. (Stamps used to open a detail slip, sent as stamp_viewed; they
// don't open anything now, so there's no such event.)
//
//   passport_viewed     a passport opens (once per rep per visit to the screen)
//   activity_clicked    a checklist row is tapped to jump to that activity
//   passport_completed  the demo only: a Record took a sample rep to all six
//
// posthog-js isn't downloaded until there's consent and a key in config.js.
// Events from before then are dropped, not queued. Nobody signs in, so
// nobody is identified: every visitor is an anonymous browser id, and no
// person profiles are made. Who has qualified comes from Supabase instead
// (the posthog schema's views), not from who happened to open a passport.
// Autocapture, pageviews, session replay, surveys, heatmaps, feature flags
// and outside scripts are all off here, whatever the project's own settings say.

import type { PostHog } from 'posthog-js'
import { runtime } from '../runtime'
import { consentNow, onConsentChange } from './consent'

export type PassportEvent = 'passport_viewed' | 'activity_clicked' | 'passport_completed'
type Props = Record<string, string | number | boolean | null>

let posthog: PostHog | null = null
let starting: Promise<PostHog | null> | null = null

// Rep IDs in the address are made from their names (#/passport/hannah-kowalski),
// so they don't go to PostHog: the part after the route's name becomes :rep.
// That's done for any route with a second part, however the address was
// typed, because the router opens #/Passport/..., #passport/... and
// %-encoded spellings too, and the slug would otherwise ride along on every
// event in the session. Only the passport route has a second part, so
// nothing else changes. A stray ?code= (an old sign-in link) is dropped too.
const HASH_ROUTE = /#\/*([^/?#]+)\/+[^/?#]+/
export function scrubUrl(value: unknown): unknown {
  if (typeof value !== 'string' || !value) return value
  try {
    const url = new URL(value)
    url.searchParams.delete('code')
    url.hash = url.hash.replace(HASH_ROUTE, '#/$1/:rep')
    return url.toString()
  } catch {
    return value.replace(HASH_ROUTE, '#/$1/:rep').replace(/([?&])code=[^&#]*&?/, '$1')
  }
}

// Runs on every event just before it's sent. PostHog adds addresses under
// several names ($current_url, $session_entry_url, $initial_current_url,
// $referrer, and more in newer versions), so rather than keep a list, every
// value that's an address or carries a passport route is cleaned.
const looksLikeAddress = (value: string) => /^https?:\/\//.test(value) || HASH_ROUTE.test(value)
export function scrubEvent<T extends { properties?: Record<string, unknown>; $set?: Record<string, unknown>; $set_once?: Record<string, unknown> } | null>(event: T): T {
  if (!event) return event
  for (const bag of [event.properties, event.$set, event.$set_once]) {
    if (!bag) continue
    for (const [key, value] of Object.entries(bag)) {
      if (typeof value === 'string' && looksLikeAddress(value)) bag[key] = scrubUrl(value)
    }
  }
  return event
}

function start(): Promise<PostHog | null> {
  const settings = runtime.posthog
  if (!settings) return Promise.resolve(null)
  starting ??= import('posthog-js').then(({ default: ph }) => {
    ph.init(settings.key, {
      api_host: settings.host,
      // Nobody is identified, so no person profiles are made.
      person_profiles: 'identified_only',
      persistence: 'localStorage',
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      capture_heatmaps: false,
      capture_dead_clicks: false,
      capture_exceptions: false,
      capture_performance: false,
      rageclick: false,
      disable_session_recording: true,
      disable_surveys: true,
      // No feature flags are used. Turning them off also keeps remote config,
      // the toolbar and site apps from loading.
      advanced_disable_flags: true,
      disable_external_dependency_loading: true,
      before_send: (event) => scrubEvent(event),
    })
    // The demo and the live passport never share an id. Going from one to
    // the other in this browser starts as someone new. A browser that was
    // identified back when the live passport had sign-in starts fresh too.
    const previous = ph.get_property('app_mode')
    if ((previous && previous !== runtime.mode) || ph.get_property('$user_state') === 'identified') ph.reset()
    ph.register({ app_mode: runtime.mode })
    posthog = ph
    // "No thanks" may have been clicked while this was downloading.
    if (consentNow() !== 'granted') forgetVisitor(ph)
    return ph
  })
  return starting
}

// PostHog's own storage in this browser: its ph_<key>_... entries.
function clearStoredIds() {
  for (const store of [window.localStorage, window.sessionStorage]) {
    try {
      for (const key of Object.keys(store)) if (key.startsWith('ph_')) store.removeItem(key)
    } catch {
      // Storage blocked: there's nothing stored to clear.
    }
  }
}

// Turns analytics on or off as consent changes.
//   - No: forget this visitor entirely (a new id and device id), opt out,
//     stop PostHog storing anything, and clear what it stored. reset() comes
//     first because it also clears PostHog's own record of the opt-out.
//   - Yes again, on the same page: let it store again and opt back in,
//     without sending an extra opt-in event.
function sync() {
  const consent = consentNow()
  if (consent === 'granted') {
    void start().then((ph) => {
      if (!ph || !ph.has_opted_out_capturing()) return
      ph.set_config({ disable_persistence: false })
      ph.opt_in_capturing({ captureEventName: false })
      ph.register({ app_mode: runtime.mode })
    })
  } else if (consent === 'denied' && posthog) {
    forgetVisitor(posthog)
  }
}

// No thanks: a new id and device id, opted out, nothing stored any more,
// and what was stored cleared.
function forgetVisitor(ph: PostHog) {
  ph.reset({ resetDeviceID: true })
  ph.opt_out_capturing()
  ph.set_config({ disable_persistence: true })
  clearStoredIds()
}

if (typeof window !== 'undefined' && runtime.posthog) {
  sync()
  onConsentChange(sync)
}

const allowed = () => runtime.posthog !== null && consentNow() === 'granted'

// With consent, PostHog may still be downloading when the first event
// happens (the passport opening, say), so wait for it. Without consent the
// event is dropped.
function whenReady(send: (ph: PostHog) => void) {
  if (!allowed()) return
  void start().then((ph) => {
    if (!ph || !allowed() || ph.has_opted_out_capturing()) return
    send(ph)
  })
}

// app_mode goes on each event as well as being registered, so it survives
// a reset.
export function track(event: PassportEvent, props: Props = {}) {
  whenReady((ph) => ph.capture(event, { ...props, app_mode: runtime.mode }))
}
