/**
 * The app's rate limits, all in one place.
 *
 * ⚠️ SIZED FOR SHARED IPs. UAE mobile carriers put many subscribers behind one
 * address, so a per-IP number is a crowd, not a person. Anything that could
 * stop a real user is therefore either generous per IP or keyed on something
 * narrower: login counts FAILURES per account-per-IP, so one person's typos
 * never affect a neighbour.
 *
 * In-memory for the same reasons as lib/publicRate.ts: Railway runs one
 * instance, and a redeploy resetting the counters is harmless.
 */
import type { Response } from 'express'
import { DailyCap, IpRateLimiter } from './publicRate'

const MINUTE = 60_000

/** Wrong passwords for ONE account from one IP. */
export const LOGIN_ACCOUNT_LIMIT = new IpRateLimiter(10, 15 * MINUTE)
/** Wrong passwords across ALL accounts from one IP (credential stuffing). */
export const LOGIN_IP_LIMIT = new IpRateLimiter(200, 15 * MINUTE)

/** Well-formed signups, duplicates included: a 409 reveals an email is registered. */
export const SIGNUP_LIMIT = new IpRateLimiter(60, 60 * MINUTE)

/**
 * Area searches that reach Google. Cached answers are free and never counted.
 * About 20 area picks an hour per IP, and low enough that one caller can't use
 * up the day's total for everyone in minutes.
 */
export const AREA_SEARCH_LIMIT = new IpRateLimiter(60, 60 * MINUTE)
/**
 * Ceiling on billed area searches across everyone, so no number of IPs can run
 * up the bill: at ~$32 per 1,000 this is ~$10 on the worst possible day. Resets
 * at midnight in Dubai. Only the area picker depends on it.
 */
export const AREA_SEARCH_DAILY_CAP = new DailyCap(300)

/** ~100 Swipe cards an hour per IP while each card still loads six photos. */
export const APP_PHOTO_LIMIT = new IpRateLimiter(600, 60 * MINUTE)

/**
 * ⚠️ 429, never 401 — the app reads any 401 outside /api/auth as an expired
 * session and signs the user out. `error` is shown as-is by
 * the signup screen and the area picker, so word it for a user.
 */
export function tooManyRequests(res: Response, retryAfterSeconds: number, error: string) {
  res.setHeader('Retry-After', String(retryAfterSeconds))
  res.status(429).json({ code: 'RATE_LIMITED', error })
}
