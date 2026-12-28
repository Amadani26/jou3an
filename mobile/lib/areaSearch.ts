/**
 * The rules behind "Pick an area" — pure, so the lib-scoped tests reach them.
 *
 * ⚠️ Every search is billed and there is a daily ceiling, so the app waits for a
 * real pause in typing, ignores fragments, and never asks the same thing twice.
 */

/** Pause in typing before a search goes out. 350 fired mid-word. */
export const AREA_SEARCH_DEBOUNCE_MS = 800
/** Shortest thing worth searching: "JLT", "JBR". */
export const AREA_SEARCH_MIN_LETTERS = 3

/** What to search for, or null while there isn't enough to go on. */
export function areaQuery(raw: string): string | null {
  const q = raw.trim().replace(/\s+/g, ' ')
  return q.length >= AREA_SEARCH_MIN_LETTERS ? q : null
}

/** Remembers answers for as long as the app is open. Failures are not kept. */
export function rememberAnswers<T>(search: (q: string) => Promise<T>): (q: string) => Promise<T> {
  const answers = new Map<string, T>()
  return async (q) => {
    const key = q.toLowerCase()
    const known = answers.get(key)
    if (known !== undefined) return known
    const answer = await search(q)
    answers.set(key, answer)
    return answer
  }
}

/**
 * What to say when a search fails.
 *
 * ⚠️ A 429 is NOT a connection problem: "check your connection" would send
 * someone off to fix the wrong thing. The server's message says what still
 * works, so show that.
 */
export const AREA_SEARCH_FAILED =
  "Couldn't search just now — check your connection and try again."

export function areaSearchMessage(err: unknown): string {
  const res = (err as { response?: { status?: number; data?: { error?: unknown } } } | null)
    ?.response
  const message = res?.data?.error
  return res?.status === 429 && typeof message === 'string' && message
    ? message
    : AREA_SEARCH_FAILED
}
