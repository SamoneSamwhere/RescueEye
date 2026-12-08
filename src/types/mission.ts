export type MissionStatus =
  | 'PENDING'
  | 'ACCEPTED'
  | 'DECLINED'
  | 'EN_ROUTE'
  | 'ON_SITE'
  | 'COMPLETED'
  /** The rescue was completed by others before this responder answered. Set by the server. */
  | 'CANCELLED'

/** The dispatch of a verified Incident to a specific Field Responder. */
export interface Mission {
  id: string
  incidentId: string
  responderUserId: string
  dispatchedByUserId: string
  status: MissionStatus
  dispatchedAt: string
  /** The standing team this responder was sent with (api/services/response/team_store.py), if any. */
  teamId?: string
  acceptedAt?: string
  declinedAt?: string
  enRouteAt?: string
  onSiteAt?: string
  completedAt?: string
  cancelledAt?: string
}
