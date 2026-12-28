import { describe, expect, it } from 'vitest'
import type { User } from './api'
import { checkSession, historyKey, parseCachedUser } from './session'

const user = { id: 'u1', email: 'a@example.com', dislikedCuisines: [] } as unknown as User
const failWith = (err: unknown) => () => Promise.reject(err)

describe('checkSession', () => {
  it('keeps people signed in when the server cannot be reached', async () => {
    for (const err of [
      new Error('Network Error'),
      { code: 'ECONNABORTED', message: 'timeout of 8000ms exceeded' },
      { response: { status: 500 } },
      { response: { status: 502 } },
      { response: { status: 429 } },
    ]) {
      expect(await checkSession(failWith(err))).toEqual({ kind: 'unknown' })
    }
  })

  it('ends the session only on a real 401', async () => {
    expect(await checkSession(failWith({ response: { status: 401 } }))).toEqual({ kind: 'expired' })
  })

  it('returns the fresh user when the token is good', async () => {
    expect(await checkSession(async () => user)).toEqual({ kind: 'valid', user })
  })
})

describe('parseCachedUser', () => {
  it('round-trips a saved user', () => {
    expect(parseCachedUser(JSON.stringify(user))).toEqual(user)
  })
  it('treats anything unusable as nobody', () => {
    for (const raw of [null, '', 'not json', 'null', '{}', '{"id":1}']) {
      expect(parseCachedUser(raw)).toBeNull()
    }
  })
})

it('history is cached per account', () => {
  expect(historyKey('a')).not.toEqual(historyKey('b'))
})
