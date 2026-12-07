import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { mockUsers } from '../data/mockUsers'
import { getAgencyResponders } from '../db/incidents'
import { useAuth } from '../features/auth'
import { isDbId } from '../lib/incidentClassification'

/** Looks up a person's name by user id. Undefined when they are not known here. */
export type NameOf = (userId: string | undefined) => string | undefined

/** The signed-in person, the agency's responders, and the demo accounts. */
export function usePeopleNames(): NameOf {
  const { session } = useAuth()
  const { data: responders } = useQuery({
    queryKey: ['agencyResponders', session?.agencyId],
    queryFn: () => getAgencyResponders(Number(session?.agencyId)),
    enabled: isDbId(session?.agencyId),
    staleTime: 60_000,
  })

  return useMemo(() => {
    const names = new Map(mockUsers.map((user) => [user.id, user.name]))
    for (const row of responders ?? []) {
      const name = [row.firstName, row.lastName].filter(Boolean).join(' ') || row.name
      if (name) names.set(String(row.id), name)
    }
    if (session) names.set(session.id, session.name)
    return (userId) => (userId ? names.get(userId) : undefined)
  }, [responders, session])
}
