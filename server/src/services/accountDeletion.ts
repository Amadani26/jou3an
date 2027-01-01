/**
 * Erasing people — account holders and guests.
 *
 * ⚠️ ADD A TABLE THAT HOLDS PERSONAL DATA AND IT MUST BE DELETED HERE TOO. The
 * database will not do it for you: removing a User only UNLINKS their
 * DecisionSessions, and DecisionLog has no foreign key at all.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../lib/prisma'

/**
 * Delete guest decisions by id, with their logs. The ids are unguessable and
 * only the phone that made them has them. Anything filed under an account is
 * skipped, so this can never touch somebody's history.
 */
async function eraseGuestDecisions(tx: Prisma.TransactionClient, ids: string[]): Promise<void> {
  if (!ids.length) return
  await tx.decisionLog.deleteMany({ where: { sessionId: { in: ids }, userId: null } })
  await tx.decisionSession.deleteMany({ where: { id: { in: ids }, userId: null } })
}

export async function deleteGuestDecisions(ids: string[]): Promise<void> {
  await prisma.$transaction((tx) => eraseGuestDecisions(tx, ids))
}

/**
 * Delete an account and everything tied to it: all of it, or none of it.
 *
 * ⚠️ THE ROW LOCK COMES FIRST. A decision being saved for this user holds a lock
 * on the same row (its foreign key), so either it finishes before we start and is
 * deleted below, or it waits, finds no user, and fails. Without the lock it could
 * land between two deletes and leave a location behind.
 *
 * Safe to repeat: an account that is already gone is a success, which is what
 * lets the app try again after a reply that never arrived.
 */
export async function deleteAccount(userId: string, guestDecisionIds: string[] = []): Promise<void> {
  await prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`
      await tx.decisionLog.deleteMany({ where: { userId } })
      await tx.decisionSession.deleteMany({ where: { userId } })
      await tx.userTasteProfile.deleteMany({ where: { userId } })
      await tx.user.deleteMany({ where: { id: userId } })
      await eraseGuestDecisions(tx, guestDecisionIds)
    },
    // Under the app's own 15s limit, so it hears the answer.
    { maxWait: 4_000, timeout: 9_000 },
  )
}
