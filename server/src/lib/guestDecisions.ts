import { z } from 'zod'

/** The guest decisions a phone remembers making. Matches the cap in the app. */
export const guestDecisionIds = z.array(z.string().min(1).max(64)).max(2000)
