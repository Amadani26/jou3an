/**
 * What Swipe remembers for as long as the app is open.
 *
 * Here rather than in the screen so that deleting an account, or clearing a
 * guest's data, can reset it. Never written to disk.
 */
export type LocationMode = 'nearby' | 'anywhere' | 'area'

export interface DeckLocation {
  mode: LocationMode
  /** Null for 'anywhere', and for 'nearby' until permission is granted. */
  coords: { lat: number; lng: number } | null
  /** The picked area's name, shown on the pill. Null unless mode is 'area'. */
  areaLabel: string | null
}

export const ANYWHERE: DeckLocation = { mode: 'anywhere', coords: null, areaLabel: null }
/** Kilometres. */
export const RADIUS_DEFAULT = 5

/**
 * The location and radius, remembered for the session.
 *
 * Outside the component on purpose: the tab unmounts when you leave it, and
 * re-deciding "where am I eating" every time you come back to the deck is exactly
 * the kind of re-work this app exists to remove. NOT persisted to disk — a new
 * launch starts from Anywhere, because yesterday's area is rarely today's.
 */
export const swipeSession = { location: ANYWHERE, radiusKm: RADIUS_DEFAULT }

export function resetSwipeSession() {
  swipeSession.location = ANYWHERE
  swipeSession.radiusKm = RADIUS_DEFAULT
}
