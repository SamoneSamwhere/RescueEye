import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import logoMark from '../../../assets/logo-mark.png'
import { Field, Input } from '../../ui'
import { cn } from '../../../lib/cn'
import { DroneIllustration } from '../DroneIllustration'
import type { FieldErrors } from '../../../hooks/useFieldErrors'
import type { DroneRegistrationData } from './types'
import { NAME_MAX_LENGTH, SERIAL_MAX_LENGTH, serialNumberProblem } from './validation'

interface DroneDetailsStepProps {
  data: DroneRegistrationData
  /** What stopped the last save, by field id. */
  errors: FieldErrors
  onChange: (patch: Partial<DroneRegistrationData>) => void
  existingSerialNumbers: string[]
  existingRegistrationNumbers: string[]
  agencyName: string
}

const DRONE_TYPE_OPTIONS = [
  { value: 'QUADCOPTER', label: 'Quadcopter' },
  { value: 'FIXED_WING', label: 'Fixed Wing' },
  { value: 'HYBRID', label: 'Hybrid' },
  { value: 'OTHER', label: 'Other' },
] as const

const OPERATIONAL_STATUS_OPTIONS = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'INACTIVE', label: 'Inactive' },
  { value: 'MAINTENANCE', label: 'Under maintenance' },
] as const

const CONTROL_CLASS =
  'h-9 w-full rounded-md border border-border-strong bg-surface-secondary px-2 text-sm text-foreground placeholder:text-foreground-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-focus'

/**
 * A drone's details as an ID card, like the one for personnel: the drone on the
 * left, and its name and serial number, the only two that are needed, beside it.
 * The rest is for the record and stays folded away.
 */
export function DroneDetailsStep({
  data,
  errors,
  onChange,
  existingSerialNumbers,
  existingRegistrationNumbers,
  agencyName,
}: DroneDetailsStepProps) {
  // Format problems ("too short") would nag mid-typing, so they wait until the
  // field is left; a duplicate is worth knowing about at once.
  const [serialTouched, setSerialTouched] = useState(false)
  const serialProblem = data.serialNumber ? serialNumberProblem(data.serialNumber, existingSerialNumbers) : null
  const serialError =
    serialProblem && (serialTouched || serialProblem.includes('already registered'))
      ? serialProblem
      : errors['serial-number']
  const regNumberError =
    data.registrationNumber && existingRegistrationNumbers.includes(data.registrationNumber.trim())
      ? 'This registration number is already in use'
      : errors['registration-number']
  const name = data.name.trim()
  const [showMore, setShowMore] = useState(false)
  // A problem in there must be seen, so it cannot be folded away.
  const open = showMore || !!regNumberError
  const ready = !!name && !!data.serialNumber && !serialProblem

  return (
    <div className="overflow-hidden rounded-xl border border-border-strong bg-surface-secondary shadow-panel">
      <div className="flex items-center gap-3 border-b border-accent/20 bg-accent/10 px-4 py-2.5 text-foreground">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-white p-1">
          <img src={logoMark} alt="" className="size-full object-contain" />
        </span>
        <p className="min-w-0 flex-1 truncate text-sm font-semibold">{agencyName}</p>
        <p className="hidden shrink-0 text-xs font-medium text-foreground-secondary sm:block">Drone ID</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-[14rem_minmax(0,1fr)]">
        {/* A preview of the fields beside it, so screen readers skip it. */}
        <div
          aria-hidden="true"
          className="relative flex items-center gap-4 border-b border-border bg-surface p-4 sm:flex-col sm:justify-center sm:gap-3 sm:border-b-0 sm:border-r sm:py-6 sm:text-center"
        >
          {/* A drawing-board grid behind the drone, faded out before it reaches the text. */}
          <span className="absolute inset-0 hidden bg-[linear-gradient(var(--color-border-strong)_1px,transparent_1px),linear-gradient(90deg,var(--color-border-strong)_1px,transparent_1px)] bg-[size:1.25rem_1.25rem] bg-center [mask-image:radial-gradient(ellipse_60%_45%_at_50%_38%,black_30%,transparent)] sm:block" />
          {/* Lights up once it can be saved. */}
          <DroneIllustration active={ready} className="relative h-16 w-20 shrink-0 transition-colors duration-300 sm:h-32 sm:w-40" />
          <div className="relative min-w-0 sm:w-full">
            <p className={cn('line-clamp-2 break-words text-base font-semibold', name ? 'text-foreground' : 'text-foreground-muted')}>
              {name || 'Drone name'}
            </p>
            <p className={cn('mt-0.5 truncate font-mono text-xs', data.serialNumber ? 'text-foreground-secondary' : 'text-foreground-muted')}>
              {data.serialNumber || 'Serial number'}
            </p>
          </div>
        </div>

        <div className="flex flex-col justify-center gap-5 p-4 sm:p-6">
          <Field label="Drone Name" htmlFor="drone-name" error={errors['drone-name']}>
            <Input
              id="drone-name"
              invalid={!!errors['drone-name']}
              value={data.name}
              onChange={(e) => onChange({ name: e.target.value })}
              placeholder="e.g., Sentinel-1"
              maxLength={NAME_MAX_LENGTH}
              autoComplete="off"
              required
              className="!h-12 !px-3 !text-base"
            />
          </Field>

          <Field label="Serial Number" htmlFor="serial-number" error={serialError}>
            <Input
              id="serial-number"
              value={data.serialNumber}
              onChange={(e) => onChange({ serialNumber: e.target.value.toUpperCase() })}
              onBlur={() => setSerialTouched(true)}
              placeholder="e.g., DRN-001"
              maxLength={SERIAL_MAX_LENGTH}
              autoComplete="off"
              spellCheck={false}
              required
              className="!h-12 !px-3 font-mono !text-base"
              invalid={!!serialError}
            />
          </Field>
        </div>
      </div>

      <div className="border-t border-border">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="drone-more-details"
          onClick={() => setShowMore(!open)}
          className="flex w-full cursor-pointer items-center gap-2 px-4 py-3 text-left transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus"
        >
          <span className="text-sm font-medium text-foreground">More details</span>
          <span className="text-sm text-foreground-muted">(optional)</span>
          <ChevronDown
            className={cn('ml-auto size-4 shrink-0 text-foreground-muted motion-safe:transition-transform', open && 'rotate-180')}
          />
        </button>

        <div
          id="drone-more-details"
          inert={!open}
          className={cn(
            'grid motion-safe:transition-[grid-template-rows] motion-safe:duration-200 motion-safe:ease-out',
            open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
          )}
        >
          <div className="min-h-0 overflow-hidden">
            <div className="grid gap-x-3 gap-y-4 px-4 pb-4 pt-1 sm:grid-cols-6">
              <Field label="Manufacturer" htmlFor="manufacturer" className="sm:col-span-2">
                <Input
                  id="manufacturer"
                  value={data.manufacturer}
                  onChange={(e) => onChange({ manufacturer: e.target.value })}
                  placeholder="e.g., DJI"
                />
              </Field>

              <Field label="Model" htmlFor="model" className="sm:col-span-2">
                <Input
                  id="model"
                  value={data.model}
                  onChange={(e) => onChange({ model: e.target.value })}
                  placeholder="e.g., Neo 2"
                />
              </Field>

              <Field label="Type" htmlFor="drone-type" className="sm:col-span-2">
                <select
                  id="drone-type"
                  value={data.droneType}
                  onChange={(e) => onChange({ droneType: e.target.value as typeof data.droneType })}
                  className={CONTROL_CLASS}
                >
                  {DRONE_TYPE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label="Status" htmlFor="operational-status" className="sm:col-span-2">
                <select
                  id="operational-status"
                  value={data.operationalStatus}
                  onChange={(e) => onChange({ operationalStatus: e.target.value as typeof data.operationalStatus })}
                  className={CONTROL_CLASS}
                >
                  {OPERATIONAL_STATUS_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label="Date Acquired" htmlFor="date-acquired" className="sm:col-span-2">
                <Input
                  id="date-acquired"
                  type="date"
                  value={data.dateAcquired}
                  onChange={(e) => onChange({ dateAcquired: e.target.value })}
                  className="[color-scheme:dark]"
                />
              </Field>

              <Field label="Last Inspection" htmlFor="last-inspection" className="sm:col-span-2">
                <Input
                  id="last-inspection"
                  type="date"
                  value={data.lastInspectionDate ? data.lastInspectionDate.split('T')[0] : ''}
                  onChange={(e) => {
                    const dateStr = e.target.value
                    onChange({ lastInspectionDate: dateStr ? new Date(dateStr).toISOString() : undefined })
                  }}
                  className="[color-scheme:dark]"
                />
              </Field>

              <Field label="Registration No." htmlFor="registration-number" error={regNumberError} className="sm:col-span-2">
                <Input
                  id="registration-number"
                  value={data.registrationNumber || ''}
                  onChange={(e) => onChange({ registrationNumber: e.target.value || undefined })}
                  placeholder="If any"
                  invalid={!!regNumberError}
                />
              </Field>

              <Field label="Notes" htmlFor="notes" className="sm:col-span-4">
                <textarea
                  id="notes"
                  rows={1}
                  value={data.notes || ''}
                  onChange={(e) => onChange({ notes: e.target.value || undefined })}
                  placeholder="Known issues, maintenance, etc."
                  className={`${CONTROL_CLASS} min-h-9 resize-y py-2`}
                />
              </Field>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
