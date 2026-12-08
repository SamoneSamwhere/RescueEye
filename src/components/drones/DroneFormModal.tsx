import { useState } from 'react'
import { CheckCircle2, Loader2 } from 'lucide-react'
import { Modal, Button, FormError } from '../ui'
import { useAuth } from '../../features/auth'
import { useFieldErrors } from '../../hooks/useFieldErrors'
import {
  DroneDetailsStep,
  emptyRegistrationData,
  normalizeSerialNumber,
  registrationDataFromDrone,
  validateDetails,
} from './registration'
import type { DroneRegistrationData } from './registration'
import type { Drone } from '../../types/drone'

export interface DroneFormModalProps {
  open: boolean
  onClose: () => void
  /** The drone being edited; omitted to register a new one. */
  drone?: Drone
  /** Serial and registration numbers already taken in the agency, the edited drone's own excluded. */
  existingSerialNumbers: string[]
  existingRegistrationNumbers: string[]
  onSubmit: (data: DroneRegistrationData) => Promise<{ ok: boolean; error?: string }>
  /** Called after an edit is saved (a registration shows its own success screen instead). */
  onSaved?: (name: string) => void
}

/**
 * Registers a drone, or edits one, in a window over the Drones page so the
 * operator never leaves the fleet list. Registering asks for a small
 * confirmation on top of the form; an edit saves straight away. Mounted only
 * while open (the parent renders it conditionally), so each opening starts
 * from a fresh form.
 */
export function DroneFormModal({
  open,
  onClose,
  drone,
  existingSerialNumbers,
  existingRegistrationNumbers,
  onSubmit,
  onSaved,
}: DroneFormModalProps) {
  const editing = !!drone
  const { session } = useAuth()
  const [data, setData] = useState<DroneRegistrationData>(() =>
    drone ? registrationDataFromDrone(drone) : emptyRegistrationData(),
  )
  const { errors, showErrors, clearOnChange } = useFieldErrors()
  const [confirming, setConfirming] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [registeredName, setRegisteredName] = useState<string | null>(null)

  const patch = (change: Partial<DroneRegistrationData>) => setData((prev) => ({ ...prev, ...change }))

  function handleClose() {
    // Closing mid-request would leave a save finishing behind a form that is gone.
    if (submitting) return
    // Escape reaches both dialogs; while confirming it should only dismiss the confirmation.
    if (confirming) {
      setConfirming(false)
      return
    }
    onClose()
  }

  function cancelConfirm() {
    if (!submitting) setConfirming(false)
  }

  function requestSubmit() {
    const problems = validateDetails(data, existingSerialNumbers, existingRegistrationNumbers)
    if (showErrors(problems)) return
    if (editing) void submit()
    else setConfirming(true)
  }

  async function submit() {
    setSubmitting(true)
    const result = await onSubmit({
      ...data,
      name: data.name.trim(),
      serialNumber: normalizeSerialNumber(data.serialNumber),
      // Optional on the form, but every record has one: cleared, it stays as it was, or is today.
      dateAcquired: data.dateAcquired || (drone ? registrationDataFromDrone(drone) : emptyRegistrationData()).dateAcquired,
    })
    setSubmitting(false)
    setConfirming(false)
    if (!result.ok) {
      showErrors({
        'drone-form-error':
          result.error ||
          (editing ? 'Failed to save changes. Please try again.' : 'Failed to add the drone. Please try again.'),
      })
      return
    }
    if (editing) {
      onSaved?.(data.name.trim())
      onClose()
    } else {
      setRegisteredName(data.name.trim())
    }
  }

  if (registeredName) {
    return (
      <Modal open={open} onClose={onClose} title="Drone Added" footer={<Button onClick={onClose}>Done</Button>}>
        <div className="flex flex-col items-center gap-3 py-4 text-center">
          <span className="flex size-14 items-center justify-center rounded-full bg-success-bg text-success-fg">
            <CheckCircle2 className="size-8" />
          </span>
          <div>
            <p className="text-base font-semibold text-foreground">{registeredName}</p>
            <p className="mt-1 text-sm text-foreground-secondary">
              has been added. Connect it from the drone list to start a live feed.
            </p>
          </div>
        </div>
      </Modal>
    )
  }

  return (
    <>
      <Modal
        open={open}
        onClose={handleClose}
        title={editing ? `Edit ${drone.name}` : 'Add Drone'}
        className="max-w-2xl"
        footer={
          <>
            <Button variant="outline" onClick={handleClose} disabled={editing && submitting}>
              Cancel
            </Button>
            <Button onClick={requestSubmit} disabled={editing && submitting}>
              {editing && submitting ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Saving…
                </>
              ) : editing ? (
                'Save Changes'
              ) : (
                'Add Drone'
              )}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4 py-1" onChange={clearOnChange}>
          <DroneDetailsStep
            data={data}
            errors={errors}
            onChange={patch}
            existingSerialNumbers={existingSerialNumbers}
            existingRegistrationNumbers={existingRegistrationNumbers}
            agencyName={session?.agencyName ?? 'Your agency'}
          />

          {errors['drone-form-error'] ? (
            <FormError id="drone-form-error" message={errors['drone-form-error']} />
          ) : null}
        </div>
      </Modal>

      <Modal
        open={confirming}
        onClose={cancelConfirm}
        title="Confirm New Drone"
        footer={
          <>
            <Button variant="outline" onClick={cancelConfirm} disabled={submitting}>
              Back
            </Button>
            <Button onClick={submit} disabled={submitting}>
              {submitting ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Adding…
                </>
              ) : (
                'Confirm'
              )}
            </Button>
          </>
        }
      >
        <p>
          Add <strong>{data.name.trim()}</strong> (serial{' '}
          <span className="font-mono">{normalizeSerialNumber(data.serialNumber)}</span>) to your agency's fleet? You
          can connect it from the drone list afterwards.
        </p>
      </Modal>
    </>
  )
}
