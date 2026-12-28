import { describe, expect, it, vi } from 'vitest'
import { AREA_SEARCH_FAILED, areaQuery, areaSearchMessage, rememberAnswers } from './areaSearch'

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

describe('areaQuery', () => {
  it('waits for three letters and tidies spaces', () => {
    expect(areaQuery('')).toBeNull()
    expect(areaQuery(' jb ')).toBeNull()
    expect(areaQuery('JLT')).toBe('JLT')
    expect(areaQuery('  business   bay ')).toBe('business bay')
  })
})

describe('rememberAnswers', () => {
  it('asks once per search, whatever the capitals, empty answers included', async () => {
    const ask = vi.fn(async (q: string) => (q === 'zzz' ? [] : [q]))
    const search = rememberAnswers(ask)
    expect(await search('Deira')).toEqual(['Deira'])
    expect(await search('deira')).toEqual(['Deira'])
    await search('zzz')
    await search('zzz')
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('tries again after a failure', async () => {
    const ask = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(['ok'])
    const search = rememberAnswers(ask)
    await expect(search('deira')).rejects.toThrow('offline')
    expect(await search('deira')).toEqual(['ok'])
  })
})
