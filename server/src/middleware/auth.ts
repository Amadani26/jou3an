import type { Request, Response, NextFunction } from 'express'
import jwt from 'jsonwebtoken'
import prisma from '../lib/prisma'

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId?: string
    }
  }
}

const JWT_SECRET = process.env.JWT_SECRET || 'changeme'

/** Sign a 7-day access token for a user id. */
export function signToken(userId: string): string {
  return jwt.sign({ userId }, JWT_SECRET, { expiresIn: '7d' })
}

function readBearer(req: Request): string | null {
  const header = req.headers.authorization
  if (!header || !header.startsWith('Bearer ')) return null
  return header.slice('Bearer '.length)
}

/**
 * Whose token this is, WITHOUT checking the account still exists. Null for a
 * missing, forged or expired one. Only account deletion wants this on its own:
 * everything else goes through requireAuth or optionalAuth.
 */
export function tokenUserId(req: Request): string | null {
  const token = readBearer(req)
  if (!token) return null
  try {
    return (jwt.verify(token, JWT_SECRET) as { userId: string }).userId
  } catch {
    return null
  }
}

/** A good token for an account that has been deleted. Signs the app out. */
export function accountGone(res: Response): void {
  res.status(401).json({ code: 'ACCOUNT_DELETED', error: 'This account no longer exists' })
}

/**
 * Requires a valid `Authorization: Bearer <token>`.
 * On success attaches the full user to `req.user` and the id to `req.userId`.
 */
export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const token = readBearer(req)
  if (!token) {
    res.status(401).json({ error: 'Unauthorized' })
    return
  }

  try {
    const payload = jwt.verify(token, JWT_SECRET) as { userId: string }
    const user = await prisma.user.findUnique({ where: { id: payload.userId } })
    if (!user) {
      res.status(401).json({ error: 'User no longer exists' })
      return
    }
    req.user = user
    req.userId = user.id
    next()
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' })
  }
}

/**
 * Requires the authenticated user to be a configured admin.
 * Must run after `requireAuth` (relies on `req.userId`).
 *
 * ⚠️ By account ID, never by email. Signup does not verify addresses, so an
 * email-based check hands admin to whoever registers that address first. The
 * database generates IDs, so nobody can sign up as one.
 *
 * ADMIN_USER_IDS is comma-separated and read per request. Unset or empty means
 * there is no admin and every admin route answers 403.
 */
export function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const adminIds = (process.env.ADMIN_USER_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
  if (!req.userId || !adminIds.includes(req.userId)) {
    res.status(403).json({ error: 'Admin access required' })
    return
  }
  next()
}

/**
 * Attaches the user to the request if a valid token is present — used for
 * endpoints that work anonymously (e.g. the decision flow). A missing or expired
 * token is simply a guest.
 *
 * ⚠️ A DELETED account is refused rather than treated as a guest. Another phone
 * still signed in to it would otherwise carry on as if nothing had happened.
 */
export async function optionalAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const userId = tokenUserId(req)
  if (userId) {
    try {
      const user = await prisma.user.findUnique({ where: { id: userId } })
      if (!user) {
        accountGone(res)
        return
      }
      req.user = user
      req.userId = user.id
    } catch {
      /* the lookup itself failed — carry on as a guest */
    }
  }
  next()
}
