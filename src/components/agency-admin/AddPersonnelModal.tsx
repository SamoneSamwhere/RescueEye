import { useState } from 'react'
import type { FormEvent } from 'react'
import { Loader2, UserPlus } from 'lucide-react'
import { Button, FormError, Modal } from '../ui'
import { PersonnelIdCard, AccountDetailsStep, ROLE_OPTIONS } from './user-creation'
import type { PersonnelInfoValues, AccountValues } from './user-creation'
import { useAuth } from '../../features/auth'
import { useAgencyAdminData } from '../../features/agency-admin'
import type { CreatableUserRole } from '../../features/agency-admin'
import { useToast } from '../../features/toast'
import { useFieldErrors } from '../../hooks/useFieldErrors'
import type { FieldErrors } from '../../hooks/useFieldErrors'
import { cn } from '../../lib/cn'
import { formatPhPhone, parsePhPhone } from '../../lib/phone'
import { passwordProblem } from '../../lib/password'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const EMPTY_PERSONNEL: PersonnelInfoValues = { firstName: '', lastName: '', email: '', phone: '' }
const EMPTY_ACCOUNT: AccountValues = { password: '', confirmPassword: '' }

function validate(personnel: PersonnelInfoValues, role: CreatableUserRole | null, account: AccountValues): FieldErrors {
  const errors: FieldErrors = {}
  if (!personnel.firstName.trim()) errors['personnel-first-name'] = 'Enter their first name.'
  if (!personnel.lastName.trim()) errors['personnel-last-name'] = 'Enter their last name.'
  if (!EMAIL_PATTERN.test(personnel.email.trim())) errors['personnel-email'] = 'Enter a valid email address.'
  const phone = parsePhPhone(personnel.phone, ['mobile'])
  if (!phone.ok) errors['personnel-phone'] = personnel.phone.trim() ? phone.error : 'Enter their mobile number.'
  if (!role) errors['personnel-role'] = 'Choose a role.'
  const weak = passwordProblem(account.password, personnel.email)
  if (weak) errors['account-password'] = account.password ? weak : 'Set a password.'
  if (!account.confirmPassword) errors['account-confirm-password'] = 'Type the password again.'
  else if (account.password !== account.confirmPassword) errors['account-confirm-password'] = 'Passwords do not match.'
  return errors
}

interface AddPersonnelModalProps {
  open: boolean
  onClose: () => void
  /** Called with the new account's id once it exists, so the list can show it. */
  onCreated: (userId: string) => void
}

/**
 * Add Personnel in one dialog: an ID card to fill in, and their password under
 * it. Creating the account closes it straight away - the new
 * person appears at the top of the personnel list, highlighted.
 */
export function AddPersonnelModal({ open, onClose, onCreated }: AddPersonnelModalProps) {
  const { session } = useAuth()
  const { createUser } = useAgencyAdminData()
  const toast = useToast()
  const [personnel, setPersonnel] = useState<PersonnelInfoValues>(EMPTY_PERSONNEL)
  const [role, setRole] = useState<CreatableUserRole | null>(null)
  const [account, setAccount] = useState<AccountValues>(EMPTY_ACCOUNT)
  const { errors, showErrors, clearErrors, clearOnChange } = useFieldErrors()
  const [submitting, setSubmitting] = useState(false)

  function reset() {
    setPersonnel(EMPTY_PERSONNEL)
    setRole(null)
    setAccount(EMPTY_ACCOUNT)
    showErrors({})
  }

  function handleClose() {
    if (submitting) return
    reset()
    onClose()
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (submitting || showErrors(validate(personnel, role, account)) || !role) return
    setSubmitting(true)
    let result: Awaited<ReturnType<typeof createUser>>
    try {
      result = await createUser({
        firstName: personnel.firstName,
        lastName: personnel.lastName,
        email: personnel.email,
        phone: formatPhPhone(personnel.phone, ['mobile']),
        password: account.password,
        role,
      })
    } catch (err) {
      console.error('Create user failed unexpectedly:', err)
      showErrors({ 'add-personnel-error': 'They could not be added. Please try again.' })
      return
    } finally {
      setSubmitting(false)
    }
    if (!result.ok) {
      showErrors({ [result.field === 'email' ? 'personnel-email' : 'add-personnel-error']: result.error })
      return
    }
    const name = `${personnel.firstName} ${personnel.lastName}`.trim()
    const roleLabel = ROLE_OPTIONS.find((option) => option.role === role)?.title ?? role
    toast.success(`${name} was added as ${roleLabel}.`, 'Personnel added')
    reset()
    onCreated(result.userId)
    onClose()
  }

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Add Personnel"
      className="max-w-3xl"
      footer={
        <>
          <Button variant="outline" onClick={handleClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" form="add-personnel-form" disabled={submitting} className={cn(submitting && 'cursor-wait')}>
            {submitting ? (
              <>
                <Loader2 className="size-3.5 animate-spin" />
                Adding…
              </>
            ) : (
              <>
                <UserPlus className="size-3.5" />
                Add Personnel
              </>
            )}
          </Button>
        </>
      }
    >
      <form
        id="add-personnel-form"
        onSubmit={handleSubmit}
        onChange={clearOnChange}
        noValidate
        className="flex flex-col gap-5"
      >
        <PersonnelIdCard
          agencyName={session?.agencyName ?? 'Your agency'}
          values={personnel}
          role={role}
          errors={errors}
          onChange={(patch) => setPersonnel((prev) => ({ ...prev, ...patch }))}
          onRoleChange={(next) => {
            setRole(next)
            clearErrors('personnel-role')
          }}
        />
        <AccountDetailsStep
          values={account}
          errors={errors}
          onChange={(patch) => {
            setAccount((prev) => ({ ...prev, ...patch }))
            clearErrors('account-confirm-password')
          }}
        />
        {errors['add-personnel-error'] ? <FormError id="add-personnel-error" message={errors['add-personnel-error']} /> : null}
      </form>
    </Modal>
  )
}
