import { Field } from '../../ui'
import { PasswordInput } from '../../profile/PasswordInput'
import type { FieldErrors } from '../../../hooks/useFieldErrors'
import type { AccountValues } from './types'
import { PASSWORD_HINT } from '../../../lib/password'

interface AccountDetailsStepProps {
  values: AccountValues
  errors: FieldErrors
  onChange: (patch: Partial<AccountValues>) => void
}

export function AccountDetailsStep({ values, errors, onChange }: AccountDetailsStepProps) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-foreground-secondary">
        Set a temporary password and give it to them privately. They can sign in right away and change it later.
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Password" htmlFor="account-password" error={errors['account-password']} hint={PASSWORD_HINT}>
          <PasswordInput
            id="account-password"
            invalid={!!errors['account-password']}
            autoComplete="new-password"
            value={values.password}
            onChange={(event) => onChange({ password: event.target.value })}
            minLength={8}
            required
          />
        </Field>
        <Field label="Confirm Password" htmlFor="account-confirm-password" error={errors['account-confirm-password']}>
          <PasswordInput
            id="account-confirm-password"
            invalid={!!errors['account-confirm-password']}
            autoComplete="new-password"
            value={values.confirmPassword}
            onChange={(event) => onChange({ confirmPassword: event.target.value })}
            minLength={8}
            required
          />
        </Field>
      </div>
    </div>
  )
}
