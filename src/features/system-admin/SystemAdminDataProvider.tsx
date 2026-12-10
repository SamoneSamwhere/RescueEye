import { createContext, useContext, useEffect, useState, useCallback } from 'react'
import type { ReactNode } from 'react'
import type { Agency, AgencyAccountStatus } from '../../types/agency'
import { useAuth } from '../auth'
import { useAgencyDatabase } from '../../db/useAgencyDatabase'
import type { DbAgency } from '../../db/useAgencyDatabase'
import { supabase } from '../../lib/supabase'
import { api, apiUrl } from '../../lib/apiClient'
import { withToken } from '../../lib/sessionToken'
import type { AgencyDocument } from '../../types/agency'
import type { PaymentInput, SubscriptionPayment, SubscriptionState } from '../../types/subscription'
import {
  categoryForType,
  DOCUMENT_CATALOGUE,
  documentsFor,
} from '../../components/landing/registration/types'
import type { DocumentId } from '../../components/landing/registration/types'

interface SystemAdminDataContextValue {
  agencies: Agency[]
  isLoading: boolean
  refresh: () => Promise<void>
  approveAgency: (agencyId: string) => Promise<void>
  rejectAgency: (agencyId: string, reason: string) => Promise<void>
  requestResubmission: (agencyId: string, notes: string) => Promise<void>
  resubmitAgency: (agencyId: string) => Promise<void>
  /** False when it could not be saved. */
  setAgencyAccountStatus: (agencyId: string, status: AgencyAccountStatus) => Promise<boolean>
  /** The agency's recorded subscription payments, newest first. Throws if they cannot be loaded. */
  loadPayments: (agencyId: string) => Promise<SubscriptionPayment[]>
  /** Records a payment and refreshes the list. Throws ApiError with the API's reason if refused. */
  recordPayment: (agencyId: string, input: PaymentInput) => Promise<SubscriptionState>
}

const SystemAdminDataContext = createContext<SystemAdminDataContextValue | undefined>(undefined)

interface CreatorInfo {
  firstName: string | null
  middleName?: string | null
  lastName: string | null
  position: string | null
  email: string
  phone: string | null
}

interface ApiAgencyDocument {
  id: DocumentId
  fileName: string
  fileType: 'pdf' | 'image'
  uploadedAt: string
}

/**
 * The registration documents the organization uploaded (api/routers/agency_documents.py),
 * as the review page shows them. An agency with none - or a failed request -
 * shows an empty list rather than blocking the page.
 */
async function loadDocuments(agency: Agency): Promise<AgencyDocument[]> {
  try {
    const res = await api.get<{ items: ApiAgencyDocument[] }>(`/agencies/${agency.id}/documents`)
    const required = new Set(
      documentsFor(categoryForType(agency.agencyType))
        .filter((d) => d.requirement === 'required')
        .map((d) => d.id),
    )
    return res.items
      .filter((d) => d.id in DOCUMENT_CATALOGUE)
      .map((d) => ({
        id: d.id,
        label: DOCUMENT_CATALOGUE[d.id].label,
        required: required.has(d.id),
        fileName: d.fileName,
        fileType: d.fileType,
        url: withToken(apiUrl(`/agencies/${agency.id}/documents/${d.id}/file`)),
        uploadedAt: d.uploadedAt,
      }))
  } catch (err) {
    console.warn(`[system-admin] could not load documents for agency ${agency.id}`, err)
    return []
  }
}

function mapDbAgencyToAgency(dbAgency: DbAgency, creator: CreatorInfo | undefined): Agency {
  return {
    id: String(dbAgency.id),
    name: dbAgency.name,
    agencyType: dbAgency.agencyType || '',
    address: dbAgency.address || '',
    website: dbAgency.website || undefined,
    contactEmail: dbAgency.contactEmail || '',
    contactPhone: dbAgency.contactPhone || undefined,
    agencyAdmin: {
      fullName: creator
        ? [creator.firstName, creator.middleName, creator.lastName].filter(Boolean).join(' ')
        : '',
      position: creator?.position || '',
      email: creator?.email || '',
      phone: creator?.phone || '',
    },
    documents: [],
    registrationStatus: dbAgency.registrationStatus,
    accountStatus: dbAgency.accountStatus || 'INACTIVE',
    registeredAt: dbAgency.createdAt,
    reviewedByUserId: dbAgency.validatedBy ? String(dbAgency.validatedBy) : undefined,
    reviewedAt: dbAgency.validatedAt || undefined,
    reviewNotes: dbAgency.reviewNotes || undefined,
  }
}

/**
 * Wraps the real Supabase `agency`/`user` tables with the System Admin
 * actions: reviewing a PENDING registration — approve, reject, or ask for
 * corrections — and, once APPROVED, toggling ongoing account status.
 */
export function SystemAdminDataProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  const db = useAgencyDatabase()
  const [agencies, setAgencies] = useState<Agency[]>([])
  const [isLoading, setIsLoading] = useState(true)

  const refresh = useCallback(async () => {
    setIsLoading(true)
    const dbAgencies = await db.getAgencies()

    const creatorIds = Array.from(new Set(dbAgencies.map((a) => a.createdBy)))
    let creatorsById = new Map<number, CreatorInfo>()
    if (creatorIds.length > 0) {
      const fetchCreators = (columns: string) => supabase.from('user').select(columns).in('id', creatorIds)
      // middleName exists only once migration 02 has run; without it the
      // select fails outright, so fall back rather than lose every admin name.
      let { data: creators, error: creatorsError } = await fetchCreators(
        'id, firstName, middleName, lastName, position, email, phone',
      )
      if (creatorsError) {
        ;({ data: creators, error: creatorsError } = await fetchCreators('id, firstName, lastName, position, email, phone'))
      }

      if (!creatorsError && creators) {
        creatorsById = new Map(
          (creators as unknown as Array<CreatorInfo & { id: number }>).map((c) => [c.id, c]),
        )
      }
    }

    const subscriptions = await db.getSubscriptions()
    const mapped = dbAgencies.map((a) => ({
      ...mapDbAgencyToAgency(a, creatorsById.get(a.createdBy)),
      subscription: subscriptions[String(a.id)],
    }))
    const withDocuments = await Promise.all(
      mapped.map(async (agency) => ({ ...agency, documents: await loadDocuments(agency) })),
    )
    setAgencies(withDocuments)
    setIsLoading(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  // Reviewer attribution (validatedBy) can't be set to a real user id yet — System Admin
  // login is still mock-only, and the database has no row representing this session's identity.
  async function approveAgency(agencyId: string) {
    if (!session) return
    const ok = await db.approveAgency(Number(agencyId), null)
    if (ok) await refresh()
  }

  async function rejectAgency(agencyId: string, reason: string) {
    if (!session) return
    const ok = await db.rejectAgency(Number(agencyId), null, reason)
    if (ok) await refresh()
  }

  async function requestResubmission(agencyId: string, notes: string) {
    if (!session) return
    const ok = await db.requestResubmission(Number(agencyId), null, notes)
    if (ok) await refresh()
  }

  async function resubmitAgency(agencyId: string) {
    const ok = await db.resubmitAgency(Number(agencyId))
    if (ok) await refresh()
  }

  async function setAgencyAccountStatus(agencyId: string, status: AgencyAccountStatus) {
    const ok = await db.setAgencyAccountStatus(Number(agencyId), status)
    if (ok) await refresh()
    return ok
  }

  const loadPayments = (agencyId: string) => db.getPayments(Number(agencyId))

  async function recordPayment(agencyId: string, input: PaymentInput) {
    const res = await db.recordPayment(Number(agencyId), input)
    await refresh()
    return res.subscription
  }

  return (
    <SystemAdminDataContext.Provider
      value={{
        agencies,
        isLoading,
        refresh,
        approveAgency,
        rejectAgency,
        requestResubmission,
        resubmitAgency,
        setAgencyAccountStatus,
        loadPayments,
        recordPayment,
      }}
    >
      {children}
    </SystemAdminDataContext.Provider>
  )
}

export function useSystemAdminData() {
  const ctx = useContext(SystemAdminDataContext)
  if (!ctx) {
    throw new Error('useSystemAdminData must be used within a SystemAdminDataProvider')
  }
  return ctx
}
