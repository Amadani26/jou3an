import { Router } from 'express'
import prisma from '../lib/prisma'
import { withPhotoUrls, withPhotoUrlsAll } from '../lib/photos'
import { isInDubai, withinRadius } from '../lib/geo'
import { SERVEABLE_WHERE } from '../lib/venueType'
import { seededShuffle } from '../services/engine/rng'

const router = Router()

const DEFAULT_RADIUS_KM = 5

/**
 * Hard ceiling on a page, and the page size when `limit` is missing or invalid,
 * so no single request returns the whole catalogue. Callers page with `offset`.
 */
const MAX_LIMIT = 100

/**
 * The fewest rows a page holds, even when fewer are asked for.
 *
 * ⚠️ FOR APP BUILDS ALREADY ON PHONES. Swipe asks for 20 at a time, and builds up
 * to 6 treat ONE failed request as "no more restaurants": they repeat the first
 * page for the rest of the session. More cards up front means that request comes
 * later and less often. Safe because every build advances `offset` by the rows it
 * RECEIVED, and "shorter than I asked for" still means the end.
 */
const MIN_PAGE = 60

/**
 * What a Swipe card and its detail sheet use. The rest (opening hours, Google's
 * raw types, sync dates) doubled the size of every page and no build reads it.
 */
const CARD_FIELDS = {
  id: true,
  name: true,
  cuisineType: true,
  area: true,
  areaName: true,
  priceMin: true,
  priceMax: true,
  phone: true,
  phoneNumber: true,
  googleMapsUrl: true,
  talabatUrl: true,
  noonUrl: true,
  deliverooUrl: true,
  tags: true,
  ratingScore: true,
  averageCalories: true,
  description: true,
  photoRefs: true,
  lat: true,
  lng: true,
  googleRating: true,
  googleRatingCount: true,
} as const

/**
 * Cap on the `exclude` list.
 *
 * It rides in the query string, and a few hundred cuids is already ~8 KB. Past
 * this the client is better served by `offset`: exclusion exists to keep a
 * freshly-switched deck from re-showing what was just swiped, not to carry an
 * entire session's history in a URL.
 */
const MAX_EXCLUDE = 300

/** `?exclude=a,b,c` (repeatable). Anything unparseable is simply ignored. */
function parseExclude(raw: unknown): Set<string> {
  const parts = (Array.isArray(raw) ? raw : [raw])
    .filter((v): v is string => typeof v === 'string')
    .flatMap((v) => v.split(','))
    .map((v) => v.trim())
    .filter(Boolean)
  return new Set(parts.slice(0, MAX_EXCLUDE))
}

/**
 * GET /api/restaurants/nearby?lat=&lng=&radius=
 *
 * With coordinates: servable restaurants within `radius` km (default 5), each
 * carrying `distanceKm`, nearest first. Without coordinates: any servable row,
 * ordered by id so paging is stable. `radius` is in KILOMETRES.
 *
 * PAGING (all optional):
 *   `limit`   page size, between MIN_PAGE and MAX_LIMIT, defaulting to the latter. ⚠️ Omitting it
 *             used to return every row; only builds before 5 relied on that.
 *   `offset`  rows to skip, applied AFTER the radius filter and the exclusions
 *   `exclude` comma-separated ids to omit (e.g. what this session already
 *             swiped), capped at MAX_EXCLUDE
 *   `seed`    deal the pool in a deterministic shuffled order instead of
 *             id-ascending / nearest-first — see below
 *
 * ⚠️ `seed` exists because the deck's default order is a tour of the catalogue
 * rather than a deck of cards. Ordered by id, "Anywhere" descended through
 * Dubai area by area: twenty cards from one neighbourhood, then twenty from the
 * next, which reads as a list someone forgot to shuffle. A seeded shuffle fixes
 * it WITHOUT breaking `offset`, which is the whole difficulty — the order has to
 * be identical across every page of one session, so it cannot come from
 * `Math.random()` per request. One seed per app session gives a shuffled deck
 * that pages correctly and is dealt differently next launch.
 *
 * ⚠️ With coordinates the shuffle REPLACES nearest-first, on purpose. Food
 * Tinder is for discovery, not for finding the closest dinner — the radius has
 * already said "near enough", and within it the nearest-first ordering only
 * meant the user swiped their own street before seeing anywhere else. Each card
 * still shows its own distance.
 *
 * The response stays a BARE ARRAY. Food Tinder infers "that's everything" from
 * a short page, which keeps every existing client working — wrapping it in
 * `{ results, hasMore }` would have broken all of them.
 *
 * "Servable" = active AND venueType RESTAURANT: this feeds Food Tinder, whose
 * swipes train the taste profile, so a parked cafe must never appear here.
 *
 * Must be declared BEFORE '/:id' so "nearby" isn't matched as an id.
 */
router.get('/nearby', async (req, res) => {
  // Ordered by id so that, with no coordinates to sort by, `offset` means the
  // same thing from one request to the next.
  const restaurants = await prisma.restaurant.findMany({
    where: SERVEABLE_WHERE,
    select: CARD_FIELDS,
    orderBy: { id: 'asc' },
  })

  const lat = Number(req.query.lat)
  const lng = Number(req.query.lng)
  // Outside Dubai counts as no position: all of Dubai, rather than an empty deck.
  const hasOrigin = Number.isFinite(lat) && Number.isFinite(lng) && isInDubai({ lat, lng })

  let pool = restaurants
  if (hasOrigin) {
    const parsedRadius = Number(req.query.radius)
    const radiusKm =
      Number.isFinite(parsedRadius) && parsedRadius > 0 ? parsedRadius : DEFAULT_RADIUS_KM
    // Annotates distanceKm and sorts nearest-first — itself a stable order.
    pool = withinRadius(restaurants, { lat, lng }, radiusKm)
  }

  // Shuffled BEFORE the exclusions and the offset, so removing cards never
  // reorders what is left: the remaining deck stays a subsequence of the same
  // deal, which is what keeps paging consistent within a session.
  const parsedSeed = Number(req.query.seed)
  if (Number.isFinite(parsedSeed)) {
    pool = seededShuffle(pool, Math.abs(Math.floor(parsedSeed)) >>> 0)
  }

  const exclude = parseExclude(req.query.exclude)
  if (exclude.size) pool = pool.filter((r) => !exclude.has(r.id))

  const parsedOffset = Number(req.query.offset)
  const offset = Number.isFinite(parsedOffset) && parsedOffset > 0 ? Math.floor(parsedOffset) : 0

  const parsedLimit = Number(req.query.limit)
  const limit =
    Number.isFinite(parsedLimit) && parsedLimit > 0
      ? Math.min(Math.max(Math.ceil(parsedLimit), MIN_PAGE), MAX_LIMIT)
      : MAX_LIMIT

  // photoRefs only feed photoUrls; sending both would repeat every name.
  const page = withPhotoUrlsAll(pool.slice(offset, offset + limit))
  res.json(page.map(({ photoRefs: _photoRefs, ...card }) => card))
})

/**
 * GET /api/restaurants/:id
 *
 * Deliberately NOT gated on isActive/venueType: a restaurant the user picked
 * before it was pruned or reclassified must still open from their history.
 */
router.get('/:id', async (req, res) => {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: req.params.id },
  })
  if (!restaurant) {
    res.status(404).json({ error: 'Restaurant not found' })
    return
  }
  res.json(withPhotoUrls(restaurant))
})

export default router
