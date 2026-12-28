/**
 * Telling "we couldn't reach the server" apart from "the server said no".
 *
 * Pure and duck-typed (no axios import) so the lib-scoped tests can reach it.
 */
export const COULD_NOT_REACH = "Couldn't reach Jou3an. Check your connection and try again."

interface HttpError {
  response?: { status?: number; data?: { error?: unknown } | null }
}

const responseOf = (err: unknown) => (err as HttpError | null | undefined)?.response

/** The HTTP status, or null when no answer ever arrived (offline, timed out). */
export const statusOf = (err: unknown): number | null => responseOf(err)?.status ?? null

/** What the sign-in screen says. Only a real 401 may blame the password. */
export function loginFailureMessage(err: unknown): string {
  const status = statusOf(err)
  if (status === null) return COULD_NOT_REACH
  if (status === 401) return 'Unable to sign in. Check your email and password.'
  const message = responseOf(err)?.data?.error
  if (status === 429 && typeof message === 'string' && message) return message
  return 'Something went wrong on our side. Please try again.'
}

/** Home, when there is no Daily Top 3 to show. A 404 is the server saying so. */
export const dailyFailureMessage = (err: unknown): string =>
  err && statusOf(err) !== 404
    ? "Couldn't load today's top 3. Check your connection and try again."
    : "Today's top 3 isn't ready yet. Check back a little later."
