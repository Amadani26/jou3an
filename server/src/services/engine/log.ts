/**
 * DecisionEngine v2 — persistence side-car.
 *
 * Deliberately separate from `decide()`, which is pure. Everything that touches
 * Postgres lives here: writing the audit row, and reading the two pieces of
 * user history the engine needs injected (recent selections + pick rates).
 */
import { Prisma, type DecisionSession } from '@prisma/client'
import prisma from '../../lib/prisma'
import type { Decision3, EngineInput, RecentSelection } from './types'
import { DAMPING_DAYS } from './select'

export interface DecisionAudit {
  input: EngineInput
  decision: Decision3
}

/** The account was deleted while this request was running. */
export const isAccountGone = (err: unknown): boolean =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003'

/**
 * What one audit row stores.
 *
 * ⚠️ NO COORDINATES OR DISTANCES FOR GUESTS. Dropping the coordinates alone would
 * not do it: the distance to a few restaurants, or just the list of everything
 * within 5 km, is enough to work out where someone stood. So a guest's row keeps
 * only the three picks, without distances. After a nearby search those three
 * still hint at the general area (a few km), and the privacy policy says so.
 */
export function auditRow(
  { input, decision }: DecisionAudit,
  sessionId: string,
): Prisma.DecisionLogUncheckedCreateInput {
  const guest = !input.userId
  const chosenIds = decision.picks.map((p) => p.restaurant.id)
  const breakdown = guest
    ? decision.breakdown
        .filter((b) => chosenIds.includes(b.restaurantId))
        .map((b) => ({ ...b, distanceKm: null }))
    : decision.breakdown

  return {
    userId: input.userId ?? null,
    sessionId,
    inputSummary: {
      formatFilter: input.context.formatFilter,
      vibe: input.context.vibe,
      budget: input.context.budget,
      lat: guest ? null : (input.context.lat ?? null),
      lng: guest ? null : (input.context.lng ?? null),
      dateISO: input.context.date.toISOString(),
      refreshNonce: String(input.context.refreshNonce ?? ''),
      seed: decision.seed,
      candidateCount: input.candidates.length,
      // How many places were in range is itself a hint at where.
      scoredCount: guest ? null : decision.breakdown.length,
      relaxed: decision.relaxed,
      wildcardUsed: decision.wildcardUsed,
      cuisines: input.context.cuisines ?? [],
      // How much Refresh had already ruled out, and whether the brief ran
      // dry and came back round. A log row with a large count and
      // cycled:true is a user who exhausted everything we had for them —
      // the catalogue signal, read from the other end.
      excludeCount: (input.context.excludeIds ?? []).length,
      cycled: decision.cycled,
      // Which half of the taste vector was read. Worth recording even
      // though it is derivable from `dateISO`: the lunch/dinner boundary is
      // a tunable constant, so a log row written under today's boundary
      // must still say what it actually did.
      mealContext: decision.breakdown[0]?.mealContext ?? null,
    } as Prisma.InputJsonValue,
    breakdown: breakdown as unknown as Prisma.InputJsonValue,
    chosenIds,
    radiusTier: decision.radiusTier,
  }
}

/**
 * Save a decision and its audit row TOGETHER, so deleting an account can never
 * catch one without the other (see services/accountDeletion.ts).
 *
 * The audit still never costs anyone their decision: if it can't be written, the
 * decision is saved alone. The one error that gets out is isAccountGone.
 */
export async function saveDecision(
  data: Prisma.DecisionSessionUncheckedCreateInput,
  audit: DecisionAudit | null,
): Promise<DecisionSession> {
  if (audit) {
    try {
      return await prisma.$transaction(async (tx) => {
        const session = await tx.decisionSession.create({ data })
        await tx.decisionLog.create({ data: auditRow(audit, session.id) })
        return session
      })
    } catch (err) {
      if (isAccountGone(err)) throw err
      console.error('[DecisionEngine] failed to write DecisionLog:', err)
    }
  }
  return prisma.decisionSession.create({ data })
}

/**
 * The user's selections inside the damping window.
 *
 * Only SELECT counts as "I went here" — DIRECTIONS/CALL/ORDER are intents that
 * often go nowhere, and damping on them would punish restaurants the user
 * merely considered.
 */
export async function getRecentSelections(
  userId: string | null | undefined,
  now: Date = new Date(),
): Promise<RecentSelection[]> {
  if (!userId) return []

  const since = new Date(now.getTime() - DAMPING_DAYS * 24 * 60 * 60 * 1000)

  const sessions = await prisma.decisionSession.findMany({
    where: {
      userId,
      selectedResultId: { not: null },
      actionTaken: 'SELECT',
      createdAt: { gte: since },
    },
    select: { selectedResultId: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
  })

  return sessions.map((s) => ({
    restaurantId: s.selectedResultId as string,
    selectedAt: s.createdAt,
  }))
}

/**
 * Historical pick rate per restaurant, over the user's WHOLE history — the
 * denominator has to be lifetime, not the damping window, or a single pick in a
 * quiet week would read as a 100% favourite and exempt itself from damping.
 */
export async function getPickRates(
  userId: string | null | undefined,
): Promise<Record<string, number>> {
  if (!userId) return {}

  const sessions = await prisma.decisionSession.findMany({
    where: { userId, selectedResultId: { not: null }, actionTaken: 'SELECT' },
    select: { selectedResultId: true },
  })

  if (!sessions.length) return {}

  const counts = new Map<string, number>()
  for (const s of sessions) {
    const id = s.selectedResultId as string
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }

  const total = sessions.length
  const rates: Record<string, number> = {}
  for (const [id, n] of counts) rates[id] = n / total
  return rates
}
