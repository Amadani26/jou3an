/**
 * Access control and rate limits, exercised over real HTTP against the real
 * routers. Postgres and Google are both faked: nothing here can reach either.
 */
import type { AddressInfo } from 'node:net'
import { createServer, type Server } from 'node:http'
import express from 'express'
import bcrypt from 'bcryptjs'
import { Prisma } from '@prisma/client'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { catalogue, resetIds } from '../services/engine/fixtures'

const db = vi.hoisted(() => ({
  $transaction: vi.fn(),
  $queryRaw: vi.fn(),
  user: { findUnique: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
  restaurant: { findMany: vi.fn(), findUnique: vi.fn(), count: vi.fn() },
  decisionSession: {
    create: vi.fn(),
    findUnique: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
    deleteMany: vi.fn(),
  },
  decisionLog: { create: vi.fn(), deleteMany: vi.fn() },
  userTasteProfile: { findUnique: vi.fn(), upsert: vi.fn(), deleteMany: vi.fn() },
}))
vi.mock('../lib/prisma', () => ({ default: db, prisma: db }))

const google = vi.hoisted(() => ({ searchAreas: vi.fn(), photoMediaUrl: vi.fn() }))
vi.mock('../services/googlePlaces', async (importActual) => ({
  ...(await importActual<typeof import('../services/googlePlaces')>()),
  ...google,
}))

import { signToken } from '../middleware/auth'
import { AREA_SEARCH_DAILY_CAP } from '../lib/rateLimits'
import adminRouter from './admin'
import authRouter from './auth'
import decisionsRouter from './decisions'
import photosRouter from './photos'
import placesRouter from './places'
import publicRouter from './public'
import restaurantsRouter from './restaurants'
import usersRouter from './users'

const ALICE = { id: 'alice-id', email: 'alice@example.com', passwordHash: bcrypt.hashSync('right-password', 4) }
const MALLORY = { id: 'mallory-id', email: 'mallory@example.com', passwordHash: null }
const USERS = [ALICE, MALLORY]

let server: Server
let base: string

beforeAll(async () => {
  const app = express()
  app.set('trust proxy', 1)
  app.use(express.json())
  app.use('/api/admin', adminRouter)
  app.use('/api/auth', authRouter)
  app.use('/api/decisions', decisionsRouter)
  app.use('/api/photos', photosRouter)
  app.use('/api/places', placesRouter)
  app.use('/api/public', publicRouter)
  app.use('/api/restaurants', restaurantsRouter)
  app.use('/api/users', usersRouter)
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve())
  })
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => new Promise((resolve) => server.close(resolve)))

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json()

let lastIp = 0
/** The limiters live as long as the process, so each test calls from new IPs. */
const freshIp = () => `94.200.${Math.floor(++lastIp / 250)}.${(lastIp % 250) + 1}`
let ip: string

const call = (
  method: string,
  path: string,
  { as, body, from = ip, headers = {} }: {
    as?: { id: string }
    body?: unknown
    from?: string
    headers?: Record<string, string>
  } = {},
) =>
  fetch(base + path, {
    method,
    headers: {
      'x-real-ip': from,
      'content-type': 'application/json',
      ...(as ? { authorization: `Bearer ${signToken(as.id)}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

beforeEach(() => {
  ip = freshIp()
  vi.resetAllMocks()
  db.$transaction.mockImplementation(async (work: (tx: typeof db) => unknown) => work(db))
  db.user.findUnique.mockImplementation(async ({ where }) =>
    USERS.find((u) => u.id === where.id || u.email === where.email) ?? null,
  )
  db.decisionSession.create.mockImplementation(async ({ data }) => ({ id: 'new-session', ...data }))
  db.decisionSession.update.mockImplementation(async ({ where, data }) => ({ ...where, ...data }))
  db.decisionSession.findMany.mockResolvedValue([])
})
afterEach(() => vi.unstubAllEnvs())

describe('admin access', () => {
  beforeEach(() => {
    db.restaurant.count.mockResolvedValue(0)
    db.restaurant.findMany.mockResolvedValue([])
  })
  const asAlice = () => call('GET', '/api/admin/restaurants', { as: ALICE })

  it('is denied to everyone when ADMIN_USER_IDS is missing or blank', async () => {
    vi.stubEnv('ADMIN_USER_IDS', undefined)
    expect((await asAlice()).status).toBe(403)
    vi.stubEnv('ADMIN_USER_IDS', ' , ')
    expect((await asAlice()).status).toBe(403)
  })

  it('is never granted by email, even with the old ADMIN_EMAIL still set', async () => {
    vi.stubEnv('ADMIN_EMAIL', ALICE.email)
    expect((await asAlice()).status).toBe(403)
    vi.stubEnv('ADMIN_USER_IDS', ALICE.email)
    expect((await asAlice()).status).toBe(403)
  })

  it('is granted to a listed account id only', async () => {
    vi.stubEnv('ADMIN_USER_IDS', `someone-else, ${ALICE.id}`)
    expect((await asAlice()).status).toBe(200)
    expect((await call('GET', '/api/admin/restaurants', { as: MALLORY })).status).toBe(403)
    expect((await call('GET', '/api/admin/restaurants')).status).toBe(401)
  })
})

describe('decisions belong to whoever made them', () => {
  const select = (as?: { id: string }, selectedResultId = 'r1') =>
    call('PATCH', '/api/decisions/s1/select', { as, body: { selectedResultId, actionTaken: 'DIRECTIONS' } })
  const session = (userId: string | null) =>
    db.decisionSession.findUnique.mockResolvedValue({ userId, resultIds: ['r1', 'r2', 'r3'] })

  it('lets the owner record a choice', async () => {
    session(ALICE.id)
    expect((await select(ALICE)).status).toBe(200)
    expect(db.decisionSession.update).toHaveBeenCalledOnce()
  })

  it("answers 404 — not 401, which would sign the app out — for someone else's", async () => {
    session(ALICE.id)
    expect((await select(MALLORY)).status).toBe(404)
    expect((await select()).status).toBe(404)
    const expired = await call('PATCH', '/api/decisions/s1/select', {
      headers: { authorization: 'Bearer expired' },
      body: { selectedResultId: 'r1', actionTaken: 'SELECT' },
    })
    expect(expired.status).toBe(404)
    expect(db.decisionSession.update).not.toHaveBeenCalled()
    expect(db.userTasteProfile.upsert).not.toHaveBeenCalled()
  })

  it('keeps guest decisions working, including after the guest signs in', async () => {
    session(null)
    expect((await select()).status).toBe(200)
    expect((await select(ALICE)).status).toBe(200)
    expect(db.decisionSession.update.mock.calls[0][0].data).not.toHaveProperty('userId')
  })

  it('refuses a restaurant the decision never offered', async () => {
    session(null)
    expect((await select(undefined, 'not-offered')).status).toBe(400)
    expect(db.decisionSession.update).not.toHaveBeenCalled()
  })

  describe.each(['true', 'false'])('POST /query with ENGINE_V2=%s', (flag) => {
    beforeEach(() => {
      vi.stubEnv('ENGINE_V2', flag)
      resetIds()
      db.restaurant.findMany.mockResolvedValue(catalogue())
      db.userTasteProfile.findUnique.mockResolvedValue(null)
    })
    const owner = () => db.decisionSession.create.mock.calls[0][0].data.userId

    it('ignores a userId in the body: the guest still gets 3, on no account', async () => {
      const res = await call('POST', '/api/decisions/query', { body: { prompt: 'x', userId: ALICE.id } })
      expect(res.status).toBe(200)
      expect((await json(res)).results).toHaveLength(3)
      expect(owner()).toBeNull()
    })

    it('files a signed-in decision under the token, whatever the body says', async () => {
      const res = await call('POST', '/api/decisions/query', {
        as: MALLORY,
        body: { prompt: 'x', userId: ALICE.id },
      })
      expect(res.status).toBe(200)
      expect(owner()).toBe(MALLORY.id)
    })
  })
})

describe('deleting an account', () => {
  const GONE = { id: 'deleted-id' }
  const remove = (opts: Parameters<typeof call>[2] = {}) => call('POST', '/api/users/me/delete', opts)
  const deletes = [
    db.decisionLog.deleteMany,
    db.decisionSession.deleteMany,
    db.userTasteProfile.deleteMany,
    db.user.deleteMany,
  ]

  it('needs a real login', async () => {
    expect((await remove()).status).toBe(401)
    expect((await remove({ headers: { authorization: 'Bearer forged' } })).status).toBe(401)
    deletes.forEach((d) => expect(d).not.toHaveBeenCalled())
  })

  it('deletes the caller and nobody else, whatever the body says', async () => {
    const res = await remove({ as: MALLORY, body: { userId: ALICE.id, id: ALICE.id, email: ALICE.email } })
    expect(res.status).toBe(200)
    deletes.forEach((d) => expect(d).toHaveBeenCalledOnce())
    expect(JSON.stringify(deletes.map((d) => d.mock.calls))).not.toContain(ALICE.id)
    expect(db.user.deleteMany).toHaveBeenCalledWith({ where: { id: MALLORY.id } })
  })

  it('only ever deletes unowned decisions from the guest list', async () => {
    await remove({ as: ALICE, body: { guestDecisionIds: ['g1'] } })
    expect(db.decisionSession.deleteMany).toHaveBeenLastCalledWith({ where: { id: { in: ['g1'] }, userId: null } })
    expect(db.decisionLog.deleteMany).toHaveBeenLastCalledWith({ where: { sessionId: { in: ['g1'] }, userId: null } })
  })

  it('says "done" when asked again, in case the first reply was lost', async () => {
    expect((await remove({ as: GONE })).status).toBe(200)
  })

  it('reports a failure as a 500, never as done', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    db.user.deleteMany.mockRejectedValue(new Error('database went away'))
    expect((await remove({ as: ALICE })).status).toBe(500)
  })

  it('signs out every other phone, instead of letting it carry on as a guest', async () => {
    for (const [method, path, body] of [
      ['POST', '/api/decisions/query', { prompt: 'x' }],
      ['POST', '/api/decisions/tinder-suggest', {}],
      ['PATCH', '/api/decisions/s1/select', { selectedResultId: 'r1', actionTaken: 'SELECT' }],
      ['GET', '/api/decisions/history', undefined],
      ['GET', '/api/auth/me', undefined],
      ['GET', '/api/users/me', undefined],
    ] as const) {
      expect((await call(method, path, { as: GONE, body })).status, path).toBe(401)
    }
    expect(db.decisionSession.create).not.toHaveBeenCalled()
  })

  it('signs out a request that was half-way through when the account went', async () => {
    db.restaurant.findMany.mockResolvedValue(catalogue())
    db.decisionSession.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('fk', { code: 'P2003', clientVersion: 'x' }),
    )
    const res = await call('POST', '/api/decisions/query', { as: ALICE, body: { prompt: 'x' } })
    expect(res.status).toBe(401)
  })
})

describe('guest data', () => {
  const query = (as?: { id: string }) => {
    vi.stubEnv('ENGINE_V2', 'true')
    resetIds()
    db.restaurant.findMany.mockResolvedValue(catalogue())
    return call('POST', '/api/decisions/query', { as, body: { prompt: 'x', lat: 25.08, lng: 55.14 } })
  }
  const log = () => db.decisionLog.create.mock.calls[0][0].data

  it('never records the coordinates, distances or what was in range', async () => {
    const res = await json(await query())
    expect(res.guest).toBe(true)
    expect(res.results).toHaveLength(3)
    expect(res.results[0].distanceKm).toEqual(expect.any(Number)) // the guest still sees it
    expect(log().inputSummary).toMatchObject({ lat: null, lng: null, scoredCount: null })
    expect(log().breakdown).toHaveLength(3)
    expect(log().breakdown.every((b: { distanceKm: unknown }) => b.distanceKm === null)).toBe(true)
  })

  it('still records it for account holders, as the privacy policy says', async () => {
    expect((await json(await query(ALICE))).guest).toBe(false)
    expect(log()).toMatchObject({ userId: ALICE.id, inputSummary: { lat: 25.08, lng: 55.14 } })
  })

  it('keeps the decision when only the log fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    db.decisionLog.create.mockRejectedValue(new Error('disk full'))
    expect((await query(ALICE)).status).toBe(200)
  })

  it('is cleared by id, and only when it belongs to no account', async () => {
    const res = await call('POST', '/api/decisions/forget', { body: { decisionIds: ['g1', 'g2'] } })
    expect(res.status).toBe(200)
    expect(db.decisionSession.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['g1', 'g2'] }, userId: null } })
    expect(db.decisionLog.deleteMany).toHaveBeenCalledWith({ where: { sessionId: { in: ['g1', 'g2'] }, userId: null } })
    expect((await call('POST', '/api/decisions/forget', { body: {} })).status).toBe(400)
  })
})

describe('login limits', () => {
  const login = (password: string, from = ip, email = ALICE.email) =>
    call('POST', '/api/auth/login', { from, body: { email, password } })

  it('stops guessing at one account after 10 failures', async () => {
    for (let i = 0; i < 10; i++) expect((await login('wrong')).status).toBe(401)
    const blocked = await login('right-password')
    expect(blocked.status).toBe(429)
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0)
    expect((await json(blocked)).code).toBe('RATE_LIMITED')
  })

  it('counts parallel guesses too', async () => {
    const codes = await Promise.all(Array.from({ length: 30 }, () => login('wrong').then((r) => r.status)))
    expect(codes.filter((c) => c === 401)).toHaveLength(10)
    expect(codes.filter((c) => c === 429)).toHaveLength(20)
  })

  it("does not lock out a neighbour on the same IP, or the account's owner elsewhere", async () => {
    for (let i = 0; i < 11; i++) await login('wrong', ip, MALLORY.email)
    expect((await login('right-password')).status).toBe(200)
    for (let i = 0; i < 11; i++) await login('wrong')
    expect((await login('right-password', freshIp())).status).toBe(200)
  })

  it('never counts successful sign-ins', async () => {
    for (let i = 0; i < 25; i++) expect((await login('right-password')).status).toBe(200)
  })

  it('stops one IP trying many accounts, at a level a shared network will not hit', async () => {
    for (let i = 0; i < 200; i++) await login('wrong', ip, `user${i}@example.com`)
    expect((await login('wrong', ip, 'another@example.com')).status).toBe(429)
  })
})

describe('signup limit', () => {
  const signup = (email: string) =>
    call('POST', '/api/auth/signup', { body: { name: 'A', email, password: 'secret1' } })

  it('allows 60 an hour per IP, ignores mistyped forms, and explains the refusal', async () => {
    for (let i = 0; i < 70; i++) expect((await signup('not-an-email')).status).toBe(400)
    for (let i = 0; i < 60; i++) expect((await signup(ALICE.email)).status).toBe(409)
    const blocked = await signup(ALICE.email)
    expect(blocked.status).toBe(429)
    expect((await json(blocked)).error).toMatch(/try again/)
  })
})

describe('phone numbers from older app builds', () => {
  it.each(['+971 50 000 0000', '', 12345])('are accepted at signup and never stored (%j)', async (phoneNumber) => {
    db.user.create.mockImplementation(async ({ data }) => ({ id: 'new-user', ...data }))
    const res = await call('POST', '/api/auth/signup', {
      body: { name: 'New', email: 'new@example.com', phoneNumber, password: 'secret1' },
    })
    expect(res.status).toBe(201)
    expect((await json(res)).token).toBeTruthy()
    expect(db.user.create.mock.calls[0][0].data).not.toHaveProperty('phoneNumber')
  })
})

describe('area search limit', () => {
  it('counts only searches that reach Google', async () => {
    google.searchAreas.mockResolvedValue([])
    for (let i = 0; i < 60; i++) {
      expect((await call('GET', `/api/places/search-area?q=place${i}`)).status).toBe(200)
    }
    expect((await call('GET', '/api/places/search-area?q=one-more')).status).toBe(429)
    expect((await call('GET', '/api/places/search-area?q=place0')).status).toBe(200)
    expect((await call('GET', '/api/places/search-area?q=one-more', { from: freshIp() })).status).toBe(200)
    expect(google.searchAreas).toHaveBeenCalledTimes(61)
  })

  it('stops at 300 a day overall, says so, and leaves the rest of the app working', async () => {
    google.searchAreas.mockResolvedValue([])
    const used = 300 - AREA_SEARCH_DAILY_CAP.remaining()
    for (let i = used; i < 300; i++) {
      expect((await call('GET', `/api/places/search-area?q=daily${i}`, { from: freshIp() })).status).toBe(200)
    }
    const spent = await call('GET', '/api/places/search-area?q=over-the-cap', { from: freshIp() })
    expect(spent.status).toBe(429)
    expect((await json(spent)).error).toMatch(/today's limit.*Nearby and Anywhere still work/)
    expect((await call('GET', '/api/places/search-area?q=daily299')).status).toBe(200)

    resetIds()
    db.restaurant.findMany.mockResolvedValue(catalogue())
    const coords = { lat: 25.08, lng: 55.14 }
    const nearby = await call('GET', `/api/restaurants/nearby?lat=${coords.lat}&lng=${coords.lng}&limit=20`)
    expect(nearby.status).toBe(200)
    const decision = await call('POST', '/api/decisions/query', { body: { prompt: 'Nearby', ...coords } })
    expect((await json(decision)).results).toHaveLength(3)
  })
})

describe('photo limit', () => {
  it('serves the placeholder image, never an error, past 600 an hour', async () => {
    google.photoMediaUrl.mockReturnValue('data:image/jpeg;base64,/9j/')
    const photo = (from = ip) => call('GET', '/api/photos/places/abc/photos/def', { from })
    for (let i = 0; i < 600; i++) {
      const res = await photo()
      await res.arrayBuffer()
      if (res.headers.get('content-type') !== 'image/jpeg') throw new Error(`limited early at ${i}`)
    }
    const limited = await photo()
    expect(limited.status).toBe(200)
    expect(limited.headers.get('content-type')).toBe('image/png')
    expect((await photo(freshIp())).headers.get('content-type')).toBe('image/jpeg')
    expect(google.photoMediaUrl).toHaveBeenCalledTimes(601)
  })
})

describe('a photo that breaks half-way', () => {
  // An unhandled stream error ends the process (and fails this run), so simply
  // answering the next request is the assertion.
  let google_: Server
  let served: import('node:http').ServerResponse[]
  beforeEach(async () => {
    served = []
    google_ = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': '400000' })
      res.write(Buffer.alloc(200_000))
      served.push(res)
    })
    await new Promise<void>((resolve) => google_.listen(0, '127.0.0.1', () => resolve()))
    const { port } = google_.address() as AddressInfo
    google.photoMediaUrl.mockReturnValue(`http://127.0.0.1:${port}/`)
    db.restaurant.findMany.mockResolvedValue([])
  })
  afterEach(() => {
    google_.closeAllConnections()
    google_.close()
  })
  const alive = async () =>
    expect((await call('GET', '/api/restaurants/nearby?limit=20')).status).toBe(200)

  it('does not take the server down when Google drops the connection', async () => {
    const res = await call('GET', '/api/photos/places/a/photos/b')
    served.forEach((r) => r.destroy())
    await expect(res.arrayBuffer()).rejects.toThrow()
    await alive()
  })

  it('stops downloading from Google when the card is swiped away', async () => {
    const swipe = new AbortController()
    const res = await fetch(`${base}/api/photos/places/a/photos/b`, {
      headers: { 'x-real-ip': ip },
      signal: swipe.signal,
    })
    expect(res.status).toBe(200)
    swipe.abort()
    await vi.waitFor(() => expect(served[0].destroyed).toBe(true))
    await alive()
  })
})

describe('website endpoints', () => {
  const hit = (from: string) => call('GET', '/api/public/demo?area=nowhere', { from })

  it('count each visitor separately even though they share a Railway edge node', async () => {
    for (let i = 0; i < 60; i++) expect((await hit(ip)).status).toBe(400)
    expect((await hit(ip)).status).toBe(429)
    expect((await hit(freshIp())).status).toBe(400)
  })
})

describe('callers outside Dubai', () => {
  const LONDON = { lat: 51.5, lng: -0.12 }
  const MARINA = { lat: 25.08, lng: 55.14 }
  beforeEach(() => {
    resetIds()
    db.restaurant.findMany.mockResolvedValue(catalogue())
  })

  it.each(['true', 'false'])('get 3 picks with no distances (ENGINE_V2=%s)', async (flag) => {
    vi.stubEnv('ENGINE_V2', flag)
    const query = async (coords: object) =>
      json(await call('POST', '/api/decisions/query', { body: { prompt: 'Nearby', ...coords } }))

    const far = await query(LONDON)
    expect(far.results).toHaveLength(3)
    expect(far.radiusTier).toBe('CITY')
    for (const r of far.results) {
      expect(r.distanceKm).toBeUndefined()
      expect(r.reason ?? '').not.toMatch(/km/)
    }
    for (const r of (await query(MARINA)).results) expect(r.distanceKm).toBeLessThan(200)
  })

  it('get all of Dubai in Swipe instead of an empty deck', async () => {
    const near = (c: typeof LONDON) => call('GET', `/api/restaurants/nearby?lat=${c.lat}&lng=${c.lng}&radius=5&limit=20`)
    const far = await json(await near(LONDON))
    const here = await json(await near(MARINA))
    expect(far.length).toBeGreaterThan(here.length)
    expect(far[0].distanceKm).toBeUndefined()
    expect(here[0].distanceKm).toBeLessThanOrEqual(5)
  })
})

describe('restaurant catalogue', () => {
  const rows = Array.from({ length: 580 }, (_, i) => ({
    id: `r${String(i).padStart(3, '0')}`,
    photoRefs: [],
    lat: 25.2,
    lng: 55.27,
  }))
  beforeEach(() => db.restaurant.findMany.mockResolvedValue(rows))
  const page = async (query: string) =>
    (await json(await call('GET', `/api/restaurants/nearby?${query}`))) as { id: string }[]

  it.each(['', 'limit=5000', 'limit=0', 'limit=-1', 'limit=all', 'lat=25.2&lng=55.27&radius=99999'])(
    'never returns more than 100 rows ("%s")',
    async (query) => expect(await page(query)).toHaveLength(100),
  )

  it('sends old builds more than the 20 cards they ask for', async () => {
    expect(await page('limit=20')).toHaveLength(60)
    expect(await page('limit=80')).toHaveLength(80)
  })

  it('leaves out the internal fields no build reads', async () => {
    db.restaurant.findMany.mockResolvedValue([{ ...rows[0], photoRefs: ['places/a/photos/b'] }])
    const [card] = (await page('limit=20')) as unknown as Record<string, unknown>[]
    expect(card.photoUrls).toEqual(['/api/photos/places/a/photos/b'])
    expect(card).not.toHaveProperty('photoRefs')
    const asked = db.restaurant.findMany.mock.calls[0][0].select
    expect(asked).not.toHaveProperty('openingHours')
    expect(asked).toMatchObject({ name: true, phoneNumber: true, talabatUrl: true, googleRating: true })
  })

  it('still lets Swipe page through all of Dubai, 20 at a time, seeing each place once', async () => {
    const seen: string[] = []
    // Exactly what every shipped build does: ask for 20, advance by what came.
    for (;;) {
      const got = await page(`limit=20&seed=12345${seen.length ? `&offset=${seen.length}` : ''}`)
      seen.push(...got.map((r) => r.id))
      if (got.length < 20) break
    }
    expect(seen).toHaveLength(580)
    expect(new Set(seen).size).toBe(580)
  })
})
