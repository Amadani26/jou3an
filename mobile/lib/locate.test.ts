import { beforeEach, describe, expect, it, vi } from 'vitest'

const gps = vi.hoisted(() => ({
  requestForegroundPermissionsAsync: vi.fn(),
  getLastKnownPositionAsync: vi.fn(),
  getCurrentPositionAsync: vi.fn(),
  Accuracy: { Balanced: 3 },
}))
vi.mock('expo-location', () => gps)

import { isInDubai } from './dubai'
import { locate } from './locate'

const at = (lat: number, lng: number) => ({ coords: { latitude: lat, longitude: lng } })
const DOWNTOWN = at(25.2048, 55.2708)
const LONDON = at(51.5, -0.12)

beforeEach(() => {
  vi.resetAllMocks()
  gps.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' })
  gps.getLastKnownPositionAsync.mockResolvedValue(null)
})

describe('locate', () => {
  it('uses the last known position when it is in Dubai', async () => {
    gps.getLastKnownPositionAsync.mockResolvedValue(DOWNTOWN)
    expect(await locate()).toEqual({ kind: 'here', coords: { lat: 25.2048, lng: 55.2708 } })
    expect(gps.getCurrentPositionAsync).not.toHaveBeenCalled()
  })

  it('double-checks before telling someone who just landed that they are elsewhere', async () => {
    gps.getLastKnownPositionAsync.mockResolvedValue(LONDON)
    gps.getCurrentPositionAsync.mockResolvedValue(DOWNTOWN)
    expect((await locate()).kind).toBe('here')
  })

  it('says outside, denied or unavailable, and never throws', async () => {
    gps.getCurrentPositionAsync.mockResolvedValue(LONDON)
    expect(await locate()).toEqual({ kind: 'outside' })
    gps.getCurrentPositionAsync.mockRejectedValue(new Error('no fix'))
    expect(await locate()).toEqual({ kind: 'unavailable' })
    gps.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'denied' })
    expect(await locate()).toEqual({ kind: 'denied' })
  })
})

it('covers Dubai including Hatta, and nothing like a flight away', () => {
  expect(isInDubai({ lat: 25.08, lng: 55.14 })).toBe(true)
  expect(isInDubai({ lat: 24.8, lng: 56.12 })).toBe(true)
  expect(isInDubai({ lat: 24.45, lng: 54.38 })).toBe(false)
  expect(isInDubai({ lat: 37.33, lng: -122.03 })).toBe(false)
})
