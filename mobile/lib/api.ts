import axios from 'axios'
import * as SecureStore from 'expo-secure-store'
import { router } from 'expo-router'
import { COULD_NOT_REACH } from './connection'
import { guestDecisions } from './guestDecisions'
import { parseCachedUser } from './session'

// The ONE place the API origin is resolved. EXPO_PUBLIC_* vars are inlined at
// BUILD time, so this must stay a static `process.env.X` member expression for
// the bundler to substitute it — don't destructure or index into process.env.
// The localhost fallback is for `expo start` only; production builds get the
// real value from eas.json -> build.<profile>.env.
// Trailing slashes are stripped so the relative /api/photos/... proxy paths
// returned by the server concatenate cleanly in photoUrls().
export const API_BASE_URL = (
  process.env.EXPO_PUBLIC_API_URL || 'http://localhost:3001'
).replace(/\/+$/, '')

const baseURL = API_BASE_URL

export const TOKEN_KEY = 'jou3an_token'
const USER_KEY = 'jou3an_user'

/**
 * ⚠️ axios waits forever by default, so a weak signal used to leave spinners (and
 * the splash screen) up indefinitely. Our slowest normal answer is a few seconds.
 */
const TIMEOUT_MS = 15_000
/** Shorter at launch, where the splash can be waiting on it. */
const LAUNCH_TIMEOUT_MS = 8_000

export const api = axios.create({ baseURL, timeout: TIMEOUT_MS })

// Attach the JWT (from SecureStore) to every request.
api.interceptors.request.use(async (config) => {
  const token = await SecureStore.getItemAsync(TOKEN_KEY)
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

let onSessionExpired: (() => void) | null = null

/** AuthContext registers here, so the signed-in user goes when the token does. */
export function setSessionExpiredHandler(handler: (() => void) | null) {
  onSessionExpired = handler
}

// On 401, clear the stored token and bounce to login — silently.
// Skips the auth endpoints themselves (a 401 there is just bad credentials,
// handled locally by the login/signup screens and the mount-time authMe check).
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const status = error?.response?.status
    const url: string = error?.config?.url ?? ''
    if (status === 401 && !url.includes('/api/auth/')) {
      try {
        // A late answer to a previous login must not end the current one, nor
        // drag someone who has just left (deleted, signed out) to sign-in.
        const token = await getToken()
        const sent = error.config?.headers?.Authorization
        if (sent && sent !== `Bearer ${token}`) {
          return Promise.reject(error)
        }
        await clearSession()
      } catch {
        /* ignore */
      }
      onSessionExpired?.()
      try {
        router.replace('/(auth)/login')
      } catch {
        /* navigation not ready — ignore */
      }
    }
    return Promise.reject(error)
  },
)

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

// Imported rather than redeclared: lib/budget.ts owns the labels and the
// band<->null mapping, and a second spelling of the same union would drift.
import type { BudgetChoice } from './budget'

export type LocationArea =
  | 'JLT'
  | 'DIFC'
  | 'DOWNTOWN'
  | 'BUSINESS_BAY'
  | 'MARINA'
  | 'OTHER'

/**
 * A saved budget band. NULL on the user means "Any budget" — a real answer from
 * the quiz, not a missing one. See lib/budget.ts for the shared vocabulary and
 * the labels; `BudgetChoice` there is this type plus the explicit 'ANY'.
 *
 * ⚠️ It is a LEAN, not a ceiling: the server scores price fit with it and
 * filters nothing.
 */
export type BudgetRange = 'LOW' | 'MID' | 'HIGH'
export type AccountTier = 'FREE' | 'PRO'

/** How far from a user's favourites the engine may roam — the quiz's step 4. */
export type Adventurousness = 'SAFE' | 'BALANCED' | 'ADVENTUROUS'

/**
 * The dietary needs the taste quiz collects.
 *
 * ⚠️ Only the first three actually filter anything. `no-pork` is stored and
 * displayed but enforced nowhere — nothing in the catalogue marks pork and
 * Dubai is overwhelmingly halal, so the server declines to guess. Never write
 * UI copy that promises it is applied.
 */
export type DietaryNeed = 'vegetarian' | 'vegan' | 'no-pork' | 'gluten-free'

export interface User {
  id: string
  email: string
  name: string | null
  phoneNumber: string | null
  googleId: string | null
  locationArea: LocationArea
  /**
   * Cuisines the user says they love. ⚠️ The quiz no longer ASKS this (it is
   * skip / budget / adventurousness) — it is settable from Profile and still
   * read by the engine as +2 per cuisine.
   */
  cuisinePreferences: string[]
  /** Cuisines the quiz's "rather skip" step collected — a -2 lean, not a ban. */
  dislikedCuisines: string[]
  /** Null = "Any budget". Never assume a band is present. */
  budgetRange: BudgetRange | null
  dietary: string[]
  adventurousness: Adventurousness
  /** Null = the quiz was never completed (it is skippable). */
  tasteQuizCompletedAt: string | null
  accountTier: AccountTier
  stripeCustomerId: string | null
  createdAt: string
  updatedAt: string
}

export interface Restaurant {
  /**
   * One-line "why this pick", from DecisionEngine v2. Absent on the v1 path and
   * on every other endpoint, so always render it conditionally.
   */
  reason?: string
  /**
   * Real Dubai neighbourhood from Google ("Al Satwa", "Mirdif", "Motor City").
   * Null until the row has been Places-synced — render via displayArea(), never
   * directly, so the deprecated `area` enum still covers the gap.
   */
  areaName?: string | null
  id: string
  name: string
  cuisineType: string
  area: LocationArea
  /** Null = price unknown (migration `price_optional`) — render through
   *  `aedRange()`, which hides the segment rather than inventing a band. */
  priceMin: number | null
  priceMax: number | null
  /**
   * ⚠️ DEPRECATED — hand-seeded only (10 rows). Read through `callablePhone()`,
   * which prefers `phoneNumber`. Same relationship as `area` -> `areaName`.
   */
  phone: string | null
  /**
   * Google's international number ("+971 4 331 5353"), filled by
   * `npm run sync:phones`. Null is normal and MEANS SOMETHING: the Call button
   * is hidden rather than shown dialling nothing.
   */
  phoneNumber?: string | null
  googleMapsUrl: string | null
  talabatUrl: string | null
  noonUrl: string | null
  deliverooUrl: string | null
  tags: string[]
  /** Seeded 0–10 score — ranking only, never displayed. Use googleRating. */
  ratingScore: number
  averageCalories: number | null
  /**
   * Two-sentence "vibe" line. Null on rows nothing has written one for, so
   * always render it conditionally — RestaurantDetailSheet and SelectionReward
   * are the ONLY two surfaces that show it; cards stay compact.
   */
  description?: string | null
  /** Relative /api/photos/... proxy paths from Google Places. Use photoUrls(). */
  photoUrls?: string[]
  /** Km from the user, to 1dp. Present only on located queries. */
  distanceKm?: number
  lat?: number | null
  lng?: number | null
  googleRating?: number | null
  /**
   * How many Google reviews are behind `googleRating`. Shown beside the score
   * on the cards so "4.9" from six reviews can't read like "4.9" from two
   * thousand. ⚠️ Still ranks NOTHING — it is display (and curation) only.
   */
  googleRatingCount?: number | null
}

export interface DailyToday {
  id: string
  date: string
  themeLabel: string
  isLive: boolean
  results: Restaurant[]
}

export interface DecisionResponse {
  results: Restaurant[]
  sessionId: string
  /** Radius that produced these picks; null when the city-wide fallback ran. */
  radiusKm?: number | null
  /** NEARBY = 5km, WIDER = 10km, CITY = no radius (all of Dubai). */
  radiusTier?: 'NEARBY' | 'WIDER' | 'CITY'
  /** Which backend engine answered. Present while v2 sits behind ENGINE_V2. */
  engine?: 'v1' | 'v2'
  /**
   * True when the brief ran out of restaurants the user had not already been
   * shown, so `excludeIds` was dropped and these are the top picks again. The
   * UI says so quietly, once — pretending they are new would be a lie the user
   * can see through. Absent on the v1 path, which tracks nothing.
   */
  cycled?: boolean
  /** Made by someone signed out, so this phone has to remember it. */
  guest?: boolean
}

/**
 * Structured filters from the Decide flow — what DecisionEngine v2 actually
 * reads. The prompt string is still sent alongside, but only for display and
 * history; nothing ranks off it any more.
 */
export interface DecisionFilters {
  cuisines?: string[]
  format?: 'Delivery' | 'Dine In'
  vibe?: 'Casual' | 'Fancy'
  /**
   * Budget for THIS query, from the Decide flow's pill. 'ANY' is explicit "no
   * budget". Outranks the user's saved band server-side, which is what lets a
   * signed-out user change it at all.
   */
  budget?: BudgetChoice
  /** Display label for a picked area; the coords are what actually filter. */
  areaName?: string
  /**
   * 0 on first load (so a same-day repeat is deterministic), incremented by
   * each Refresh tap to force a genuine re-roll.
   */
  refreshNonce?: number
  /**
   * Every restaurant already shown for THIS brief. The server removes them from
   * the pool before selection, so Refresh means "cards I haven't seen" rather
   * than "roll again, maybe the same". Reset when the brief changes; when the
   * brief is exhausted the server answers `cycled: true` instead of serving
   * fewer than 3.
   */
  excludeIds?: string[]
}

export interface DecisionSession {
  id: string
  promptText: string
  moodChipsUsed: string[]
  resultIds: string[]
  selectedResultId: string | null
  selectedResultName?: string | null
  createdAt: string
}

export interface AuthResponse {
  token: string
  user: User
}

/* ------------------------------------------------------------------ */
/* Auth endpoints                                                      */
/* ------------------------------------------------------------------ */

export async function authSignup(body: {
  name: string
  email: string
  password: string
}): Promise<AuthResponse> {
  const { data } = await api.post<AuthResponse>('/api/auth/signup', body)
  return data
}

/** Why a signup was refused — what the screen branches on. */
export type SignupFailure =
  /** This email already has an account; offer Sign In. */
  | { kind: 'duplicate'; message: string }
  /** The server rejected a field; `message` is its own wording. */
  | { kind: 'validation'; message: string }
  /** The request never arrived — no response at all. */
  | { kind: 'network'; message: string }
  | { kind: 'unknown'; message: string }

/**
 * Turns a thrown signup error into something the screen can actually say.
 *
 * ⚠️ Branches on the server's `code`, never on its prose — the message is
 * display copy and may be reworded at any time, while `SIGNUP_ERRORS` in
 * server/src/routes/auth.ts is the contract. The status is the fallback for an
 * older server that predates the codes.
 *
 * ⚠️ "No response" is a genuinely different failure from "rejected", and the
 * old screen collapsed both into "Unable to create your account. Please try
 * again." — which told someone with an existing account to keep retrying
 * something that could never work.
 */
export function signupFailureOf(err: unknown): SignupFailure {
  if (!axios.isAxiosError(err)) {
    return { kind: 'unknown', message: 'Something went wrong. Please try again.' }
  }

  if (!err.response) {
    return {
      kind: 'network',
      message: COULD_NOT_REACH,
    }
  }

  const { status, data } = err.response
  const body = (data ?? {}) as { code?: string; error?: string }

  if (body.code === 'EMAIL_TAKEN' || status === 409) {
    return { kind: 'duplicate', message: 'This email is already registered.' }
  }

  if (body.code === 'INVALID_INPUT' || status === 400) {
    return {
      kind: 'validation',
      // The server names the offending field; that beats anything generic.
      message: body.error ?? 'Please check your details and try again.',
    }
  }

  return {
    kind: 'unknown',
    message: body.error ?? 'Unable to create your account. Please try again.',
  }
}

export async function authLogin(body: {
  email: string
  password: string
}): Promise<AuthResponse> {
  const { data } = await api.post<AuthResponse>('/api/auth/login', body)
  return data
}

export async function authMe(): Promise<User> {
  const { data } = await api.get<User>('/api/auth/me', { timeout: LAUNCH_TIMEOUT_MS })
  return data
}

export async function authLogout(): Promise<void> {
  await api.post('/api/auth/logout')
}

/* ------------------------------------------------------------------ */
/* Data endpoints                                                      */
/* ------------------------------------------------------------------ */

export async function getDailyToday(): Promise<DailyToday> {
  const { data } = await api.get<DailyToday>('/api/daily/today')
  return data
}

/** Today's Daily Top 3 — the full pick object; `.results` holds the 3 restaurants. */
export async function getDailyPicks(): Promise<DailyToday> {
  return getDailyToday()
}

export async function postDecisionQuery(body: {
  prompt: string
  moodChips: string[]
  userId?: string
  lat?: number
  lng?: number
  cuisines?: string[]
  format?: 'Delivery' | 'Dine In'
  vibe?: 'Casual' | 'Fancy'
  areaName?: string
  refreshNonce?: number
  excludeIds?: string[]
}): Promise<DecisionResponse> {
  const { data } = await api.post<DecisionResponse>('/api/decisions/query', body)
  await rememberIfGuest(data)
  return data
}

/**
 * Decide flow entry point. Returns the 3 results plus the sessionId
 * (needed by saveDecisionSelection). The logged-in user is associated
 * automatically via the JWT request interceptor.
 */
export async function getDecision(
  prompt: string,
  moodChips: string[],
  coords?: { lat: number; lng: number } | null,
  filters?: DecisionFilters,
): Promise<DecisionResponse> {
  return postDecisionQuery({
    prompt,
    moodChips,
    ...(coords ? { lat: coords.lat, lng: coords.lng } : {}),
    ...(filters?.cuisines?.length ? { cuisines: filters.cuisines } : {}),
    ...(filters?.format ? { format: filters.format } : {}),
    ...(filters?.vibe ? { vibe: filters.vibe } : {}),
    ...(filters?.budget ? { budget: filters.budget } : {}),
    ...(filters?.areaName ? { areaName: filters.areaName } : {}),
    ...(filters?.excludeIds?.length ? { excludeIds: filters.excludeIds } : {}),
    refreshNonce: filters?.refreshNonce ?? 0,
  })
}

/**
 * Record which of the 3 results the user acted on and how.
 * Fire-and-forget from the UI — callers should not await or block on it.
 */
export async function saveDecisionSelection(
  sessionId: string,
  selectedId: string,
  actionTaken: string,
): Promise<void> {
  await api.patch(`/api/decisions/${sessionId}/select`, {
    selectedResultId: selectedId,
    actionTaken,
  })
}

export async function getRestaurant(id: string): Promise<Restaurant> {
  const { data } = await api.get<Restaurant>(`/api/restaurants/${id}`)
  return data
}

/** Paging + exclusion options for the Food Tinder deck. All optional. */
export interface NearbyOptions {
  /** KILOMETRES (the server reads km, not metres). Ignored without coords. */
  radiusKm?: number
  /** Page size. Omit for "everything", which is what older builds ask for. */
  limit?: number
  /** Rows to skip — how the deck pages through the pool. */
  offset?: number
  /**
   * Ids to leave out, e.g. what this session already swiped. Capped server-side
   * (it travels in the query string), so treat it as a courtesy, not a
   * guarantee — `offset` is what actually paginates.
   */
  exclude?: string[]
  /**
   * Deals the pool in a deterministic shuffled order instead of id-ascending /
   * nearest-first.
   *
   * ⚠️ Must be the SAME value for every page of one session, or `offset` pages
   * through a pack that is re-dealt between requests — the same restaurant
   * twice, others never. One seed per app launch is the contract.
   */
  seed?: number
}

/**
 * Nearby (Food Tinder) — passes lat/lng when a location is available.
 *
 * Returns a bare array; a page SHORTER than `limit` means the pool is
 * exhausted, which is how the deck knows to start looping instead of ending.
 */
export async function getNearbyRestaurants(
  coords?: { lat: number; lng: number } | null,
  options: NearbyOptions = {},
): Promise<Restaurant[]> {
  const { radiusKm = 5, limit, offset, exclude, seed } = options
  const { data } = await api.get<Restaurant[]>('/api/restaurants/nearby', {
    params: {
      ...(coords ? { lat: coords.lat, lng: coords.lng, radius: radiusKm } : {}),
      ...(limit !== undefined ? { limit } : {}),
      ...(offset ? { offset } : {}),
      ...(exclude?.length ? { exclude: exclude.join(',') } : {}),
      ...(seed !== undefined ? { seed } : {}),
    },
  })
  return data
}

/** One hit from the "Pick an area" search. */
export interface AreaSuggestion {
  name: string
  area: string
  lat: number
  lng: number
}

/**
 * Dubai-restricted place search for the Decide flow's area picker.
 * The Places key lives on the server — the app never calls Google directly.
 */
export async function searchAreas(q: string): Promise<AreaSuggestion[]> {
  const { data } = await api.get<{ results: AreaSuggestion[] }>(
    '/api/places/search-area',
    { params: { q } },
  )
  return data.results ?? []
}

/** One card judged, in the order it was judged. */
export interface Swipe {
  restaurantId: string
  direction: 'LEFT' | 'RIGHT'
}

/**
 * Send the swipe log, get back 3 recommendations + a sessionId.
 *
 * ⚠️ `swipes` is what makes a LEFT swipe mean anything. The likes alone say what
 * someone wants; the passes say what they keep refusing, which the profile has
 * no other way to learn (-0.25 per pass, server-side). `likedIds` is still sent
 * because it is what picks the three results, and because the endpoint has to
 * keep answering older builds that send only that.
 *
 * The server de-duplicates repeats — the deck loops, so a long session genuinely
 * re-shows cards — keeping the most recent judgement of each.
 */
export async function tinderSuggest(
  likedIds: string[],
  swipes: Swipe[] = [],
): Promise<DecisionResponse> {
  const { data } = await api.post<DecisionResponse>('/api/decisions/tinder-suggest', {
    likedIds,
    ...(swipes.length ? { swipes } : {}),
  })
  await rememberIfGuest(data)
  return data
}

/* ------------------------------------------------------------------ */
/* Deleting an account, clearing a guest's data                        */
/* ------------------------------------------------------------------ */

const guestList = guestDecisions({
  get: (key) => SecureStore.getItemAsync(key),
  set: (key, value) => SecureStore.setItemAsync(key, value),
  remove: (key) => SecureStore.deleteItemAsync(key),
})

/** Never worth failing a decision over. */
async function rememberIfGuest({ guest, sessionId }: DecisionResponse) {
  if (guest) await guestList.add(sessionId).catch(() => {})
}

/**
 * Permanently delete the signed-in account, plus anything this phone decided
 * while signed out. The server takes "whose" from the token alone.
 *
 * Resolves only once the server has confirmed it. Safe to call again.
 */
export async function deleteMyAccount(): Promise<void> {
  const guestDecisionIds = await guestList.all().catch(() => [])
  await api.post('/api/users/me/delete', { guestDecisionIds })
  await guestList.forget(guestDecisionIds).catch(() => {})
}

/** A guest's "Clear my data": off the server first, then off the phone. */
export async function clearGuestData(): Promise<void> {
  const decisionIds = await guestList.all()
  if (!decisionIds.length) return
  await api.post('/api/decisions/forget', { decisionIds })
  await guestList.forget(decisionIds)
}

/* ------------------------------------------------------------------ */
/* Taste quiz                                                          */
/* ------------------------------------------------------------------ */

/**
 * What the onboarding quiz submits. Every field is optional because every step
 * is skippable — answering two of four still applies those two.
 */
export interface TasteQuizAnswers {
  /** Not asked by the quiz any more; Profile can still set it. */
  lovedCuisines?: string[]
  /** The quiz's step 1 — cuisines to skip. A soft -2 each, never a filter. */
  dislikedCuisines?: string[]
  /** Not asked by the quiz any more; edited from Profile → Preferences. */
  dietary?: DietaryNeed[]
  /** ⚠️ NULL is a real answer ("Any budget"); undefined leaves it unchanged. */
  budgetRange?: BudgetRange | null
  adventurousness?: Adventurousness
}

export interface TasteQuizResponse {
  user: User
  /** The cuisine weights the quiz actually seeded, for debugging. */
  quizWeights: Record<string, number>
  /** Which declared needs filter anything — see DietaryNeed. */
  dietary: { enforced: DietaryNeed[]; stored: DietaryNeed[] }
}

/**
 * Submit the quiz. The server stores the answers AND re-derives the engine
 * inputs from them, so this one call is the whole effect.
 */
export async function submitTasteQuiz(
  answers: TasteQuizAnswers,
): Promise<TasteQuizResponse> {
  const { data } = await api.post<TasteQuizResponse>('/api/users/me/taste-quiz', answers)
  return data
}

/**
 * One or more saved preferences, changed in place.
 *
 * Routed server-side through the SAME translation the quiz uses, so editing a
 * preference from Profile (or the Decide flow's budget pill) re-derives the
 * engine's inputs exactly as finishing the quiz would. It deliberately does NOT
 * stamp `tasteQuizCompletedAt` — changing one setting is not taking the quiz.
 *
 * Returns the updated user; hand it to `applyUser()` so the cached copy cannot
 * go stale behind the UI.
 */
export interface PreferencesPatch {
  cuisinePreferences?: string[]
  dislikedCuisines?: string[]
  dietary?: DietaryNeed[]
  /** ⚠️ NULL clears the band ("Any budget"); undefined leaves it alone. */
  budgetRange?: BudgetRange | null
  adventurousness?: Adventurousness
}

export async function updatePreferences(patch: PreferencesPatch): Promise<User> {
  const { data } = await api.patch<User>('/api/users/me/preferences', patch)
  return data
}

export async function getUserHistory(): Promise<DecisionSession[]> {
  const { data } = await api.get<DecisionSession[]>('/api/users/me/history')
  return data
}

export interface HistoryItem {
  id: string
  restaurantId: string
  restaurantName: string
  cuisine: string
  /** @deprecated Coarse 5-value enum — use displayArea(). */
  area: LocationArea
  areaName?: string | null
  /** Null when the price is unknown — the row hides the segment. */
  priceRange: string | null
  actionTaken: 'DIRECTIONS' | 'CALL' | 'ORDER' | 'SELECT' | null
  createdAt: string
  tags: string[]
  /** Seeded 0–10 score — ranking only, never displayed. Use googleRating. */
  ratingScore: number
  /** Google's 0–5 rating; null until the restaurant has been Places-synced. */
  googleRating?: number | null
  calories: number | null
  /** Two-sentence "vibe" line; null when nothing has written one. */
  description?: string | null
  /** Google's international number; read through `callablePhone()`. */
  phoneNumber?: string | null
  /** @deprecated Hand-seeded fallback — `callablePhone()` handles both. */
  phone?: string | null
  /** Direct Talabat page when we have one; `orderUrl()` falls back to search. */
  talabatUrl?: string | null
  /** Relative /api/photos/... proxy paths — pass through photoUrls(). */
  photoUrls?: string[]
}

/** The signed-in user's decision history (picks with a selection), newest first. */
export async function getDecisionHistory(): Promise<HistoryItem[]> {
  const { data } = await api.get<HistoryItem[]>('/api/decisions/history')
  return data
}

/* ------------------------------------------------------------------ */
/* Display helpers                                                     */
/* ------------------------------------------------------------------ */

const AREA_LABELS: Record<LocationArea, string> = {
  JLT: 'JLT',
  DIFC: 'DIFC',
  DOWNTOWN: 'Downtown',
  BUSINESS_BAY: 'Business Bay',
  MARINA: 'Marina',
  OTHER: 'Dubai',
}

/**
 * @deprecated The `LocationArea` enum only knows five districts, so most of
 * Dubai collapses to OTHER. Use `displayArea()`, which prefers the real
 * neighbourhood name and only falls back to this.
 */
export const prettyArea = (area: LocationArea) => AREA_LABELS[area] ?? 'Dubai'

/**
 * What to show for a restaurant's area.
 *
 * Prefers `areaName` (the real neighbourhood Google gave us) and falls back to
 * the deprecated enum's label, so a row that has never been synced still reads
 * sensibly instead of going blank.
 *
 * ⚠️ DISPLAY AND SEARCH ONLY. Nothing filters on this string — the radius
 * ladder and the decision engine run entirely off lat/lng.
 */
export function displayArea(r: {
  areaName?: string | null
  area?: LocationArea | null
}): string {
  const name = r.areaName?.trim()
  if (name) return name
  return AREA_LABELS[r.area ?? 'OTHER'] ?? 'Dubai'
}

// Tag display moved to lib/tags.ts (pure, so the lib-scoped tests can reach
// it); re-exported here so the existing call sites keep one import.
export { HIDDEN_TAGS, highlightTags, prettyTag, tagLabel, visibleTags } from './tags'
import { prettyTag, visibleTags } from './tags'
// Price display — same arrangement (pure, lib-tested, re-exported).
export { aedRange } from './price'

/** "1.2 km" — or null when we don't know how far away it is. */
export function prettyDistance(km?: number | null): string | null {
  return typeof km === 'number' ? `${km.toFixed(1)} km` : null
}

/**
 * Absolute URLs for a restaurant's Google Places photos.
 *
 * The server returns relative proxy paths ("/api/photos/places/…") so the
 * Places API key never reaches the app; this prefixes them with the API base.
 * Returns [] when the restaurant hasn't been synced yet — callers fall back to
 * `getPlaceholderImage`.
 */
export function photoUrls(
  restaurant?: { photoUrls?: string[] | null } | null,
): string[] {
  return (restaurant?.photoUrls ?? []).map((path) =>
    path.startsWith('http') ? path : `${baseURL}${path}`,
  )
}

/**
 * The single image to show for a restaurant, with a deterministic placeholder
 * fallback. `index` picks the placeholder when there are no real photos.
 */
export function primaryPhotoUrl(
  restaurant: { photoUrls?: string[] | null } | null | undefined,
  index: number,
  placeholder: (i: number) => string,
): string {
  return photoUrls(restaurant)[0] ?? placeholder(index)
}

/** Derive display scores from a restaurant's rating + rank (server has no scores). */
export function deriveScores(rank: number, rating: number) {
  const base = Math.round(rating * 20) // 0–100-ish
  const table: Record<number, [number, number, number, number]> = {
    1: [96, 88, 82, 90],
    2: [89, 92, 74, 84],
    3: [84, 79, 91, 71],
  }
  const [match, value, speed, popularity] = table[rank] ?? [
    base,
    base - 5,
    base - 10,
    base - 8,
  ]
  return {
    matchScore: match,
    valueScore: value,
    speedScore: speed,
    popularityScore: popularity,
  }
}

/** First 1–2 (visible) tags → a human reasoning string. */
export function deriveReasoning(tags: string[]) {
  const shown = visibleTags(tags)
  if (!shown.length) return 'Top match'
  return shown.slice(0, 2).map(prettyTag).join(' · ')
}

/** First available delivery URL (Order button). */
export function deliveryUrl(r: Restaurant): string | null {
  return r.talabatUrl || r.noonUrl || r.deliverooUrl || null
}

/* ------------------------------------------------------------------ */
/* The three action buttons                                            */
/* ------------------------------------------------------------------ */

/** Anything carrying the two phone columns — a Restaurant or a HistoryItem. */
type HasPhone = { phoneNumber?: string | null; phone?: string | null }

/**
 * A dialable number, or null when we have none.
 *
 * Google's international form first (it connects from any network, which
 * matters in a city this full of visitors), then the deprecated hand-seeded
 * `phone` so the ten original rows never lose the number somebody typed in.
 *
 * ⚠️ NULL IS A REAL ANSWER and the UI must act on it: the Call button is
 * HIDDEN, not disabled and not quietly rerouted. Call used to fall through to
 * Google Maps when there was no number, which is how a button labelled "call"
 * ended up opening a map — the bug this whole change exists to fix.
 */
export function callablePhone(r: HasPhone | null | undefined): string | null {
  const preferred = r?.phoneNumber?.trim()
  if (preferred) return preferred
  const legacy = r?.phone?.trim()
  return legacy || null
}

/**
 * `tel:` target — the number stripped to what a dialer accepts.
 *
 * Spaces, dashes and parentheses are display formatting; iOS tolerates some of
 * it and Android does not, so neither gets the chance. A leading "+" is kept:
 * it is what makes the number work from a foreign SIM.
 */
export function telUrl(phone: string): string {
  const cleaned = phone.replace(/[^\d+]/g, '')
  return `tel:${cleaned}`
}

/**
 * Talabat's iOS/Android app scheme, tried before the website.
 *
 * ⚠️ UNVERIFIED AGAINST A REAL INSTALL — nobody here has the Talabat app, and
 * the simulator cannot have it. This is safe anyway because every caller
 * guards with `Linking.canOpenURL`: if the scheme is wrong, or the app is not
 * installed, or iOS has not been told to allow the query (see
 * `LSApplicationQueriesSchemes` in app.json), the check returns false and the
 * web URL opens instead. The worst case is the status quo, not a dead button.
 */
export const TALABAT_SCHEME = 'talabat://'

/**
 * Where "Order" goes.
 *
 * 1. The restaurant's own Talabat page when the catalogue has one (the ten
 *    seeded rows do). This is the only option that lands on the actual menu,
 *    and on a device with the app installed Talabat's universal links open it
 *    there rather than in Safari — which is the real "deep link", and a far
 *    more reliable one than a custom scheme.
 * 2. Otherwise Talabat's UAE restaurants page, carrying the name as `query`.
 *
 * ⚠️ STEP 2 DOES NOT PRE-FILL THE SEARCH BOX, and the copy must never imply it
 * does. Verified in a real browser on 2026-10-04: `talabat.com/uae/search` is
 * a 404, and on `/uae/restaurants` the `query` param is only echoed back into
 * the page's nav links — typing into Talabat's own search box filters the list
 * CLIENT-SIDE without ever changing the URL, so there is no address Talabat
 * will accept a search term at. The param is kept because it is harmless and
 * starts working for free if they ever honour it; the user lands on Talabat's
 * restaurant list with a working search box, one short step from the dish.
 */
export function orderUrl(r: { name: string; talabatUrl?: string | null }): string {
  if (r.talabatUrl) return r.talabatUrl
  return `https://www.talabat.com/uae/restaurants?query=${encodeURIComponent(r.name)}`
}

/* ------------------------------------------------------------------ */
/* SecureStore session helpers                                         */
/* ------------------------------------------------------------------ */

export async function saveToken(token: string) {
  await SecureStore.setItemAsync(TOKEN_KEY, token)
}

export async function getToken() {
  return SecureStore.getItemAsync(TOKEN_KEY)
}

/**
 * The signed-in user, kept beside the token so the app still knows who you are
 * when it opens without a connection.
 */
export async function saveCachedUser(user: User) {
  await SecureStore.setItemAsync(USER_KEY, JSON.stringify(user))
}

export async function getCachedUser(): Promise<User | null> {
  return parseCachedUser(await SecureStore.getItemAsync(USER_KEY))
}

export async function clearSession() {
  await SecureStore.deleteItemAsync(TOKEN_KEY)
  await SecureStore.deleteItemAsync(USER_KEY)
}
