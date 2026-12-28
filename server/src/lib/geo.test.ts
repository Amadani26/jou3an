import { describe, expect, it } from 'vitest'
import { isInDubai } from './geo'

describe('isInDubai', () => {
  it.each([
    ['Downtown', 25.2048, 55.2708],
    ['Jebel Ali', 25.0, 55.05],
    ['Al Khawaneej', 25.24, 55.48],
    ['Hatta', 24.8, 56.12],
    ['Sharjah city, close enough for "nearby" to mean something', 25.346, 55.42],
  ])('%s is covered', (_name, lat, lng) => expect(isInDubai({ lat, lng })).toBe(true))

  it.each([
    ['Abu Dhabi', 24.45, 54.38],
    ['Ras Al Khaimah', 25.79, 55.94],
    ['Muscat', 23.59, 58.38],
    ['Cupertino', 37.33, -122.03],
    ['0,0', 0, 0],
  ])('%s is not', (_name, lat, lng) => expect(isInDubai({ lat, lng })).toBe(false))
})
