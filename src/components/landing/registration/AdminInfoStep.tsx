import { Lock, Mail, ShieldCheck, Smartphone } from 'lucide-react'
import { Field, Input } from '../../ui'
import { PasswordInput } from '../../profile/PasswordInput'
import { formatPhPhone } from '../../../lib/phone'
import { IconInput } from './IconInput'
import type { FieldErrors } from '../../../hooks/useFieldErrors'
import type { AdminInfoValues } from './types'

interface AdminInfoStepProps {
  values: AdminInfoValues
  errors: FieldErrors
  onChange: (patch: Partial<AdminInfoValues>) => void
}

export function AdminInfoStep({ values, errors, onChange }: AdminInfoStepProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2.5 rounded-md border border-accent-border bg-accent-subtle px-3 py-2">
        <ShieldCheck className="size-4 shrink-0 text-accent" aria-hidden="true" />
        <p className="text-xs leading-relaxed text-foreground-secondary">
          <span className="font-medium text-accent">Organization administrator.</span> This account manages your
          team, detections, and missions once approved.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 @md:grid-cols-3">
        <Field label="First Name" htmlFor="admin-first-name" error={errors['admin-first-name']}>
          <Input
            id="admin-first-name"
            invalid={!!errors['admin-first-name']}
            autoComplete="given-name"
            value={values.firstName}
            onChange={(event) => onChange({ firstName: event.target.value })}
            required
          />
        </Field>

        <Field label="Middle Name (optional)" htmlFor="admin-middle-name" error={errors['admin-middle-name']}>
          <Input
            id="admin-middle-name"
            invalid={!!errors['admin-middle-name']}
            autoComplete="additional-name"
            value={values.middleName}
            onChange={(event) => onChange({ middleName: event.target.value })}
          />
        </Field>

        <Field label="Last Name" htmlFor="admin-last-name" error={errors['admin-last-name']}>
          <Input
            id="admin-last-name"
            invalid={!!errors['admin-last-name']}
            autoComplete="family-name"
            value={values.lastName}
            onChange={(event) => onChange({ lastName: event.target.value })}
            required
          />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-3 @sm:grid-cols-2">
        <Field label="Email Address" htmlFor="admin-email" error={errors['admin-email']}>
          <IconInput
            id="admin-email"
            invalid={!!errors['admin-email']}
            icon={Mail}
            type="email"
            autoComplete="email"
            value={values.email}
            onChange={(event) => onChange({ email: event.target.value })}
            placeholder="you@yourorganization.org"
            required
          />
        </Field>

        <Field label="Mobile Number" htmlFor="admin-phone" error={errors['admin-phone']}>
          <IconInput
            id="admin-phone"
            invalid={!!errors['admin-phone']}
            icon={Smartphone}
            type="tel"
            autoComplete="tel"
            value={values.phone}
            onChange={(event) => onChange({ phone: event.target.value })}
            onBlur={() => onChange({ phone: formatPhPhone(values.phone, ['mobile']) })}
            placeholder="0917 123 4567"
            required
          />
        </Field>

        <Field label="Password" htmlFor="admin-password" error={errors['admin-password']}>
          <PasswordInput
            id="admin-password"
            invalid={!!errors['admin-password']}
            icon={Lock}
            autoComplete="new-password"
            value={values.password}
            onChange={(event) => onChange({ password: event.target.value })}
            placeholder="8+ characters, a letter and a number"
            minLength={8}
            required
          />
        </Field>

        <Field label="Confirm Password" htmlFor="admin-confirm-password" error={errors['admin-confirm-password']}>
          <PasswordInput
            id="admin-confirm-password"
            invalid={!!errors['admin-confirm-password']}
            icon={Lock}
            autoComplete="new-password"
            value={values.confirmPassword}
            onChange={(event) => onChange({ confirmPassword: event.target.value })}
            placeholder="Re-enter password"
            minLength={8}
            required
          />
        </Field>
      </div>
    </div>
  )
}
