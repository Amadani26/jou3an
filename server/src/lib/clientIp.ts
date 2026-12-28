import { isIP } from 'node:net'
import type { Request } from 'express'

/**
 * Who is calling, for rate limiting.
 *
 * ⚠️ `X-Real-IP`, NOT `req.ip`. Railway's edge overwrites `X-Real-IP` (and
 * discards anything a caller puts there) on every public request, and their
 * staff name it as the header to rate-limit on. `req.ip` reads
 * `X-Forwarded-For`, whose last entry behind Railway is their own edge node —
 * with `trust proxy: 1` that made every visitor on a node share ONE bucket.
 *
 * ⚠️ Only as trustworthy as the edge in front of it. If this service ever moves
 * off Railway, or is exposed over a TCP proxy, a caller could forge the header
 * and this function must change with it.
 */

let warnedMissing = false

/** "::ffff:1.2.3.4" → "1.2.3.4"; everything else unchanged. */
const unmapIPv4 = (ip: string) => ip.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '')

/**
 * The first four groups of an IPv6 address. One customer is handed a whole /64,
 * so counting full addresses would let a single phone rotate past any limit.
 */
function ipv6Prefix(ip: string): string {
  const [head, tail] = ip.split('%')[0].split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const gap = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length)
  const groups = [...left, ...Array<string>(gap).fill('0'), ...right]
  return `${groups
    .slice(0, 4)
    .map((g) => parseInt(g || '0', 16).toString(16))
    .join(':')}::/64`
}

export function clientKey(req: Request): string {
  const header = req.headers['x-real-ip']
  const raw = (Array.isArray(header) ? header[0] : header)?.trim() ?? ''

  if (!isIP(raw) && process.env.NODE_ENV === 'production' && !warnedMissing) {
    warnedMissing = true
    console.warn('[client-ip] X-Real-IP missing or invalid — limits are using the proxy address')
  }

  const ip = unmapIPv4(isIP(raw) ? raw : (req.ip ?? 'unknown'))
  return isIP(ip) === 6 ? ipv6Prefix(ip) : ip
}
