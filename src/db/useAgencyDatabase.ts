import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { api, ApiError, apiErrorText, apiUrl } from '../lib/apiClient'
import type { PaymentInput, SubscriptionPayment, SubscriptionState } from '../types/subscription'

interface CreateAgencyInput {
  agencyName: string
  agencyType: string
  agencyAddress: string
  /** PSGC codes for the office address — see supabase/migrations/04_address_psgc_codes.sql. */
  agencyAddressRegionCode?: string
  agencyAddressProvinceCode?: string
  agencyAddressCityCode?: string
  agencyAddressBarangayCode?: string
  agencyPhone: string
  agencyEmail: string
  agencyWebsite?: string
  adminFirstName: string
  adminMiddleName: string
  adminLastName: string
  adminPosition?: string
  adminEmail: string
  adminPhone: string
  adminPassword: string
}

export interface DbAgency {
  id: number
  name: string
  agencyType: string | null
  address: string | null
  addressRegionCode?: string | null
  addressProvinceCode?: string | null
  addressCityCode?: string | null
  addressBarangayCode?: string | null
  website: string | null
  contactEmail: string | null
  contactPhone: string | null
  registrationStatus: 'PENDING' | 'APPROVED' | 'REJECTED'
  accountStatus: 'ACTIVE' | 'INACTIVE' | null
  subscriptionStatus: 'ACTIVE' | 'EXPIRED' | 'SUSPENDED'
  /** Present once supabase/migrations/13_agency_subscription.sql has run. */
  subscriptionStartsAt?: string | null
  subscriptionEndsAt?: string | null
  createdBy: number
  createdAt: string
  validatedBy: number | null
  validatedAt: string | null
  reviewNotes: string | null
}

export function useAgencyDatabase() {
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const createAgency = async (
    input: CreateAgencyInput,
  ): Promise<
    | { success: true; agencyId: number; userId: number; documentUploadToken: string }
    | { success: false; error: string; field?: 'adminEmail' }
  > => {
    setIsLoading(true)
    setError(null)

    // The API creates the inactive Agency Admin and the pending agency together,
    // hashing the password server side (api/routers/auth.py, POST /auth/register).
    // It also returns a one-hour pass for uploading the registration documents.
    try {
      const res = await api.post<{ agencyId: number; userId: number; documentUploadToken: string }>(
        '/auth/register',
        input,
      )
      return { agencyId: res.agencyId, userId: res.userId, documentUploadToken: res.documentUploadToken, success: true }
    } catch (err) {
      console.error('Agency creation error:', err)
      const errorMessage = apiErrorText(err)
      setError(errorMessage)
      return {
        success: false,
        error: errorMessage,
        field: err instanceof ApiError && err.status === 409 ? 'adminEmail' : undefined,
      }
    } finally {
      setIsLoading(false)
    }
  }

  /**
   * Sends one registration document to the API with the upload pass from
   * createAgency (the new admin cannot sign in yet). The API checks the file
   * by its contents and stores it for the System Admin's review.
   */
  const uploadRegistrationDocument = async (
    agencyId: number,
    uploadToken: string,
    docId: string,
    file: File,
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const form = new FormData()
    form.append('docId', docId)
    form.append('file', file)
    try {
      const res = await fetch(apiUrl(`/agencies/${agencyId}/documents`), {
        method: 'POST',
        headers: { Authorization: `Bearer ${uploadToken}` },
        body: form,
      })
      if (res.ok) return { ok: true }
      let detail = `Upload failed (${res.status})`
      try {
        const body = await res.json()
        if (typeof body?.detail === 'string') detail = body.detail
      } catch {
        // keep the status-based message
      }
      return { ok: false, error: detail }
    } catch {
      return { ok: false, error: "Can't reach the RescueEye server." }
    }
  }

  const getAgencies = async (): Promise<DbAgency[]> => {
    setIsLoading(true)
    setError(null)
    try {
      const { data, error: dbError } = await supabase
        .from('agency')
        .select('*')
        .order('createdAt', { ascending: false })

      if (dbError) throw dbError
      return data || []
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Failed to load agencies'
      setError(errorMessage)
      console.error('Get agencies error:', err)
      return []
    } finally {
      setIsLoading(false)
    }
  }

  /**
   * Registration review goes through the API (api/routers/records.py), which
   * checks the caller is a System Admin and records who decided. Approving
   * also activates the agency's admin; rejecting deactivates them.
   */
  const reviewAgency = async (agencyId: number, action: string, notes?: string) => {
    try {
      await api.post(`/records/agencies/${agencyId}/review`, { action, notes: notes ?? null })
      return true
    } catch (err) {
      console.error(`Agency review (${action}) failed:`, err)
      setError(apiErrorText(err))
      return false
    }
  }

  const approveAgency = async (agencyId: number, _reviewedByUserId: number | null) =>
    reviewAgency(agencyId, 'approve')

  const rejectAgency = async (agencyId: number, _reviewedByUserId: number | null, reason: string) =>
    reviewAgency(agencyId, 'reject', reason)

  const requestResubmission = async (agencyId: number, _reviewedByUserId: number | null, notes: string) =>
    reviewAgency(agencyId, 'request_changes', notes)

  const resubmitAgency = async (agencyId: number) => reviewAgency(agencyId, 'resubmit')

  const setAgencyAccountStatus = async (agencyId: number, status: 'ACTIVE' | 'INACTIVE') => {
    try {
      await api.patch(`/records/agencies/${agencyId}/account`, { status })
      return true
    } catch (err) {
      console.error('Set agency account status error:', err)
      setError(apiErrorText(err))
      return false
    }
  }

  /** Every agency's subscription as the API enforces it, by agency id; empty if it cannot be loaded. */
  const getSubscriptions = async (): Promise<Record<string, SubscriptionState>> => {
    try {
      return (await api.get<{ items: Record<string, SubscriptionState> }>('/records/subscriptions')).items
    } catch (err) {
      console.error('Get subscriptions error:', err)
      return {}
    }
  }

  const getPayments = async (agencyId: number): Promise<SubscriptionPayment[]> =>
    (await api.get<{ items: SubscriptionPayment[] }>(`/records/agencies/${agencyId}/payments`)).items

  /** Throws ApiError with the API's own wording when the payment is refused. */
  const recordPayment = async (agencyId: number, input: PaymentInput) =>
    api.post<{ payment: SubscriptionPayment; subscription: SubscriptionState }>(
      `/records/agencies/${agencyId}/payments`,
      input,
    )

  return {
    createAgency,
    getSubscriptions,
    getPayments,
    recordPayment,
    uploadRegistrationDocument,
    getAgencies,
    approveAgency,
    rejectAgency,
    requestResubmission,
    resubmitAgency,
    setAgencyAccountStatus,
    isLoading,
    error,
  }
}
