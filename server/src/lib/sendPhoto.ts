import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Response as ExpressResponse } from 'express'

/** Long enough for a slow photo, short enough not to pile up. */
const PHOTO_TIMEOUT_MS = 15_000

/**
 * A signal that gives up on Google when the caller leaves or it takes too long.
 * Swipe asks for up to six photos a card and abandons them as the cards fly by.
 */
export function photoSignal(res: ExpressResponse): AbortSignal {
  const gone = new AbortController()
  res.once('close', () => gone.abort())
  return AbortSignal.any([gone.signal, AbortSignal.timeout(PHOTO_TIMEOUT_MS)])
}

/**
 * Streams Google's image to the caller. Never throws.
 *
 * ⚠️ NEVER `Readable.fromWeb(body).pipe(res)`. `pipe` handles no errors, so one
 * photo cut off half-way was an uncaught error that ENDED THE SERVER PROCESS,
 * and everything else in flight with it. `pipeline` closes both ends instead.
 */
export async function sendPhoto(upstream: Response, res: ExpressResponse): Promise<void> {
  try {
    await pipeline(Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]), res)
  } catch {
    /* Google or the phone went away part-way; both ends are already closed. */
  }
}
