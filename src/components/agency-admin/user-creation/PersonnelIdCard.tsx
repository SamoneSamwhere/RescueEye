import { UserRound } from 'lucide-react'
import logoMark from '../../../assets/logo-mark.png'
import { Field, Input } from '../../ui'
import { cn } from '../../../lib/cn'
import { formatPhPhone } from '../../../lib/phone'
import type { FieldErrors } from '../../../hooks/useFieldErrors'
import type { CreatableUserRole } from '../../../features/agency-admin'
import { ROLE_OPTIONS } from './types'
import type { PersonnelInfoValues } from './types'

interface PersonnelIdCardProps {
  agencyName: string
  values: PersonnelInfoValues
  role: CreatableUserRole | null
  errors: FieldErrors
  onChange: (patch: Partial<PersonnelInfoValues>) => void
  onRoleChange: (role: CreatableUserRole) => void
}

/**
 * The new person's details as a horizontal ID card, filled in on the card
 * itself: who they are on the left, their details on the right, and their role
 * along the bottom. Stacks on a phone, where there is no room for two columns.
 */
export function PersonnelIdCard({ agencyName, values, role, errors, onChange, onRoleChange }: PersonnelIdCardProps) {
  const first = values.firstName.trim()
  const last = values.lastName.trim()
  const initials = `${first.charAt(0)}${last.charAt(0)}`.toUpperCase()
  const roleOption = ROLE_OPTIONS.find((option) => option.role === role)
  const roleError = errors['personnel-role']

  return (
    <div className="overflow-hidden rounded-xl border border-border-strong bg-surface-secondary shadow-panel">
      <div className="flex items-center gap-3 bg-surface-inverse px-4 py-2.5 text-white">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-white p-1">
          <img src={logoMark} alt="" className="size-full object-contain" />
        </span>
        <p className="min-w-0 flex-1 truncate text-sm font-semibold">{agencyName}</p>
        <p className="hidden shrink-0 text-xs font-medium sm:block">Personnel ID</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-[11rem_minmax(0,1fr)]">
        {/* A preview of the fields beside it, so screen readers skip it. */}
        <div
          aria-hidden="true"
          className="flex items-center gap-4 border-b border-border p-4 sm:flex-col sm:justify-center sm:border-b-0 sm:border-r sm:text-center"
        >
          <span className="flex h-20 w-16 shrink-0 items-center justify-center rounded-md border border-border-strong bg-surface text-2xl font-semibold text-accent sm:h-32 sm:w-28 sm:text-4xl">
            {initials || <UserRound className="size-10 text-foreground-muted sm:size-14" />}
          </span>
          <div className="min-w-0 sm:w-full">
            <p className={cn('line-clamp-2 break-words text-sm font-semibold', first || last ? 'text-foreground' : 'text-foreground-muted')}>
              {`${first} ${last}`.trim() || 'Full name'}
            </p>
            <p className="mt-0.5 text-xs text-foreground-secondary">{roleOption?.title ?? 'No role yet'}</p>
          </div>
        </div>

        <div className="grid grid-cols-1 content-start gap-x-3 gap-y-4 p-4 sm:grid-cols-2">
          <Field label="First Name" htmlFor="personnel-first-name" error={errors['personnel-first-name']}>
            <Input
              id="personnel-first-name"
              invalid={!!errors['personnel-first-name']}
              autoComplete="off"
              value={values.firstName}
              onChange={(event) => onChange({ firstName: event.target.value })}
              required
            />
          </Field>
          <Field label="Last Name" htmlFor="personnel-last-name" error={errors['personnel-last-name']}>
            <Input
              id="personnel-last-name"
              invalid={!!errors['personnel-last-name']}
              autoComplete="off"
              value={values.lastName}
              onChange={(event) => onChange({ lastName: event.target.value })}
              required
            />
          </Field>
          <Field label="Email" htmlFor="personnel-email" error={errors['personnel-email']} hint="Used to sign in.">
            <Input
              id="personnel-email"
              invalid={!!errors['personnel-email']}
              type="email"
              autoComplete="off"
              value={values.email}
              onChange={(event) => onChange({ email: event.target.value })}
              placeholder="name@agency.org"
              required
            />
          </Field>
          <Field label="Mobile Number" htmlFor="personnel-phone" error={errors['personnel-phone']} hint="Gets mission alerts by SMS.">
            <Input
              id="personnel-phone"
              invalid={!!errors['personnel-phone']}
              type="tel"
              autoComplete="off"
              value={values.phone}
              onChange={(event) => onChange({ phone: event.target.value })}
              onBlur={() => onChange({ phone: formatPhPhone(values.phone, ['mobile']) })}
              placeholder="0917 123 4567"
              required
            />
          </Field>
        </div>
      </div>

      <div data-field className="border-t border-border p-4">
        <p id="personnel-role-label" className="text-xs font-medium uppercase tracking-wide text-foreground-secondary">
          Role
        </p>
        <div
          id="personnel-role"
          role="group"
          aria-labelledby="personnel-role-label"
          tabIndex={-1}
          className="mt-1.5 grid grid-cols-1 gap-2 focus:outline-none sm:grid-cols-2"
        >
          {ROLE_OPTIONS.map(({ role: value, title, description, icon: Icon }) => {
            const selected = role === value
            return (
              <button
                key={value}
                type="button"
                aria-pressed={selected}
                onClick={() => onRoleChange(value)}
                className={cn(
                  'flex items-start gap-3 rounded-md border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                  selected
                    ? 'border-accent bg-accent-subtle'
                    : cn('bg-surface hover:bg-surface-secondary', roleError ? 'border-danger' : 'border-border-strong'),
                )}
              >
                <Icon className={cn('mt-0.5 size-4 shrink-0', selected ? 'text-accent' : 'text-foreground-muted')} />
                <span>
                  <span className="block text-sm font-medium text-foreground">{title}</span>
                  <span className="mt-0.5 block text-xs text-foreground-secondary">{description}</span>
                </span>
              </button>
            )
          })}
        </div>
        {roleError ? (
          <p role="alert" className="mt-1.5 text-xs text-red-400">
            {roleError}
          </p>
        ) : null}
      </div>
    </div>
  )
}
