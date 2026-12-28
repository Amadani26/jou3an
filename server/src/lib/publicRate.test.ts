import { describe, expect, it } from 'vitest'
import { DailyCap, IpRateLimiter } from './publicRate'

describe('IpRateLimiter', () => {
  it('blocks past the limit, per key, and recovers when the window passes', () => {
    const limit = new IpRateLimiter(2, 1000)
    expect(limit.allow('a', 0)).toBe(true)
    expect(limit.allow('a', 100)).toBe(true)
    expect(limit.allow('a', 200)).toBe(false)
    expect(limit.allow('b', 200)).toBe(true)
    expect(limit.allow('a', 1001)).toBe(true)
  })

  it('refund gives one slot back and is harmless on an unknown key', () => {
    const limit = new IpRateLimiter(1, 1000)
    limit.refund('a')
    expect(limit.allow('a', 0)).toBe(true)
    limit.refund('a')
    expect(limit.allow('a', 1)).toBe(true)
    expect(limit.allow('a', 2)).toBe(false)
  })

  it('says how long to wait', () => {
    const limit = new IpRateLimiter(1, 60_000)
    limit.allow('a', 0)
    expect(limit.retryAfterSeconds('a', 15_000)).toBe(45)
    expect(limit.retryAfterSeconds('nobody', 0)).toBe(1)
  })
})

describe('DailyCap', () => {
  it('stops at the cap and resets at midnight in Dubai', () => {
    const cap = new DailyCap(1)
    expect(cap.take(new Date('2027-01-10T19:59:00Z'))).toBe(true)
    expect(cap.take(new Date('2027-01-10T19:59:30Z'))).toBe(false)
    expect(cap.take(new Date('2027-01-10T20:00:00Z'))).toBe(true)
  })
})
