import { useRef, useState } from 'react'
import type { ChangeEvent, FormEvent } from 'react'
import { Check, Circle, KeyRound } from 'lucide-react'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { useToast } from '../../features/toast'
import { useUserStore } from '../../state/UserStore'
import { useProfileDatabase } from '../../db/useProfileDatabase'
import type { ProfileUser } from '../../hooks/useCurrentProfileUser'
import { cn } from '../../lib/cn'
import { PASSWORD_RULES, passwordProblem } from '../../lib/password'
import { FormError } from './FormError'
import { PasswordInput } from './PasswordInput'

const EMPTY = { current: '', next: '', confirm: '' }

type Values = typeof EMPTY
type Errors = Partial<Record<keyof Values | 'form', string>>

interface ChangePasswordFormProps {
  user: Pick<ProfileUser, 'id' | 'email' | 'password'>
  isRealAccount: boolean
}

/** Closed until asked for: a password is changed rarely, and three empty boxes look like something to fill in. */
export function ChangePasswordForm({ user, isRealAccount }: ChangePasswordFormProps) {
  const { updateUser } = useUserStore()
  const { changePassword } = useProfileDatabase()
  const toast = useToast()
  const formRef = useRef<HTMLFormElement>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [values, setValues] = useState<Values>(EMPTY)
  const [errors, setErrors] = useState<Errors>({})
  const [isSaving, setIsSaving] = useState(false)

  const close = () => {
    setIsOpen(false)
    setValues(EMPTY)
    setErrors({})
  }

  const showErrors = (next: Errors) => {
    setErrors(next)
    const first = (['current', 'next', 'confirm'] as const).find((key) => next[key])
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
    if (isSaving) return

    const problems: Errors = {}
    if (!values.current) problems.current = 'Enter your current password.'
    const weak = passwordProblem(values.next, user.email)
    if (weak) problems.next = weak
    else if (values.next === values.current) problems.next = 'Choose a password different from your current one.'
    if (values.confirm !== values.next) problems.confirm = 'The passwords do not match.'
    if (Object.keys(problems).length) return showErrors(problems)

    if (isRealAccount) {
      setIsSaving(true)
      const result = await changePassword(Number(user.id), values.current, values.next)
      setIsSaving(false)
      if (!result.ok) {
        return showErrors(/current password/i.test(result.error) ? { current: result.error } : { form: result.error })
      }
    } else {
      if (values.current !== user.password) return showErrors({ current: 'Current password is incorrect.' })
      updateUser(user.id, { password: values.next })
    }
    close()
    toast.success('Use your new password the next time you sign in.', 'Password changed')
  }

  if (!isOpen) {
    return (
      <div className="flex items-center gap-3 p-4 @lg:px-5">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-surface-secondary text-foreground-secondary">
          <KeyRound className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground">Password</p>
          <p className="text-sm tracking-widest text-foreground-muted" aria-hidden="true">
            ••••••••
          </p>
        </div>
        <Button variant="outline" onClick={() => setIsOpen(true)} aria-label="Change password">
          Change
        </Button>
      </div>
    )
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} noValidate className="motion-safe:animate-fade-in">
      <div className="flex flex-col gap-4 p-4 @lg:p-5">
        {/* Lets a password manager file the new password under the right account. */}
        <input type="text" name="username" autoComplete="username" value={user.email} readOnly hidden />

        <Field label="Current password" htmlFor="current" error={errors.current}>
          <PasswordInput
            id="current"
            name="current"
            autoComplete="current-password"
            autoFocus
            value={values.current}
            onChange={handleChange}
            readOnly={isSaving}
            invalid={!!errors.current}
          />
        </Field>

        <div className="flex flex-col gap-2">
          <Field label="New password" htmlFor="next" error={errors.next}>
            <PasswordInput
              id="next"
              name="next"
              autoComplete="new-password"
              aria-describedby="password-rules"
              value={values.next}
              onChange={handleChange}
              readOnly={isSaving}
              invalid={!!errors.next}
            />
          </Field>
          <ul id="password-rules" className="flex flex-wrap gap-x-4 gap-y-1">
            {PASSWORD_RULES.map((rule) => {
              const met = rule.test(values.next)
              const Icon = met ? Check : Circle
              return (
                <li
                  key={rule.label}
                  className={cn(
                    'flex items-center gap-1.5 text-xs transition-colors',
                    met ? 'text-green-400' : 'text-foreground-secondary',
                  )}
                >
                  <Icon className={cn('shrink-0', met ? 'size-3.5' : 'mx-0.5 size-2.5')} />
                  {rule.label}
                  {met ? <span className="sr-only">(done)</span> : null}
                </li>
              )
            })}
          </ul>
        </div>

        <Field label="Confirm new password" htmlFor="confirm" error={errors.confirm}>
          <PasswordInput
            id="confirm"
            name="confirm"
            autoComplete="new-password"
            value={values.confirm}
            onChange={handleChange}
            readOnly={isSaving}
            invalid={!!errors.confirm}
          />
        </Field>

        {errors.form ? <FormError message={errors.form} /> : null}
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-3 @lg:px-5">
        <Button type="button" variant="ghost" disabled={isSaving} onClick={close}>
          Cancel
        </Button>
        <Button type="submit" disabled={isSaving}>
          {isSaving ? 'Changing…' : 'Change password'}
        </Button>
      </div>
    </form>
  )
}
