import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { Building2, CheckCircle2, LogIn } from 'lucide-react'
import { useAuth, ROLE_HOME_ROUTE } from '../features/auth'
import { IS_RESPONDER_APP } from '../lib/appTarget'
import { ServerAddressSetting } from '../components/field-responder/ServerAddressSetting'
import { Field, FormError, Input, Button } from '../components/ui'
import { PasswordInput } from '../components/profile/PasswordInput'
import { AuthPageShell, Reveal } from '../components/landing'
import { AuthCardDecor } from '../components/landing/AuthCardDecor'
import {
  RegistrationStepper,
  OrganizationDetailsStep,
  AddressStep,
  AdminInfoStep,
  DocumentsStep,
  DOCUMENT_CATALOGUE,
  OTHER_POSITION,
  categoryForType,
  documentsFor,
  emptyDocumentRecord,
  formatAddress,
  resolvedPosition,
} from '../components/landing/registration'
import type {
  AgencyInfoValues,
  AdminInfoValues,
  DocumentFiles,
  DocumentErrors,
  DocumentId,
  OrganizationCategory,
} from '../components/landing/registration'
import { useAgencyStore } from '../state/AgencyStore'
import { useAgencyDatabase } from '../db/useAgencyDatabase'
import { now } from '../lib/now'
import { formatPhPhone, parsePhPhone } from '../lib/phone'
import { cn } from '../lib/cn'
import { useFieldErrors } from '../hooks/useFieldErrors'
import type { FieldErrors } from '../hooks/useFieldErrors'
import { passwordProblem } from '../lib/password'

type AuthMode = 'signin' | 'signup'

const STEP_LABELS = ['Organization', 'Address', 'Admin', 'Documents']

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
/** Letters (any script, so ñ and accented names pass), spaces, hyphens, apostrophes and periods. */
const NAME_PATTERN = /^[\p{L}][\p{L}\s.'-]*$/u
/** Philippine ZIP codes are four digits. */
const ZIP_PATTERN = /^\d{4}$/

// Each check returns its problems by field id, top to bottom, so the form can go to the first one.

function validateOrganizationStep(values: AgencyInfoValues): FieldErrors {
  const errors: FieldErrors = {}
  if (!values.agencyName.trim()) errors['agency-name'] = 'Enter the organization name.'
  if (!values.agencyType) errors['agency-type'] = 'Select a type.'
  const phone = parsePhPhone(values.agencyPhone)
  if (!phone.ok) errors['agency-phone'] = values.agencyPhone.trim() ? phone.error : 'Enter a contact number.'
  if (!EMAIL_PATTERN.test(values.agencyEmail)) errors['agency-email'] = 'Enter a valid email address.'
  return errors
}

function validateAddressStep(values: AgencyInfoValues): FieldErrors {
  const errors: FieldErrors = {}
  // Each level is only selectable once the one above it is chosen, so only the
  // next one is asked for. Regions like NCR have no province, and no such select.
  if (!values.addressRegionCode) errors['address-region'] = 'Select a region.'
  else if (!values.addressCityCode) {
    if (!values.addressProvinceCode && document.getElementById('address-province')) {
      errors['address-province'] = 'Select a province.'
    } else errors['address-city'] = 'Select a city or municipality.'
  } else if (!values.addressBarangayCode) errors['address-barangay'] = 'Select a barangay.'
  if (!ZIP_PATTERN.test(values.addressZip.trim())) errors['address-zip'] = 'Enter 4 digits.'
  return errors
}

function validateAdminStep(values: AdminInfoValues): FieldErrors {
  const errors: FieldErrors = {}
  const badName = 'Use only letters, spaces, hyphens, and apostrophes.'
  const [first, middle, last] = [values.firstName.trim(), values.middleName.trim(), values.lastName.trim()]
  if (!first) errors['admin-first-name'] = 'Enter your first name.'
  else if (!NAME_PATTERN.test(first)) errors['admin-first-name'] = badName
  if (middle && !NAME_PATTERN.test(middle)) errors['admin-middle-name'] = badName
  if (!last) errors['admin-last-name'] = 'Enter your last name.'
  else if (!NAME_PATTERN.test(last)) errors['admin-last-name'] = badName
  if (!values.position) errors['admin-position'] = 'Select your position.'
  if (values.position === OTHER_POSITION && !values.positionOther.trim()) {
    errors['admin-position-other'] = 'Enter your position.'
  }
  if (!EMAIL_PATTERN.test(values.email)) errors['admin-email'] = 'Enter a valid email address.'
  const phone = parsePhPhone(values.phone, ['mobile'])
  if (!phone.ok) errors['admin-phone'] = values.phone.trim() ? phone.error : 'Enter your mobile number.'
  const weak = passwordProblem(values.password, values.email)
  if (weak) errors['admin-password'] = values.password ? weak : 'Set a password.'
  if (!values.confirmPassword) errors['admin-confirm-password'] = 'Type the password again.'
  else if (values.password !== values.confirmPassword) errors['admin-confirm-password'] = 'Passwords do not match.'
  return errors
}

function validateDocumentsStep(
  category: OrganizationCategory,
  files: DocumentFiles,
  fileErrors: DocumentErrors,
  agreedToTerms: boolean,
): FieldErrors {
  const errors: FieldErrors = {}
  const docs = documentsFor(category)
  const oneOf = docs.filter((doc) => doc.requirement === 'oneOf')
  const needsOneOf = oneOf.length > 0 && !oneOf.some((doc) => files[doc.id])
  // In the order the step shows them.
  for (const requirement of ['required', 'oneOf', 'optional'] as const) {
    for (const { id } of docs.filter((doc) => doc.requirement === requirement)) {
      const fileError = fileErrors[id]
      if (fileError) errors[`doc-${id}`] = fileError
      else if (requirement === 'required' && !files[id]) errors[`doc-${id}`] = 'Not uploaded yet'
      else if (needsOneOf && id === oneOf[0].id) errors[`doc-${id}`] = 'Add at least one'
    }
  }
  if (!agreedToTerms) errors.terms = 'Tick this box to continue.'
  return errors
}

const MOBILE_QUERY = '(max-width: 1023px)'

/**
 * Sign-in fields stand out from the card: a fill a shade lighter than the card
 * (a foreground tint, so it works in both themes — the default input fill is
 * darker than the card in dark mode), a clearly visible border, and a little
 * more height for a primary form.
 */
const SIGN_IN_INPUT_CLASS =
  'h-11 border-foreground-muted/70 bg-foreground/[0.06] px-3 text-base placeholder:text-foreground-secondary/60 hover:border-foreground-muted focus-visible:border-accent'

export function AuthPage() {
  const { login, logout, session } = useAuth()
  const { addAgency } = useAgencyStore()
  const {
    createAgency: createAgencyInDb,
    uploadRegistrationDocument,
    isLoading: isCreatingAgency,
  } = useAgencyDatabase()
  const [searchParams, setSearchParams] = useSearchParams()
  const mode: AuthMode = searchParams.get('mode') === 'signup' ? 'signup' : 'signin'

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loginError, setLoginError] = useState<string | null>(null)
  const [isLoggingIn, setIsLoggingIn] = useState(false)

  const [currentStep, setCurrentStep] = useState(0)
  const [agency, setAgency] = useState<AgencyInfoValues>({
    agencyName: '',
    agencyType: '',
    addressStreet: '',
    addressRegionCode: '',
    addressRegionName: '',
    addressProvinceCode: '',
    addressProvince: '',
    addressCityCode: '',
    addressCity: '',
    addressBarangayCode: '',
    addressBarangay: '',
    addressZip: '',
    agencyPhone: '',
    agencyEmail: '',
    agencyWebsite: '',
  })
  const [admin, setAdmin] = useState<AdminInfoValues>({
    firstName: '',
    middleName: '',
    lastName: '',
    position: '',
    positionOther: '',
    email: '',
    phone: '',
    password: '',
    confirmPassword: '',
  })
  const [documents, setDocuments] = useState<DocumentFiles>(() => emptyDocumentRecord<File | null>(null))
  const [documentErrors, setDocumentErrors] = useState<DocumentErrors>(() => emptyDocumentRecord<string | null>(null))
  const category = categoryForType(agency.agencyType)
  const [agreedToTerms, setAgreedToTerms] = useState(false)
  const { errors, showErrors, clearErrors, clearOnChange } = useFieldErrors()
  const [submitted, setSubmitted] = useState(false)
  // Set once the organization is created, so a failed document upload can be
  // retried without registering it a second time.
  const [registered, setRegistered] = useState<{ agencyId: number; uploadToken: string } | null>(null)
  const [isUploadingDocuments, setIsUploadingDocuments] = useState(false)

  useEffect(() => {
    // Field responders only sign in on mobile — registration is a desktop, agency-admin flow.
    if (mode !== 'signup') return
    const mql = window.matchMedia(MOBILE_QUERY)
    if (mql.matches) switchMode('signin')
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) switchMode('signin')
    }
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode])

  // The Android app is the Field Responder app only; anyone else is signed
  // straight back out and pointed at the website.
  const wrongAppRole = IS_RESPONDER_APP && !!session && session.role !== 'FIELD_RESPONDER'
  useEffect(() => {
    if (!wrongAppRole) return
    logout()
    setLoginError('This app is for Field Responders. Command Staff and administrators sign in on the RescueEye website.')
  }, [wrongAppRole, logout])

  if (session && !wrongAppRole) {
    return <Navigate to={ROLE_HOME_ROUTE[session.role]} replace />
  }

  function switchMode(next: AuthMode) {
    const params = new URLSearchParams(searchParams)
    if (next === 'signup') params.set('mode', 'signup')
    else params.delete('mode')
    setSearchParams(params, { replace: true })
  }

  async function handleLoginSubmit(event: FormEvent) {
    event.preventDefault()
    setLoginError(null)
    setIsLoggingIn(true)
    const result = await login(email, password)
    setIsLoggingIn(false)
    if (!result.ok) {
      setLoginError(result.error)
    }
  }

  function handleDocumentChange(id: DocumentId, file: File | null, docError: string | null) {
    setDocuments((prev) => ({ ...prev, [id]: file }))
    setDocumentErrors((prev) => ({ ...prev, [id]: docError }))
    const docs = documentsFor(category)
    const oneOf = docs.filter((doc) => doc.requirement === 'oneOf')
    // Any of the "at least one" documents settles the message on the first of them.
    clearErrors(`doc-${id}`, ...(file && oneOf.some((doc) => doc.id === id) ? [`doc-${oneOf[0].id}`] : []))
  }

  function goToNextStep() {
    const stepErrors =
      currentStep === 0
        ? validateOrganizationStep(agency)
        : currentStep === 1
          ? validateAddressStep(agency)
          : validateAdminStep(admin)
    if (showErrors(stepErrors)) return
    setCurrentStep((step) => step + 1)
  }

  function goToPreviousStep() {
    showErrors({})
    setCurrentStep((step) => Math.max(0, step - 1))
  }

  async function handleSignupSubmit(event: FormEvent) {
    event.preventDefault()
    if (showErrors(validateDocumentsStep(category, documents, documentErrors, agreedToTerms))) return

    const address = formatAddress(agency)
    const position = resolvedPosition(admin)

    let created = registered
    if (!created) {
      let result: Awaited<ReturnType<typeof createAgencyInDb>>
      try {
        result = await createAgencyInDb({
          agencyName: agency.agencyName,
          agencyType: agency.agencyType,
          agencyAddress: address,
          agencyAddressRegionCode: agency.addressRegionCode,
          agencyAddressProvinceCode: agency.addressProvinceCode,
          agencyAddressCityCode: agency.addressCityCode,
          agencyAddressBarangayCode: agency.addressBarangayCode,
          agencyPhone: formatPhPhone(agency.agencyPhone),
          agencyEmail: agency.agencyEmail,
          agencyWebsite: agency.agencyWebsite,
          adminFirstName: admin.firstName,
          adminMiddleName: admin.middleName,
          adminLastName: admin.lastName,
          adminPosition: position,
          adminEmail: admin.email,
          adminPhone: formatPhPhone(admin.phone, ['mobile']),
          adminPassword: admin.password,
        })
      } catch (err) {
        // createAgency reports its own failures; this catches anything it didn't
        // (a crash in password hashing, say) so the form never fails silently.
        console.error('Registration failed unexpectedly:', err)
        showErrors({ 'signup-error': 'Registration could not be submitted. Please try again.' })
        return
      }

      if (!result.success) {
        const message = result.error || 'Failed to register your organization. Please try again.'
        // The email lives on the Admin step; land the user where they can fix it
        // instead of leaving them on Documents with nothing to change.
        if (result.field === 'adminEmail') setCurrentStep(2)
        showErrors({ [result.field === 'adminEmail' ? 'admin-email' : 'signup-error']: message })
        return
      }
      created = { agencyId: result.agencyId, uploadToken: result.documentUploadToken }
      setRegistered(created)
    }

    // Send each chosen document to the API, which checks and stores it for the
    // System Admin's review. Before, they never left the browser.
    const chosen = documentsFor(category).filter(({ id }) => documents[id])
    setIsUploadingDocuments(true)
    const failures: string[] = []
    for (const { id } of chosen) {
      const sent = await uploadRegistrationDocument(created.agencyId, created.uploadToken, id, documents[id] as File)
      if (!sent.ok) failures.push(`${DOCUMENT_CATALOGUE[id].label}: ${sent.error}`)
    }
    setIsUploadingDocuments(false)
    if (failures.length > 0) {
      showErrors({
        'signup-error': `Your organization was registered, but ${failures.length === 1 ? 'a document' : 'some documents'} could not be sent — ${failures.join('; ')}. Fix ${failures.length === 1 ? 'it' : 'them'} and press Submit again.`,
      })
      return
    }

    // Also add to local mock store for consistency
    addAgency({
      id: `agency-${created.agencyId}`,
      name: agency.agencyName,
      agencyType: agency.agencyType,
      address,
      contactPhone: formatPhPhone(agency.agencyPhone),
      contactEmail: agency.agencyEmail,
      website: agency.agencyWebsite || undefined,
      agencyAdmin: {
        fullName: [admin.firstName, admin.middleName, admin.lastName].map((n) => n.trim()).filter(Boolean).join(' '),
        position,
        email: admin.email,
        phone: formatPhPhone(admin.phone, ['mobile']),
      },
      // The files the reviewer will look at. These were dropped before — the
      // record went out with no documents at all, so the System Admin had
      // nothing to verify against. Held as object URLs for this session.
      documents: documentsFor(category)
        .filter(({ id }) => documents[id])
        .map(({ id, requirement }) => {
          const file = documents[id] as File
          return {
            id,
            label: DOCUMENT_CATALOGUE[id].label,
            required: requirement === 'required',
            fileName: file.name,
            fileType: file.type === 'application/pdf' ? ('pdf' as const) : ('image' as const),
            url: URL.createObjectURL(file),
            uploadedAt: now().toISOString(),
          }
        }),
      registrationStatus: 'PENDING',
      accountStatus: 'INACTIVE',
      registeredAt: now().toISOString(),
    })

    setSubmitted(true)
  }

  // One size for every registration step: the compact document tiles fit in the
  // same card, so it no longer grows when the user reaches Documents.
  const cardWidthClass = mode === 'signup' ? 'max-w-3xl' : 'max-w-2xl'
  const cardHeightClass = mode === 'signup' ? 'h-[min(600px,90vh)]' : 'h-[480px]'

  return (
    <AuthPageShell>
      {/* Reveal owns the slow scroll-in transition (1200ms); the resize below is a separate, snappier
          transition on its own element so the two durations don't collide on the same class list. */}
      <Reveal className="flex w-full flex-col">
        <div className={cn('mx-auto w-full motion-safe:transition-[max-width,height] motion-safe:duration-300 motion-safe:ease-in-out', cardWidthClass, cardHeightClass)}>
          <div className="relative h-full overflow-hidden rounded-2xl border border-border bg-surface shadow-modal">
          <AuthCardDecor />
          <div className="relative flex h-full flex-col lg:flex-row">
            {/* Sign in slot — always shown on mobile, where it's the only slot in the row.
                On desktop it collapses to zero width in signup mode (mirroring the sign-up slot below) since
                both slots now share one fixed-size card — whichever mode is active gets the full row width,
                minus the accent sliver on the right. */}
            <div
              className={cn(
                'flex w-full flex-1 flex-col justify-center overflow-x-hidden overflow-y-auto px-6 py-5 sm:px-10 sm:py-6 lg:min-w-0 lg:pr-20 motion-safe:transition-[flex-grow,opacity,transform] motion-safe:duration-500 motion-safe:ease-out',
                mode === 'signup' && 'lg:flex-none lg:basis-0 lg:translate-x-3 lg:opacity-0 lg:px-0',
              )}
              inert={mode === 'signup' ? true : undefined}
            >
              <div className="mx-auto w-full max-w-md">
                <h2 className="text-center text-2xl font-semibold text-foreground">Sign In</h2>
              </div>

              <div className="mx-auto mt-4 w-full max-w-md rounded-md border border-accent-border bg-accent-subtle px-3 py-2">
                <p className="text-xs font-medium text-accent">Secure responder access</p>
                <p className="mt-0.5 text-xs leading-relaxed text-foreground-secondary">
                  Your agency administrator provides your account and role permissions.
                </p>
              </div>

              <form className="mx-auto mt-5 flex w-full max-w-md flex-col gap-3" onSubmit={handleLoginSubmit}>
                <Field
                  label="Email"
                  htmlFor="email"
                >
                  <Input
                    id="email"
                    type="email"
                    autoComplete="username"
                    placeholder="name@agency.org"
                    className={SIGN_IN_INPUT_CLASS}
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    required
                  />
                </Field>
                <Field
                  label="Password"
                  htmlFor="password"
                >
                  <PasswordInput
                    id="password"
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    className={SIGN_IN_INPUT_CLASS}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                  />
                </Field>

                {loginError ? (
                  <p
                    role="alert"
                    className="rounded-md border border-danger-border bg-danger-bg px-2 py-2 text-sm text-danger-fg"
                  >
                    {loginError}
                  </p>
                ) : null}

                <Button type="submit" className="mt-1 self-center px-8" disabled={isLoggingIn}>
                  {isLoggingIn ? 'Signing in…' : 'Sign in'}
                </Button>
              </form>
              {IS_RESPONDER_APP ? <ServerAddressSetting /> : null}
            </div>

            {/* Sign up slot — desktop only; agency registration is not part of the mobile field-responder app.
                Same fixed card as sign in, so this slot takes the full row width (minus the accent sliver)
                when active, and collapses to zero width — rather than just being hidden behind an overlay —
                when sign in is active. */}
            <div
              className={cn(
                '@container hidden flex-1 overflow-x-hidden overflow-y-auto py-5 sm:py-6 lg:flex lg:min-w-0 lg:flex-col motion-safe:transition-[flex-grow,opacity,transform] motion-safe:duration-500 motion-safe:ease-out',
                mode === 'signup'
                  ? 'translate-x-0 px-6 opacity-100 sm:px-10 lg:pl-10 lg:justify-center'
                  : 'lg:flex-none lg:basis-0 lg:-translate-x-3 lg:px-0 lg:opacity-0',
              )}
              inert={mode === 'signin' ? true : undefined}
            >
              {submitted ? (
                <div className="mx-auto flex w-full max-w-lg flex-col items-center gap-3 py-8 text-center">
                  <CheckCircle2 className="size-10 text-success" />
                  <h2 className="text-base font-semibold text-foreground">Registration submitted</h2>
                  <p className="text-sm leading-relaxed text-foreground-secondary">
                    {agency.agencyName.trim() || 'Your organization'} has been submitted for review. A System Admin
                    will verify your documents and approve or reject the registration — you can sign in once it is
                    approved.
                  </p>
                  <Button className="mt-2 w-full" onClick={() => switchMode('signin')}>
                    Go to sign in
                  </Button>
                </div>
              ) : (
                <div className="mx-auto flex w-full flex-col lg:min-h-[33rem]">
                  <h2 className="mb-4 text-center text-2xl font-semibold text-foreground">{STEP_LABELS[currentStep]} Information</h2>
                  <RegistrationStepper steps={STEP_LABELS} currentStep={currentStep} />

                  <form
                    className="flex flex-1 flex-col gap-3"
                    onSubmit={handleSignupSubmit}
                    onChange={clearOnChange}
                    noValidate
                  >
                    <div
                      key={currentStep}
                      className={cn(
                        'motion-safe:animate-step-in',
                        currentStep < 2 && 'flex flex-1 flex-col justify-center',
                      )}
                    >
                      {currentStep === 0 ? (
                        <OrganizationDetailsStep
                          values={agency}
                          errors={errors}
                          onChange={(patch) => setAgency((prev) => ({ ...prev, ...patch }))}
                        />
                      ) : null}
                      {currentStep === 1 ? (
                        <AddressStep
                          values={agency}
                          errors={errors}
                          onChange={(patch) => setAgency((prev) => ({ ...prev, ...patch }))}
                        />
                      ) : null}
                      {currentStep === 2 ? (
                        <AdminInfoStep
                          values={admin}
                          errors={errors}
                          onChange={(patch) => {
                            setAdmin((prev) => ({ ...prev, ...patch }))
                            if ('password' in patch) clearErrors('admin-confirm-password')
                          }}
                        />
                      ) : null}
                      {currentStep === 3 ? (
                        <DocumentsStep
                          category={category}
                          files={documents}
                          errors={documentErrors}
                          fieldErrors={errors}
                          onDocumentChange={handleDocumentChange}
                          agreedToTerms={agreedToTerms}
                          onTermsChange={setAgreedToTerms}
                        />
                      ) : null}
                    </div>

                    <div className="mt-auto flex shrink-0 flex-col gap-3 pt-1">
                      {errors['signup-error'] ? <FormError id="signup-error" message={errors['signup-error']} /> : null}

                      <div className="grid grid-cols-[7rem_9rem] justify-end gap-3">
                        {currentStep > 0 ? (
                          <Button
                            type="button"
                            variant="outline"
                            className="w-28"
                            onClick={goToPreviousStep}
                            disabled={isCreatingAgency || isUploadingDocuments}
                          >
                            Back
                          </Button>
                        ) : <span aria-hidden="true" />}
                        {/* Distinct keys: without them React reuses the Continue button as the
                            Submit button, its type flips to "submit" mid-click on the Admin step,
                            and that same click submits the form straight away. */}
                        {currentStep < STEP_LABELS.length - 1 ? (
                          <Button key="continue" type="button" className="w-36" onClick={goToNextStep}>
                            Continue
                          </Button>
                        ) : (
                          <Button key="submit" type="submit" className="w-36" disabled={isCreatingAgency || isUploadingDocuments}>
                            {isUploadingDocuments ? 'Sending documents...' : isCreatingAgency ? 'Submitting...' : 'Submit Registration'}
                          </Button>
                        )}
                      </div>
                    </div>
                  </form>
                </div>
              )}
            </div>

            {/* Accent sliver — desktop only, constant width (w-20) in both modes; it never grows. Absolutely
                positioned within the relative row above so it can slide on `left` (an animatable property —
                unlike `order`, which browsers snap instead of tweening) from docked-right in sign in to
                docked-left in sign up, sweeping across and briefly covering the card like a sliding door. The
                two content slots reserve lg:pr-20 / lg:pl-20 so it doesn't overlap them once at rest. */}
            <div
              className={cn(
                'absolute inset-y-0 z-10 hidden w-20 flex-col items-center justify-center overflow-hidden bg-[#1e3a8a] text-center text-foreground-inverse motion-safe:transition-[left] motion-safe:duration-500 motion-safe:ease-in-out lg:flex',
                mode === 'signup' ? 'left-0' : 'left-[calc(100%-5rem)]',
              )}
            >
              <button
                type="button"
                onClick={() => switchMode(mode === 'signin' ? 'signup' : 'signin')}
                aria-label={mode === 'signin' ? 'Register organization' : 'Sign in'}
                className="pointer-events-auto relative flex h-full w-full flex-col items-center justify-center gap-3 transition-colors hover:bg-white/10"
              >
                <span
                  key={mode}
                  className="relative flex flex-col items-center gap-3 motion-safe:animate-step-in"
                >
                  {mode === 'signin' ? (
                    <Building2 className="size-5 shrink-0" />
                  ) : (
                    <LogIn className="size-5 shrink-0" />
                  )}
                  <span className="text-[11px] font-medium tracking-wide [writing-mode:vertical-rl]">
                    {mode === 'signin' ? 'Register' : 'Sign In'}
                  </span>
                </span>
              </button>
            </div>
          </div>
        </div>
        </div>
      </Reveal>
    </AuthPageShell>
  )
}
