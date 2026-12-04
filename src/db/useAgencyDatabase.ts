import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { api, ApiError, apiErrorText, apiUrl } from '../lib/apiClient'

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
  adminPosition: string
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

  /** Looks up who created an agency, so approve/reject can also flip that admin's active flag. */
  const getAgencyCreator = async (agencyId: number): Promise<number | null> => {
    const { data, error: dbError } = await supabase.from('agency').select('createdBy').eq('id', agencyId).single()
    if (dbError || !data) return null
    return data.createdBy
  }

  const approveAgency = async (agencyId: number, reviewedByUserId: number | null) => {
    const { error: dbError } = await supabase
      .from('agency')
      .update({
        registrationStatus: 'APPROVED',
        accountStatus: 'ACTIVE',
        validatedBy: reviewedByUserId,
        validatedAt: new Date().toISOString(),
        reviewNotes: null,
      })
      .eq('id', agencyId)

    if (dbError) {
      console.error('Approve agency error:', dbError)
      return false
    }

    const creatorId = await getAgencyCreator(agencyId)
    if (creatorId) {
      const { error: userError } = await supabase.from('user').update({ active: true }).eq('id', creatorId)
      if (userError) console.error('Activate agency admin error:', userError)
    }

    return true
  }

  const rejectAgency = async (agencyId: number, reviewedByUserId: number | null, reason: string) => {
    const { error: dbError } = await supabase
      .from('agency')
      .update({
        registrationStatus: 'REJECTED',
        accountStatus: 'INACTIVE',
        validatedBy: reviewedByUserId,
        validatedAt: new Date().toISOString(),
        reviewNotes: reason,
      })
      .eq('id', agencyId)

    if (dbError) {
      console.error('Reject agency error:', dbError)
      return false
    }

    const creatorId = await getAgencyCreator(agencyId)
    if (creatorId) {
      const { error: userError } = await supabase.from('user').update({ active: false }).eq('id', creatorId)
      if (userError) console.error('Deactivate agency admin error:', userError)
    }

    return true
  }

  const requestResubmission = async (agencyId: number, reviewedByUserId: number | null, notes: string) => {
    const { error: dbError } = await supabase
      .from('agency')
      .update({
        registrationStatus: 'PENDING',
        accountStatus: 'INACTIVE',
        validatedBy: reviewedByUserId,
        validatedAt: new Date().toISOString(),
        reviewNotes: notes,
      })
      .eq('id', agencyId)

    if (dbError) console.error('Request resubmission error:', dbError)
    return !dbError
  }

  const resubmitAgency = async (agencyId: number) => {
    const { error: dbError } = await supabase
      .from('agency')
      .update({
        registrationStatus: 'PENDING',
        validatedBy: null,
        validatedAt: null,
        reviewNotes: null,
      })
      .eq('id', agencyId)

    if (dbError) console.error('Resubmit agency error:', dbError)
    return !dbError
  }

  const setAgencyAccountStatus = async (agencyId: number, status: 'ACTIVE' | 'INACTIVE') => {
    const { error: dbError } = await supabase.from('agency').update({ accountStatus: status }).eq('id', agencyId)

    if (dbError) console.error('Set agency account status error:', dbError)
    return !dbError
  }

  return {
    createAgency,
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
