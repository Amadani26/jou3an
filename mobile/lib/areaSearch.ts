/**
 * What to say when an area search fails — pure, so the lib-scoped tests reach it.
 *
 * ⚠️ A 429 is NOT a connection problem: the server has a daily ceiling on area
 * searches (each one is billed), and "check your connection" would send someone
 * off to fix the wrong thing. Its message says what still works, so show that.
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
