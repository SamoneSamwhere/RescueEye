import { useEffect, useRef, useState } from 'react'
import { MapPinHouse } from 'lucide-react'
import { Field, Input } from '../../ui'
import { PhilippineAddressFields } from '../../address'
import { IconInput } from './IconInput'
import { lookupPhilippinePostalCode } from '../../../lib/psgc'
import type { FieldErrors } from '../../../hooks/useFieldErrors'
import type { AgencyInfoValues } from './types'

interface AddressStepProps {
  values: AgencyInfoValues
  errors: FieldErrors
  onChange: (patch: Partial<AgencyInfoValues>) => void
}

/**
 * Step 2 — the office address, split out from Organization Details so that
 * step isn't overloaded. Region/Province/City/Barangay come from the official
 * PSGC via cascading dropdowns; street and ZIP stay free text since PSGC has
 * no data at that level.
 */
export function AddressStep({ values, errors, onChange }: AddressStepProps) {
  const [zipStatus, setZipStatus] = useState<'idle' | 'loading' | 'found' | 'not-found' | 'error'>('idle')
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  useEffect(() => {
    if (!values.addressCityCode || !values.addressCity) {
      setZipStatus('idle')
      return
    }

    const controller = new AbortController()
    setZipStatus('loading')

    lookupPhilippinePostalCode({
      barangayName: values.addressBarangay,
      cityName: values.addressCity,
      provinceName: values.addressProvince,
      regionName: values.addressRegionName,
    }, controller.signal)
      .then((postalCode) => {
        if (controller.signal.aborted) return
        if (postalCode) {
          onChangeRef.current({ addressZip: postalCode })
          setZipStatus('found')
        } else {
          setZipStatus('not-found')
        }
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        console.error('ZIP code lookup failed:', error)
        setZipStatus('error')
      })

    return () => controller.abort()
  }, [
    values.addressBarangay,
    values.addressCity,
    values.addressCityCode,
    values.addressProvince,
    values.addressRegionName,
  ])

  return (
    <div className="flex flex-col gap-y-5">
      <PhilippineAddressFields
        className="gap-y-5"
        errors={errors}
        value={{
          regionCode: values.addressRegionCode,
          regionName: values.addressRegionName,
          provinceCode: values.addressProvinceCode,
          provinceName: values.addressProvince,
          cityCode: values.addressCityCode,
          cityName: values.addressCity,
          barangayCode: values.addressBarangayCode,
          barangayName: values.addressBarangay,
        }}
        onChange={(next) =>
          onChange({
            addressRegionCode: next.regionCode,
            addressRegionName: next.regionName,
            addressProvinceCode: next.provinceCode,
            addressProvince: next.provinceName,
            addressCityCode: next.cityCode,
            addressCity: next.cityName,
            addressBarangayCode: next.barangayCode,
            addressBarangay: next.barangayName,
            addressZip: next.cityCode !== values.addressCityCode ? '' : values.addressZip,
          })
        }
      />

      <div className="grid grid-cols-1 gap-x-3 gap-y-5 @sm:grid-cols-[minmax(0,1fr)_8rem]">
        <Field label="House / Bldg. No. and Street (optional)" htmlFor="address-street">
          <IconInput
            id="address-street"
            icon={MapPinHouse}
            autoComplete="address-line1"
            value={values.addressStreet}
            onChange={(event) => onChange({ addressStreet: event.target.value })}
            placeholder="2F City Hall Annex, Osmeña Blvd."
          />
        </Field>

        <Field
          label="ZIP Code"
          htmlFor="address-zip"
          error={errors['address-zip']}
          hint={
            zipStatus === 'loading'
              ? 'Finding the ZIP code for this address...'
              : zipStatus === 'found'
                ? 'Automatically filled from your selected address.'
                : zipStatus === 'not-found' || zipStatus === 'error'
                  ? 'Could not determine it automatically. Enter the 4-digit ZIP code.'
                  : undefined
          }
        >
          <Input
            id="address-zip"
            invalid={!!errors['address-zip']}
            inputMode="numeric"
            autoComplete="postal-code"
            maxLength={4}
            value={values.addressZip}
            onChange={(event) => onChange({ addressZip: event.target.value.replace(/\D/g, '') })}
            placeholder="6000"
            required
          />
        </Field>
      </div>
    </div>
  )
}
