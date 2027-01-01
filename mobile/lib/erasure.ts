/**
 * What people are told when deleting an account, or clearing guest data, fails.
 *
 * ⚠️ NO ANSWER IS NOT A "NO". Once the request has left the phone it may have
 * worked, so offline, timeouts and gateway errors say "couldn't confirm". Only
 * our own server's answer may say it wasn't deleted. Trying again is always safe.
 */
import { statusOf } from './connection'

const unconfirmed = (err: unknown) => {
  const status = statusOf(err)
  return status === null || (status >= 502 && status <= 504)
}

export function deleteFailureMessage(err: unknown): string {
  if (unconfirmed(err)) {
    return "We couldn't confirm your account was deleted. Check your connection and try again."
  }
  if (statusOf(err) === 401) return 'Please sign in again to delete your account.'
  return "Your account wasn't deleted. Please try again."
}

export const clearFailureMessage = (err: unknown): string =>
  unconfirmed(err)
    ? "We couldn't confirm your data was cleared. Check your connection and try again."
    : "Your data wasn't cleared. Please try again."
