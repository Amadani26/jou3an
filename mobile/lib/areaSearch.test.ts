import { describe, expect, it } from 'vitest'
import { AREA_SEARCH_FAILED, areaSearchMessage } from './areaSearch'

describe('areaSearchMessage', () => {
  it("shows the server's own message when a search limit is reached", () => {
    const err = { response: { status: 429, data: { code: 'RATE_LIMITED', error: 'Limit reached.' } } }
    expect(areaSearchMessage(err)).toBe('Limit reached.')
  })

  it('blames the connection for everything else', () => {
    for (const err of [
      new Error('Network Error'),
      null,
      { response: { status: 502, data: { error: 'Place search is unavailable' } } },
      { response: { status: 429, data: '' } },
      { response: { status: 429 } },
    ]) {
      expect(areaSearchMessage(err)).toBe(AREA_SEARCH_FAILED)
    }
  })
})
