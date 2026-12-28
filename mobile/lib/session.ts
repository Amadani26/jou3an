/**
 * What a stored login is worth — pure, so the lib-scoped tests can reach it.
 *
 * ⚠️ ONLY A 401 ENDS A SESSION. Launching used to treat every failure as "this
 * login is no good" and delete the token, so opening the app on a plane signed
 * people out. No answer means we don't know, and not knowing keeps them in.
 */
import type { User } from './api'
import { statusOf } from './connection'

export type SessionCheck =
  | { kind: 'valid'; user: User }
  | { kind: 'expired' }
  | { kind: 'unknown' }

export async function checkSession(fetchMe: () => Promise<User>): Promise<SessionCheck> {
  try {
    return { kind: 'valid', user: await fetchMe() }
  } catch (err) {
    return { kind: statusOf(err) === 401 ? 'expired' : 'unknown' }
  }
}

/** The user saved on the device; null for anything missing or unreadable. */
export function parseCachedUser(raw: string | null): User | null {
  if (!raw) return null
  try {
    const user = JSON.parse(raw) as User | null
    return user && typeof user.id === 'string' && Array.isArray(user.dislikedCuisines)
      ? user
      : null
  } catch {
    return null
  }
}

/** React Query key for the decision history. Per user, so it can never cross accounts. */
export const HISTORY_KEY = 'history'
export const historyKey = (userId: string | undefined) => [HISTORY_KEY, userId] as const
