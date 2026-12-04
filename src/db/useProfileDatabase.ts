import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { api, apiErrorText } from '../lib/apiClient'

export interface DbProfileUser {
  id: number
  email: string
  firstName: string | null
  lastName: string | null
  phone: string | null
  role: 'AGENCY_ADMIN' | 'COMMAND_STAFF' | 'FIELD_RESPONDER'
  agencyId: number | null
  active: boolean
  createdAt: string
}

export type ChangePasswordResult = { ok: true } | { ok: false; error: string }

/** Real-account counterpart to the mock UserStore, for any logged-in Agency Admin / Command Staff / Field Responder. */
export function useProfileDatabase() {
  const [isLoading, setIsLoading] = useState(false)

  const getUserById = async (userId: number): Promise<DbProfileUser | null> => {
    const { data, error } = await supabase
      .from('user')
      .select('id, email, firstName, lastName, phone, role, agencyId, active, createdAt')
      .eq('id', userId)
      .single()
    if (error || !data) return null
    return data
  }

  /**
   * Saves the signed-in user's own profile through the API, which checks it
   * (valid email not used by another account, PH mobile number). The user is
   * taken from the session token, not the id passed in.
   */
  const updateProfile = async (
    _userId: number,
    patch: { firstName: string; lastName: string; email: string; phone?: string },
  ): Promise<ChangePasswordResult> => {
    setIsLoading(true)
    try {
      await api.patch('/auth/me', { ...patch, phone: patch.phone || null })
      return { ok: true }
    } catch (err) {
      return { ok: false, error: apiErrorText(err) }
    } finally {
      setIsLoading(false)
    }
  }

  const changePassword = async (
    _userId: number,
    currentPassword: string,
    newPassword: string,
  ): Promise<ChangePasswordResult> => {
    setIsLoading(true)
    try {
      // The signed-in user is taken from the session token, not the id passed in.
      await api.post('/auth/password', { currentPassword, newPassword })
      return { ok: true }
    } catch (err) {
      return { ok: false, error: apiErrorText(err) }
    } finally {
      setIsLoading(false)
    }
  }

  return { getUserById, updateProfile, changePassword, isLoading }
}
