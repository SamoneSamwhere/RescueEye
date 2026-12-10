/**
 * An agency's subscription as the API enforces it
 * (api/services/accounts/subscription.py). One plan, paid outside the app and
 * recorded by a System Admin.
 *
 * ACTIVE       paid up
 * EXPIRING     ends within `warnDays`: a warning is shown
 * GRACE        ended, within `graceDays`: can sign in, but cannot add drones, drone streams or staff
 * EXPIRED      no sign-in until renewed
 * DEACTIVATED  turned off by a System Admin
 * NO_END       no end date (the database migration has not been run): nothing enforced
 */
export type SubscriptionPhase = 'ACTIVE' | 'EXPIRING' | 'GRACE' | 'EXPIRED' | 'DEACTIVATED' | 'NO_END'

export interface SubscriptionState {
  phase: SubscriptionPhase
  endsAt: string | null
  /** Whole days until the end date; zero or negative once it has passed. */
  daysLeft: number | null
  graceEndsAt: string | null
  canSignIn: boolean
  canOperate: boolean
  /** What to tell the agency, if anything. */
  message: string | null
  warnDays: number
  graceDays: number
}

export type PaymentMethod = 'BANK_TRANSFER' | 'GCASH' | 'CASH' | 'CHECK' | 'OTHER'

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  BANK_TRANSFER: 'Bank transfer',
  GCASH: 'GCash',
  CASH: 'Cash',
  CHECK: 'Check',
  OTHER: 'Other',
}

export interface SubscriptionPayment {
  id: number
  agencyId: number
  amount: number
  method: PaymentMethod
  reference: string | null
  months: number
  periodStart: string
  periodEnd: string
  notes: string | null
  recordedBy: number | null
  recordedAt: string
}

export interface PaymentInput {
  amount: number
  method: PaymentMethod
  reference: string | null
  months: number
  notes: string | null
}
