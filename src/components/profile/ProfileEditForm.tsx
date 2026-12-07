import { useRef, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { Input } from '../ui/Input'
import { useAuth } from '../../features/auth'
import { useToast } from '../../features/toast'
import { useUserStore } from '../../state/UserStore'
import { useProfileDatabase } from '../../db/useProfileDatabase'
import type { ProfileUser } from '../../hooks/useCurrentProfileUser'
import { formatPhPhone, parsePhPhone } from '../../lib/phone'
import { FormError } from './FormError'

interface Values {
  firstName: string
  lastName: string
  email: string
  phone: string
}

type Errors = Partial<Record<keyof Values | 'form', string>>

const FIELD_ORDER: (keyof Values)[] = ['firstName', 'lastName', 'email', 'phone']

function valuesOf(user: ProfileUser): Values {
  // Demo accounts have only a full name. Real ones keep the two parts as they
  // were entered, so a two-word first name is not moved into the last name.
  const [first = '', ...rest] = user.name.trim().split(/\s+/)
  return {
    firstName: user.firstName ?? first,
    lastName: user.lastName ?? rest.join(' '),
    email: user.email,
    phone: user.phone ?? '',
  }
}

/** Puts the API's complaint beside the field it is about. */
function errorsFrom(message: string): Errors {
  if (/email/i.test(message)) return { email: message }
  if (/mobile|contact number|philippine/i.test(message)) return { phone: message }
  return { form: message }
}

export function ProfileEditForm({ user, isRealAccount }: { user: ProfileUser; isRealAccount: boolean }) {
  const { updateSession } = useAuth()
  const { updateUser } = useUserStore()
  const { updateProfile } = useProfileDatabase()
  const toast = useToast()
  const formRef = useRef<HTMLFormElement>(null)
  const [saved, setSaved] = useState(() => valuesOf(user))
  const [values, setValues] = useState(saved)
  const [errors, setErrors] = useState<Errors>({})
  const [isSaving, setIsSaving] = useState(false)

  // Field Responders are texted their missions, so the API requires their number.
  const phoneRequired = user.role === 'FIELD_RESPONDER'
  const isDirty = FIELD_ORDER.some((key) => values[key].trim() !== saved[key].trim())
  const emailChanged = values.email.trim().toLowerCase() !== saved.email.trim().toLowerCase()

  const showErrors = (next: Errors) => {
    setErrors(next)
    const first = FIELD_ORDER.find((key) => next[key])
    if (first) formRef.current?.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus()
  }

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const name = e.target.name as keyof Values
    const value = e.target.value
    setValues((prev) => ({ ...prev, [name]: value }))
    setErrors((prev) => ({ ...prev, [name]: undefined, form: undefined }))
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (isSaving || !isDirty) return

    const next: Values = {
      firstName: values.firstName.trim(),
      lastName: values.lastName.trim(),
      email: values.email.trim(),
      phone: formatPhPhone(values.phone.trim(), ['mobile']),
    }
    const problems: Errors = {}
    if (!next.firstName) problems.firstName = 'Enter your first name.'
    if (!next.lastName) problems.lastName = 'Enter your last name.'
    if (!/^\S+@\S+\.\S+$/.test(next.email)) problems.email = 'Enter a valid email address.'
    if (next.phone || phoneRequired) {
      const parsed = parsePhPhone(next.phone, ['mobile'])
      if (!parsed.ok) problems.phone = parsed.error
    }
    if (Object.keys(problems).length) return showErrors(problems)

    const name = `${next.firstName} ${next.lastName}`
    setIsSaving(true)
    if (isRealAccount) {
      const result = await updateProfile(Number(user.id), { ...next, phone: next.phone || undefined })
      if (!result.ok) {
        setIsSaving(false)
        return showErrors(errorsFrom(result.error))
      }
    } else {
      updateUser(user.id, { name, email: next.email, phone: next.phone || undefined })
    }
    setIsSaving(false)
    setErrors({})
    setSaved(next)
    setValues(next)
    updateSession({ name, email: next.email })
    toast.success('Your details were saved.')
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} noValidate>
      <div className="flex flex-col gap-4 p-4 @lg:p-5">
        <div className="grid grid-cols-1 gap-4 @sm:grid-cols-2">
          <Field label="First name" htmlFor="firstName" error={errors.firstName}>
            <Input
              id="firstName"
              name="firstName"
              autoComplete="given-name"
              value={values.firstName}
              onChange={handleChange}
              readOnly={isSaving}
              invalid={!!errors.firstName}
            />
          </Field>
          <Field label="Last name" htmlFor="lastName" error={errors.lastName}>
            <Input
              id="lastName"
              name="lastName"
              autoComplete="family-name"
              value={values.lastName}
              onChange={handleChange}
              readOnly={isSaving}
              invalid={!!errors.lastName}
            />
          </Field>
        </div>

        <Field
          label="Email"
          htmlFor="email"
          error={errors.email}
          hint={emailChanged ? 'Next time, sign in with this new email.' : 'You sign in with this email.'}
        >
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            value={values.email}
            onChange={handleChange}
            readOnly={isSaving}
            invalid={!!errors.email}
          />
        </Field>

        <Field
          label={phoneRequired ? 'Mobile number' : 'Mobile number (optional)'}
          htmlFor="phone"
          error={errors.phone}
          hint={phoneRequired ? 'Mission alerts are texted to this number.' : 'A Philippine mobile number.'}
        >
          <Input
            id="phone"
            name="phone"
            type="tel"
            autoComplete="tel"
            placeholder="0917 123 4567"
            value={values.phone}
            onChange={handleChange}
            onBlur={() => setValues((prev) => ({ ...prev, phone: formatPhPhone(prev.phone, ['mobile']) }))}
            readOnly={isSaving}
            invalid={!!errors.phone}
          />
        </Field>

        {errors.form ? <FormError message={errors.form} /> : null}
      </div>

      {/* Only there when there is something to save. */}
      {isDirty ? (
        <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-3 motion-safe:animate-fade-in @lg:px-5">
          <p className="mr-auto text-xs text-foreground-secondary">Unsaved changes</p>
          <Button
            type="button"
            variant="ghost"
            disabled={isSaving}
            onClick={() => {
              setValues(saved)
              setErrors({})
            }}
          >
            Discard
          </Button>
          <Button type="submit" disabled={isSaving}>
            {isSaving ? 'Saving…' : 'Save changes'}
          </Button>
        </div>
      ) : null}
    </form>
  )
}
