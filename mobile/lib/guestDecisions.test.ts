import { describe, expect, it } from 'vitest'
import { MAX_GUEST_DECISIONS, guestDecisions } from './guestDecisions'

const setup = () => {
  const data = new Map<string, string>()
  const list = guestDecisions({
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => void data.set(k, v),
    remove: async (k) => void data.delete(k),
  })
  return { data, list }
}
/** The length of a real id. */
const id = (n: number) => `c${String(n).padStart(24, '0')}`
const ids = (n: number) => Array.from({ length: n }, (_, i) => id(i))

describe('guest decisions', () => {
  it('remembers every one, once, in values SecureStore accepts', async () => {
    const { data, list } = setup()
    for (const i of ids(200)) await list.add(i)
    await list.add(id(5))
    expect(await list.all()).toEqual(ids(200))
    for (const v of data.values()) expect(v.length).toBeLessThan(2048)
  })

  it('keeps both when two land together', async () => {
    const { list } = setup()
    await Promise.all(ids(30).map((i) => list.add(i)))
    expect(await list.all()).toHaveLength(30)
  })

  it('forgets everything that was cleared and leaves nothing stored', async () => {
    const { data, list } = setup()
    for (const i of ids(150)) await list.add(i)
    await list.forget(await list.all())
    expect(await list.all()).toEqual([])
    expect(data.size).toBe(0)
  })

  it('keeps a decision made while the others were being cleared', async () => {
    const { list } = setup()
    for (const i of ids(140)) await list.add(i)
    const sent = await list.all()
    await list.add(id(999))
    await list.forget(sent)
    expect(await list.all()).toEqual([id(999)])
  })

  it('never grows past what one request can carry', async () => {
    const { list } = setup()
    for (const i of ids(MAX_GUEST_DECISIONS + 3)) await list.add(i)
    const kept = await list.all()
    expect(kept).toHaveLength(MAX_GUEST_DECISIONS)
    expect(kept.at(-1)).toBe(id(MAX_GUEST_DECISIONS + 2))
  })
})
