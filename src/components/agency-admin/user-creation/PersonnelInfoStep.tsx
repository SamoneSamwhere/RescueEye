import { UserRound } from 'lucide-react'
import { Field, Input } from '../../ui'
import { formatPhPhone } from '../../../lib/phone'
import type { FieldErrors } from '../../../hooks/useFieldErrors'
import type { PersonnelInfoValues } from './types'

interface PersonnelInfoStepProps {
  values: PersonnelInfoValues
  errors: FieldErrors
  onChange: (patch: Partial<PersonnelInfoValues>) => void
}

export function PersonnelInfoStep({ values, errors, onChange }: PersonnelInfoStepProps) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-2.5 rounded-md border border-accent-border bg-accent-subtle px-3 py-2.5">
        <UserRound className="mt-0.5 size-4 shrink-0 text-accent" />
        <div>
          <p className="text-xs font-medium text-accent">Personnel information</p>
          <p className="mt-0.5 text-xs leading-relaxed text-foreground-secondary">
            Tell us who you're adding to the agency. This information is used for their account and for contacting
            them during a response.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="First Name" htmlFor="personnel-first-name" error={errors['personnel-first-name']}>
          <Input
            id="personnel-first-name"
            invalid={!!errors['personnel-first-name']}
            autoComplete="given-name"
            value={values.firstName}
            onChange={(event) => onChange({ firstName: event.target.value })}
            placeholder="e.g. Jamie"
            required
          />
        </Field>

        <Field label="Last Name" htmlFor="personnel-last-name" error={errors['personnel-last-name']}>
          <Input
            id="personnel-last-name"
            invalid={!!errors['personnel-last-name']}
            autoComplete="family-name"
            value={values.lastName}
            onChange={(event) => onChange({ lastName: event.target.value })}
            placeholder="e.g. Ortiz"
            required
          />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Email" htmlFor="personnel-email" error={errors['personnel-email']} hint="Used to sign in to RescueEye.">
          <Input
            id="personnel-email"
            invalid={!!errors['personnel-email']}
            type="email"
            autoComplete="email"
            value={values.email}
            onChange={(event) => onChange({ email: event.target.value })}
            placeholder="name@agency.org"
            required
          />
        </Field>

        <Field label="Mobile Number" htmlFor="personnel-phone" error={errors['personnel-phone']} hint="PH mobile — mission alerts are sent by SMS.">
          <Input
            id="personnel-phone"
            invalid={!!errors['personnel-phone']}
            type="tel"
            autoComplete="tel"
            value={values.phone}
            onChange={(event) => onChange({ phone: event.target.value })}
            onBlur={() => onChange({ phone: formatPhPhone(values.phone, ['mobile']) })}
            placeholder="0917 123 4567"
            required
          />
        </Field>
      </div>
    </div>
  )
}
