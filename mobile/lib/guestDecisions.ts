/**
 * The decisions made on this phone while signed out.
 *
 * A guest has no account for the server to look up, so this list is the ONLY way
 * "Clear my data" can find what they left behind. Pure (storage is passed in) so
 * the lib-scoped tests can reach it; lib/api.ts supplies SecureStore.
 */
export interface KeyValueStore {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  remove(key: string): Promise<void>
}

/** SecureStore values should stay under 2048 bytes; an id and its comma are 26. */
const PER_CHUNK = 70
/** Matches the server's limit for one request. Past it, the oldest are dropped. */
export const MAX_GUEST_DECISIONS = 2000
const chunkKey = (i: number) => `jou3an_guest_${i}`

export function guestDecisions(store: KeyValueStore) {
  const read = async (): Promise<string[]> => {
    const ids: string[] = []
    for (let i = 0; ; i++) {
      const chunk = await store.get(chunkKey(i))
      if (!chunk) return ids
      ids.push(...chunk.split(','))
    }
  }

  const write = async (ids: string[], from: number) => {
    for (let i = from; i * PER_CHUNK < ids.length; i++) {
      await store.set(chunkKey(i), ids.slice(i * PER_CHUNK, (i + 1) * PER_CHUNK).join(','))
    }
  }

  // One at a time: two decisions landing together must not overwrite each other.
  let queue: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work)
    queue = next.catch(() => {})
    return next
  }

  return {
    all: () => inTurn(read),
    add: (id: string) =>
      inTurn(async () => {
        const ids = await read()
        if (ids.includes(id)) return
        ids.push(id)
        if (ids.length > MAX_GUEST_DECISIONS) await write(ids.slice(-MAX_GUEST_DECISIONS), 0)
        else await write(ids, Math.floor((ids.length - 1) / PER_CHUNK))
      }),
    /** Forget these ones. Anything added since they were read stays. */
    forget: (gone: string[]) =>
      inTurn(async () => {
        const before = await read()
        const left = before.filter((id) => !gone.includes(id))
        // Last chunk first, so an interruption can't strand one behind a gap.
        for (let i = Math.ceil(before.length / PER_CHUNK) - 1; i * PER_CHUNK >= left.length && i >= 0; i--) {
          await store.remove(chunkKey(i))
        }
        await write(left, 0)
      }),
  }
}
