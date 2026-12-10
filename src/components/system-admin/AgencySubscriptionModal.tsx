import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Loader2, Wallet } from 'lucide-react'
import { Button, Field, FormError, Input, Modal } from '../ui'
import { useToast } from '../../features/toast'
import { apiErrorText } from '../../lib/apiClient'
import { cn } from '../../lib/cn'
import { formatDateTime } from '../../lib/formatDateTime'
import type { Agency } from '../../types/agency'
import { PAYMENT_METHOD_LABELS } from '../../types/subscription'
import type { PaymentInput, PaymentMethod, SubscriptionPayment, SubscriptionState } from '../../types/subscription'
import { SubscriptionBadge, formatSubscriptionDay } from './SubscriptionBadge'

const MONTH_OPTIONS = [1, 3, 6, 12, 24]

const SELECT_CLASS =
  'h-9 w-full rounded-md border border-border-strong bg-surface-secondary px-2 text-sm text-foreground ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-1'

const peso = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' })

interface AgencySubscriptionModalProps {
  agency: Agency
  onClose: () => void
  loadPayments: (agencyId: string) => Promise<SubscriptionPayment[]>
  recordPayment: (agencyId: string, input: PaymentInput) => Promise<SubscriptionState>
}

/** What the agency can do now, in a sentence the System Admin can act on. */
function stateSentence(s: SubscriptionState | undefined): string {
  if (!s) return 'The subscription could not be loaded.'
  switch (s.phase) {
    case 'ACTIVE':
      return 'Paid up. Everyone in this agency can use RescueEye.'
    case 'EXPIRING':
      return `Ends in ${s.daysLeft} day${s.daysLeft === 1 ? '' : 's'}. The agency is being warned to renew.`
    case 'GRACE':
      return `In its ${s.graceDays}-day grace period: they can sign in, but cannot add drones, drone streams or staff.`
    case 'EXPIRED':
      return 'Expired. Nobody from this agency can sign in until a payment is recorded. Their records are kept.'
    case 'DEACTIVATED':
      return 'Deactivated. Nobody from this agency can sign in until it is activated again.'
    case 'NO_END':
      return 'No end date yet. Run supabase/migrations/13_agency_subscription.sql to turn subscriptions on.'
  }
}

/**
 * One agency's subscription: where it stands, a form to record a payment made
 * outside the app (bank transfer, GCash...), and the payments recorded so far.
 * Each payment moves the end date on by its months, counted from today if the
 * subscription has already ended.
 */
export function AgencySubscriptionModal({ agency, onClose, loadPayments, recordPayment }: AgencySubscriptionModalProps) {
  const toast = useToast()
  const [payments, setPayments] = useState<SubscriptionPayment[] | null>(null)
  const [paymentsError, setPaymentsError] = useState<string | null>(null)
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<PaymentMethod>('BANK_TRANSFER')
  const [reference, setReference] = useState('')
  const [months, setMonths] = useState(12)
  const [notes, setNotes] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    let cancelled = false
    loadPayments(agency.id)
      .then((items) => !cancelled && setPayments(items))
      .catch((err) => !cancelled && setPaymentsError(apiErrorText(err)))
    return () => {
      cancelled = true
    }
    // loadPayments is a fresh function on every provider render: load once per agency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agency.id])

  function handleClose() {
    if (!submitting) onClose()
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (submitting) return
    const found: Record<string, string> = {}
    const value = Number(amount)
    if (!amount.trim() || !Number.isFinite(value) || value < 0) found.amount = 'Enter the amount paid, in pesos.'
    if (method !== 'CASH' && !reference.trim()) found.reference = 'Enter the reference number, so the payment can be traced.'
    setErrors(found)
    if (Object.keys(found).length > 0) return

    setSubmitting(true)
    try {
      const state = await recordPayment(agency.id, {
        amount: Math.round(value * 100) / 100,
        method,
        reference: reference.trim() || null,
        months,
        notes: notes.trim() || null,
      })
      toast.success(
        state.endsAt
          ? `${agency.name} is paid up until ${formatSubscriptionDay(state.endsAt)}.`
          : `Payment recorded for ${agency.name}.`,
        'Payment recorded',
      )
      onClose()
    } catch (err) {
      setErrors({ form: apiErrorText(err) })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Modal
      open
      onClose={handleClose}
      title={`Subscription: ${agency.name}`}
      description={stateSentence(agency.subscription)}
      className="max-w-2xl"
      footer={
        <>
          <Button variant="outline" onClick={handleClose} disabled={submitting}>
            Close
          </Button>
          <Button type="submit" form="record-payment-form" disabled={submitting} className={cn(submitting && 'cursor-wait')}>
            {submitting ? <Loader2 className="size-3.5 animate-spin" /> : <Wallet className="size-3.5" />}
            {submitting ? 'Recording…' : 'Record payment'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="flex items-center gap-3">
          <SubscriptionBadge subscription={agency.subscription} />
        </div>

        <form id="record-payment-form" onSubmit={handleSubmit} noValidate className="flex flex-col gap-3">
          <h3 className="text-sm font-semibold text-foreground">Record a payment</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Amount (₱)" htmlFor="payment-amount" error={errors.amount}>
              <Input
                id="payment-amount"
                inputMode="decimal"
                placeholder="0.00"
                value={amount}
                invalid={!!errors.amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
            <Field
              label="Covers"
              htmlFor="payment-months"
              hint={agency.subscription?.endsAt && agency.subscription.daysLeft !== null && agency.subscription.daysLeft > 0
                ? `Added after ${formatSubscriptionDay(agency.subscription.endsAt)}.`
                : 'Counted from today.'}
            >
              <select
                id="payment-months"
                className={SELECT_CLASS}
                value={months}
                onChange={(e) => setMonths(Number(e.target.value))}
              >
                {MONTH_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m} month{m === 1 ? '' : 's'}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Paid by" htmlFor="payment-method">
              <select
                id="payment-method"
                className={SELECT_CLASS}
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
              >
                {Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label="Reference no."
              htmlFor="payment-reference"
              error={errors.reference}
              hint={method === 'CASH' ? 'Optional for cash, such as an official receipt number.' : undefined}
            >
              <Input
                id="payment-reference"
                maxLength={120}
                value={reference}
                invalid={!!errors.reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </Field>
          </div>
          <Field label="Notes" htmlFor="payment-notes" hint="Optional.">
            <Input id="payment-notes" maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          {errors.form ? <FormError id="record-payment-error" message={errors.form} /> : null}
        </form>

        <div className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-foreground">Payments recorded</h3>
          {paymentsError ? (
            <p className="text-sm text-foreground-muted">{paymentsError}</p>
          ) : payments === null ? (
            <p className="text-sm text-foreground-muted">Loading…</p>
          ) : payments.length === 0 ? (
            <p className="text-sm text-foreground-muted">None yet.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
              {payments.map((p) => (
                <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-3 py-2 text-sm">
                  <span className="font-medium text-foreground">
                    {peso.format(p.amount)} · {PAYMENT_METHOD_LABELS[p.method] ?? p.method}
                    {p.reference ? <span className="font-normal text-foreground-secondary"> · {p.reference}</span> : null}
                  </span>
                  <span className="text-foreground-secondary">
                    {formatSubscriptionDay(p.periodStart)} – {formatSubscriptionDay(p.periodEnd)}
                  </span>
                  <span className="w-full text-xs text-foreground-muted">
                    Recorded {formatDateTime(p.recordedAt)}
                    {p.notes ? ` · ${p.notes}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  )
}
